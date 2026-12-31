//memoryCache.ts
import * as vscode from 'vscode';
import * as path from 'path';
import * as fs from 'fs';
import { isControllerEnabled, resolveLanguageId } from '../coreModule/environmentResolver';
import { dictionaryJsonEncodings, parseDictionaryJson } from '../parts/dictionaryJson';
import { parseCommentSpecs, extractCommentContent, findCommentRanges, blockPairErrors } from '../parts/commentSpec';
import { operatorSymbolErrors } from '../parts/operatorSpec';
import { collectUsageNotes, collectUserVariableNodes, collectUserVariableDeclarationErrors } from '../parts/userVariables';
import { KeyTrie, buildKeyTrie } from '../parts/keyTrie';
import {
    AxisOrderState, parseAxisOrder, validateAxisOrder, validateVarsNamePatterns, VarsDictionary
} from '../parts/varsDictionary';
import { ValidatedNamePatterns } from '../parts/namePatterns';


// gcode.useMemoryCache が ON のとき、辞書切り替え (clearDictionaryCache) で
// 重いキャッシュを消さず辞書ごとに保持する。無効化は mtime+size 署名で行うため、
// 外部編集・辞書編集保存は次回ロードで反映される。OFF のときは従来通り
// 切り替えのたびに全消しする (メモリ節約の選択肢)。
// 保持数の歯止め: FANUC級辞書は結果+一覧で約18MBあるため、結果は4辞書まで
// (最大でも約72MB)。パース済みJSONは1辞書あたり9ファイル+祖先settings等の
// 宣言読み取り分を見て64件まで。どちらも LRU で古いものから捨てる。
const MAX_CACHED_DICTIONARIES = 4;
const MAX_PARSED_JSON_ENTRIES = 64;

function isMemoryCacheEnabled(): boolean {
    return getExtensionConfig().useMemoryCache;
}

function touchLru<K, V>(map: Map<K, V>, key: K, value: V, maxEntries: number): void {
    map.delete(key);
    map.set(key, value);
    while (map.size > maxEntries) {
        const oldest = map.keys().next().value as K;
        map.delete(oldest);
    }
}

// 辞書解決用パス生成（langIdベース）。旧 dictionaryResolver から移転
// 💡 辞書解決用パス生成（langIdベース）
function buildDictPath(langId: string, baseDir: string, machineDir: string | null): string {
    // 💡 修正箇所1：無意味なディレクトリ名取得を廃止し、常に langId (osp等) をルートとする
    const topFolder = langId;

    if (!machineDir) { return topFolder; }

    const relativePath = path.relative(baseDir, machineDir);
    const segments = relativePath.split(path.sep).filter((segment: string) => segment.length > 0);

    const resolvedPath = [topFolder, ...segments].join('\n');

    // 💡 【追跡用ログ】デバッグコンソールに出力

    return resolvedPath;
}

// パース済みJSONのキャッシュ。mtime+size が一致する間だけ再利用するので、
// 外部で辞書ファイルを編集すれば次回読み込みで反映される。
// FANUC vars.json (12.8MB / 40,210キー) のような巨大辞書を
// loadDictionary のたびに再パースしないための対策。
type JsonProblemKind = 'emptyFile' | 'whitespaceOnly' | 'nonObject';
const parsedJsonCache = new Map<string, { mtimeMs: number, size: number, encodings: string, parsed: any, parseError?: string, problemKind?: JsonProblemKind }>();
// loadDictionary 結果のキャッシュ。候補ファイル群の mtime+size 署名が
// 一致する間だけ再利用する (cmdTrie 構築・キー列生成の繰り返し回避)。
const dictionaryResultCache = new Map<string, { signature: string, result: any }>();
// カーソル行キー照合用 trie のキャッシュ。辞書パスごとに保持し、
// キー集合の署名が同一なら再構築しない。以前は全キーの選択正規表現で、
// 初回コンパイルに 227〜289ms かかっていた (2026-12-12 trie 化)。
const cmdTrieCache = new Map<string, { signature: string, trie: KeyTrie }>();
// アドオンが辞書を指定して照合する分は、エディタ解決分の結果・trie と分ける。
// 同じ辞書でも dbPath の作り方が違い得るため、外部照合でエディタ表示や
// hasActiveDictionary、ロード中判定を書き換えない。
const externalDictionaryResultCache = new Map<string, { signature: string, result: any }>();
const externalCmdTrieCache = new Map<string, { signature: string, trie: KeyTrie }>();
// 機種フォルダ検索のキャッシュ (制御盤+機種名 -> フォルダ)。
// 見つかった結果だけ保持する。「無かった」を保持すると、後から追加した
// フォルダを再起動まで見つけられない。
const folderSearchCache = new Map<string, string>();

let manualSelectedDictPaths: { [uri: string]: string } = {};

// 次の loadDictionary がキャッシュミスで重いロードになるか。
// 初回と clearDictionaryCache の直後が true。ヒント画面の
// 「辞書ロード中…」表示を出すかどうかの判定に使う。
let dictionaryLoadPending = true;
export function isDictionaryLoadPending(): boolean {
    return dictionaryLoadPending;
}

export function getManualDictionaryPath(uri: string): string | undefined {
    return manualSelectedDictPaths[uri];
}

export function setManualDictionaryPath(uri: string, dictPath: string | null) {
    if (dictPath) {
        manualSelectedDictPaths[uri] = dictPath;
    } else {
        delete manualSelectedDictPaths[uri];
    }
    clearDictionaryCache();
}

