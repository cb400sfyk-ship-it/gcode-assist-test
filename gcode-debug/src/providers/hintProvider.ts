// hintProvider.ts
import * as vscode from 'vscode';
import { updateDiagnostics } from '../coreModule/errorChecker/errorCheckerManager';
import { getExtensionConfig, diagnosticCollection, editViewProvider } from '../extension';
import { updateDecorations } from '../syntax/syntaxHighlighter';
import { loadDictionary, isDictionaryLoadPending, getManualDictionaryPath } from '../services/memoryCache';
import { buildUserVariableListEntries, findUserVariableHintInLine } from '../services/userVariables';
import { exampleStyleMap } from '../syntax/syntaxHighlighter';
import { parseCommentSpec, findCommentRanges } from '../coreModule/commentSpec';
import { getLanguageEncoding } from '../coreModule/environmentResolver';
import { encodingDisplayName } from '../coreModule/languageEncoding';
import { resolveDictType, resolveDictTypes, DICT_TYPE_PRIORITY } from '../services/dictTypes';

// 💡 文字化け検査済みファイルのキャッシュ
const checkedEncodingFiles = new Set<string>();

export function clearEncodingCheckCache() {
    checkedEncodingFiles.clear();
}

// 辞書一覧のキャッシュ。loadDictionary の結果が同一オブジェクトの間は
// 一覧を再構築しない (FANUC vars 40,210件の一覧構築・送信の繰り返し回避)。
let dictListCache: {
    dictData: any, gcodeKeys: string[], mcodeKeys: string[], varsKeys: string[],
    funcsKeys: string[], mnemonicsKeys: string[], userVariables: any,
    gcodeList: any[], mcodeList: any[], varsList: any[], funcsList: any[], mnemonicsList: any[]
} | null = null;

