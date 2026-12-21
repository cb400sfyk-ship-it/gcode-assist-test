import * as vscode from 'vscode';
import { Worker } from 'worker_threads';
import * as path from 'path';
import * as fs from 'fs';
import { FingerprintProvider } from './sidebar/FingerprintProvider';
import { DataManagementProvider, KnownLanguageItem } from './sidebar/DataManagementProvider';

// ==========================================
// インターフェース定義
// ==========================================

/**
 * 刷新されたプロファイル構造。
 * 単純な string[] から、統計確率モデルを持つオブジェクトへ移行。
 */
export interface StateProfile {
    totalDocuments: number;                   // この州（言語）で学習した総ドキュメント数
    fingerprints: { [fp: string]: number };   // 指紋ごとの出現ドキュメント数（頻度）
    transitions: { [sequence: string]: number }; // 指紋の連続パターン（A → B）の出現数
}

// 汎用として扱われる（未判定とみなす）言語IDのリスト
const UNRESOLVED_LANGUAGES = ['gcode', 'plaintext'];

let fingerprintProvider: FingerprintProvider;
let dataManagementProvider: DataManagementProvider;

// ファイルが「どの言語として学習されたか」の履歴キャッシュ (忘却ロジック用)
const fileLangCache = new Map<string, string>();

// 🔧 BUG-1修正: 学習済みファイルURIのセット（メモリ内のみ、VS Code再起動時にクリアされる）
// 同じファイルを何度開いても totalDocuments が重複インクリメントされるのを防ぐ
interface LearnedRecord { langId: string; fingerprints: string[]; transitions: { [sequence: string]: number }; profileKeys: string[]; resolvedPath?: string; }
/** このセッションで学習したファイルの記録（URI → 学習した言語と指紋）。忘却時の正確な減算と、言語訂正の検出に使う */
const learnedRecords = new Map<string, LearnedRecord>();

/** 推論を提案する絶対スコアの下限（コサイン類似度ベースの総合スコア 0〜1） */
const ACCEPTANCE_THRESHOLD = 0.3;
/** 提案に必要な1位と2位のスコア差（僅差のときは提案しない） */
const SCORE_MARGIN = 0.1;

// 🔧 BUG-6修正: アイドル時メンテナンス用デバウンスタイマー（setInterval廃止）
let maintenanceDebounceTimer: NodeJS.Timeout | undefined;

// 辞書ゲート判定のキャッシュ（言語ID単位。設計書 fingerprint-scope-design.md 3.4）
const dictionaryGateCache = new Map<string, boolean>();

// 本体未検出のログはセッション中1回だけ出す（設計書 3.6）
let coreApiMissingLogged = false;

// ==========================================
// ユーティリティ関数
// ==========================================

/**
 * 旧形式 (string[]) のプロファイルを新形式 (StateProfile) へ自動マイグレーションする。
 * 過去データは出現回数が記録されていないため、すべて count: 1 として引き継ぐ。
 */
function migrateProfile(data: unknown): StateProfile {
    if (Array.isArray(data)) {
        // 旧 string[] 形式 → 新 StateProfile へ変換
        const profile: StateProfile = {
            totalDocuments: 1, // 過去のドキュメント数は不明なため最低値
            fingerprints: {},
            transitions: {}
        };
        for (const fp of data as string[]) {
            profile.fingerprints[fp] = 1;
        }
        return profile;
    }
    // すでに新形式
    return data as StateProfile;
}

/**
 * globalState からプロファイルを取得し、必要なら自動マイグレーションして返す。
 */
function getProfile(context: vscode.ExtensionContext, langId: string): StateProfile {
    const key = `profile_${langId}`;
    const raw = context.globalState.get<unknown>(key);
    if (!raw) {
        return { totalDocuments: 0, fingerprints: {}, transitions: {} };
    }
    return migrateProfile(raw);
}

/**
 * プロファイルを globalState に保存する。
 */
async function saveProfile(context: vscode.ExtensionContext, langId: string, profile: StateProfile): Promise<void> {
    await context.globalState.update(`profile_${langId}`, profile);
}

/**
 * フォルダパス単位のプロファイル（階層判別用）を取得する。
 */
function getPathProfile(context: vscode.ExtensionContext, folderPath: string): StateProfile {
    const raw = context.globalState.get<unknown>(`path_profile_${folderPath}`);
    if (!raw) {
        return { totalDocuments: 0, fingerprints: {}, transitions: {} };
    }
    return migrateProfile(raw);
}

async function savePathProfile(context: vscode.ExtensionContext, folderPath: string, profile: StateProfile): Promise<void> {
    await context.globalState.update(`path_profile_${folderPath}`, profile);
}

/** 判別候補となるフォルダパス（深さ2以上で、実際に解決先になった祖先フォルダ） */
function getKnownFolderPaths(context: vscode.ExtensionContext): string[] {
    return context.globalState.get<string[]>('known_folder_paths') || [];
}

/** 実際に辞書として指してよいフォルダ（解決先になったことのあるフォルダ） */
function getKnownTargetFolders(context: vscode.ExtensionContext): string[] {
    return context.globalState.get<string[]>('known_target_folders') || [];
}

async function registerFolderPaths(context: vscode.ExtensionContext, paths: string[], targetPath?: string): Promise<void> {
    const known = getKnownFolderPaths(context);
    let changed = false;
    for (const p of paths) {
        if (!known.includes(p)) { known.push(p); changed = true; }
    }
    if (changed) { await context.globalState.update('known_folder_paths', known); }
    if (targetPath) {
        const targets = getKnownTargetFolders(context);
        if (!targets.includes(targetPath)) {
            targets.push(targetPath);
            await context.globalState.update('known_target_folders', targets);
        }
    }
}

/** globalState のキー列挙（使えない環境では空配列） */
function globalStateKeys(context: vscode.ExtensionContext): string[] {
    return typeof (context.globalState as any).keys === 'function'
        ? (context.globalState as any).keys() as string[] : [];
}

/**
 * 学習データ全体のリセット。制御盤プロファイル・フォルダ階層プロファイル・
 * 候補リスト・global_blacklist をすべて消し、使いながら育て直す状態に戻す。
 */
async function resetAllLearningData(context: vscode.ExtensionContext): Promise<void> {
    const knownLanguages = context.globalState.get<string[]>('known_languages') || [];
    for (const langId of knownLanguages) {
        await context.globalState.update(`profile_${langId}`, undefined);
    }
    const folderPaths = new Set<string>([
        ...getKnownFolderPaths(context), ...getKnownTargetFolders(context)
    ]);
    for (const key of globalStateKeys(context)) {
        if (key.startsWith('profile_') || key.startsWith('path_profile_')) {
            await context.globalState.update(key, undefined);
        }
    }
    for (const folderPath of folderPaths) {
        await context.globalState.update(`path_profile_${folderPath}`, undefined);
    }
    await context.globalState.update('known_languages', undefined);
    await context.globalState.update('known_folder_paths', undefined);
    await context.globalState.update('known_target_folders', undefined);
    await context.globalState.update('global_blacklist', undefined);
    learnedRecords.clear();
    fileLangCache.clear();
    dictionaryGateCache.clear();
}