// 設定で無効化された制御盤の手動割当を外す。辞書パスの先頭が言語ID。
export function removeDisabledManualDictionaryPaths(): number {
    let removed = 0;
    for (const [uri, dictPath] of Object.entries(manualSelectedDictPaths)) {
        const languageId = dictPath.split(/[\\/]/).filter(Boolean)[0];
        if (!languageId || !isControllerEnabled(languageId)) {
            delete manualSelectedDictPaths[uri];
            removed++;
        }
    }
    if (removed > 0) { clearDictionaryCache(); }
    return removed;
}

export function getExtensionConfig() {
    const config = vscode.workspace.getConfiguration('gcode');
    return {
        checkMode: config.get<string>('checkMode', 'Realtime'),
        useMemoryCache: config.get<boolean>('useMemoryCache', true)
    };
}

function findFolderRecursive(currentPath: string, targetFolderName: string): string | null {
    if (!fs.existsSync(currentPath)) { return null; }
    // 各階層で名前順に並べ、深さ優先で辿る。同名機種が複数ある場合は
    // この順序で最初に見つかったフォルダが決定的に選ばれる。
    const items = fs.readdirSync(currentPath).sort();
    for (const item of items) {
        const itemPath = path.join(currentPath, item);
        if (fs.statSync(itemPath).isDirectory()) {
            if (item === targetFolderName) { return itemPath; }
            const foundBelow = findFolderRecursive(itemPath, targetFolderName);
            if (foundBelow) { return foundBelow; }
        }
    }
    return null;
}

// ファイル不存在・空ファイル・parse失敗は別物として区別する
// (2026-12-12 No.007 / No.102)。空{}は「コード無し」という意図的な状態、
// 不在は辞書の欠落、parse失敗は辞書の破損。parse失敗を空辞書として
// 黙って進めないよう parseError に理由を残し、警告ログにも出す
// (キャッシュにより同一ファイル版では1回だけ)。
// exists=false / parseError ありのとき parsed は {} (呼び出し側の従来挙動は維持)。
// problemKind は読めない理由のうち機械判定できるものだけの追加メタデータで、
// exists / parsed / parseError は変えない。読み取り失敗と通常のparse失敗は無し。
function readJsonParsedState(filePath: string, jsonEncodings: string[]): { exists: boolean, parsed: any, parseError?: string, problemKind?: JsonProblemKind } {
    let stat: fs.Stats;
    try {
        stat = fs.statSync(filePath);
    } catch {
        return { exists: false, parsed: {} };
    }
    const encodingsKey = jsonEncodings.join('\0');
    const cached = parsedJsonCache.get(filePath);
    if (cached && cached.mtimeMs === stat.mtimeMs && cached.size === stat.size && cached.encodings === encodingsKey) {
        touchLru(parsedJsonCache, filePath, cached, MAX_PARSED_JSON_ENTRIES);
        return { exists: true, parsed: cached.parsed, parseError: cached.parseError, problemKind: cached.problemKind };
    }
    let parsed: any = {};
    let parseError: string | undefined;
    let problemKind: JsonProblemKind | undefined;
    try {
        // 文字コード判定は保存側と共有 (dictionaryJson)。厳密UTF-8の次に
        // 宣言encoding、不正バイト列は置換文字へ化けさせずparse失敗。
        const buffer = fs.readFileSync(filePath);
        let ok = false;
        try {
            parsed = parseDictionaryJson(buffer, jsonEncodings);
            ok = true;
        } catch (e: any) {
            parseError = `JSON parse失敗: ${e?.message ?? e}`;
            parsed = {};
            // 分類はparse失敗時のみ。BOMのみはUTF-8文字列のtrimで空になる。
            if (buffer.length === 0) { problemKind = 'emptyFile'; }
            else if (buffer.toString('utf8').trim() === '') { problemKind = 'whitespaceOnly'; }
        }
        if (ok && (!parsed || typeof parsed !== 'object' || Array.isArray(parsed))) {
            parseError = 'JSONのトップレベルがオブジェクトではありません';
            problemKind = 'nonObject';
            parsed = {};
        }
    } catch (e: any) {
        parseError = `読み取り失敗: ${e?.message ?? e}`;
        parsed = {};
    }
    if (parseError) {
        console.warn(`[GCode] 辞書ファイルを読めません: ${filePath} (${parseError})`);
    }
    touchLru(parsedJsonCache, filePath,
        { mtimeMs: stat.mtimeMs, size: stat.size, encodings: encodingsKey, parsed, parseError, problemKind },
        MAX_PARSED_JSON_ENTRIES);
    return { exists: true, parsed, parseError, problemKind };
}

function readJsonParsed(filePath: string, jsonEncodings: string[]): any {
    return readJsonParsedState(filePath, jsonEncodings).parsed;
}

interface ResolvedTarget {
    langId: string;
    segments: string[];
    dbPath: string;
    jsonEncodings: string[];
    dataDir: string;
}

// 機種フォルダ検索。制御盤フォルダ配下全体 (世代フォルダ OSP300 / OSP500 を含む)
// を名前順の深さ優先で探す。同名機種が複数ある場合は、名前順で先に
// 見つかったフォルダを決定的に選ぶ (世代を区別したい場合は機種名で区別する)。
function findMachineFolder(baseDir: string, machineModel: string): string | null {
    return findFolderRecursive(baseDir, machineModel);
}