export function updateHint(editor: vscode.TextEditor | undefined, provider: GCodeHintProvider, context: vscode.ExtensionContext) {
    if (!editor) { return; }
    const doc = editor.document;
    const uriStr = doc.uri.toString();

    const position = editor.selection.active;
    const lineText = doc.lineAt(position.line).text;
    
    // 辞書データを読み込む（ここで空になっていないかを後でチェック）
    const { dict: dictData, dbPath, settings, cmdRegex, gcodeKeys, mcodeKeys, varsKeys, funcsKeys, mnemonicsKeys, userVariablesKeys, macroRules, userVariables } = loadDictionary(doc, context);

    // 💡 キャッシュにない場合のみ全文スキャンを実行
    if (!checkedEncodingFiles.has(uriStr)) {
        let isGarbled = false;
        // 50行制限を撤廃し、全文をループ。見つかり次第 break で早期終了。
        for (let i = 0; i < doc.lineCount; i++) {
            if (doc.lineAt(i).text.includes('\uFFFD')) {
                isGarbled = true;
                break;
            }
        }
        if (isGarbled) {
            provider.showEncodingWarning(encodingDisplayName(getLanguageEncoding(doc.languageId)));
            return;
        } else {
            checkedEncodingFiles.add(uriStr); // 問題なければキャッシュに登録
        }
    }

    const line = editor.selection.active.line;
    const charIdx = editor.selection.active.character;
    const currentLineText = doc.lineAt(line).text;
    const theme = settings.theme || { backgroundColor: "#333333", textColor: "#ffffff" };
    const { checkMode } = getExtensionConfig();

    // 登録辞書名の判定はキー集合基準 (頭文字推測しない)。
    // 一覧構築は大量キー (FANUC vars 40,210件) を照合するため Set で持つ。
    const dictKeySets: Record<string, Set<string>> = {
        gcode: new Set<string>(gcodeKeys), mcode: new Set<string>(mcodeKeys), vars: new Set<string>(varsKeys),
        funcs: new Set<string>(funcsKeys), mnemonics: new Set<string>(mnemonicsKeys),
        user_variables: new Set<string>(userVariablesKeys)
    };

    // 一覧は各辞書のキー集合で振り分ける（接頭辞での推測はしない）。タイトル無しの項目もコードのみで載せる。
    // 裸の G/M 等も登録があればそのまま載せる (No.010: 除外の決め打ちはしない)。
    // 各項目には登録されている全辞書名 (優先順) を持たせ、一覧クリック表示でも出す。
    const buildDictList = (keys: string[]) => {
        const seen = new Set<string>();
        const list: any[] = [];
        for (const k of keys) {
            if (seen.has(k)) { continue; }
            seen.add(k);
            const v: any = (dictData as any)[k];
            if (!v || v.isAlias) { continue; }
            list.push({ code: k, title: v.title || '', desc: v.desc || '', format: v.format || null, conflicts: v.conflicts || null, macroArgs: v.macroArgs || null, example: v.example || null, exampleStyle: v.exampleStyle || null, checkSpace: !!v.checkSpace, dictTypes: resolveDictTypes(k, dictKeySets) });
        }
        return list;
    };

    let gcodeList: any[], mcodeList: any[], varsList: any[], funcsList: any[], mnemonicsList: any[];
    if (dictListCache
        && dictListCache.dictData === dictData
        && dictListCache.gcodeKeys === gcodeKeys
        && dictListCache.mcodeKeys === mcodeKeys
        && dictListCache.varsKeys === varsKeys
        && dictListCache.funcsKeys === funcsKeys
        && dictListCache.mnemonicsKeys === mnemonicsKeys
        && dictListCache.userVariables === userVariables) {
        ({ gcodeList, mcodeList, varsList, funcsList, mnemonicsList } = dictListCache);
    } else {
        gcodeList = buildDictList(gcodeKeys);
        mcodeList = buildDictList(mcodeKeys);
        varsList = buildDictList(varsKeys);
        funcsList = buildDictList(funcsKeys);
        mnemonicsList = buildDictList(mnemonicsKeys);

        // user_variables.json がある場合のみ、ローカル/コモン変数の定義を変数タブへ追加する。
        // vars.json の完全一致エントリが既にあるコードはそちらを優先し、追加側は重ねない。
        if (userVariables) {
            const existingVarCodes = new Set(varsList.map((v: any) => v.code));
            for (const entry of buildUserVariableListEntries(userVariables)) {
                if (existingVarCodes.has(entry.code)) { continue; }
                existingVarCodes.add(entry.code);
                // user_variables 由来であることを辞書名表示に出す。
                // 他辞書にも登録があれば優先順の位置に並べる。
                const entryDictTypes = resolveDictTypes(entry.code, dictKeySets);
                if (!entryDictTypes.includes('user_variables')) {
                    entryDictTypes.push('user_variables');
                    entryDictTypes.sort((a, b) => DICT_TYPE_PRIORITY.indexOf(a) - DICT_TYPE_PRIORITY.indexOf(b));
                }
                varsList.push({ code: entry.code, title: entry.title, desc: entry.desc, format: null, conflicts: null, macroArgs: null, example: null, exampleStyle: null, checkSpace: false, dictTypes: entryDictTypes });
            }
        }
        dictListCache = {
            dictData, gcodeKeys, mcodeKeys, varsKeys, funcsKeys, mnemonicsKeys, userVariables,
            gcodeList, mcodeList, varsList, funcsList, mnemonicsList
        };
    }

    const diags = diagnosticCollection.get(doc.uri) || [];
    const lineDiags = diags.filter(d => d.range.start.line === line);
    const errorMessages = lineDiags.map(d => d.message);

    // 💡 1. カーソルがコメントの内側にあるかを判定（形式は辞書宣言駆動）
    const commentSpec = parseCommentSpec(macroRules);
    const isInsideComment = findCommentRanges(currentLineText, commentSpec)
        .some(r => charIdx > r.start && charIdx <= r.end);

    // 💡 2. コメント内の場合は専用のヒントを表示して検索処理をスキップ
    if (isInsideComment) {
        const dummyHint = {
            title: "ユーザーコメント",
            desc: "この部分は注釈として扱われ、機械の動作には影響しません。"
        };
        // コマンド名を "()" として専用ヒントを送信し、ここで関数を終了(return)する
        provider.updateHint(commentSpec ? commentSpec.start + commentSpec.end : "", dummyHint, errorMessages, dbPath, theme, gcodeList, mcodeList, checkMode, undefined, varsList, funcsList, mnemonicsList);
        return;
    }

    // --- ここから下は既存のG/Mコード検索処理 ---
    let match;
    let targetCommand = "";
    let minDistance = Infinity;
    let firstCommand = "";

    cmdRegex.lastIndex = 0;
    while ((match = cmdRegex.exec(currentLineText)) !== null) {
        const cmd = match[1].toUpperCase();
        const start = match.index;
        const end = start + cmd.length;
        if (!firstCommand) { firstCommand = cmd; }
        if (charIdx >= start && charIdx <= end) { targetCommand = cmd; break; }
        const distance = Math.min(Math.abs(charIdx - start), Math.abs(charIdx - end));
        if (distance < minDistance) { minDistance = distance; targetCommand = cmd; }
    }

    if (!targetCommand && firstCommand) { targetCommand = firstCommand; }

    const hintData = (targetCommand && dictData[targetCommand]) ? dictData[targetCommand] : null;

    if (hintData && editViewProvider) {
        // dictType: 辞書の実カテゴリを優先し、なければキー集合で判定（頭文字決め打ち廃止）
        let resolvedDictType = hintData.dictType;
        if (!resolvedDictType) {
            const cmd = (hintData.isAlias ? hintData.originalCode : targetCommand) || targetCommand;
            // 優先順は dictTypes.ts の単一定義 (gcode→mcode→vars→funcs→
            // mnemonics→user_variables、先勝ち)。blocks/macro_rules/settings は対象外。
            // どの辞書ファイルのキー集合にも無ければ未確定のまま渡す。
            // 既定でgcodeに落とさず、編集画面で明示選択させる。
            resolvedDictType = resolveDictType(cmd, {
                gcode: gcodeKeys, mcode: mcodeKeys, vars: varsKeys,
                funcs: funcsKeys, mnemonics: mnemonicsKeys,
                user_variables: userVariablesKeys
            });
        }
        const payload = {
            ...hintData,
            code: hintData.isAlias ? hintData.originalCode : targetCommand,
            dictType: resolvedDictType
        };
        // machineName: dbPath は '\n' 区切りの階層パスなので、最後のセグメントをフォルダ名として渡す
        const machineNameForEdit = dbPath.split('\n').filter((s: string) => s.length > 0).join('/');
        editViewProvider.sendExistingDefinition(payload, machineNameForEdit);
    }

    // 辞書の完全一致が無い場合のみ、user_variables.json の帯域定義へフォールバックする（完全一致が常に優先）。
    // フォールバック分は編集ビューへの送信対象にしない（本体辞書の定義ではないため）。
    // 優先順位は ① 本体辞書の完全一致（上記の hintData）→ ② user_variables の個別エントリ完全一致
    // → ③ 数値範囲 → ④ 名前パターン（最弱）。④は既知の語・予約語では発火させないため、
    // 読み込み済みの全辞書（gcode/mcode/vars/funcs/mnemonics）のキー集合を既知の語として渡す。
    let displayHintData = hintData;
    let displayCommand = targetCommand;
    if (!displayHintData && userVariables) {
        const knownWords = new Set<string>();
        for (const keys of [gcodeKeys, mcodeKeys, varsKeys, funcsKeys, mnemonicsKeys]) {
            for (const k of keys) { knownWords.add(k.toUpperCase()); }
        }
        const fallback = findUserVariableHintInLine(currentLineText, charIdx, userVariables, knownWords);
        if (fallback) {
            displayHintData = fallback.definition;
            displayCommand = fallback.token;
        }
    }

    const titleCommand = hintData?.isAlias ? hintData.originalCode : (displayCommand || "");

    // タイトルのすぐ上に出す登録辞書名 (優先順、複数登録は全部並べる)。
    // 判定はキー集合基準。user_variables フォールバック表示では
    // user_variables を必ず含める。辞書登録でない表示 (ヒント無し等) では空。
    let displayDictTypes: string[] = [];
    if (displayHintData) {
        displayDictTypes = resolveDictTypes(titleCommand, dictKeySets);
        if (!hintData && !displayDictTypes.includes('user_variables')) {
            displayDictTypes.push('user_variables');
            displayDictTypes.sort((a, b) => DICT_TYPE_PRIORITY.indexOf(a as any) - DICT_TYPE_PRIORITY.indexOf(b as any));
        }
    }
    provider.updateHint(titleCommand, displayHintData, errorMessages, dbPath, theme, gcodeList, mcodeList, checkMode, diags.length, varsList, funcsList, mnemonicsList, displayDictTypes);
}