/**
 * 抽出方式変更に伴う初回リセット。
 * No.123（固定ブラックリスト廃止）と No.124〜128（固定特徴抽出表の削除・
 * 汎用トークン抽出化）で指紋の形そのものが変わったため、旧プロファイルと
 * 混ざらないよう指紋記録とブラックリストを一度だけ全てリセットして育て直す。
 */
async function resetLearningDataOnceForExtractionChange(context: vscode.ExtensionContext): Promise<void> {
    if (context.globalState.get<boolean>('genericExtractionResetV1')) { return; }
    await resetAllLearningData(context);
    await context.globalState.update('genericExtractionResetV1', true);
    console.log('[Fingerprint Engine] 抽出方式の変更に伴い、指紋記録とブラックリストをリセットしました。使いながら育て直します。');
    if (dataManagementProvider) { dataManagementProvider.refresh(); }
}

/**
 * 本体の正式APIから、解決先の data/ 相対パスを取る。
 * getDictionaryHierarchy は中間フォルダや制御盤だけの解決でも segments 由来の
 * パスを返す。未解決の空文字は解決先なし。APIが無い旧本体では例外にし、
 * 表示用文字列からは復元しない。
 */
function resolvedDictionaryPath(coreApi: any, document: vscode.TextDocument): string | undefined {
    if (typeof coreApi?.getDictionaryHierarchy !== 'function') {
        throw new Error('本体の公開API (getDictionaryHierarchy) が見つかりません。');
    }
    const hierarchy = coreApi.getDictionaryHierarchy(document);
    if (!Array.isArray(hierarchy)) { return undefined; }
    const resolvedPath = hierarchy[0]?.path;
    if (typeof resolvedPath !== 'string'
        || !resolvedPath.split('/').some((segment: string) => segment.length > 0)) {
        return undefined;
    }
    return resolvedPath;
}

/**
 * 解決先フォルダの全祖先（自身を含む）を返す。default は identity ではないので、
 * default セグメントに当たった時点で打ち切る（'OSP/OSP300/MULTI LATHE/default' -> ['OSP', 'OSP/OSP300', 'OSP/OSP300/MULTI LATHE']）。
 */
function ancestorPaths(resolvedPath: string): string[] {
    const segments = resolvedPath.split('/');
    const result: string[] = [];
    for (let i = 1; i <= segments.length; i++) {
        if (segments[i - 1] === 'default') { break; }
        result.push(segments.slice(0, i).join('/'));
    }
    return result;
}

function parentPathOf(folderPath: string): string {
    const idx = folderPath.lastIndexOf('/');
    return idx < 0 ? '' : folderPath.slice(0, idx);
}

/** プロファイルにドキュメント1件分の指紋・遷移を数える */
function countIntoProfile(profile: StateProfile, fingerprints: string[], transitions: { [sequence: string]: number }): void {
    profile.totalDocuments++;
    for (const fp of fingerprints) {
        profile.fingerprints[fp] = (profile.fingerprints[fp] || 0) + 1;
    }
    for (const [key, count] of Object.entries(transitions)) {
        profile.transitions[key] = (profile.transitions[key] || 0) + count;
    }
}

/**
 * 階層の深さごとの判定閾値・マージン。package.json 設定 scoreThresholds で
 * 深さごとに上書きでき、未設定の深さはデフォルト（0.3 / 0.1）を使う。
 */
function getLevelThresholds(depth: number): { threshold: number; margin: number } {
    const config = vscode.workspace.getConfiguration('gcode-fingerprint-engine');
    const all = config.get<{ [depth: string]: { threshold?: number; margin?: number } }>('scoreThresholds', {});
    const entry = all[String(depth)] || {};
    return {
        threshold: typeof entry.threshold === 'number' ? entry.threshold : ACCEPTANCE_THRESHOLD,
        margin: typeof entry.margin === 'number' ? entry.margin : SCORE_MARGIN
    };
}

/**
 * 本体（gcode-debug）の公開APIを取得する。
 * 未インストール・無効の場合は undefined を返す。
 */
async function getCoreApi(): Promise<any | undefined> {
    const coreExtension = vscode.extensions.getExtension('ykid.gcode-debug');
    if (!coreExtension) { return undefined; }
    try {
        if (!coreExtension.isActive) {
            await coreExtension.activate();
        }
        return coreExtension.exports;
    } catch (err) {
        console.error('[Fingerprint Engine] 本体APIの取得に失敗しました:', err);
        return undefined;
    }
}

/**
 * その文書に対して本体が辞書を実際に読み込んだかを判定する（設計書 3.1）。
 * 判定基準は本体内部の hasActiveDict と同一（G辞書かM辞書が空でない）。
 * 結果は言語ID単位でキャッシュする（設計書 3.4）。
 */
function isDictionaryLoaded(coreApi: any, document: vscode.TextDocument): boolean {
    const langId = document.languageId;
    const cached = dictionaryGateCache.get(langId);
    if (cached !== undefined) { return cached; }

    let loaded = false;
    try {
        const env = coreApi.getEnvironmentData(document);
        loaded = !!env && (((env.gcodeKeys || []).length > 0) || ((env.mcodeKeys || []).length > 0));
    } catch (err) {
        console.error('[Fingerprint Engine] 辞書読み込み判定に失敗しました:', err);
        loaded = false;
    }
    dictionaryGateCache.set(langId, loaded);
    return loaded;
}

/**
 * 旧プロファイル掃除（設計書 3.3 / 案B）。
 * 本体の package.json に登録されていない言語のプロファイルを、初回起動時に一度だけ削除する。
 * 本体が見つからない間は保留し、フラグを立てない（本体が居る最初の起動で実行される）。
 */
async function cleanupStaleProfiles(context: vscode.ExtensionContext): Promise<void> {
    if (context.globalState.get<boolean>('scopeCleanupV1')) { return; }

    const coreExtension = vscode.extensions.getExtension('ykid.gcode-debug');
    if (!coreExtension) { return; }

    const languages = coreExtension.packageJSON?.contributes?.languages;
    if (!Array.isArray(languages)) { return; }
    const registered = new Set<string>(
        languages.map((l: any) => l?.id).filter((id: any) => typeof id === 'string')
    );
    if (registered.size === 0) { return; }

    const knownLanguages = context.globalState.get<string[]>('known_languages') || [];
    const kept: string[] = [];
    const removed: string[] = [];
    for (const langId of knownLanguages) {
        if (registered.has(langId)) {
            kept.push(langId);
        } else {
            await context.globalState.update(`profile_${langId}`, undefined);
            dictionaryGateCache.delete(langId);
            removed.push(langId);
        }
    }
    if (removed.length > 0) {
        await context.globalState.update('known_languages', kept);
        console.log(`[Fingerprint Engine] 旧プロファイル掃除: 本体登録言語でないプロファイルを削除しました: ${removed.join(', ')}`);
        if (dataManagementProvider) { dataManagementProvider.refresh(); }
    }
    await context.globalState.update('scopeCleanupV1', true);
}