// ドキュメントに適用される辞書フォルダを解決する。
// 優先順位: 手動割当 > 機種名コメント検索 > 制御盤汎用 (segments は [langId] のみ)。
function resolveTarget(document: vscode.TextDocument, context: vscode.ExtensionContext): ResolvedTarget {
    const langId = resolveLanguageId(document);
    const jsonEncodings = dictionaryJsonEncodings(langId);
    const dataDir = path.join(context.extensionPath, 'data');
    const baseDir = path.join(dataDir, langId);

    // 手動割当は実在するフォルダパスのみ有効。旧形式パス等の読み替えはしない
    // (2026-12-12 No.020: data のディレクトリ構造そのものが辞書階層)。
    const manualPath = manualSelectedDictPaths[document.uri.toString()];
    if (manualPath) {
        const fullPath = path.join(dataDir, manualPath);
        if (fs.existsSync(fullPath)) {
            const segments = manualPath.split(/[\\/]/).filter(s => s.length > 0);
            return {
                langId,
                segments,
                dbPath: segments.join('\n'),
                jsonEncodings,
                dataDir
            };
        }
        console.warn(`[NC Dictionary Core] 手動割当の辞書パスが実在しません: ${manualPath}`);
    }

    // 制御盤フォルダ配下で宣言ファイル (settings.json / macro_rules.json) を探す。
    // 機種フォルダが決まる前でも制御盤 (langId) は決まっているため、
    // 配下の宣言は機種名コメント抽出の前に読める。
    // 探索順: default → 制御盤直下 → 配下を浅い順・名前順 (BFS)。
    // ディレクトリ階層の深さ上限は既定10 (settings項目は設けない)。
    // 世代フォルダ構造 (OSP/OSP300/...) では既定世代が先に見つかる。
    const searchDepth = 10;
    const findDeclarationUnderBase = <T>(fileName: string, read: (filePath: string) => T | undefined): T | undefined => {
        let found = read(path.join(baseDir, 'default', fileName))
            ?? read(path.join(baseDir, fileName));
        if (found !== undefined || !fs.existsSync(baseDir)) { return found; }
        try {
            const queue: { dir: string, depth: number }[] = [{ dir: baseDir, depth: 0 }];
            while (queue.length > 0 && found === undefined) {
                const { dir, depth } = queue.shift()!;
                if (depth > 0) {
                    found = read(path.join(dir, fileName));
                    if (found !== undefined) { break; }
                }
                if (depth >= searchDepth) { continue; }
                for (const item of fs.readdirSync(dir).sort()) {
                    const itemPath = path.join(dir, item);
                    try {
                        if (fs.statSync(itemPath).isDirectory()) {
                            queue.push({ dir: itemPath, depth: depth + 1 });
                        }
                    } catch (e) { }
                }
            }
        } catch (e) { }
        return found;
    };

    let targetLine: any = 1;
    const settingLine = findDeclarationUnderBase('settings.json', (filePath) => {
        const s = readJsonParsed(filePath, jsonEncodings);
        return s && s.machineNameTargetLine !== undefined ? s.machineNameTargetLine : undefined;
    });
    if (settingLine !== undefined) { targetLine = settingLine; }

    // 機種名コメントの形式も辞書宣言 (blocks.json のペアの役割) で
    // 決める。宣言が無ければ抽出しない (決め打ちに戻さない)。
    const commentSpecs = findDeclarationUnderBase('blocks.json', (filePath) => {
        const specs = parseCommentSpecs(readJsonParsed(filePath, jsonEncodings));
        return specs.length > 0 ? specs : undefined;
    }) ?? [];

    // 単一行宣言はその行の最初のコメントのみ。範囲宣言では範囲内のコメントを
    // 順に候補にし、実在する機種フォルダが見つかったものを採用する
    // (機種名でないコメントが先に在っても、そこで止まらない)。
    const machineModels: string[] = [];
    const linesToScan = Array.isArray(targetLine) ? targetLine : [targetLine, targetLine];
    const startLine = Math.max(0, linesToScan[0] - 1);
    const endLine = Math.min(document.lineCount, linesToScan[1]);
    for (let i = startLine; i < endLine; i++) {
        const text = document.lineAt(i).text;
        if (!Array.isArray(targetLine)) {
            const content = extractCommentContent(text, commentSpecs);
            if (content) { machineModels.push(content.trim()); }
            break;
        }
        for (const r of findCommentRanges(text, commentSpecs)) {
            const inner = text.substring(r.start + r.spec.start.length,
                r.spec.end === '' ? r.end : r.end - r.spec.end.length).trim();
            if (inner) { machineModels.push(inner); }
        }
    }

    for (const machineModel of machineModels) {
        if (!machineModel || !fs.existsSync(baseDir)) { break; }
        const cacheKey = baseDir + '\0' + machineModel;
        let foundDir = folderSearchCache.get(cacheKey);
        if (foundDir && !fs.existsSync(foundDir)) {
            folderSearchCache.delete(cacheKey);
            foundDir = undefined;
        }
        if (foundDir === undefined) {
            foundDir = findMachineFolder(baseDir, machineModel) ?? undefined;
            if (foundDir) { folderSearchCache.set(cacheKey, foundDir); }
        }
        if (foundDir) {
            const rel = path.relative(dataDir, foundDir);
            const segments = rel.split(path.sep).filter(s => s.length > 0);
            return {
                langId,
                segments,
                dbPath: buildDictPath(langId, baseDir, foundDir),
                jsonEncodings,
                dataDir
            };
        }
    }

    // 制御盤汎用: <langId>/default が独立辞書として実在すればそれを解決先にする。
    // 実在しない制御盤 (OSP: ライン未特定) は [langId] のまま = 辞書空で明示停止。
    // dbPath は従来通り langId のみ (表示・指紋連携の互換)。
    if (fs.existsSync(path.join(baseDir, 'default'))) {
        return { langId, segments: [langId, 'default'], dbPath: langId, jsonEncodings, dataDir };
    }
    return { langId, segments: [langId], dbPath: langId, jsonEncodings, dataDir };
}