// --- GCodeHintProvider クラス ---
export class GCodeHintProvider implements vscode.WebviewViewProvider {
    private _view?: vscode.WebviewView;
    private _messageQueue: any[] = [];
    // ロード中表示の世代。連続切り替え時は最新分だけが実行・復帰を担う。
    private _loadingGeneration = 0;
    // Webviewへ送信済みの一覧 (同一オブジェクトなら再送しない)
    private _lastSentLists: any[] | null = null;

    constructor(private readonly _context: vscode.ExtensionContext) { }

    public resolveWebviewView(webviewView: vscode.WebviewView) {
        this._view = webviewView;
        this._lastSentLists = null;
        webviewView.webview.options = { enableScripts: true };

        webviewView.webview.onDidReceiveMessage(message => {
            if (message.command === 'triggerCheckEco' || message.command === 'triggerCheckFull') {
                if (vscode.window.activeTextEditor) {
                    const editor = vscode.window.activeTextEditor;
                    const forceFull = (message.command === 'triggerCheckFull');
                    const ranges = forceFull ? undefined : editor.visibleRanges;

                    const work = () => {
                        updateDiagnostics(editor.document, this._context, ranges, forceFull);
                        updateDecorations(editor, this._context);
                    };
                    if (isDictionaryLoadPending()) {
                        const name = getManualDictionaryPath(editor.document.uri.toString()) ?? editor.document.languageId;
                        void this.runWithDictionaryLoading(name, work);
                    } else {
                        work();
                    }
                }
            } else if (message.command === 'openEncodingSettings') {
                vscode.commands.executeCommand('workbench.action.editor.changeEncoding');
            } else if (message.command === 'saveListDisplayOptions') {
                this._context.globalState.update('hintListDisplayOptions', message.options);
            }
        });

        const styleMapJson = JSON.stringify(exampleStyleMap);
        const savedListOptions = this._context.globalState.get<any>('hintListDisplayOptions', { title: true, desc: false, example: false, format: false, checkSpace: false });
        const listOptionsJson = JSON.stringify(savedListOptions);

        webviewView.webview.html = `
            <!DOCTYPE html>
            <html lang="ja">
            <head>
                <style>
                    html, body { height: 100%; margin: 0; padding: 0; display: flex; flex-direction: column; overflow: hidden; font-family: sans-serif; color: var(--vscode-foreground); background: var(--vscode-sideBar-background); }
                    
                    .btn-container { padding: 8px; border-bottom: 1px solid var(--vscode-panel-border); display: flex; gap: 8px; }
                    #loading-screen { display: none; position: fixed; inset: 0; z-index: 10; background: var(--vscode-sideBar-background); flex-direction: column; align-items: center; justify-content: center; gap: 12px; text-align: center; padding: 16px; box-sizing: border-box; }
                    .loading-spinner { width: 28px; height: 28px; border-radius: 50%; border: 3px solid var(--vscode-panel-border); border-top-color: var(--vscode-progressBar-background, #007acc); animation: loading-spin 0.8s linear infinite; }
                    @keyframes loading-spin { to { transform: rotate(360deg); } }
                    #loading-text { font-size: 1em; opacity: 0.85; word-break: break-all; }
                    .recheck-btn { flex: 1; padding: 6px; font-size: 0.85em; background-color: var(--vscode-button-background); color: var(--vscode-button-foreground); border: none; cursor: pointer; border-radius: 2px; transition: background-color 150ms ease, transform 150ms ease; }
                    .recheck-btn:hover { background-color: var(--vscode-button-hoverBackground); }
                    .recheck-btn:active, .recheck-btn.pressed { background-color: var(--vscode-button-secondaryBackground, #006c9c); transform: translateY(1px); }                    
                    
                    .main-content { flex: 1; display: flex; flex-direction: column; overflow: hidden; min-height: 0; }
                    
                    .header    { padding: 1px; border-bottom: 1px solid var(--vscode-panel-border); font-weight: bold; flex-shrink: 0; text-align: center; }
                    .header-path { font-size: 1.5em; display: block; white-space: pre-line; line-height: 1.3; word-break: break-all; }
                    
                    .content { padding: 10px; display: flex; flex-direction: column; flex: 1; overflow: hidden; gap: 10px; }
                    
                    #error-content { overflow-y: auto; max-height: 20%; flex-shrink: 0; }
                    #hint-content { overflow-y: auto; flex: 1; }
                    
                    .error-box { padding: 10px; border-left: 4px solid var(--vscode-editorError-foreground, #f48771); background: var(--vscode-inputValidation-errorBackground, rgba(229, 20, 0, 0.1)); border-radius: 2px; }
                    .error-box h3 { margin-top: 0; margin-bottom: 5px; font-size: 1.1em; color: #cb6c59; display: flex; align-items: center; }
                    .error-badge { background-color: #d32f2f; color: #ffffff; padding: 2px 7px; border-radius: 10px; font-size: 0.8em; margin-left: 8px; line-height: 1; }
                    .error-list { margin: 5px 0 0 0; padding-left: 20px; font-size: 0.95em; color: #f06f56; }
                    .error-list li { margin-bottom: 3px; }

                    .box { padding: 10px; border-left: 4px solid #007acc; background: var(--vscode-textBlockQuote-background); }
                    .dict-names { display: flex; flex-wrap: wrap; gap: 4px; margin-bottom: 3px; }
                    .dict-name { font-size: 0.72em; line-height: 1.4; padding: 0 5px; border: 1px solid var(--vscode-panel-border); border-radius: 3px; opacity: 0.8; }
                    h3 { margin-top: 0; margin-bottom: 5px; font-size: 1.1em; }
                    p { margin: 0; font-size: 0.95em; line-height: 1.4; color: var(--vscode-sideBar-foreground); }
                    
                    .example-container { margin-top: 14px; padding-top: 10px; border-top: 1px dashed var(--vscode-panel-border); }
                    .example-title { font-size: 0.85em; opacity: 0.8; font-weight: bold; margin-bottom: 6px; letter-spacing: 0.3px; display: flex; align-items: center; }
                    .example-box { background: var(--vscode-editor-background); padding: 8px 10px; border-radius: 4px; font-family: monospace; font-size: 1em; line-height: 1.4; white-space: pre-wrap; word-break: break-all; border: 1px solid var(--vscode-panel-border); }

                    details.format-container, details.conflict-container, details.macro-container { margin-top: 10px; border: none; border-radius: 4px; overflow: hidden; }
                    @keyframes blink-bg-format { 0% { background-color: #123851; } 50% { background-color: #1A5276; } 100% { background-color: #123851; } }
                    summary.format-title { background-color: #123851; color: #D4E6F1; padding: 8px 10px; font-size: 0.85em; font-weight: bold; cursor: pointer; user-select: none; outline: none; animation: blink-bg-format 1.5s infinite ease-in-out; }
                    summary.format-title:hover { animation: none; background-color: #154360; }
                    .format-content { background-color: #0A1B28; padding: 10px; }
                    
                    .format-block { font-family: monospace; font-size: 0.95em; line-height: 1.4; white-space: pre-wrap; word-break: break-all; }
                    .fmt-pre-req { color: #e59866; font-weight: bold; text-decoration: underline; margin-right: 4px; }
                    .fmt-pre-opt { color: #85929e; font-style: italic; margin-right: 4px; }
                    .fmt-code { color: #5dade2; font-weight: bold; background: rgba(93,173,226,0.15); padding: 1px 4px; border-radius: 3px; }
                    .fmt-req { color: #ec7063; font-weight: bold; border-bottom: 2px solid #ec7063; margin-left: 4px; }
                    .fmt-opt { color: #abb2b9; margin-left: 4px; }
                    .fmt-suf { color: #52be80; margin-left: 8px; }

                    @keyframes blink-bg-conflict { 0% { background-color: #f32f2f79; } 50% { background-color: #f32f2f; } 100% { background-color: #f32f2f65; } }
                    summary.conflict-title { background-color: #4A1515; color: #e0e319db; padding: 8px 10px; font-size: 0.85em; font-weight: bold; cursor: pointer; user-select: none; outline: none; animation: blink-bg-conflict 1.5s infinite ease-in-out; }
                    summary.conflict-title:hover { animation: none; background-color: #5D1A1A; }
                    .conflict-content { background-color: #2D0D0D; padding: 10px; }
                    .conflict-list { margin: 0; padding-left: 20px; font-size: 0.9em; line-height: 1.4; color: #E0E0E0; }
                    .conflict-badge { font-weight: bold; background-color: #2D0D0D; color: #ffffff; padding: 1px 4px; border-radius: 3px; margin-right: 6px; font-size: 0.85em; }

                    @keyframes blink-bg-macro { 0% { background-color: #0E3B20; } 50% { background-color: #1A6B3A; } 100% { background-color: #0E3B20; } }
                    summary.macro-title { background-color: #0E3B20; color: #cae6d4; padding: 8px 10px; font-size: 0.85em; font-weight: bold; cursor: pointer; user-select: none; outline: none; animation: blink-bg-macro 1.5s infinite ease-in-out; }
                    summary.macro-title:hover { animation: none; background-color: #14522C; }
                    .macro-content { background-color: #082112; padding: 10px; }
                    .macro-list { margin: 0; padding-left: 20px; font-size: 0.9em; line-height: 1.4; color: #E0E0E0; }
                    .macro-code { color: #ffffff; font-weight: bold; background-color: #114B29; padding: 1px 4px; border-radius: 3px; }

                    .footer-list { height: 220px; flex-shrink: 0; border-top: 1px solid var(--vscode-panel-border); background: var(--vscode-sideBar-background); display: flex; flex-direction: column; min-height: 0; }
                    .tabs { display: flex; background: var(--vscode-sideBar-background); border-bottom: 1px solid var(--vscode-panel-border); }
                    .tab-btn { flex: 1; padding: 8px 2px; background: transparent; border: none; color: var(--vscode-foreground); opacity: 0.6; cursor: pointer; text-align: center; font-size: 0.85em; }
                    .list-options { display: flex; flex-wrap: wrap; gap: 2px 10px; padding: 6px 10px; font-size: 0.82em; border-bottom: 1px solid var(--vscode-panel-border); align-items: center; }
                    .list-options label { display: flex; align-items: center; gap: 3px; cursor: pointer; }
                    .item-main { flex: 1; min-width: 0; display: flex; flex-direction: column; }
                    .item-sub { font-size: 0.85em; opacity: 0.75; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
                    .space-badge { font-size: 0.72em; border: 1px solid var(--vscode-panel-border); border-radius: 3px; padding: 0 4px; flex-shrink: 0; opacity: 0.85; }
                    .tab-btn.active { opacity: 1; font-weight: bold; border-bottom: 2px solid var(--vscode-panel-activeBorder); }
                    .list-scroll-area { flex: 1; overflow-y: auto; background: var(--vscode-editor-background); }
                    .list-item { padding: 8px 12px; cursor: pointer; border-bottom: 1px solid var(--vscode-panel-border); display: flex; gap: 14px; align-items: center; font-size: 0.95em; }
                    .list-item:hover { background: var(--vscode-list-hoverBackground); }
                    .item-code { font-weight: bold; color: #1A6B3A; min-width: 55px; flex-shrink: 0; }
                    .item-title { color: var(--vscode-foreground); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
                </style>
            </head>
            <body>
                <div id="loading-screen">
                    <div class="loading-spinner"></div>
                    <div id="loading-text">辞書ロード中…</div>
                </div>
                <div id="warning-screen" style="display: none; padding: 16px; text-align: center; height: 100%; box-sizing: border-box; flex-direction: column; justify-content: flex-start; overflow-y: auto;">
                   <div onclick="openSettings()" style="position: relative; display: flex; align-items: center; justify-content: center; align-self: center; width: 100px; height: 90px; margin-top: 20px; margin-bottom: 25px; cursor: pointer; transition: transform 0.2s;" onmouseover="this.style.transform='scale(1.05)'" onmouseout="this.style.transform='scale(1.0)'" title="クリックして文字コード設定を開く">
                        <svg width="100%" height="100%" viewBox="0 0 100 90" style="position: absolute; top: 0; left: 0;">
                            <path d="M 50 10 L 90 80 L 10 80 Z" fill="#f1c40f" stroke="#c09b09" stroke-width="8" stroke-linejoin="round" />
                        </svg>
                        <div style="position: absolute; bottom: 15px; width: 200%; color: #db4242; text-align: center; font-size: 2em; font-weight: bold; padding: 4px 0; border-radius: 2px; box-shadow: 0 2px 4px rgba(0,0,0,0.3); z-index: 1;">
                            ここをクリック
                        </div>
                    </div>
                    <h2 style="color: #e51400; font-size: 1.3em; margin: 0 0 10px 0; font-weight: bold;">文字化けを検知しました</h2>
                    <p style="margin: 0 0 20px 0; font-size: 1.0em; line-height: 1.5; color: #000000;">
                        日本語が正しく読み込めていません。<br>
                        <span style="opacity: 0.8; font-size: 0.9em;">(<span id="encoding-name">宣言された文字コード</span>形式の可能性があります)</span>
                    </p>
                    <div style="background: #ffffff; border: 1px solid var(--vscode-panel-border); border-radius: 6px; padding: 15px; text-align: left; margin-bottom: 20px;">
                        <p style="font-weight: bold; margin-top: 0; margin-bottom: 10px; background-color: #007acc;color: #88e417; font-size: 1.5em;">💡 解決手順：</p>
                        <ol style="padding-left: 20px; line-height: 1.8; margin: 0; font-size: 1em; color: #000000;">
                            <li>上部の <b style="background-color: #007acc;color: #d7f20d">「▲」</b> をクリック</li>
                            <li>上のメニューから <b style="background-color: #007acc;color: #d7f20d">「エンコード付きで再度開く」</b> を選択</li>
                            <li><b style="background-color: #007acc;color:  #d7f20d">「<span id="encoding-name-2">宣言された文字コード</span>」</b> を選択</li>
                        </ol>
                    </div>
                    <p style="font-size: 1.5em; opacity: 0.6; margin: 0; padding-bottom: 20px;color: #0d46f2">※文字化けが無くなるとすると、自動でこの画面は消えます</p>
                </div>
                
                <div class="btn-container">
                    <button id="recheck-eco-btn" class="recheck-btn" title="画面に表示されている範囲のみを高速チェックします">🔄 表示範囲</button>
                    <button id="recheck-full-btn" class="recheck-btn" title="ファイル全体の構文を再チェックします">📄 全文</button>
                </div>      
                <div class="main-content">
                    <div class="header" id="sidebar-header">
                        <div class="header-path" id="db-path">-</div>
                    </div>
                    
                    <div class="content">
                        <div id="overflow-warning" style="display: none; background-color: rgba(255, 165, 0, 0.1); border: 1px solid orange; padding: 10px; border-radius: 4px; margin-bottom: 10px; font-size: 0.9em; color: var(--vscode-editorWarning-foreground);"></div>
                        <div id="error-content" style="display: none;"></div>
                        <div id="hint-content">コマンドを選択してください。</div>
                    </div>
                </div>

                <div class="footer-list">
                    <div class="tabs">
                        <button class="tab-btn active" id="tab-g" onclick="switchTab('G')">Gコード</button>
                        <button class="tab-btn" id="tab-m" onclick="switchTab('M')">Mコード</button>
                        <button class="tab-btn" id="tab-vars" onclick="switchTab('V')">変数</button>
                        <button class="tab-btn" id="tab-funcs" onclick="switchTab('F')">関数</button>
                        <button class="tab-btn" id="tab-mnemonics" onclick="switchTab('N')">ニーモニック</button>
                    </div>
                    <div class="list-options">
                        <span>表示:</span>
                        <label><input type="checkbox" id="opt-title">タイトル</label>
                        <label><input type="checkbox" id="opt-desc">説明</label>
                        <label><input type="checkbox" id="opt-example">記入例</label>
                        <label><input type="checkbox" id="opt-format">形式</label>
                        <label><input type="checkbox" id="opt-checkspace">スペース印</label>
                    </div>
                    <div class="list-scroll-area" id="list-scroll-area"></div>
                </div>

                <script>
                    const vscode = acquireVsCodeApi();
                    const styleMap = ${styleMapJson};

                    function openSettings() {
                        vscode.postMessage({ command: 'openEncodingSettings' });
                    }


                    const recheckEcoBtn = document.getElementById('recheck-eco-btn');
                    if (recheckEcoBtn) {
                        recheckEcoBtn.addEventListener('click', () => {
                            recheckEcoBtn.classList.add('pressed');
                            setTimeout(() => recheckEcoBtn.classList.remove('pressed'), 200);
                            vscode.postMessage({ command: 'triggerCheckEco' });
                        });
                    }

                    const recheckFullBtn = document.getElementById('recheck-full-btn');
                    if (recheckFullBtn) {
                        recheckFullBtn.addEventListener('click', () => {
                            recheckFullBtn.classList.add('pressed');
                            setTimeout(() => recheckFullBtn.classList.remove('pressed'), 200);
                            vscode.postMessage({ command: 'triggerCheckFull' });
                        });
                    }

                    let currentGcodeList = [];
                    let currentMcodeList = [];
                    let currentVarsList = [];
                    let currentFuncsList = [];
                    let currentMnemonicsList = [];
                    let listOptions = ${listOptionsJson};
                    let activeTab = 'G';
                    const listArea = document.getElementById('list-scroll-area');

                    const optIds = { title: 'opt-title', desc: 'opt-desc', example: 'opt-example', format: 'opt-format', checkSpace: 'opt-checkspace' };
                    Object.keys(optIds).forEach(key => {
                        const el = document.getElementById(optIds[key]);
                        if (el) {
                            el.checked = !!listOptions[key];
                            el.addEventListener('change', () => {
                                listOptions[key] = el.checked;
                                vscode.postMessage({ command: 'saveListDisplayOptions', options: listOptions });
                                renderList();
                            });
                        }
                    });

                    listArea.addEventListener('click', function(event) {
                        const item = event.target.closest('.list-item');
                        if (item) {
                            const code = item.getAttribute('data-code');
                            if (code) { showSpecificHintFromList(code); }
                        }
                    });

                    window.addEventListener('message', event => {
                        const msg = event.data;

                        if (msg.command === 'showDictionaryLoading') {
                            document.getElementById('loading-text').textContent =
                                '辞書ロード中…' + (msg.dictionaryName ? ' ' + msg.dictionaryName : '');
                            document.getElementById('loading-screen').style.display = 'flex';
                            return;
                        }
                        // ロード中表示は、通常表示・警告など他のメッセージで必ず消える。
                        document.getElementById('loading-screen').style.display = 'none';
                        if (msg.command === 'hideDictionaryLoading') { return; }

                        if (msg.command === 'showEncodingWarning') {
                            if (msg.encodingName) {
                                document.getElementById('encoding-name').textContent = msg.encodingName;
                                document.getElementById('encoding-name-2').textContent = msg.encodingName;
                            }
                            document.getElementById('warning-screen').style.display = 'flex';
                            document.querySelector('.main-content').style.display = 'none';
                            document.querySelector('.footer-list').style.display = 'none';
                            document.querySelector('.btn-container').style.display = 'none';
                            document.body.style.backgroundColor = 'rgb(0, 229, 8)';
                            return; 
                        } else {
                            document.getElementById('warning-screen').style.display = 'none';
                            document.querySelector('.main-content').style.display = 'flex';
                            document.querySelector('.footer-list').style.display = 'flex';
                            document.body.style.backgroundColor = 'var(--vscode-sideBar-background)';
                            
                            const btnContainer = document.querySelector('.btn-container');
                            if (msg.checkMode !== undefined && btnContainer) {
                                btnContainer.style.display = (msg.checkMode === 'Manual') ? 'flex' : 'none';
                            }
                        }

                        if (msg.theme) {
                            const header = document.getElementById('sidebar-header');
                            header.style.backgroundColor = msg.theme.backgroundColor;
                            header.style.color = msg.theme.textColor;
                        }
                        
                        if (msg.dbPath) { 
                            document.getElementById('db-path').innerText = msg.dbPath.replace(/\\//g, ''); 
                        }
                        
                        if (msg.gcodeList) currentGcodeList = msg.gcodeList;
                        if (msg.mcodeList) currentMcodeList = msg.mcodeList;
                        if (msg.varsList) currentVarsList = msg.varsList;
                        if (msg.funcsList) currentFuncsList = msg.funcsList;
                        if (msg.mnemonicsList) currentMnemonicsList = msg.mnemonicsList;
                        if (msg.gcodeList || msg.mcodeList || msg.varsList || msg.funcsList || msg.mnemonicsList) {
                            renderList();
                        }

                        const overflowDiv = document.getElementById('overflow-warning');
                        if (msg.totalErrors && msg.totalErrors > 950) {
                            overflowDiv.innerHTML = '<strong>⚠️ 警告</strong><br>エラー量が多いためすべて描写できていない可能性あり、画面表示範囲は描写されるのでスクロールで最後まで目を通すこと推奨';
                            overflowDiv.style.display = 'block';
                        } else {
                            overflowDiv.style.display = 'none';
                        }

                        const errorDiv = document.getElementById('error-content');
                        if (msg.errorMessages && msg.errorMessages.length > 0) {
                            let errorHtml = '<div class="error-box"><h3>⚠️ エラー / 警告 <span class="error-badge">' + msg.errorMessages.length + '</span></h3><ul class="error-list">';
                            msg.errorMessages.forEach(err => {
                                errorHtml += '<li>' + escapeHtml(err) + '</li>';
                            });
                            errorHtml += '</ul></div>';
                            errorDiv.innerHTML = errorHtml;
                            errorDiv.style.display = 'block';
                        } else {
                            errorDiv.style.display = 'none';
                        }

                        const hintDiv = document.getElementById('hint-content');
                        if (msg.hint) {
                            let formatAndExampleHtml = '';
                            let conflictsHtml = '';
                            let macroArgsHtml = '';

                            if (msg.hint.format || msg.hint.example) { 
                                formatAndExampleHtml = createFormatAndExampleHtml(msg.command, msg.hint.format, msg.hint.example, msg.hint.exampleStyle); 
                            }
                            if (msg.hint.conflicts) { conflictsHtml = createConflictsHtml(msg.hint.conflicts); }
                            if (msg.hint.macroArgs) { macroArgsHtml = createMacroArgsHtml(msg.hint.macroArgs); }

                            const descHtml = msg.hint.desc ? '<p>' + escapeHtml(msg.hint.desc) + '</p>' : '';
                            hintDiv.innerHTML = '<div class="box">' + dictNamesHtml(msg.dictTypes) + '<h3>' + escapeHtml(msg.command) + ': ' + escapeHtml(msg.hint.title) + '</h3>' + descHtml + formatAndExampleHtml + conflictsHtml + macroArgsHtml + '</div>';
                        } else {
                            hintDiv.innerHTML = '<div>ヒントはありません。</div>';
                        }
                    });

                    function createFormatAndExampleHtml(code, format, example, exampleStyle) {
                        let html = '<div class="example-container">';
                        
                        if (example) {
                            html += '<div class="example-title">💡 記入例</div><div class="example-box">';
                            const parts = example.split('|');
                            const styles = exampleStyle ? exampleStyle.split('') : [];
                            
                            for (let i = 0; i < parts.length; i++) {
                                const text = parts[i];
                                const sid = styles[i] || '0';
                                const config = styleMap[sid];
                                
                                if (config && sid !== '0') {
                                    const color = config.color === 'auto' ? '' : config.color;
                                    html += '<span style="color: ' + color + ';">' + escapeHtml(text) + '</span>';
                                } else {
                                    html += escapeHtml(text);
                                }
                            }
                            html += '</div>';
                        }

                        if (format) {
                            html += '<details class="format-container"><summary class="format-title">📋 記入フォーマット制約</summary><div class="format-content"><div class="format-block">';
                            if (typeof format === 'string') {
                                html += '<span class="fmt-code">' + escapeHtml(format) + '</span>';
                            } else {
                                if (format.preRequired) { html += '<span class="fmt-pre-req" title="前に必須">' + escapeHtml(format.preRequired) + '</span>'; }
                                if (format.preOptional) { html += '<span class="fmt-pre-opt" title="前に任意">(' + escapeHtml(format.preOptional) + ')</span>'; }
                                if (code) { html += '<span class="fmt-code">' + escapeHtml(code) + '</span>'; }
                                if (format.postRequired) { html += '<span class="fmt-req" title="後ろに必須(位置指定)">' + escapeHtml(format.postRequired) + '</span>'; }
                                if (format.required) { html += '<span class="fmt-req" title="後ろに必須">' + escapeHtml(format.required) + '</span>'; }
                                if (format.optional) { html += '<span class="fmt-opt" title="後ろに任意">[' + escapeHtml(format.optional) + ']</span>'; }
                                if (format.suffix) { html += '<span class="fmt-suf" title="最後尾">' + escapeHtml(format.suffix) + '</span>'; }
                                if (format.requireOneOf) { html += '<br><span class="fmt-opt" style="margin-top:6px; display:inline-block;" title="最低1つ選択必須">※次のうち1つ必須: ' + escapeHtml(format.requireOneOf) + '</span>'; }
                            }
                            html += '</div></div></details>';
                        }
                        
                        html += '</div>';
                        return html;
                    }

                    function createConflictsHtml(conflicts) {
                        if (!conflicts) return '';

                        const hasAnywhere = conflicts.anywhere && conflicts.anywhere.length > 0;
                        const hasPre = conflicts.preForbidden && conflicts.preForbidden.length > 0;
                        const hasPost = conflicts.postForbidden && conflicts.postForbidden.length > 0;
                        const hasAlone = !!conflicts.alone;

                        if (!hasAnywhere && !hasPre && !hasPost && !hasAlone) {
                            return '';
                        }

                        let html = '<details class="conflict-container"><summary class="conflict-title">⚠️ 制約・競合ルール</summary><div class="conflict-content"><ul class="conflict-list">';
                        if (hasAnywhere) {
                            html += '<li><span class="conflict-badge">同時記述不可</span>' + escapeHtml(conflicts.anywhere.join(', ')) + '</li>';
                        }
                        if (hasPre) {
                            html += '<li><span class="conflict-badge">左側配置不可</span>' + escapeHtml(conflicts.preForbidden.join(', ')) + '</li>';
                        }
                        if (hasPost) {
                            html += '<li><span class="conflict-badge">右側配置不可</span>' + escapeHtml(conflicts.postForbidden.join(', ')) + '</li>';
                        }
                        if (hasAlone) {
                            html += '<li><span class="conflict-badge">単独行必須</span>他のコマンドと同じ行には記述できません。</li>';
                        }
                        html += '</ul></div></details>';
                        return html;
                    }

                    function createMacroArgsHtml(macroArgs) {
                        if (!macroArgs) return '';

                        const hasReq = !!macroArgs.required;
                        const hasOpt = !!macroArgs.optional;
                        const hasAllowed = macroArgs.allowedValues && Object.keys(macroArgs.allowedValues).length > 0;

                        if (!hasReq && !hasOpt && !hasAllowed) {
                            return '';
                        }

                        let html = '<details class="macro-container"><summary class="macro-title">🧩 マクロ引数ルール</summary><div class="macro-content"><ul class="macro-list">';
                        if (hasReq) {
                            html += '<li><strong>必須:</strong> <span class="macro-code">' + escapeHtml(macroArgs.required) + '</span></li>';
                        }
                        if (hasOpt) {
                            html += '<li><strong>任意:</strong> <span class="macro-code">' + escapeHtml(macroArgs.optional) + '</span></li>';
                        }
                        if (hasAllowed) {
                            for (const [arg, values] of Object.entries(macroArgs.allowedValues)) {
                                html += '<li><strong>' + escapeHtml(arg) + ' の制限:</strong> ' + escapeHtml(values.join(' / ')) + '</li>';
                            }
                        }
                        html += '</ul></div></details>';
                        return html;
                    }

                    function currentList() {
                        if (activeTab === 'G') { return currentGcodeList; }
                        if (activeTab === 'M') { return currentMcodeList; }
                        if (activeTab === 'V') { return currentVarsList; }
                        if (activeTab === 'F') { return currentFuncsList; }
                        return currentMnemonicsList;
                    }

                    function formatSummary(format) {
                        if (!format) { return ''; }
                        if (typeof format === 'string') { return format; }
                        const parts = [];
                        if (format.preRequired) { parts.push(format.preRequired); }
                        if (format.preOptional) { parts.push('(' + format.preOptional + ')'); }
                        if (format.required) { parts.push(format.required); }
                        if (format.postRequired) { parts.push(format.postRequired); }
                        if (format.optional) { parts.push('[' + format.optional + ']'); }
                        if (format.suffix) { parts.push(format.suffix); }
                        if (format.requireOneOf) { parts.push('※1つ必須: ' + format.requireOneOf); }
                        return parts.join(' ');
                    }

                    function renderList() {
                        const list = currentList();
                        if (list.length === 0) {
                            listArea.innerHTML = '<div style="padding:12px;opacity:0.5;font-size:0.9em;">コードが登録されていません</div>';
                            return;
                        }
                        let html = '';
                        list.forEach(item => {
                            html += '<div class="list-item" data-code="' + escapeHtml(item.code) + '">' +
                                    '<span class="item-code">' + escapeHtml(item.code) + '</span>' +
                                    '<span class="item-main">';
                            if (listOptions.title && item.title) {
                                html += '<span class="item-title">' + escapeHtml(item.title) + '</span>';
                            }
                            if (listOptions.desc && item.desc) {
                                html += '<span class="item-sub">' + escapeHtml(item.desc) + '</span>';
                            }
                            if (listOptions.example && item.example) {
                                html += '<span class="item-sub">記入例: ' + escapeHtml(item.example.split('|').join('')) + '</span>';
                            }
                            if (listOptions.format && item.format) {
                                html += '<span class="item-sub">形式: ' + escapeHtml(formatSummary(item.format)) + '</span>';
                            }
                            html += '</span>';
                            if (listOptions.checkSpace && item.checkSpace) {
                                html += '<span class="space-badge">スペース</span>';
                            }
                            html += '</div>';
                        });
                        listArea.innerHTML = html;
                    }

                    function showSpecificHintFromList(code) {
                        const list = currentList();
                        const item = list.find(i => i.code === code);
                        if (item) {
                            const div = document.getElementById('hint-content');
                            let formatAndExampleHtml = '';
                            let conflictsHtml = '';
                            let macroArgsHtml = '';

                            if (item.format || item.example) { formatAndExampleHtml = createFormatAndExampleHtml(item.code, item.format, item.example, item.exampleStyle); }
                            if (item.conflicts) { conflictsHtml = createConflictsHtml(item.conflicts); }
                            if (item.macroArgs) { macroArgsHtml = createMacroArgsHtml(item.macroArgs); }

                            const descHtml = item.desc ? '<p>' + escapeHtml(item.desc) + '</p>' : '';
                            div.innerHTML = '<div class="box">' + dictNamesHtml(item.dictTypes) + '<h3>' + escapeHtml(item.code) + ': ' + escapeHtml(item.title) + '</h3>' + descHtml + formatAndExampleHtml + conflictsHtml + macroArgsHtml + '</div>';
                        }
                    }

                    function switchTab(tab) {
                        activeTab = tab;
                        document.getElementById('tab-g').classList.toggle('active', tab === 'G');
                        document.getElementById('tab-m').classList.toggle('active', tab === 'M');
                        document.getElementById('tab-vars').classList.toggle('active', tab === 'V');
                        document.getElementById('tab-funcs').classList.toggle('active', tab === 'F');
                        document.getElementById('tab-mnemonics').classList.toggle('active', tab === 'N');
                        renderList();
                        listArea.scrollTop = 0;
                    }

                    // タイトルのすぐ上に小さく横並びで出す登録辞書名。
                    // 登録が無ければ何も出さない (コメント内ダミー等)。
                    function dictNamesHtml(dictTypes) {
                        if (!dictTypes || dictTypes.length === 0) { return ''; }
                        let html = '<div class="dict-names">';
                        dictTypes.forEach(name => {
                            html += '<span class="dict-name">' + escapeHtml(name) + '</span>';
                        });
                        return html + '</div>';
                    }

                    function escapeHtml(str) {
                        return str.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/\"/g, '&quot;').replace(/'/g, '&#039;');
                    }
                </script>
            </body>
            </html>`;

        while (this._messageQueue.length > 0) {
            const msg = this._messageQueue.shift();
            if (msg) {
                this._view.webview.postMessage(msg);
                if (msg.gcodeList) {
                    this._lastSentLists = [msg.gcodeList, msg.mcodeList, msg.varsList, msg.funcsList, msg.mnemonicsList];
                }
            }
        }
    }