/**
 * 全プロファイルの指紋に対する IDF (Inverse Document Frequency) を計算する。
 * IDF(fp) = log(totalProfiles / (1 + 出現するプロファイル数))
 */
function computeIdf(profiles: Map<string, StateProfile>): Map<string, number> {
    const totalProfiles = profiles.size;
    const documentFrequency = new Map<string, number>(); // fp -> 何個のプロファイルに出現するか

    for (const [, profile] of profiles) {
        for (const fp of Object.keys(profile.fingerprints)) {
            documentFrequency.set(fp, (documentFrequency.get(fp) || 0) + 1);
        }
    }

    const idfMap = new Map<string, number>();
    for (const [fp, df] of documentFrequency) {
        idfMap.set(fp, Math.log((totalProfiles + 1) / (1 + df)));
    }
    return idfMap;
}

/**
 * コサイン類似度（TF-IDF重み） + 遷移一致率を組み合わせたスコアリング。
 * @param documentFingerprints 現在のドキュメントから抽出された指紋リスト
 * @param documentTransitions 現在のドキュメントから抽出された遷移パターン
 * @param profile 比較対象のプロファイル
 * @param idfMap 全プロファイルから計算した IDF マップ
 * @returns 総合スコア (0.0 ~ 1.0、高いほど一致度が高い)
 */
function computeTfIdfScore(
    documentFingerprints: string[],
    documentTransitions: { [sequence: string]: number },
    profile: StateProfile,
    idfMap: Map<string, number>,
    unseenIdf: number
): number {
    if (profile.totalDocuments === 0) { return 0; }

    // --- Part 1: コサイン類似度（文書ベクトル × プロファイルベクトル） ---
    // 文書ベクトルの重み = IDF。どのプロファイルにも無い指紋は unseenIdf
    // （df=0 のときの IDF = 最大のレア度）を重みとし、内積には入らず
    // 文書ノルムにだけ効かせる（未知の要素が多い文書は絶対スコアが下がる）
    const totalFpInProfile = Object.keys(profile.fingerprints).length;
    if (totalFpInProfile === 0) { return 0; }

    const docWeights = new Map<string, number>();
    for (const fp of documentFingerprints) {
        docWeights.set(fp, idfMap.get(fp) ?? unseenIdf);
    }
    let docNormSq = 0;
    for (const w of docWeights.values()) { docNormSq += w * w; }

    // プロファイルベクトルの重み = TF（出現文書数 / 総文書数） × IDF
    let dot = 0;
    let profNormSq = 0;
    for (const [fp, count] of Object.entries(profile.fingerprints)) {
        const idf = idfMap.get(fp) || 0;
        const w = (count / profile.totalDocuments) * idf;
        profNormSq += w * w;
        const dw = docWeights.get(fp);
        if (dw !== undefined) { dot += dw * w; }
    }
    const cosine = (docNormSq > 0 && profNormSq > 0)
        ? dot / (Math.sqrt(docNormSq) * Math.sqrt(profNormSq))
        : 0;

    // --- Part 2: 遷移パターン一致スコア ---
    // プロファイルが記録している遷移パターンと、ドキュメントの遷移パターンの一致度
    let transitionScore = 0;
    const profileTransitionKeys = Object.keys(profile.transitions);
    if (profileTransitionKeys.length > 0) {
        let matchedTransitions = 0;
        let totalTransitions = 0;
        for (const key of Object.keys(documentTransitions)) {
            totalTransitions++;
            if (profile.transitions[key]) {
                matchedTransitions++;
            }
        }
        if (totalTransitions > 0) {
            transitionScore = matchedTransitions / totalTransitions;
        }
    }

    // --- 総合スコア ---
    // TF-IDF を主軸 (0.8 weight) に、遷移パターン一致を補助 (0.2 weight) として合成
    const combinedScore = (cosine * 0.8) + (transitionScore * 0.2);
    return combinedScore;
}

// ==========================================
// メンテナンス処理
// ==========================================

/**
 * 全プロファイルを横断評価し、すべてのプロファイルに出現する（＝分類価値がない）
 * 指紋を特定して global_blacklist に登録する。
 * 🔧 BUG-3修正: カテゴライズはせず文字列として判断。全プロファイルに同じ表記がある場合のみ削除。
 */
async function runMaintenance(context: vscode.ExtensionContext): Promise<void> {
    const knownLanguages = context.globalState.get<string[]>('known_languages') || [];
    if (knownLanguages.length < 2) { return; } // 2言語以上ないとメンテナンス不要

    const profiles = new Map<string, StateProfile>();
    for (const langId of knownLanguages) {
        profiles.set(langId, getProfile(context, langId));
    }

    // 各指紋が何個のプロファイルに存在するかを集計
    const fpPresence = new Map<string, number>();
    for (const [, profile] of profiles) {
        for (const fp of Object.keys(profile.fingerprints)) {
            fpPresence.set(fp, (fpPresence.get(fp) || 0) + 1);
        }
    }

    const totalProfiles = knownLanguages.length;
    const globalBlacklist = context.globalState.get<string[]>('global_blacklist') || [];
    const blacklistSet = new Set(globalBlacklist);
    let changed = false;

    for (const [fp, presence] of fpPresence) {
        // 🔧 BUG-3修正: 全てのプロファイルに同じ文字列が存在する場合のみブラックリスト入り
        if (presence === totalProfiles) {
            if (!blacklistSet.has(fp)) {
                blacklistSet.add(fp);
                changed = true;
                console.log(`[Fingerprint Engine] メンテナンス: ノイズ指紋 '${fp}' をブラックリストに追加。(${presence}/${totalProfiles} プロファイルに出現)`);
            }
        }
    }

    if (changed) {
        // ブラックリストを保存
        await context.globalState.update('global_blacklist', Array.from(blacklistSet));

        // 各プロファイルからブラックリスト指紋とその遷移パターンをハードデリート
        for (const [langId, profile] of profiles) {
            let profileChanged = false;

            // 指紋の削除
            for (const fp of blacklistSet) {
                if (profile.fingerprints[fp] !== undefined) {
                    delete profile.fingerprints[fp];
                    profileChanged = true;
                }
            }

            // 🔧 BUG-4修正: ブラックリスト指紋を含む遷移パターンも同時に削除
            for (const transKey of Object.keys(profile.transitions)) {
                for (const fp of blacklistSet) {
                    if (transKey.includes(fp)) {
                        delete profile.transitions[transKey];
                        profileChanged = true;
                        break;
                    }
                }
            }

            if (profileChanged) {
                await saveProfile(context, langId, profile);
            }
        }

        // フォルダ階層のプロファイルからも、ブラックリスト指紋とその遷移を除去する
        // （共通判定そのものは制御盤プロファイルだけで行う）
        for (const folderPath of getKnownFolderPaths(context)) {
            const prof = getPathProfile(context, folderPath);
            let pathChanged = false;
            for (const fp of blacklistSet) {
                if (prof.fingerprints[fp] !== undefined) { delete prof.fingerprints[fp]; pathChanged = true; }
            }
            for (const transKey of Object.keys(prof.transitions)) {
                for (const fp of blacklistSet) {
                    if (transKey.includes(fp)) { delete prof.transitions[transKey]; pathChanged = true; break; }
                }
            }
            if (pathChanged) { await savePathProfile(context, folderPath, prof); }
        }

        console.log(`[Fingerprint Engine] メンテナンス完了: ブラックリストに ${blacklistSet.size} 件の指紋を登録済み。`);
    }
}