// 独立辞書構成 (2026-12-11): 各解決先フォルダが全辞書ファイルを自前で持つ。
// 辞書ファイルは祖先フォールバックも差分マージもしない。読むのは解決先フォルダ1件だけ。
// 例外は settings.json のみ: 無ければ親フォルダを遡り、最初に見つかったものを
// そのまま使う (キー単位のマージはしない)。

// 結果キャッシュの署名: 候補ファイル群の mtime+size。
function dictionarySignature(segments: string[], dataDir: string, jsonEncodings: string[]): string {
    const dictDir = path.join(dataDir, ...segments);
    const fileNames = ['gcode', 'mcode', 'vars', 'funcs', 'mnemonics', 'blocks', 'macro_rules', 'user_variables', 'settings'];
    const signatureParts: string[] = [`encodings:${jsonEncodings.join(',')}`];
    for (const fileName of fileNames) {
        const filePath = path.join(dictDir, `${fileName}.json`);
        try {
            const stat = fs.statSync(filePath);
            signatureParts.push(`${filePath}:${stat.mtimeMs}:${stat.size}`);
        } catch {
            signatureParts.push(`${filePath}:-`);
        }
    }
    // settings.json は遡り対象なので祖先候補も署名に含める
    for (let i = segments.length - 1; i >= 0; i--) {
        const filePath = path.join(dataDir, ...segments.slice(0, i), 'settings.json');
        try {
            const stat = fs.statSync(filePath);
            signatureParts.push(`${filePath}:${stat.mtimeMs}:${stat.size}`);
        } catch {
            signatureParts.push(`${filePath}:-`);
        }
    }
    return signatureParts.join('\n');
}

// ロードせずに、解決先の辞書名と「結果キャッシュに当たるか」だけを見る。
// キャッシュミスなら次の loadDictionary が重くなるので、呼び出し側は
// 先に「辞書ロード中…」を表示して処理を譲ってからロードできる。
export function peekDictionaryTarget(
    document: vscode.TextDocument,
    context: vscode.ExtensionContext
): { name: string, cached: boolean } {
    const target = resolveTarget(document, context);
    const signature = dictionarySignature(target.segments, target.dataDir, target.jsonEncodings);
    const cachedResult = dictionaryResultCache.get(target.segments.join('/'));
    return {
        name: target.segments.join('/'),
        cached: !!cachedResult && cachedResult.signature === signature
    };
}

export function loadDictionary(document: vscode.TextDocument, context: vscode.ExtensionContext): any {
    return loadDictionaryTarget(resolveTarget(document, context), true);
}

/**
 * data ルート相対パスで指定された独立辞書1件だけを読む。
 * 文書・拡張子・手動割当から再解決せず、エディタ用の文脈・ロード中判定・
 * 結果キャッシュにも触れない。指定が data 配下の実在する独立辞書でなければ null。
 */
export function loadDictionaryByRelativePath(
    relativePath: string,
    context: vscode.ExtensionContext
): any | null {
    if (typeof relativePath !== 'string' || path.isAbsolute(relativePath)) { return null; }
    const segments = relativePath.split(/[\\/]/).filter(s => s.length > 0);
    if (segments.length < 2 || segments.some(s => s === '.' || s === '..')) { return null; }
    const dataDir = path.join(context.extensionPath, 'data');
    const dir = path.resolve(dataDir, ...segments);
    const rel = path.relative(path.resolve(dataDir), dir);
    if (rel.startsWith('..') || path.isAbsolute(rel)) { return null; }
    if (!fs.existsSync(dir) || !fs.statSync(dir).isDirectory()) { return null; }
    if (!fs.existsSync(path.join(dir, 'macro_rules.json'))) { return null; }
    const langId = segments[0];
    return loadDictionaryTarget({
        langId,
        segments,
        dbPath: segments.join('\n'),
        jsonEncodings: dictionaryJsonEncodings(langId),
        dataDir
    }, false);
}

