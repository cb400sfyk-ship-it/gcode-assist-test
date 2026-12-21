// dictionaryBackup.ts — 辞書バックアップ（バージョンアップ対策）
//
// 目的: 拡張機能のバージョンアップで data/ 配下の辞書が同梱版に
// 置き換わっても、編集済み辞書を戻せるようにする。
//
// - 保存先は本体拡張のユーザーデータ保存領域 (context.globalStorageUri)。
//   拡張フォルダ (data/) の外なのでバージョンアップで消えない。
// - ファイル名に拡張機能自体のバージョンを付ける
//   (dictionary-backup-<version>.json)。バージョンは packageJSON から取得。
// - 保存タイミングは辞書の編集・インポート保存時だけ (呼び出し側が決める)。
//   起動時の保存はしない (同梱辞書を旧仕様へ巻き戻すだけになるため)。
// - バックアップ対象は data/ 配下全体を1ファイルにまとめる。編集された
//   フォルダだけに絞ると追跡漏れが起きるため。辞書ファイル名はコードに
//   列挙せず data/ を走査する。内容は base64 で保持し、バイト単位で
//   書き戻せるようにする (文字コード変換を挟まない)。
// - 起動時、現在バージョンと異なるバージョン名のバックアップがあれば
//   上書きするか聞き、その後そのバックアップを削除するか聞く。
//   現在バージョンのバックアップでは聞かない。
//
// 保存処理は本体側に一元化する。マクロ側の辞書編集も本体公開API
// (saveDictionaryBackup) 経由でここを呼ぶ (保存領域が拡張ごとに
// 分かれるため、マクロ側に別実装は作らない)。

import * as vscode from 'vscode';
import * as fs from 'fs';
import * as path from 'path';
import { randomUUID } from 'crypto';

const BACKUP_FILE_PREFIX = 'dictionary-backup-';
const BACKUP_FILE_SUFFIX = '.json';

interface DictionaryBackupData {
    version: string;
    savedAt?: string;
    directories: string[];
    /** data/ 相対パス ('/' 区切り) -> ファイル内容 (base64) */
    files: { [relativePath: string]: string };
}

interface OldBackup {
    version: string;
    filePath: string;
    mtimeMs: number;
}

// 保存・復旧の同時実行で書き込みが交錯しないよう直列化する。
// 保存は呼び出しごとに必ず実行する (間引きで最新状態を取りこぼさない)。
let operationQueue: Promise<void> = Promise.resolve();

function enqueue<T>(operation: () => Promise<T>): Promise<T> {
    const run = operationQueue.then(operation, operation);
    operationQueue = run.then(() => undefined, () => undefined);
    return run;
}

// Promise.all は最初の失敗で戻るため、開始済みの書込みが直列キューの外に
// 残って次の保存・復旧と交錯する。全件の成功・失敗が確定するまで待ち、
// 失敗は場所と原因を保ったまままとめて返す。成功分の部分適用は変えない。
async function waitForAllWrites(operations: Promise<void>[]): Promise<void> {
    const results = await Promise.allSettled(operations);
    const errors = results.flatMap(result => result.status === 'rejected'
        ? [result.reason instanceof Error ? result.reason : new Error(String(result.reason))]
        : []);
    if (errors.length === 1) {
        throw errors[0];
    }
    if (errors.length > 1) {
        throw new Error(`${errors.length}件失敗: ${errors.map(error => error.message).join(' / ')}`);
    }
}

function getExtensionVersion(context: vscode.ExtensionContext): string {
    const version = context.extension.packageJSON?.version;
    if (typeof version !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9.+-]*$/.test(version)) {
        throw new Error(`バージョン不明 (packageJSON.version: ${String(version)})`);
    }
    return version;
}

function backupFileName(version: string): string {
    return `${BACKUP_FILE_PREFIX}${version}${BACKUP_FILE_SUFFIX}`;
}

function parseBackupVersion(fileName: string): string | null {
    if (!fileName.startsWith(BACKUP_FILE_PREFIX) || !fileName.endsWith(BACKUP_FILE_SUFFIX)) {
        return null;
    }
    const version = fileName.slice(BACKUP_FILE_PREFIX.length, -BACKUP_FILE_SUFFIX.length);
    return version.length > 0 ? version : null;
}

function getDataDir(context: vscode.ExtensionContext): string {
    return path.join(context.extensionUri.fsPath, 'data');
}