/**
 * 🔧 BUG-6修正: 学習イベント後にアイドル状態（60秒間操作なし）を検知してメンテナンスを実行する。
 * setInterval による定期実行を廃止し、実際に学習が発生したときだけスケジュールする。
 */
function scheduleMaintenanceOnIdle(context: vscode.ExtensionContext): void {
    if (maintenanceDebounceTimer) {
        clearTimeout(maintenanceDebounceTimer);
    }
    maintenanceDebounceTimer = setTimeout(() => {
        runMaintenance(context);
        maintenanceDebounceTimer = undefined;
    }, 60 * 1000); // 60秒間アイドルでメンテナンス実行
}

// ==========================================
// アクティベーション
// ==========================================

export function activate(context: vscode.ExtensionContext) {
    console.log('[Fingerprint Engine] アドオンが起動しました（学習・推論エンジン待機中）');

    fingerprintProvider = new FingerprintProvider();
    vscode.window.registerTreeDataProvider('gcodeFingerprintResults', fingerprintProvider);

    dataManagementProvider = new DataManagementProvider(context);
    vscode.window.registerTreeDataProvider('gcodeDataManagement', dataManagementProvider);

    // 💡 固定ブラックリスト廃止（No.123）: 指紋記録とブラックリストを初回のみ全リセット
    resetLearningDataOnceForExtractionChange(context);

    // 💡 旧プロファイル掃除（設計書 3.3 / 案B）: 本体登録言語でないプロファイルを初回のみ削除
    cleanupStaleProfiles(context);

    let scanTimeout: NodeJS.Timeout | undefined;

    // ファイルが開かれたとき、およびアクティブなエディタが切り替わったときのイベント
    const triggerScan = (document: vscode.TextDocument) => {
        if (scanTimeout) { clearTimeout(scanTimeout); }
        scanTimeout = setTimeout(() => {
            analyzeDocumentWithWorker(document, context);
        }, 500);
    };

    context.subscriptions.push(vscode.workspace.onDidOpenTextDocument(triggerScan));
    context.subscriptions.push(vscode.window.onDidChangeActiveTextEditor(editor => {
        if (editor) { triggerScan(editor.document); }
    }));

    // 💡 継続学習フック (編集時 / 保存時)
    context.subscriptions.push(vscode.workspace.onDidChangeTextDocument(event => {
        const config = vscode.workspace.getConfiguration('gcode-fingerprint-engine');
        if (config.get<boolean>('continuousLearning', false)) {
            triggerScan(event.document);
        }
    }));
    context.subscriptions.push(vscode.workspace.onDidSaveTextDocument(document => {
        const config = vscode.workspace.getConfiguration('gcode-fingerprint-engine');
        if (config.get<boolean>('continuousLearning', false)) {
            triggerScan(document);
        }
    }));

    context.subscriptions.push(vscode.commands.registerCommand('gcode-fingerprint-engine.applyLanguage', async (uri: vscode.Uri, langId: string) => {
        if (uri && langId) {
            // 忘却ロジック: 以前この URI で学習された言語があれば減算する
            const fileKey = uri.toString();
            const previousLangId = fileLangCache.get(fileKey);
            if (previousLangId && previousLangId !== langId) {
                await forgetFromProfile(context, uri, previousLangId);
            }

            await applyLanguageViaCoreApi(uri, langId);
            
            // 新しい言語として学習キャッシュを更新
            fileLangCache.set(fileKey, langId);
            
            vscode.window.showInformationMessage(`言語モードを ${langId} に変更しました。`);
        }
    }));

    context.subscriptions.push(vscode.commands.registerCommand('gcode-fingerprint-engine.resetLanguageData', async (item: KnownLanguageItem) => {
        if (!item || !item.langId) { return; }
        
        const selection = await vscode.window.showWarningMessage(
            `本当に '${item.langId}' の学習データをリセット（消去）しますか？`,
            { modal: true },
            "はい"
        );
        
        if (selection === "はい") {
            // known_languagesから削除
            let knownLanguages = context.globalState.get<string[]>('known_languages') || [];
            knownLanguages = knownLanguages.filter(id => id !== item.langId);
            await context.globalState.update('known_languages', knownLanguages);
            
            // プロファイルを消去
            await context.globalState.update(`profile_${item.langId}`, undefined);

            // その言語配下のフォルダ階層プロファイルと候補リストも消去
            const prefix = `${item.langId}/`;
            const folderPaths = new Set<string>([
                ...getKnownFolderPaths(context), ...getKnownTargetFolders(context)
            ]);
            for (const key of globalStateKeys(context)) {
                if (key.startsWith(`path_profile_${prefix}`)) {
                    await context.globalState.update(key, undefined);
                }
            }
            for (const folderPath of folderPaths) {
                if (folderPath.startsWith(prefix)) {
                    await context.globalState.update(`path_profile_${folderPath}`, undefined);
                }
            }
            await context.globalState.update('known_folder_paths',
                getKnownFolderPaths(context).filter(p => !p.startsWith(prefix)));
            await context.globalState.update('known_target_folders',
                getKnownTargetFolders(context).filter(p => !p.startsWith(prefix)));

            // 🔧 BUG-5修正: ブラックリストもクリア（プロファイル数が変わるため再計算が必要）
            await context.globalState.update('global_blacklist', undefined);

            // セッション内キャッシュも全体リセットと対称にクリアする。
            // 残すと再学習がスキップされたり、忘却減算で消えたプロファイルを引いたりする。
            for (const [uri, record] of learnedRecords) {
                if (record.langId === item.langId || record.profileKeys.some(k => k === item.langId || k.startsWith(prefix))) {
                    learnedRecords.delete(uri);
                }
            }
            for (const [uri, langId] of fileLangCache) {
                if (langId === item.langId) { fileLangCache.delete(uri); }
            }
            dictionaryGateCache.delete(item.langId);
            
            vscode.window.showInformationMessage(`'${item.langId}' の学習データをリセットしました。`);
            
            // リストを更新
            if (dataManagementProvider) {
                dataManagementProvider.refresh();
            }
        }
    }));

    context.subscriptions.push(vscode.commands.registerCommand('gcode-fingerprint-engine.resetAllData', async () => {
        const selection = await vscode.window.showWarningMessage(
            'すべての学習データ（指紋記録とブラックリスト）をリセット（消去）しますか？使いながら育て直す状態に戻ります。',
            { modal: true },
            "はい"
        );
        if (selection === "はい") {
            await resetAllLearningData(context);
            vscode.window.showInformationMessage('すべての学習データをリセットしました。');
            if (dataManagementProvider) {
                dataManagementProvider.refresh();
            }
        }
    }));

    context.subscriptions.push(vscode.commands.registerCommand('gcode-fingerprint-engine.exportFingerprints', async () => {
        const knownLanguages = context.globalState.get<string[]>('known_languages') || [];
        const exportData: { knownLanguages: string[], profiles: { [key: string]: StateProfile } } = {
            knownLanguages,
            profiles: {}
        };
        
        for (const langId of knownLanguages) {
            exportData.profiles[langId] = getProfile(context, langId);
        }
        
        const uri = await vscode.window.showSaveDialog({
            filters: { 'JSON Files': ['json'] },
            title: '指紋データをエクスポート',
            defaultUri: vscode.Uri.file('fingerprints_export.json')
        });
        
        if (uri) {
            try {
                const uint8Array = new TextEncoder().encode(JSON.stringify(exportData, null, 2));
                await vscode.workspace.fs.writeFile(uri, uint8Array);
                vscode.window.showInformationMessage('指紋データをエクスポートしました。');
            } catch (err) {
                vscode.window.showErrorMessage('エクスポートに失敗しました。');
                console.error(err);
            }
        }
    }));

    context.subscriptions.push(vscode.commands.registerCommand('gcode-fingerprint-engine.importFingerprints', async () => {
        const uris = await vscode.window.showOpenDialog({
            filters: { 'JSON Files': ['json'] },
            title: '指紋データをインポート',
            canSelectMany: false
        });
        
        if (uris && uris.length > 0) {
            try {
                const fileData = await vscode.workspace.fs.readFile(uris[0]);
                const jsonStr = new TextDecoder().decode(fileData);
                const importData = JSON.parse(jsonStr);
                
                if (!importData.knownLanguages || !importData.profiles) {
                    vscode.window.showErrorMessage('無効な指紋データファイルです。');
                    return;
                }
                
                let localKnownLanguages = context.globalState.get<string[]>('known_languages') || [];
                let addedNewLanguage = false;
                
                for (const langId of importData.knownLanguages) {
                    if (!localKnownLanguages.includes(langId)) {
                        localKnownLanguages.push(langId);
                        addedNewLanguage = true;
                    }
                    const importedProfile = importData.profiles[langId];
                    if (importedProfile) {
                        // 新旧どちらの形式でもマイグレーションして保存
                        const profile = migrateProfile(importedProfile);
                        await saveProfile(context, langId, profile);
                    }
                }
                
                await context.globalState.update('known_languages', localKnownLanguages);
                if (addedNewLanguage) {
                    // 💡 新規言語の追加（設計書 3.7）: ブラックリストをリセットし、再学習を許可する
                    await context.globalState.update('global_blacklist', undefined);
                }
                vscode.window.showInformationMessage('指紋データをインポート（上書き）しました。');
                
                if (dataManagementProvider) {
                    dataManagementProvider.refresh();
                }
                
            } catch (err) {
                vscode.window.showErrorMessage('インポートに失敗しました。');
                console.error(err);
            }
        }
    }));

    // 🔧 BUG-6修正: setInterval廃止 → 起動時にアイドルメンテナンスをスケジュール
    scheduleMaintenanceOnIdle(context);

    // 🔧 BUG-6修正: タイマーの Disposable を subscriptions に登録
    context.subscriptions.push({
        dispose: () => {
            if (maintenanceDebounceTimer) {
                clearTimeout(maintenanceDebounceTimer);
                maintenanceDebounceTimer = undefined;
            }
        }
    });
}