function loadDictionaryTarget(target: ResolvedTarget, activeDocument: boolean): any {
    const { segments, dbPath, jsonEncodings, dataDir } = target;
    const resultCache = activeDocument ? dictionaryResultCache : externalDictionaryResultCache;
    const trieCache = activeDocument ? cmdTrieCache : externalCmdTrieCache;
    const dictDir = path.join(dataDir, ...segments);

    const signature = dictionarySignature(segments, dataDir, jsonEncodings);
    const resultCacheKey = segments.join('/');
    const cachedResult = resultCache.get(resultCacheKey);
    if (cachedResult && cachedResult.signature === signature) {
        touchLru(resultCache, resultCacheKey, cachedResult, MAX_CACHED_DICTIONARIES);
        if (activeDocument) {
            dictionaryLoadPending = false;
            const hasActiveDict = cachedResult.result.gcodeKeys.length > 0 || cachedResult.result.mcodeKeys.length > 0;
            vscode.commands.executeCommand('setContext', 'gcode.hasActiveDictionary', hasActiveDict);
        }
        return cachedResult.result;
    }

    // 解決先フォルダのファイルだけを読む (祖先フォールバックなし)。
    // 不在ファイルは欠落として missingFiles に記録する。空{}は正常な空で、
    // 欠落扱いにしない (2026-12-12 No.007)。settings.json は遡り対象なので対象外。
    const missingFiles: string[] = [];
    // parse失敗は欠落とも空{}とも区別して記録する (No.102)。
    const parseErrorFiles: { file: string, error: string }[] = [];
    const configErrors: string[] = [];
    const loadJsonFile = (fileName: string): any => {
        const { exists, parsed, parseError } = readJsonParsedState(path.join(dictDir, `${fileName}.json`), jsonEncodings);
        if (!exists) { missingFiles.push(`${fileName}.json`); }
        if (parseError) { parseErrorFiles.push({ file: `${fileName}.json`, error: parseError }); }
        return Object.keys(parsed).length > 0 ? { ...parsed } : {};
    };

    // settings.json は解決先フォルダに無ければ親を遡り、最初に見つかったものを
    // そのまま既定値の上に重ねる (フォルダ間のキー単位マージはしない)。
    let settings: any = { theme: { backgroundColor: "#333333", textColor: "#ffffff" }, axisRules: {}, syntaxRules: {}, syntaxHighlight: {} };
    const sectionKeys = ['theme', 'axisRules', 'syntaxRules', 'syntaxHighlight'];
    {
        let parsed: any = {};
        for (let i = segments.length; i >= 0; i--) {
            const state = readJsonParsedState(path.join(dataDir, ...segments.slice(0, i), 'settings.json'), jsonEncodings);
            if (state.parseError) {
                // 壊れた settings.json を祖先のもので黙って代替しない。
                parseErrorFiles.push({ file: 'settings.json', error: state.parseError });
                break;
            }
            if (Object.keys(state.parsed).length > 0) { parsed = state.parsed; break; }
        }
        if (Object.keys(parsed).length > 0) {
            const flatSettings: any = {};
            for (const key of Object.keys(parsed)) {
                if (!sectionKeys.includes(key)) { flatSettings[key] = parsed[key]; }
            }
            settings = { ...settings, ...flatSettings };
            for (const section of sectionKeys) {
                if (parsed[section]) { settings[section] = { ...settings[section], ...parsed[section] }; }
            }
        }
    }

    // 大小の区別は辞書の settings 宣言 (caseSensitive) で決める。全制御盤の
    // settings に明示し、宣言が無ければ区別する側に倒す。
    const caseSensitive = settings?.caseSensitive !== false;

    const mergedBlocks = loadJsonFile('blocks').blocks || [];
    // 形が合わず読み手が黙って除いている宣言は、構成エラーとして知らせる
    // (黙って飛ばす扱いを他の宣言と揃える)。
    for (const error of blockPairErrors(mergedBlocks)) {
        configErrors.push(`blocks.json の ${error}`);
    }
    for (const error of operatorSymbolErrors(settings)) {
        configErrors.push(`settings.json の ${error}`);
    }

    const addAliases = (data: any) => {
        const newData = { ...data };
        for (const key of Object.keys(data)) {
            if (key.match(/^[GM]\d+$/)) {
                const letter = key[0];
                const num = parseInt(key.substring(1), 10);
                const norm1 = `${letter}${num}`;
                const norm2 = `${letter}${num.toString().padStart(2, '0')}`;

                if (!newData[norm1]) { newData[norm1] = { ...data[key], isAlias: true, originalCode: key }; }
                if (!newData[norm2]) { newData[norm2] = { ...data[key], isAlias: true, originalCode: key }; }
            }
        }
        return newData;
    };

    const gcodeData = addAliases(loadJsonFile('gcode'));
    const mcodeData = addAliases(loadJsonFile('mcode'));
    const varsRaw = loadJsonFile('vars');
    const funcsData = loadJsonFile('funcs');
    const mnemonicsData = loadJsonFile('mnemonics');

    // vars は旧形式 (平ら) / 二層形式 (entries + patterns) の両対応。
    // {axisName} の軸文字は settings.json axisOrder だけで決まるため、
    // settings 読み込み後に構築する。宣言なしは文字なし、不正宣言は
    // 構成エラーとして表面化して文字なしにする（axisRules順へ戻さない）。
    // 二層形式の検証失敗は parse 失敗と同様に parseErrorFiles へ
    // vars.json として記録し、vars は空扱いにする
    // (黙って空にしない。欠落・parse失敗の記録は loadJsonFile 側で済んでいる)。
    let axisLetters: string[] = [];
    try {
        axisLetters = parseAxisOrder(settings);
    } catch (e: any) {
        configErrors.push(`settings.json の ${e?.message ?? e}`);
    }
    let varsDictionary: VarsDictionary;
    let varsLoadFailed = false;
    try {
        varsDictionary = new VarsDictionary(varsRaw, axisLetters);
    } catch (e: any) {
        varsLoadFailed = true;
        const error = `vars二層形式の検証失敗: ${e?.message ?? e}`;
        parseErrorFiles.push({ file: 'vars.json', error });
        console.warn(`[GCode] vars.json の二層形式が不正です (${segments.join('/')}): ${error}`);
        varsDictionary = new VarsDictionary({}, axisLetters);
    }
    varsDictionary.namePatterns.caseInsensitive = !caseSensitive;
    if (varsDictionary.namePatternsError) {
        // 名前形式の宣言不正は構成エラーとして表面化する (vars 本体は使う)。
        configErrors.push(varsDictionary.namePatternsError);
    }
    // 個別項目の不正はその項目だけ止めて構成エラーで表面化する
    // (正常な項目と帯は使う。帯上書きの不正は帯生成へ戻さない)。
    for (const error of varsDictionary.entryErrors) {
        configErrors.push(`vars.json の ${error}（この項目だけ停止）`);
    }

    // macro_rules / user_variables も解決先フォルダのフル定義をそのまま返す
    // (独立辞書構成。差分合成はしない)。
    const macroRules: any = loadJsonFile('macro_rules');
    const userVariablesRaw = loadJsonFile('user_variables');
    const userVariables = Object.keys(userVariablesRaw).length > 0 ? userVariablesRaw : null;
    if (userVariables) {
        for (const error of collectUserVariableDeclarationErrors(userVariables)) {
            configErrors.push(`user_variables.json の ${error}`);
        }
    }

    // 同名キーは辞書タイプ優先順 (dictTypes.ts) の先勝ち:
    // gcode > mcode > vars > funcs > mnemonics。
    // vars の pattern 帯は全展開しない。実体化するのは entries 分だけ
    // (テンプレートエントリは生成済みの形。旧形式では全エントリ) で、
    // 帯のキーは dict[key] の直接参照時に VarsDictionary が遅延生成する。
    // Object.entries(dict) 等の列挙は実体化エントリ分だけになる。
    // 列挙側は空白入り名の対応表などで、#番号の帯キーは対象にならない。
    // 帯の記入例・書式等は、ヒントと行検査の直接参照で生成分が読める。
    // 帯を実体化すると二層化で消したはずの数万件生成が戻ってしまう。
    const varsMaterialized: Record<string, any> = {};
    if (!varsLoadFailed) {
        // 予約キー namePatterns を登録名として実体化しない。
        for (const key of varsDictionary.entryKeys()) {
            varsMaterialized[key] = varsDictionary.get(key);
        }
    }
    const highPriorityData: Record<string, any> = { ...mcodeData, ...gcodeData };
    const materializedDict: Record<string, any> = {
        ...mnemonicsData, ...funcsData, ...varsMaterialized, ...highPriorityData
    };
    const blocksData = [...mergedBlocks];
    const mergedDict = new Proxy(materializedDict, {
        get(target, prop, receiver) {
            if (typeof prop !== 'string') { return Reflect.get(target, prop, receiver); }
            // blocks は列挙には出さず直接参照でだけ返す (user_variables と
            // 同じ予約名の扱い)。
            if (prop === 'blocks') { return blocksData; }
            // user_variables は列挙には出さず直接参照でだけ生データを返す
            // (blocks と同じ予約名の扱い)。{USER} 指定の判定が使う。
            if (prop === 'user_variables') { return userVariables; }
            // namePatterns は vars の予約名。列挙には出さず直接参照でだけ
            // VarsDictionary の照合用集合を返す (blocks / user_variables と
            // 同じ予約名の扱い)。行検査が名前形式を読むための経路。
            if (prop === 'namePatterns') { return varsDictionary.namePatterns; }
            if (Object.prototype.hasOwnProperty.call(highPriorityData, prop)) {
                return highPriorityData[prop];
            }
            // vars (entries 優先、無ければ pattern 遅延生成) は
            // funcs / mnemonics より優先する。
            if (varsDictionary.has(prop)) { return varsDictionary.get(prop); }
            return Reflect.get(target, prop, receiver);
        },
        has(target, prop) {
            if (typeof prop === 'string' && varsDictionary.has(prop)) { return true; }
            return Reflect.has(target, prop);
        },
        // 列挙は実体化エントリ分だけ (理由は上のコメント)。
        ownKeys(target) {
            return Reflect.ownKeys(target);
        },
        getOwnPropertyDescriptor(target, prop) {
            const descriptor = Reflect.getOwnPropertyDescriptor(target, prop);
            if (descriptor) { return descriptor; }
            if (typeof prop === 'string' && varsDictionary.has(prop)) {
                // pattern 帯のキー: 存在は示すが列挙には出さない。
                return {
                    value: varsDictionary.get(prop),
                    writable: true, enumerable: false, configurable: true
                };
            }
            return undefined;
        }
    });

    if (activeDocument) {
        const hasActiveDict = Object.keys(gcodeData).length > 0 || Object.keys(mcodeData).length > 0;
        vscode.commands.executeCommand('setContext', 'gcode.hasActiveDictionary', hasActiveDict);
    }

    const gcodeKeys = Object.keys(gcodeData);
    const mcodeKeys = Object.keys(mcodeData);
    const varsKeys = varsDictionary.keys();
    const funcsKeys = Object.keys(funcsData);
    const mnemonicsKeys = Object.keys(mnemonicsData);
    // user_variables は帯域・パターン定義が主で、個別キーとして抽出できるのは
    // name/token の完全一致エントリのみ。範囲・パターンはキーにしない。
    const userVariablesKeys: string[] = [];
    if (userVariables) {
        for (const node of collectUserVariableNodes(userVariables)) {
            if (node.exactName) { userVariablesKeys.push(node.exactName); }
        }
        // 使い方メモのコードも user_variables 所属として扱う (説明専用)
        for (const note of collectUsageNotes(userVariables)) { userVariablesKeys.push(note.code); }
    }

    const allKeys = [...gcodeKeys, ...mcodeKeys, ...varsKeys, ...funcsKeys, ...mnemonicsKeys]
        .filter(k => k && k !== 'blocks');

    // 辞書キーが無ければ何にも一致しない。コードの文字 (G/M/V) で
    // 判断するフォールバックは置かない (2026-12-12 No.007)。
    // 空辞書は空のまま、欠落は missingFiles で表面化させる。
    // 照合は trie 走査 (keyTrie.ts)。長さ降順の選択正規表現と等価で、
    // 最も早い開始位置の最長一致を順に返す。
    let cmdTrie: KeyTrie = { root: { children: new Map(), terminal: false }, maxKeyLength: 0, caseSensitive };
    if (allKeys.length > 0) {
        const trieSignature = (caseSensitive ? 'S\0' : 'I\0') + allKeys.join('\0');
        const cachedTrie = trieCache.get(resultCacheKey);
        if (cachedTrie && cachedTrie.signature === trieSignature) {
            cmdTrie = cachedTrie.trie;
            touchLru(trieCache, resultCacheKey, cachedTrie, MAX_CACHED_DICTIONARIES);
        } else {
            cmdTrie = buildKeyTrie(allKeys, caseSensitive);
            touchLru(trieCache, resultCacheKey,
                { signature: trieSignature, trie: cmdTrie }, MAX_CACHED_DICTIONARIES);
        }
    }

    if (missingFiles.length > 0) {
        console.warn(`[GCode] 辞書ファイルが欠落しています (${segments.join('/')}): ${missingFiles.join(', ')}`);
    }
    if (parseErrorFiles.length > 0) {
        console.warn(`[GCode] 辞書ファイルのparseに失敗しています (${segments.join('/')}): ${parseErrorFiles.map(p => `${p.file} (${p.error})`).join(', ')}`);
    }
    const result = {
        dict: mergedDict,
        // タブ別一覧用。統合 dict はカーソルヒントの優先順位そのものなので、
        // 同名キーの低優先側はここにある各ファイル実体からしか読めない。
        // vars は varsDictionary、user_variables は userVariables が実体。
        dictFiles: { gcode: gcodeData, mcode: mcodeData, funcs: funcsData, mnemonics: mnemonicsData },
        dbPath, settings, cmdTrie, gcodeKeys, mcodeKeys, varsKeys, funcsKeys, mnemonicsKeys, userVariablesKeys, macroRules, userVariables, missingFiles, parseErrorFiles, configErrors, varsDictionary
    };
    touchLru(resultCache, resultCacheKey, { signature, result }, MAX_CACHED_DICTIONARIES);
    if (activeDocument) { dictionaryLoadPending = false; }
    return result;
}