// 同じフォルダの一時ファイルへ全内容を書いて同期してから rename で置換する。
// 書込・同期・rename のどれで失敗しても元のファイルへ直接書かず、一時ファイルを
// 消してエラーを返す。Node の rename は Windows でも既存ファイルを置換するが、
// 宛先が開かれている・読み取り専用等では失敗し得る。その場合も直接上書きへ
// 落とさない。これは1ファイル単位の保証で、複数ファイル全体は同時更新にならない。
export async function writeFileAtomic(filePath: string, data: Buffer | string): Promise<void> {
    let tmpPath = '';
    let handle: fs.promises.FileHandle | undefined;
    while (!handle) {
        tmpPath = `${filePath}.tmp-${process.pid}-${randomUUID()}`;
        try {
            // 'wx' で既存の一時ファイルを上書きしない。万一衝突したら別名で再試行。
            handle = await fs.promises.open(tmpPath, 'wx');
        } catch (error: any) {
            if (error?.code !== 'EEXIST') { throw error; }
        }
    }
    try {
        await handle.writeFile(data);
        await handle.sync();
        await handle.close();
        handle = undefined;
        await fs.promises.rename(tmpPath, filePath);
    } catch (error) {
        await handle?.close().catch(() => undefined);
        await fs.promises.unlink(tmpPath).catch(() => undefined);
        throw error;
    }
}

/** data/ 配下を走査し、相対パス ('/' 区切り) の一覧を返す */
async function scanDataDir(dataDir: string): Promise<{ directories: string[]; files: string[] }> {
    const directories: string[] = [];
    const files: string[] = [];
    const visitedDirs = new Set<string>();

    const walk = async (dir: string, relativeDir: string): Promise<void> => {
        const realDir = await fs.promises.realpath(dir);
        if (visitedDirs.has(realDir)) {
            throw new Error(`辞書フォルダに循環するリンクがあります: ${relativeDir || '.'}`);
        }
        visitedDirs.add(realDir);

        const entries = await fs.promises.readdir(dir, { withFileTypes: true });
        entries.sort((a, b) => a.name.localeCompare(b.name));
        for (const entry of entries) {
            if (entry.name.includes('\\')) {
                // '/' 区切りで記録するため、名前に '\' を含むファイルは
                // 復旧先を一意に決められない。黙って落とさず明示エラー。
                throw new Error(`ファイル名に '\\' を含むためバックアップできません: ${entry.name}`);
            }
            const relativePath = relativeDir ? `${relativeDir}/${entry.name}` : entry.name;
            const fullPath = path.join(dir, entry.name);
            const stat = await fs.promises.stat(fullPath);
            if (stat.isDirectory()) {
                directories.push(relativePath);
                await walk(fullPath, relativePath);
            } else if (stat.isFile()) {
                files.push(relativePath);
            } else {
                throw new Error(`通常ファイルでもフォルダでもないためバックアップできません: ${relativePath}`);
            }
        }
    };

    await walk(dataDir, '');
    return { directories, files };
}

/**
 * data/ 配下の辞書全体を、現在バージョン名のバックアップファイルへ
 * 上書き保存し、そのパスを返す。失敗時は例外を投げる (表示は呼び出し側)。
 */
export function saveDictionaryBackup(context: vscode.ExtensionContext): Promise<string> {
    return enqueue(async () => {
        const version = getExtensionVersion(context);
        const dataDir = getDataDir(context);
        if (!fs.existsSync(dataDir) || !fs.statSync(dataDir).isDirectory()) {
            throw new Error(`辞書フォルダが見つかりません: ${dataDir}`);
        }

        const scanned = await scanDataDir(dataDir);
        if (scanned.files.length === 0) {
            throw new Error(`辞書ファイルが無いため保存しません: ${dataDir}`);
        }

        const contents = await Promise.all(scanned.files.map(async relativePath => {
            const content = await fs.promises.readFile(path.join(dataDir, ...relativePath.split('/')));
            return content.toString('base64');
        }));
        const files: { [relativePath: string]: string } = {};
        scanned.files.forEach((relativePath, index) => { files[relativePath] = contents[index]; });

        const backup: DictionaryBackupData = {
            version,
            savedAt: new Date().toISOString(),
            directories: scanned.directories,
            files
        };

        const storageDir = context.globalStorageUri.fsPath;
        await fs.promises.mkdir(storageDir, { recursive: true });
        const backupPath = path.join(storageDir, backupFileName(version));
        await writeFileAtomic(backupPath, JSON.stringify(backup));
        return backupPath;
    });
}