// ==========================================
// 忘却（減算）ロジック
// ==========================================

/**
 * 指定された URI のファイルの指紋を、指定された言語プロファイルから減算（忘却）する。
 * ユーザーが手動で言語を変更した際に、誤った学習を自動修正するために使用。
 * このセッションで学習した記録があれば、指紋・遷移のカウントまで正確に減算する。
 */
async function forgetFromProfile(context: vscode.ExtensionContext, uri: vscode.Uri, langId: string): Promise<void> {
    const fileKey = uri.toString();
    const record = learnedRecords.get(fileKey);

    // 学習記録があれば、そのファイルが数えられた全プロファイル（制御盤＋フォルダ階層）から減算する。
    // 記録が無い場合は従来通り、指定された言語のプロファイルだけを対象にする
    const keys = (record && record.profileKeys.length > 0) ? record.profileKeys : [langId];

    for (const key of keys) {
        const isController = !key.includes('/');
        const profile = isController ? getProfile(context, key) : getPathProfile(context, key);
        if (profile.totalDocuments <= 0) { continue; }

        profile.totalDocuments = Math.max(0, profile.totalDocuments - 1);

        if (record) {
            // 指紋・遷移のカウントも正確に減算する
            for (const fp of record.fingerprints) {
                const c = (profile.fingerprints[fp] || 0) - 1;
                if (c <= 0) { delete profile.fingerprints[fp]; } else { profile.fingerprints[fp] = c; }
            }
            for (const [key2, count] of Object.entries(record.transitions)) {
                const c = (profile.transitions[key2] || 0) - count;
                if (c <= 0) { delete profile.transitions[key2]; } else { profile.transitions[key2] = c; }
            }
        }

        if (isController) { await saveProfile(context, key, profile); } else { await savePathProfile(context, key, profile); }
    }

    if (record) {
        console.log(`[Fingerprint Engine] 忘却: '${langId}' の学習からドキュメント1件とその指紋を減算しました（対象 ${keys.length} プロファイル）`);
    } else {
        console.log(`[Fingerprint Engine] 忘却: '${langId}' の学習からドキュメントを1件減算しました`);
    }

    // 忘却対象のファイルを学習記録からも除去し、再学習を許可する
    learnedRecords.delete(fileKey);
}

// ==========================================
// ドキュメント解析（Worker連携）
// ==========================================

/**
 * Worker Threadを立ち上げ、非同期で全文スキャンと指紋抽出を実行。
 * 抽出完了後、自己学習または推論（API連携）を行う。
 */