    public showEncodingWarning(encodingName?: string) {
        const msg = { command: 'showEncodingWarning', encodingName };
        if (this._view) {
            this._view.webview.postMessage(msg);
        } else {
            this._messageQueue.push(msg);
        }
    }

    // 辞書ロード中表示。ビュー未解決時は出す先が無いのでキューにも積まない
    // (積むと解決時に一瞬表示されてしまう)。
    public showDictionaryLoading(dictionaryName?: string) {
        if (this._view) {
            this._view.webview.postMessage({ command: 'showDictionaryLoading', dictionaryName });
        }
    }

    public hideDictionaryLoading() {
        if (this._view) {
            this._view.webview.postMessage({ command: 'hideDictionaryLoading' });
        }
    }

    // 「辞書ロード中…」を出して一度処理を譲り、Webviewに描画させてから
    // 同期ロードを含む work を実行し、完了・エラーどちらでも通常表示へ戻す。
    // ロードは同期処理で拡張ホストを止めるため、譲りなしでは表示が描画されない。
    // 連続呼び出し時は最新分だけが work と復帰を担い、古い分は実行しない。
    public async runWithDictionaryLoading(dictionaryName: string | undefined, work: () => void): Promise<void> {
        const generation = ++this._loadingGeneration;
        this.showDictionaryLoading(dictionaryName);
        await new Promise<void>(resolve => setTimeout(resolve, 0));
        if (generation !== this._loadingGeneration) { return; }
        try {
            work();
        } finally {
            this.hideDictionaryLoading();
        }
    }