/** 現在バージョンと異なるバージョン名のバックアップを新しい順に返す */
async function findOldBackups(context: vscode.ExtensionContext): Promise<OldBackup[]> {
    const currentVersion = getExtensionVersion(context);
    const storageDir = context.globalStorageUri.fsPath;
    let entries: fs.Dirent[];
    try {
        entries = await fs.promises.readdir(storageDir, { withFileTypes: true });
    } catch (error: any) {
        if (error?.code === 'ENOENT') { return []; }
        throw error;
    }

    const oldBackups: OldBackup[] = [];
    for (const entry of entries) {
        if (!entry.isFile()) { continue; }
        const version = parseBackupVersion(entry.name);
        if (version === null || version === currentVersion) { continue; }
        const filePath = path.join(storageDir, entry.name);
        const stat = await fs.promises.stat(filePath);
        oldBackups.push({ version, filePath, mtimeMs: stat.mtimeMs });
    }
    oldBackups.sort((a, b) => (b.mtimeMs - a.mtimeMs) || a.filePath.localeCompare(b.filePath));
    return oldBackups;
}

/** バックアップ内の相対パスを検証し、data/ 配下の絶対パスへ変換する */
function resolveBackupTarget(dataDir: string, relativePath: string): string {
    const segments = relativePath.split('/');
    const isValid = relativePath.length > 0
        && !path.isAbsolute(relativePath)
        && !path.win32.isAbsolute(relativePath)
        && segments.every(segment => segment.length > 0 && segment !== '.' && segment !== '..' && !segment.includes('\\'));
    if (!isValid) {
        throw new Error(`バックアップ内のパスが不正です: ${relativePath}`);
    }
    const targetPath = path.resolve(dataDir, ...segments);
    const relative = path.relative(path.resolve(dataDir), targetPath);
    if (relative.startsWith('..') || path.isAbsolute(relative)) {
        throw new Error(`バックアップ内のパスが辞書フォルダ配下ではありません: ${relativePath}`);
    }
    return targetPath;
}

/**
 * バックアップを data/ へ書き戻す。バックアップに無い既存ファイルは
 * 削除しない (上書きのみ。新バージョンで増えた辞書を消さないため)。
 * 検証は書き込み前に全件行い、不正なバックアップでは何も書かない。
 */
async function restoreDictionaryBackup(context: vscode.ExtensionContext, backup: OldBackup): Promise<void> {
    const text = await fs.promises.readFile(backup.filePath, 'utf8');
    let parsed: any;
    try {
        parsed = JSON.parse(text);
    } catch (error: any) {
        throw new Error(`バックアップファイルのparseに失敗しました (${backup.filePath}): ${error?.message ?? error}`);
    }
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
        throw new Error(`バックアップファイルの形式が不正です: ${backup.filePath}`);
    }
    if (parsed.version !== backup.version) {
        throw new Error(`バックアップのバージョンがファイル名と一致しません (ファイル名: ${backup.version}, 内容: ${String(parsed.version)})`);
    }
    if (!parsed.files || typeof parsed.files !== 'object' || Array.isArray(parsed.files)) {
        throw new Error(`バックアップファイルに辞書ファイル一覧がありません: ${backup.filePath}`);
    }
    const directoryNames: unknown[] = parsed.directories === undefined ? [] : parsed.directories;
    if (!Array.isArray(directoryNames) || directoryNames.some(name => typeof name !== 'string')) {
        throw new Error(`バックアップファイルのフォルダ一覧が不正です: ${backup.filePath}`);
    }
    const fileNames = Object.keys(parsed.files);
    if (fileNames.length === 0) {
        throw new Error(`バックアップファイルに辞書ファイルが1件もありません: ${backup.filePath}`);
    }

    const dataDir = getDataDir(context);
    const seenTargets = new Set<string>();
    const checkDuplicate = (relativePath: string): void => {
        // 大文字小文字を区別しないファイルシステムでの衝突も検出する
        const key = relativePath.toLowerCase();
        if (seenTargets.has(key)) {
            throw new Error(`バックアップ内のパスが重複しています: ${relativePath}`);
        }
        seenTargets.add(key);
    };

    const directories = (directoryNames as string[]).map(relativePath => {
        checkDuplicate(relativePath);
        return { relativePath, targetPath: resolveBackupTarget(dataDir, relativePath) };
    });
    const files = fileNames.map(relativePath => {
        checkDuplicate(relativePath);
        const encoded = parsed.files[relativePath];
        if (typeof encoded !== 'string') {
            throw new Error(`バックアップ内のファイル内容が不正です: ${relativePath}`);
        }
        const content = Buffer.from(encoded, 'base64');
        if (content.toString('base64') !== encoded) {
            throw new Error(`バックアップ内のファイル内容 (base64) が壊れています: ${relativePath}`);
        }
        return { relativePath, targetPath: resolveBackupTarget(dataDir, relativePath), content };
    });

    await waitForAllWrites(directories.map(async dir => {
        try {
            await fs.promises.mkdir(dir.targetPath, { recursive: true });
        } catch (error: any) {
            throw new Error(`${dir.relativePath} のフォルダ作成に失敗しました: ${error?.message ?? error}`);
        }
    }));
    await waitForAllWrites(files.map(async file => {
        try {
            await fs.promises.mkdir(path.dirname(file.targetPath), { recursive: true });
            await writeFileAtomic(file.targetPath, file.content);
        } catch (error: any) {
            throw new Error(`${file.relativePath} の書き戻しに失敗しました: ${error?.message ?? error}`);
        }
    }));
}