async function analyzeDocumentWithWorker(document: vscode.TextDocument, context: vscode.ExtensionContext) {
    // 💡 スコープ・ゲート（設計書 3.2 / 3.6）: 本体が居ない場合は学習・推論とも行わない
    const coreApi = await getCoreApi();
    if (!coreApi || typeof coreApi.getEnvironmentData !== 'function') {
        if (!coreApiMissingLogged) {
            coreApiMissingLogged = true;
            console.log('[Fingerprint Engine] 本体 (ykid.gcode-debug) が見つからないため、学習・推論を停止しています。');
        }
        return;
    }

    // 言語が確定している文書は、本体が辞書を読み込んだものだけを対象にする。
    // 辞書のない文書（markdown等）は Worker を起動せず走査自体を打ち切る。
    // 未確定の文書は推論対象なのでゲートを掛けない。
    if (!UNRESOLVED_LANGUAGES.includes(document.languageId) && !isDictionaryLoaded(coreApi, document)) {
        return;
    }

    // 現在の解決先フォルダ（階層学習・訂正検出に使う）。取れない場合は undefined
    let resolvedPath: string | undefined = undefined;
    try {
        resolvedPath = resolvedDictionaryPath(coreApi, document);
    } catch { /* API欠落・例外時は表示文字列へ戻らず、制御盤単位の従来動作に落とす */ }

    const extensionPath = context.extensionPath;
    const workerPath = path.join(extensionPath, 'out', 'worker', 'fingerprintWorker.js');
    
    try {
        const worker = new Worker(workerPath);

        // Workerからの抽出結果を受信
        worker.on('message', async (message) => {
            if (message.type === 'result') {
                const fingerprints: string[] = message.fingerprints;
                const transitions: { [sequence: string]: number } = message.transitions || {};

                if (fingerprints.length === 0) {
                    worker.terminate();
                    return; // 特徴的な指紋がなければ何もしない
                }

                const currentLangId = document.languageId;
                const isResolved = !UNRESOLVED_LANGUAGES.includes(currentLangId);

                // 💡 訂正の検出: このセッションで別の言語として学習済みのファイルが
                // 違う言語で開かれたら（本体UIや言語ピッカーでの手動訂正など）、
                // まず旧言語から忘却し、この後の学習フェーズで正しい言語に覚え直させる
                const priorRecord = learnedRecords.get(document.uri.toString());
                if (priorRecord && (priorRecord.langId !== currentLangId
                    || (resolvedPath !== undefined && priorRecord.resolvedPath !== undefined && priorRecord.resolvedPath !== resolvedPath))) {
                    await forgetFromProfile(context, document.uri, priorRecord.langId);
                }

                // 💡 追加: ユーザー設定（優先化オプション）の読み込み
                const config = vscode.workspace.getConfiguration('gcode-fingerprint-engine');
                const overrideCoreDetection = config.get<boolean>('overrideCoreDetection', false);
                const continuousLearning = config.get<boolean>('continuousLearning', false);

                // 💡 修正: 言語が決定済みであっても、継続学習ONなら推論フェーズをバイパスして学習する
                if (isResolved && (!overrideCoreDetection || continuousLearning)) {
                    // ==========================================
                    // 🧠 【学習フェーズ】（ローカル記憶へ記録 - 新構造: カウントアップ方式）
                    // ==========================================
                    const knownLanguages = context.globalState.get<string[]>('known_languages') || [];
                    if (!knownLanguages.includes(currentLangId)) {
                        knownLanguages.push(currentLangId);
                        await context.globalState.update('known_languages', knownLanguages);

                        // 💡 新規言語の追加（設計書 3.7）: ブラックリストをリセットし、
                        // 旧「全言語共通」指紋の再学習を許可する
                        await context.globalState.update('global_blacklist', undefined);
                        console.log(`[Fingerprint Engine] 新規言語 '${currentLangId}' を登録し、ブラックリストをリセットしました。`);
                    }

                    const fileKey = document.uri.toString();

                    // 🔧 BUG-1修正: このセッションで既に学習済みのファイルはカウントをスキップ
                    // （メモリ内のみで記録するため、VS Code再起動時にクリアされ再学習が可能）
                    if (!learnedRecords.has(fileKey)) {

                        // 解決先フォルダの全祖先に学習する（深さ1 = 制御盤プロファイル）。
                        // 解決先の第1要素が現在の言語と一致しない場合は、従来通り制御盤だけに学ぶ
                        const ancestors = (resolvedPath && resolvedPath.split('/')[0] === currentLangId)
                            ? ancestorPaths(resolvedPath)
                            : [currentLangId];
                        const profileKeys: string[] = [];
                        let previousFpCount = 0;
                        let newFpCount = 0;

                        for (const ancestor of ancestors) {
                            const isController = !ancestor.includes('/');
                            const prof = isController ? getProfile(context, ancestor) : getPathProfile(context, ancestor);
                            if (isController) { previousFpCount = Object.keys(prof.fingerprints).length; }
                            countIntoProfile(prof, fingerprints, transitions);
                            if (isController) {
                                await saveProfile(context, ancestor, prof);
                                newFpCount = Object.keys(prof.fingerprints).length;
                            } else {
                                await savePathProfile(context, ancestor, prof);
                            }
                            profileKeys.push(ancestor);
                        }

                        // フォルダパスの登録（階層判別の候補と、実際に指してよいフォルダ）
                        const deepAncestors = ancestors.filter(a => a.includes('/'));
                        const targetPath = (resolvedPath && resolvedPath.includes('/') && !resolvedPath.endsWith('/default')) ? resolvedPath : undefined;
                        if (deepAncestors.length > 0 || targetPath) {
                            await registerFolderPaths(context, deepAncestors, targetPath);
                        }

                        // 忘却時の正確な減算のため、学習した指紋と学習先を記録しておく
                        learnedRecords.set(fileKey, { langId: currentLangId, fingerprints: [...fingerprints], transitions: { ...transitions }, profileKeys, resolvedPath });

                        // ファイル言語キャッシュを更新
                        fileLangCache.set(fileKey, currentLangId);

                        if (newFpCount > previousFpCount) {
                            console.log(`[Fingerprint Engine] 学習完了: '${currentLangId}' のプロファイルに新しい指紋を追加しました。`);
                        }

                        if (dataManagementProvider) {
                            dataManagementProvider.refresh();
                        }

                        // 🔧 BUG-6修正: 学習後にアイドルメンテナンスをスケジュール
                        scheduleMaintenanceOnIdle(context);
                    }
                
                } else {
                    // ==========================================
                    // 🎯 【推論・適用フェーズ】（TF-IDF スコアリング）
                    // ==========================================
                    const knownLanguages = context.globalState.get<string[]>('known_languages') || [];
                    
                    // 全プロファイルを読み込み
                    const profiles = new Map<string, StateProfile>();
                    for (const langId of knownLanguages) {
                        const profile = getProfile(context, langId);
                        if (Object.keys(profile.fingerprints).length > 0) {
                            profiles.set(langId, profile);
                        }
                    }

                    // IDF を計算
                    const idfMap = computeIdf(profiles);

                    // 各プロファイルに対して TF-IDF + 遷移スコアを計算
                    const allScores: { langId: string, score: number }[] = [];
                    for (const [langId, profile] of profiles) {
                        const score = computeTfIdfScore(fingerprints, transitions, profile, idfMap, Math.log(profiles.size + 1));
                        if (score > 0) {
                            allScores.push({ langId, score });
                        }
                    }

                    // スコアが高い順にソート
                    allScores.sort((a, b) => b.score - a.score);

                    // サイドバーのリストを更新（絶対スコアをそのまま表示する）
                    if (fingerprintProvider) {
                        fingerprintProvider.refresh(allScores, document.uri);
                    }

                    // 最もスコアが高いものをベストマッチとする
                    const bestMatch = allScores.length > 0 ? allScores[0] : undefined;
                    const secondScore = allScores.length > 1 ? allScores[1].score : 0;

                    // 判定: 絶対スコアが閾値以上で、かつ2位との差がマージン以上あるときだけ提案する
                    const level1 = getLevelThresholds(1);
                    if (bestMatch && bestMatch.score >= level1.threshold && (bestMatch.score - secondScore) >= level1.margin) {
                        const matchPercentage = Math.round(bestMatch.score * 100);

                        // 推論結果が現在の言語IDと同じ場合はスキップ
                        if (bestMatch.langId === currentLangId) {
                            console.log(`[Fingerprint Engine] 推論結果 '${bestMatch.langId}' (適合率 ${matchPercentage}%) は現在の言語IDと同一です。`);
                        } else {
                            console.log(`[Fingerprint Engine] 推論成功: '${bestMatch.langId}' (適合率 ${matchPercentage}%)。ユーザーに切り替えを確認します。`);
                            
                            // ユーザーへの確認プロンプト（Plan B: ポップアップも残す）
                            vscode.window.showInformationMessage(
                                `NCコード判定: ${bestMatch.langId} (適合率 ${matchPercentage}%)。このファイルを ${bestMatch.langId} モードとして設定しますか？`,
                                "はい", "いいえ"
                            ).then(async selection => {
                                if (selection === "はい") {
                                    // まず言語だけ適用し、続いて階層判別で辞書フォルダを決める
                                    await applyLanguageOnlyViaCoreApi(document.uri, bestMatch.langId);
                                    const finalPath = await descendHierarchy(context, fingerprints, transitions, bestMatch.langId);
                                    if (finalPath !== undefined) {
                                        await pinDictionaryViaCoreApi(document.uri, bestMatch.langId, finalPath);
                                    } else {
                                        // 階層で決まらなければ従来動作（解決先の制御盤が違うときだけ、実在する default を指す）
                                        await applyLanguageViaCoreApi(document.uri, bestMatch.langId);
                                    }
                                    vscode.window.showInformationMessage(`言語モードを ${bestMatch.langId} に変更しました。`);
                                }
                            });
                        }
                    } else {
                        if (!bestMatch) {
                            console.log(`[Fingerprint Engine] 一致する指紋がありません（判定保留）。手動で言語を選択すると次回から学習されます。`);
                        } else if (bestMatch.score < ACCEPTANCE_THRESHOLD) {
                            console.log(`[Fingerprint Engine] 最良候補 '${bestMatch.langId}' の適合率 ${Math.round(bestMatch.score * 100)}% が閾値 ${Math.round(level1.threshold * 100)}% 未満のため判定保留。手動で言語を選択すると学習されます。`);
                        } else {
                            console.log(`[Fingerprint Engine] 最良候補 '${bestMatch.langId}' (適合率 ${Math.round(bestMatch.score * 100)}%) と2位との差がマージン ${level1.margin} 未満のため判定保留。手動で言語を選択すると学習されます。`);
                        }
                    }
                }
            }
            worker.terminate();
        });

        worker.on('error', (err) => {
            console.error('[Fingerprint Engine] Workerスレッド内でエラーが発生しました:', err);
        });

        // 設定から指紋の上限を読み込み (0以下の場合は無制限として扱う)
        const config = vscode.workspace.getConfiguration('gcode-fingerprint-engine');
        const maxFingerprints = config.get<number>('maxFingerprints', 0);

        // グローバルブラックリストをWorkerに渡す
        const globalBlacklist = context.globalState.get<string[]>('global_blacklist') || [];

        worker.postMessage({ 
            text: document.getText(),
            maxFingerprints: maxFingerprints <= 0 ? Number.MAX_SAFE_INTEGER : maxFingerprints,
            globalBlacklist: globalBlacklist
        });

    } catch (err) {
        console.error('[Fingerprint Engine] Workerの起動に失敗しました:', err);
    }
}