export function clearDictionaryCache() {
    // フォルダ検索は署名で変化を判定できないため、設定ONでも明示的な
    // 無効化では消す。重い辞書キャッシュは設定ONでは保持し、辞書ファイルが
    // 変わっていれば署名不一致で次回ロード時に再構築される。
    // ロード中表示の要否は peekDictionaryTarget の署名判定が決める。
    folderSearchCache.clear();
    if (isMemoryCacheEnabled()) { return; }
    parsedJsonCache.clear();
    dictionaryResultCache.clear();
    cmdTrieCache.clear();
    externalDictionaryResultCache.clear();
    externalCmdTrieCache.clear();
    dictionaryLoadPending = true;
}

// ==========================================================================
// getDictionaryHierarchy（マクロエンジン連携用に追加した公開APIの実体）
// 独立辞書構成 (2026-12-11) のため、返すのは解決先フォルダ1件だけ。
// API名と戻り値の形 (配列) は互換のため維持するが、階層・差分合成は無い。
// 戻り値: [{ path: "OSP/OSP300/MACHINING/MU-6300V-L" のような data ルートからの
//            相対パス('/'区切り), macroRules: object|null, userVariables: object|null }]
// ==========================================================================
// ==========================================================================
// getDictionaryLocation（マクロ辞書編集アドオン連携用の最小API）
// 解決先の独立辞書フォルダ1件について、dataルート相対パスとdataルート
// 絶対パスだけを返す。編集・検証・保存のロジックはアドオン側に置く。
// 独立辞書として成立しない解決先 (制御盤汎用の空解決、macro_rules.json の
// 無い中間フォルダ等) では null を返し、編集対象にさせない。
// ==========================================================================
export function getDictionaryLocation(
    document: vscode.TextDocument,
    context: vscode.ExtensionContext
): { relativePath: string; dataRoot: string } | null {
    const target = resolveTarget(document, context);
    const { segments, dataDir } = target;
    if (segments.length < 2 || segments.includes('..')) { return null; }
    const dir = path.resolve(dataDir, ...segments);
    const rel = path.relative(path.resolve(dataDir), dir);
    if (rel.startsWith('..') || path.isAbsolute(rel)) { return null; }
    if (!fs.existsSync(dir) || !fs.statSync(dir).isDirectory()) { return null; }
    if (!fs.existsSync(path.join(dir, 'macro_rules.json'))) { return null; }
    return { relativePath: segments.join('/'), dataRoot: dataDir };
}