/** 確認ダイアログ表示用にバックアップ作成日時を読む (読めなければ undefined) */
async function readBackupSavedAt(backup: OldBackup): Promise<string | undefined> {
    try {
        const parsed = JSON.parse(await fs.promises.readFile(backup.filePath, 'utf8'));
        if (typeof parsed?.savedAt !== 'string') { return undefined; }
        const date = new Date(parsed.savedAt);
        return Number.isNaN(date.getTime()) ? undefined : date.toLocaleString();
    } catch {
        // 壊れている場合は上書き選択時の復旧で明示エラーにする
        return undefined;
    }
}

/**
 * 起動時の確認: 旧バージョンのバックアップがあれば、上書きするか聞き、
 * その後そのバックアップを削除するか聞く。
 *
 * - 旧バージョンのファイルが無いときは何も聞かない。
 * - 複数ある場合は新しい順に1件ずつ聞く (文面にバージョンを明記)。
 * - ダイアログを閉じた (Esc等) 場合は「今回は決めない」として削除も
 *   聞かず、次回起動時に再度聞く。「上書きしない」を明示した場合も
 *   削除するか聞くが、文面で上書きしなかったことを明記する。
 * - 復旧に失敗した場合はエラーを表示し、バックアップは残す
 *   (削除は聞かない)。以降の旧バックアップの確認も打ち切る。
 */
export async function promptRestoreOldDictionaryBackups(
    context: vscode.ExtensionContext,
    onRestored: () => void | Promise<void>
): Promise<void> {
    const currentVersion = getExtensionVersion(context);
    const oldBackups = await findOldBackups(context);

    for (const backup of oldBackups) {
        const savedAt = await readBackupSavedAt(backup);
        const choice = await vscode.window.showWarningMessage(
            `辞書バックアップ ${backup.version}（現在 ${currentVersion}）で上書きしますか？`,
            {
                modal: true,
                detail: (savedAt ? `バックアップ作成日時: ${savedAt}\n` : '')
                    + 'バックアップに無いファイルは残ります。'
            },
            '上書きする', '上書きしない'
        );
        if (choice === undefined) {
            // 閉じられた場合は保留として次回起動時に再度聞く
            continue;
        }

        let restored = false;
        if (choice === '上書きする') {
            try {
                await enqueue(() => restoreDictionaryBackup(context, backup));
                restored = true;
            } catch (error: any) {
                console.error('[GCode] 辞書バックアップからの復旧に失敗しました:', error);
                await vscode.window.showErrorMessage(
                    `復旧失敗 (${backup.version}): ${error?.message ?? error}（バックアップ保持）`
                );
                return;
            }
            try {
                await onRestored();
            } catch (error: any) {
                console.error('[GCode] 辞書復旧後の画面更新に失敗しました:', error);
                await vscode.window.showErrorMessage(
                    `復旧済み。画面更新失敗: ${error?.message ?? error}`
                );
            }
        }

        const deleteChoice = await vscode.window.showWarningMessage(
            restored
                ? `上書き済み。バックアップ ${backup.version}を削除しますか？`
                : `バックアップ ${backup.version}を削除しますか？`,
            {
                modal: true,
                detail: restored
                    ? '削除後は復旧不可。'
                    : '削除後は復旧不可。残すと次回も確認します。'
            },
            '削除する', '削除しない'
        );
        if (deleteChoice === '削除する') {
            try {
                await fs.promises.unlink(backup.filePath);
            } catch (error: any) {
                console.error('[GCode] 辞書バックアップの削除に失敗しました:', error);
                await vscode.window.showErrorMessage(
                    `バックアップ削除失敗 (${backup.version}): ${error?.message ?? error}（ファイル: ${backup.filePath}）`
                );
            }
        }
    }
}