/** 正式APIの解決先パスから制御盤フォルダ名を取り出す。 */
function rootControllerFromResolvedPath(resolvedPath: string | undefined): string | undefined {
    return resolvedPath ? resolvedPath.split('/')[0] : undefined;
}

/**
 * 本体の実配置で、同じ制御盤配下に実在する辞書フォルダだけを返す。
 * 学習後に消えたフォルダ、ファイル、別制御盤や範囲外のパスは固定先にしない。
 */
function existingDictionaryPath(dictPath: string, controllerLangId: string): string | undefined {
    if (typeof dictPath !== 'string' || path.isAbsolute(dictPath)) { return undefined; }
    const segments = dictPath.split(/[\\/]/).filter(segment => segment.length > 0);
    if (segments.length === 0 || segments[0] !== controllerLangId || segments.includes('..')) {
        return undefined;
    }
    const coreExtension = vscode.extensions.getExtension('ykid.gcode-debug');
    const corePath = coreExtension?.extensionUri?.fsPath || coreExtension?.extensionPath;
    if (!corePath) { return undefined; }
    try {
        return fs.statSync(path.join(corePath, 'data', ...segments)).isDirectory()
            ? segments.join('/')
            : undefined;
    } catch {
        return undefined;
    }
}

/**
 * 実在する辞書だけを固定する。確認後に消えるなどして本体が拒否した場合は、
 * 言語変更ごと落とさず、手動割当を外して本体の通常解決へ任せる。
 */
async function updateLanguageWithDictionary(
    api: any,
    uri: vscode.Uri,
    newLanguageId: string,
    dictPath: string | null | undefined
): Promise<{ success: boolean, dictPath: string | null | undefined }> {
    const checkedPath = typeof dictPath === 'string'
        ? existingDictionaryPath(dictPath, newLanguageId) ?? null
        : dictPath;
    const success = await api.updateLanguageId(uri, newLanguageId, checkedPath);
    if (!success && typeof checkedPath === 'string') {
        return { success: await api.updateLanguageId(uri, newLanguageId, null), dictPath: null };
    }
    return { success, dictPath: checkedPath };
}

/**
 * 言語だけを適用する（辞書には触らない）。階層判別の前に使う。
 */
async function applyLanguageOnlyViaCoreApi(uri: vscode.Uri, newLanguageId: string): Promise<void> {
    const api = await getCoreApi();
    if (!api || typeof api.updateLanguageId !== 'function') { return; }
    try {
        await api.updateLanguageId(uri, newLanguageId);
    } catch (err) {
        console.error('[Fingerprint Engine] 本体APIの呼び出し中にエラーが発生しました:', err);
    }
}

/**
 * 言語と辞書フォルダをセットで適用する（階層判別の到達先を指す）。
 * null は辞書を固定せず、本体の通常解決へ任せる明示の選択。
 */