export function getDictionaryHierarchy(document: vscode.TextDocument, context: vscode.ExtensionContext): any[] {
    const target = resolveTarget(document, context);
    if (!target.langId && target.segments.length === 0) { return []; }
    const { segments, jsonEncodings, dataDir } = target;
    const dir = path.join(dataDir, ...segments);
    if (!fs.existsSync(dir) || !fs.statSync(dir).isDirectory()) { return []; }

    const readJsonOrNull = (filePath: string): any => {
        const parsed = readJsonParsed(filePath, jsonEncodings);
        return Object.keys(parsed).length > 0 ? parsed : null;
    };

    return [{
        path: segments.join('/'),
        macroRules: readJsonOrNull(path.join(dir, 'macro_rules.json')),
        userVariables: readJsonOrNull(path.join(dir, 'user_variables.json'))
    }];
}

// ==========================================================================
// getDictionaryFiles（アドオン連携用）
// data ルート相対パスで指定されたフォルダの辞書ファイルの状態を、
// パース済みJSONキャッシュ経由でそのまま返す。辞書としての成立判定は
// しない (macro_rules.json の存在は不要)。合成・別名追加もしない。
// settings.json は遡り先を決めず、辞書
// フォルダから data ルートまでの全段を順に返す (選ぶのは呼び出し側)。
// data はキャッシュの実体なので、呼び出し側は書き換えてはならない。
// 同じ呼び出し・同じファイル状態から、validatedVars.namePatterns
// (名前形式の宣言1件単位の検証結果と個別登録の重なり) と、settings
// 候補ごとの axisOrder 検証結果も返す。別APIにしないのは、ファイル
// 変更の合間に生vars・settings・検証済み宣言がずれないため。契約側は
// キャッシュから切り離したコピーで、access の意味判定・必須化はしない。
// 契約版は持たない (現行の本体とアドオンの組合せだけ)。
// ==========================================================================
export type DictionaryFileState =
    | { state: 'missing' }
    | { state: JsonProblemKind | 'error', error: string }
    | { state: 'ok', data: Record<string, any> };