    public updateHint(command: string, hintInfo: any, errorMessages: string[], dbPath: string, theme: any, gcodeList: any[], mcodeList: any[], checkMode: string, totalErrors?: number, varsList?: any[], funcsList?: any[], mnemonicsList?: any[], dictTypes?: string[]) {
        const lists = [gcodeList, mcodeList, varsList, funcsList, mnemonicsList];
        const listsUnchanged = this._view !== undefined
            && this._lastSentLists !== null
            && lists.every((list, i) => list === this._lastSentLists![i]);
        // 一覧が前回送信分と同一オブジェクトなら送らない (Webview側が保持している)。
        // 40,210件規模の一覧をカーソル移動のたびに送信・再描画しないための対策。
        const msg = listsUnchanged
            ? { command, hint: hintInfo, dictTypes: dictTypes || [], errorMessages, dbPath, theme, checkMode, totalErrors }
            : { command, hint: hintInfo, dictTypes: dictTypes || [], errorMessages, dbPath, theme, gcodeList, mcodeList, checkMode, totalErrors, varsList, funcsList, mnemonicsList };
        if (this._view) {
            this._view.webview.postMessage(msg);
            if (!listsUnchanged) { this._lastSentLists = lists; }
        } else {
            this._messageQueue.push(msg);
        }
    }
}