async function pinDictionaryViaCoreApi(uri: vscode.Uri, newLanguageId: string, dictPath: string | null): Promise<void> {
    const api = await getCoreApi();
    if (!api || typeof api.updateLanguageId !== 'function') { return; }
    try {
        const result = await updateLanguageWithDictionary(api, uri, newLanguageId, dictPath);
        if (typeof result.dictPath === 'string') {
            console.log(`[Fingerprint Engine] 辞書フォルダを '${result.dictPath}' に固定しました (成功: ${result.success})`);
        } else {
            console.log(`[Fingerprint Engine] 辞書を固定せず本体の通常解決へ任せました (成功: ${result.success})`);
        }
    } catch (err) {
        console.error('[Fingerprint Engine] 本体APIの呼び出し中にエラーが発生しました:', err);
    }
}

/**
 * 階層判別: 制御盤が確定した文書について、フォルダツリーを1段ずつ判別して降りる。
 * 各階層では兄弟プロファイル同士を比較し、確定できれば降り、確定できなければ
 * 上位N個と、実在する default（無ければ辞書を固定しない選択肢）の提案を出す。
 * 学習後に消えたフォルダは候補にしない。到達したフォルダが「実際に指してよい
 * フォルダ」（解決先になったことのあるフォルダ）ならそのパスを、葉の祖先
 * フォルダ（世代・ライン等）まで確定した場合は実在する配下 default を返す。
 * 固定しない選択は null、決まらなければ undefined（呼び出し側が従来動作に落とす）。
 */
async function descendHierarchy(
    context: vscode.ExtensionContext,
    fingerprints: string[],
    transitions: { [sequence: string]: number },
    controllerLangId: string
): Promise<string | null | undefined> {
    const config = vscode.workspace.getConfiguration('gcode-fingerprint-engine');
    const topN = Math.max(1, config.get<number>('suggestionTopN', 3));
    const existingPaths = (paths: string[]) => paths
        .map(folderPath => existingDictionaryPath(folderPath, controllerLangId))
        .filter((folderPath): folderPath is string => folderPath !== undefined);
    const knownPaths = existingPaths(getKnownFolderPaths(context));
    const targetFolders = existingPaths(getKnownTargetFolders(context));
    let node = controllerLangId;

    for (let guard = 0; guard < 16; guard++) {
        const children = knownPaths.filter(p => parentPathOf(p) === node);
        if (children.length === 0) { break; }

        const siblingProfiles = new Map<string, StateProfile>();
        for (const child of children) {
            const prof = getPathProfile(context, child);
            if (Object.keys(prof.fingerprints).length > 0) { siblingProfiles.set(child, prof); }
        }
        if (siblingProfiles.size === 0) { break; }

        const idfMap = computeIdf(siblingProfiles);
        const unseenIdf = Math.log(siblingProfiles.size + 1);
        const scores = [...siblingProfiles.entries()]
            .map(([p, prof]) => ({ path: p, score: computeTfIdfScore(fingerprints, transitions, prof, idfMap, unseenIdf) }))
            .filter(s => s.score > 0)
            .sort((a, b) => b.score - a.score);
        if (scores.length === 0) { break; }

        const depth = node.split('/').length + 1;
        const { threshold, margin } = getLevelThresholds(depth);
        const secondScore = scores.length > 1 ? scores[1].score : 0;
        if (scores[0].score >= threshold && (scores[0].score - secondScore) >= margin) {
            node = scores[0].path;
            continue;
        }

        // 確定できない階層では提案を出す（上位N個 + 実在する default、無ければ固定しない）
        type PickItem = vscode.QuickPickItem & { folderPath?: string; isDefault?: boolean; isLanguageOnly?: boolean };
        const items: PickItem[] = scores.slice(0, topN).map(s => ({
            label: s.path,
            description: `適合率 ${Math.round(s.score * 100)}%`,
            folderPath: s.path
        }));
        const rootDefault = existingDictionaryPath(`${controllerLangId}/default`, controllerLangId);
        items.push(rootDefault
            ? { label: rootDefault, description: 'どれでもない（制御盤の標準辞書）', isDefault: true }
            : { label: '辞書を固定しない', description: 'どれでもない（本体の通常解決）', isLanguageOnly: true });
        const choice = await vscode.window.showQuickPick(items, {
            placeHolder: `${node} の下のフォルダを特定できませんでした。辞書フォルダを選んでください`
        });
        if (!choice) { break; }
        if (choice.isLanguageOnly) { return null; }
        if (choice.isDefault) { return rootDefault; }
        if (choice.folderPath) { node = choice.folderPath; continue; }
        break;
    }

    if (node === controllerLangId) { return undefined; }
    if (targetFolders.includes(node)) { return node; }
    // 葉の祖先フォルダ（世代・ライン等）まで確定した場合は、実在する配下の
    // default ユニットだけを指す。無ければ固定先を作らず従来動作へ落とす。
    const hasKnownChildren = knownPaths.some(p => parentPathOf(p) === node);
    return hasKnownChildren ? undefined : existingDictionaryPath(`${node}/default`, controllerLangId);
}

/**
 * 本体（gcode-debug）のAPIを呼び出して言語IDを強制上書きする。
 * 現在の解決先の制御盤が推論結果と違うときだけ、実在する default フォルダへ
 * 固定し、無ければ手動割当を外して本体の通常解決へ任せる
 * （合っているときは機種名コメント検出などの既存の解決を壊さない）。
 */
async function applyLanguageViaCoreApi(uri: vscode.Uri, newLanguageId: string) {
    const api = await getCoreApi();

    if (!api) {
        console.error('[Fingerprint Engine] 依存先の本体拡張機能 (ykid.gcode-debug) がインストールされていないか、無効です。');
        return;
    }

    try {
        if (typeof api.updateLanguageId === 'function') {
            let dictPath: string | null | undefined = undefined;
            try {
                const document = await vscode.workspace.openTextDocument(uri);
                if (rootControllerFromResolvedPath(resolvedDictionaryPath(api, document)) !== newLanguageId) {
                    dictPath = existingDictionaryPath(`${newLanguageId}/default`, newLanguageId) ?? null;
                }
            } catch (e) {
                console.error('[Fingerprint Engine] 現在の辞書解決先を確認できませんでした（言語のみ切り替えます）:', e);
            }
            const { success } = await updateLanguageWithDictionary(api, uri, newLanguageId, dictPath);
            if (success) {
                console.log(`[Fingerprint Engine] 自動適用成功: ${newLanguageId}`);
            }
        } else {
            console.error('[Fingerprint Engine] 本体の公開API (updateLanguageId) が見つかりません。');
        }
    } catch (err) {
        console.error('[Fingerprint Engine] 本体APIの呼び出し中にエラーが発生しました:', err);
    }
}

export function deactivate() {
    // 🔧 BUG-6修正: アイドルタイマーのクリーンアップ
    if (maintenanceDebounceTimer) {
        clearTimeout(maintenanceDebounceTimer);
        maintenanceDebounceTimer = undefined;
    }
}