export function getDictionaryFiles(
    relativePath: string,
    context: vscode.ExtensionContext
): {
    path: string;
    files: {
        macroRules: DictionaryFileState;
        userVariables: DictionaryFileState;
        gcode: DictionaryFileState;
        mcode: DictionaryFileState;
        funcs: DictionaryFileState;
        mnemonics: DictionaryFileState;
        vars: DictionaryFileState;
        blocks: DictionaryFileState;
    };
    validatedVars: { namePatterns: ValidatedNamePatterns };
    settings: { folder: string, file: DictionaryFileState, axisOrder: AxisOrderState }[];
} | null {
    if (typeof relativePath !== 'string'
        || path.isAbsolute(relativePath) || path.win32.isAbsolute(relativePath)) { return null; }
    const segments = relativePath.split(/[\\/]/).filter(s => s.length > 0);
    if (segments.length < 2 || segments.some(s => s === '.' || s === '..')) { return null; }
    const dataDir = path.join(context.extensionPath, 'data');
    const dir = path.resolve(dataDir, ...segments);
    const rel = path.relative(path.resolve(dataDir), dir);
    if (rel === '..' || rel.startsWith('..' + path.sep) || path.isAbsolute(rel)) { return null; }
    try {
        if (!fs.statSync(dir).isDirectory()) { return null; }
    } catch {
        return null;
    }
    const jsonEncodings = dictionaryJsonEncodings(segments[0]);
    const fileState = (filePath: string): DictionaryFileState => {
        const { exists, parsed, parseError, problemKind } = readJsonParsedState(filePath, jsonEncodings);
        if (!exists) { return { state: 'missing' }; }
        if (parseError) { return { state: problemKind ?? 'error', error: parseError }; }
        return { state: 'ok', data: parsed };
    };
    const fileNames = {
        macroRules: 'macro_rules',
        userVariables: 'user_variables',
        gcode: 'gcode',
        mcode: 'mcode',
        funcs: 'funcs',
        mnemonics: 'mnemonics',
        vars: 'vars',
        blocks: 'blocks'
    } as const;
    const files = {} as Record<keyof typeof fileNames, DictionaryFileState>;
    for (const key of Object.keys(fileNames) as (keyof typeof fileNames)[]) {
        files[key] = fileState(path.join(dir, `${fileNames[key]}.json`));
    }
    // vars が不在・読めない場合は、正常宣言が一部あるように見せず容器不正。
    // 宣言なし (absent) は、読めた vars に namePatterns が無い場合だけ。
    const namePatterns: ValidatedNamePatterns = files.vars.state === 'ok'
        ? validateVarsNamePatterns(files.vars.data)
        : {
            state: 'invalidContainer',
            errors: [{
                code: 'invalidContainer',
                message: files.vars.state === 'missing'
                    ? 'vars.json がありません'
                    : `vars.json を読めません: ${files.vars.error}`,
            }],
        };
    const settings: { folder: string, file: DictionaryFileState, axisOrder: AxisOrderState }[] = [];
    for (let i = segments.length; i >= 0; i--) {
        const folder = segments.slice(0, i);
        const file = fileState(path.join(dataDir, ...folder, 'settings.json'));
        // 遡り先は決めないので候補ごとに検証する。不在は宣言なし、
        // 読めないファイルは宣言なしに化けさせず error。
        const axisOrder: AxisOrderState = file.state === 'ok'
            ? validateAxisOrder(file.data)
            : file.state === 'missing'
                ? { state: 'absent' }
                : { state: 'error', message: `settings.json を読めません: ${file.error}` };
        settings.push({ folder: folder.join('/'), file, axisOrder });
    }
    return {
        path: segments.join('/'), files,
        validatedVars: { namePatterns }, settings
    };
}
