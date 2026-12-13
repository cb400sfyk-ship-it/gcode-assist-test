"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.editViewProvider = exports.diagnosticCollection = void 0;
exports.getExtensionConfig = getExtensionConfig;
exports.buildDisplayPath = buildDisplayPath;
exports.activate = activate;
exports.deactivate = deactivate;
//extension.ts
const vscode = require("vscode");
const path = require("path");
const fs = require("fs");
const hintProvider_1 = require("./providers/hintProvider");
const configViewProvider_1 = require("./providers/configViewProvider");
const environmentResolver_1 = require("./coreModule/environmentResolver");
const editViewProvider_1 = require("./providers/editViewProvider");
const importParser_1 = require("./services/importParser");
const templateExporter_1 = require("./services/templateExporter");
const importViewProvider_1 = require("./providers/importViewProvider");
const memoryCache_1 = require("./services/memoryCache");
const dictionaryBackup_1 = require("./services/dictionaryBackup");
const errorCheckerManager_1 = require("./coreModule/errorChecker/errorCheckerManager");
const hintProvider_2 = require("./providers/hintProvider");
const syntaxHighlighter_1 = require("./syntax/syntaxHighlighter");
function getExtensionConfig() {
    const config = vscode.workspace.getConfiguration('gcode');
    return {
        checkMode: config.get('checkMode', 'Realtime'),
        useMemoryCache: config.get('useMemoryCache', false)
    };
}
// 💡 UI表示用パス生成（ベースディレクトリ名ベース）
function buildDisplayPath(langId, baseDir, machineDir) {
    let folderName = '';
    try {
        if (baseDir && fs.existsSync(baseDir)) {
            const realPath = fs.realpathSync.native(baseDir);
            folderName = path.basename(realPath);
        }
    }
    catch (e) {
        folderName = '';
    }
    const topFolder = folderName;
    if (!machineDir) {
        return topFolder;
    }
    const relativePath = path.relative(baseDir, machineDir);
    const segments = relativePath.split(path.sep).filter((segment) => segment.length > 0);
    return [topFolder, ...segments].join('\n');
}
// =========================================================================
// 🚀 拡張機能の起動（activate）
// =========================================================================
function activate(context) {
    // 辞書ロードを伴う再描画の入口。実体はヒントプロバイダ生成後に差し替える
    // (生成前の起動時スキャンは表示先が無いため従来通り同期実行)。
    // force: キャッシュを消した直後など、ロードが確実に走る経路。
    // それ以外は解決先を覗いて、キャッシュに当たる場合は表示を出さず同期実行する
    // (小さい辞書・キャッシュ済みでちらつかせない)。
    let refreshWithDictionaryLoading = async (_document, work) => { work(); };
    // 辞書設定プルダウンの表示を、現在開いているファイルの解決済み辞書へ
    // 追随させる（表示のみ。手動設定として保存はしない）。
    // 実体は configProvider 生成後に差し替える。
    let syncConfigDropdown = () => { };
    // 💡 起動時: 定義されている言語IDリストと設定を動的に取得する
    let targetLanguages = [];
    let quickPickItems = [];
    const languageMap = new Map();
    const packageJSON = context.extension.packageJSON;
    if (packageJSON && packageJSON.contributes) {
        const langs = packageJSON.contributes.languages;
        if (Array.isArray(langs)) {
            targetLanguages = langs.map((lang) => lang.id);
            quickPickItems = langs.map((lang) => {
                const alias = (lang.aliases && lang.aliases.length > 0) ? lang.aliases[0] : lang.id;
                const encoding = (0, environmentResolver_1.getLanguageEncoding)(lang.id);
                languageMap.set(lang.id, { alias, encoding });
                return {
                    label: `${alias} : ${encoding}`,
                    description: lang.id
                };
            });
        }
    }
    // 💡 NC専用のステータスバーとコマンドの登録
    const statusBarItem = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Right, 100);
    statusBarItem.command = 'gcode.selectMachineLanguage';
    statusBarItem.tooltip = 'NC言語を切り替える';
    context.subscriptions.push(statusBarItem);
    // 💡 修正箇所：タブ切り替え時の強制上書き合戦を防ぐため、初回のみ強制するURIリスト
    const enforcedUris = new Set();
    const updateStatusBarItem = (document) => {
        if (document && targetLanguages.includes(document.languageId)) {
            const info = languageMap.get(document.languageId);
            if (info) {
                statusBarItem.text = `$(gear) NC: ${info.alias} : ${info.encoding}`;
                statusBarItem.show();
            }
        }
        else {
            statusBarItem.hide();
        }
    };
    context.subscriptions.push(vscode.commands.registerCommand('gcode.selectMachineLanguage', async () => {
        const selected = await vscode.window.showQuickPick(quickPickItems, {
            placeHolder: '切り替えるNC機械の言語を選択してください'
        });
        if (selected && selected.description && vscode.window.activeTextEditor) {
            const doc = vscode.window.activeTextEditor.document;
            enforcedUris.add(doc.uri.toString()); // ユーザー手動選択を保護
            await vscode.languages.setTextDocumentLanguage(doc, selected.description);
            updateStatusBarItem(doc);
            const editor = vscode.window.activeTextEditor;
            if (editor && editor.document === doc) {
                await refreshWithDictionaryLoading(doc, () => {
                    (0, errorCheckerManager_1.updateDiagnostics)(doc, context, undefined, true);
                    (0, syntaxHighlighter_1.updateDecorations)(editor, context);
                    (0, hintProvider_1.updateHint)(editor, provider, context);
                }, { dictionaryName: selected.description });
            }
        }
    }));
    context.subscriptions.push(vscode.workspace.onDidOpenTextDocument((doc) => {
        const uriString = doc.uri.toString();
        // まだこのセッションで言語の強制判定をやっていない場合のみ実行
        if (!enforcedUris.has(uriString)) {
            enforcedUris.add(uriString);
            (0, environmentResolver_1.enforceCorrectLanguageId)(doc);
        }
        if (vscode.window.activeTextEditor && vscode.window.activeTextEditor.document === doc) {
            updateStatusBarItem(doc);
        }
    }));
    // 💡 タブ切り替え時は強制上書き（enforceCorrectLanguageId）を実行しない！
    context.subscriptions.push(vscode.window.onDidChangeActiveTextEditor((editor) => {
        // UIの更新などは後続ループ等で処理されるため、ここでは何もしない
        updateStatusBarItem(editor?.document);
    }));
    // 画面に表示されているエディタを巡回
    for (const editor of vscode.window.visibleTextEditors) {
        // 動的に取得した言語リストに、現在のファイルの言語IDが含まれているか判定
        if (targetLanguages.includes(editor.document.languageId)) {
            // 対象言語の場合のみ、即座にフルスキャンとカラー装飾を実行
            // (forceFullScan = true で強制的に全行再検査)
            (0, errorCheckerManager_1.updateDiagnostics)(editor.document, context, undefined, true);
            (0, syntaxHighlighter_1.updateDecorations)(editor, context);
        }
    }
    if (vscode.window.activeTextEditor) {
        const doc = vscode.window.activeTextEditor.document;
        enforcedUris.add(doc.uri.toString());
        (0, environmentResolver_1.enforceCorrectLanguageId)(doc);
        updateStatusBarItem(doc);
    }
    let terminal = vscode.window.terminals.find(t => { return t.name === 'G-Code Log'; });
    if (!terminal) {
        terminal = vscode.window.createTerminal('G-Code Log');
    }
    terminal.show();
    vscode.commands.executeCommand('gcode.hintView.focus');
    exports.diagnosticCollection = vscode.languages.createDiagnosticCollection('gcode');
    const provider = new hintProvider_1.GCodeHintProvider(context);
    context.subscriptions.push(vscode.window.registerWebviewViewProvider('gcode.hintView', provider));
    refreshWithDictionaryLoading = async (document, work, options) => {
        // 辞書解決を伴う再描画のたびに、プルダウン表示を解決先へ追随させる
        const workAndSync = () => {
            work();
            if (vscode.window.activeTextEditor?.document === document) {
                syncConfigDropdown(document);
            }
        };
        // force 経路 (切り替え・保存後等) でも、署名が一致してキャッシュに
        // 当たるなら重いロードは走らないので表示を出さず同期実行する。
        // gcode.useMemoryCache ON で辞書を往復した場合がこれに当たる。
        const peek = (0, memoryCache_1.peekDictionaryTarget)(document, context);
        if (peek.cached) {
            workAndSync();
            return;
        }
        const name = options?.dictionaryName
            ?? (options?.force
                ? (0, memoryCache_1.getManualDictionaryPath)(document.uri.toString()) ?? document.languageId
                : peek.name);
        await provider.runWithDictionaryLoading(name, workAndSync);
    };
    // ==========================================
    // 💡 新規: 辞書・言語連動設定用サイドバーUIの登録
    // ==========================================
    const scanDictionaries = (dir, baseDir = dir) => {
        let results = [];
        if (!fs.existsSync(dir))
            return results;
        const items = fs.readdirSync(dir);
        for (const item of items) {
            const fullPath = path.join(dir, item);
            if (fs.statSync(fullPath).isDirectory()) {
                if (fs.existsSync(path.join(fullPath, 'settings.json')) || fs.existsSync(path.join(fullPath, 'gcode.json')) || fs.existsSync(path.join(fullPath, 'mcode.json'))) {
                    results.push(path.relative(baseDir, fullPath).replace(/\\/g, '/'));
                }
                results = results.concat(scanDictionaries(fullPath, baseDir));
            }
        }
        return results;
    };
    const dataDir = path.join(context.extensionPath, 'data');
    // 辞書バックアップ復旧でフォルダ構成が変わり得るため let (復旧後に再走査)
    let dictPaths = scanDictionaries(dataDir);
    const dictsForUi = dictPaths.map(p => ({ id: p, alias: p })); // data配下の全辞書リスト
    const configProvider = new configViewProvider_1.ConfigViewProvider(context.extensionUri, async (dictPath) => {
        if (vscode.window.activeTextEditor) {
            const doc = vscode.window.activeTextEditor.document;
            enforcedUris.add(doc.uri.toString());
            // 1. 手動辞書の強制適用 (ドキュメントのURIをキーとして保存)
            (0, memoryCache_1.setManualDictionaryPath)(doc.uri.toString(), dictPath);
            // 2. ルートフォルダ名を言語モードとして適用（未登録時は例外を握りつぶしてフォールバック）
            if (dictPath) {
                const rootFolder = dictPath.split(/[\\/]/)[0];
                const targetLangId = rootFolder; // フォルダ名＝言語ID（メーカー表記で統一）
                try {
                    await vscode.languages.setTextDocumentLanguage(doc, targetLangId);
                }
                catch (e) {
                    console.warn(`[GCode] Language ID ${targetLangId} is not registered in package.json.`);
                }
            }
            (0, errorCheckerManager_1.clearAllInitialScanStates)();
            (0, hintProvider_2.clearEncodingCheckCache)();
            const editor = vscode.window.activeTextEditor;
            await refreshWithDictionaryLoading(doc, () => {
                (0, errorCheckerManager_1.updateDiagnostics)(doc, context, undefined, true);
                (0, syntaxHighlighter_1.updateDecorations)(editor, context);
                (0, hintProvider_1.updateHint)(editor, provider, context);
            }, { force: true, dictionaryName: dictPath || undefined });
            updateStatusBarItem(doc);
        }
        else {
            vscode.window.showInformationMessage('辞書を切り替えるには、エディタでNCファイルを開いてください。');
        }
    });
    context.subscriptions.push(vscode.window.registerWebviewViewProvider('gcode.configView', configProvider, {
        webviewOptions: { retainContextWhenHidden: true }
    }));
    configProvider.setLanguages(dictsForUi);
    // プルダウン表示追随の実体。解決済み辞書パス (peekDictionaryTarget の
    // name = segments の '/' 区切り。dbPath は既定辞書では言語IDのみで
    // 項目idと一致しないため使わない) が項目に在るときだけ表示を合わせる。
    // 解決できないファイル (制御盤汎用の空解決・NC以外) では現状表示を維持。
    // setManualDictionaryPath は呼ばない (表示追随のみ)。
    syncConfigDropdown = (document) => {
        if (!document) {
            return;
        }
        const resolvedPath = (0, memoryCache_1.peekDictionaryTarget)(document, context).name;
        if (dictPaths.includes(resolvedPath)) {
            configProvider.updateActiveLanguage(resolvedPath);
        }
    };
    syncConfigDropdown(vscode.window.activeTextEditor?.document);
    // 💡 辞書バックアップ (バージョンアップ対策)
    // 保存タイミングは編集画面・インポート画面からの保存完了時だけ。
    // 起動時の保存はしない。失敗は握り潰さず表示する (辞書自体の保存は
    // 完了しているため、その旨を文面で分ける)。
    const backupDictionaryAfterSave = () => {
        void (0, dictionaryBackup_1.saveDictionaryBackup)(context).catch(error => {
            console.error('[GCode] 辞書バックアップの保存に失敗しました:', error);
            void vscode.window.showErrorMessage(`辞書は保存しましたが、辞書バックアップの保存に失敗しました: ${error instanceof Error ? error.message : String(error)}`);
        });
    };
    // 💡 辞書マネージャーの登録
    exports.editViewProvider = new editViewProvider_1.EditViewProvider(context, () => {
        backupDictionaryAfterSave();
        (0, memoryCache_1.clearDictionaryCache)();
        // アクティブなエディタがあれば、即座に画面を再描画する
        if (vscode.window.activeTextEditor) {
            const editor = vscode.window.activeTextEditor;
            void refreshWithDictionaryLoading(editor.document, () => {
                // エディタのハイライト（色塗り）を最新化
                (0, syntaxHighlighter_1.updateDecorations)(editor, context);
                // 閲覧サイドバー（HintView）の表示を強制的に最新化
                (0, hintProvider_1.updateHint)(editor, provider, context);
            }, { force: true });
        }
    });
    context.subscriptions.push(vscode.window.registerWebviewViewProvider("gcode.editView", exports.editViewProvider, {
        webviewOptions: { retainContextWhenHidden: true }
    }));
    // 💡 エンコーディング設定変更の監視イベント
    context.subscriptions.push(vscode.workspace.onDidChangeConfiguration(e => {
        // 文字コード設定が変更されたかを検知
        if (e.affectsConfiguration('files.encoding')) {
            // 1. メモリキャッシュ（辞書データ）をクリア
            (0, memoryCache_1.clearDictionaryCache)();
            // 2. エラーチェッカーの初回スキャン完了フラグをクリア
            (0, errorCheckerManager_1.clearAllInitialScanStates)();
            // 3. 文字化け検査済みフラグをクリア
            (0, hintProvider_2.clearEncodingCheckCache)();
            // 4. 現在アクティブなエディタがあれば、即座にフルスキャンと画面再描画を実行
            if (vscode.window.activeTextEditor) {
                const editor = vscode.window.activeTextEditor;
                void refreshWithDictionaryLoading(editor.document, () => {
                    // forceFullScan = true で強制的に全行再検査
                    (0, errorCheckerManager_1.updateDiagnostics)(editor.document, context, undefined, true);
                    (0, syntaxHighlighter_1.updateDecorations)(editor, context);
                    (0, hintProvider_1.updateHint)(editor, provider, context);
                }, { force: true });
            }
        }
        else if (e.affectsConfiguration('gcode.useMemoryCache')) {
            // OFF に切り替えたら保持分を即座に捨てる (ON への切り替えは
            // 次回ロードから保持が始まるので何もしない)。
            // clearDictionaryCache は OFF のときだけ実際に消す。
            (0, memoryCache_1.clearDictionaryCache)();
        }
        else if (e.affectsConfiguration('gcode.highlight')) {
            if (vscode.window.activeTextEditor) {
                (0, syntaxHighlighter_1.updateDecorations)(vscode.window.activeTextEditor, context);
            }
        }
    }));
    // 💡 エディタ監視イベントの登録
    context.subscriptions.push(vscode.workspace.onDidChangeTextDocument(e => {
        const { checkMode } = getExtensionConfig();
        if (checkMode === 'Manual') {
            return;
        }
        const editor = vscode.window.activeTextEditor;
        const visibleRanges = editor && editor.document === e.document ? editor.visibleRanges : undefined;
        const work = () => {
            (0, errorCheckerManager_1.updateDiagnostics)(e.document, context, visibleRanges);
            if (vscode.window.activeTextEditor && vscode.window.activeTextEditor.document === e.document) {
                (0, syntaxHighlighter_1.updateDecorations)(vscode.window.activeTextEditor, context);
            }
        };
        // 通常はキャッシュ済みで同期実行。未ロード時のみロード中表示を出す
        // (キー入力のたびに解決先を覗くコストは払わない)。
        if ((0, memoryCache_1.isDictionaryLoadPending)()) {
            void refreshWithDictionaryLoading(e.document, work, { force: true });
        }
        else {
            work();
        }
    }), vscode.workspace.onDidOpenTextDocument(d => {
        void refreshWithDictionaryLoading(d, () => { (0, errorCheckerManager_1.updateDiagnostics)(d, context); });
    }), vscode.workspace.onDidSaveTextDocument(d => {
        if ((0, memoryCache_1.isDictionaryLoadPending)()) {
            void refreshWithDictionaryLoading(d, () => { (0, errorCheckerManager_1.updateDiagnostics)(d, context); }, { force: true });
        }
        else {
            (0, errorCheckerManager_1.updateDiagnostics)(d, context);
        }
    }), vscode.window.onDidChangeActiveTextEditor(editor => {
        if (editor) {
            void refreshWithDictionaryLoading(editor.document, () => {
                (0, errorCheckerManager_1.updateDiagnostics)(editor.document, context, editor.visibleRanges);
                (0, syntaxHighlighter_1.updateDecorations)(editor, context);
                (0, hintProvider_1.updateHint)(editor, provider, context);
            });
        }
    }), vscode.window.onDidChangeTextEditorVisibleRanges(e => {
        const work = () => {
            (0, errorCheckerManager_1.updateDiagnostics)(e.textEditor.document, context, e.visibleRanges);
            (0, syntaxHighlighter_1.updateDecorations)(e.textEditor, context, e.visibleRanges);
        };
        if ((0, memoryCache_1.isDictionaryLoadPending)()) {
            void refreshWithDictionaryLoading(e.textEditor.document, work, { force: true });
        }
        else {
            work();
        }
    }), vscode.window.onDidChangeTextEditorSelection(e => {
        if ((0, memoryCache_1.isDictionaryLoadPending)()) {
            void refreshWithDictionaryLoading(e.textEditor.document, () => {
                (0, hintProvider_1.updateHint)(e.textEditor, provider, context);
            }, { force: true });
        }
        else {
            (0, hintProvider_1.updateHint)(e.textEditor, provider, context);
        }
    }));
    // 💡 雛形出力コマンドの登録
    context.subscriptions.push(vscode.commands.registerCommand('gcode.exportTemplate', async () => {
        await (0, templateExporter_1.exportExcelTemplate)();
    }));
    // 💡 マクロエンジン起動の委譲コマンド
    // 本体側ではエンジン側コマンドID（gcodeMacroEngine.openPanel）を宣言・登録しない
    // （エンジン側拡張が同IDを登録するため衝突する）。本体のメニューはこの委譲
    // コマンドを指し、ここからエンジン側コマンドを実行する。エンジン未導入・
    // 無効化時は executeCommand が失敗するので、その旨をユーザーに表示する。
    context.subscriptions.push(vscode.commands.registerCommand('gcode.openMacroEngine', async () => {
        try {
            await vscode.commands.executeCommand('gcodeMacroEngine.openPanel');
        }
        catch (error) {
            console.warn('[GCode] マクロエンジンコマンドを実行できませんでした:', error);
            await vscode.window.showWarningMessage('マクロエンジン拡張（gcodeMacroEngine.openPanel）が見つかりません。エンジン側拡張がインストールされ、有効化されているか確認してください。');
        }
    }));
    // 💡 インポート専用プロバイダの登録
    // ※ importViewProviderの引数にキャッシュクリア用コールバック（3つ目の引数）も追加されています
    // 💡 インポート専用プロバイダの登録
    const importProvider = new importViewProvider_1.ImportViewProvider(context, async (base64Data, fileName) => {
        await vscode.window.withProgress({
            location: vscode.ProgressLocation.Notification,
            title: "Excelデータを解析中...",
            cancellable: false
        }, async () => {
            const parsedItems = await (0, importParser_1.parseExcel)(base64Data, fileName);
            if (parsedItems.length > 0) {
                // ⭕ 修正箇所：editViewProvider ではなく、自分自身の画面(importProvider)にデータを送る
                importProvider.addImportedItems(parsedItems);
                vscode.window.showInformationMessage(`Excelから ${parsedItems.length} 件のデータを読み込みました。リストを確認して反映してください。`);
            }
            else {
                vscode.window.showWarningMessage('有効なデータが見つかりませんでした。「辞書データ入力」シートの内容およびヘッダー名を確認してください。');
            }
        });
    }, () => {
        // 💡 修正箇所：第3引数（保存完了時の処理）
        // TypeScriptエラーが出ないよう、現在のアクティブエディタとcontextを正しく渡す
        backupDictionaryAfterSave();
        (0, memoryCache_1.clearDictionaryCache)();
        if (vscode.window.activeTextEditor) {
            const editor = vscode.window.activeTextEditor;
            void refreshWithDictionaryLoading(editor.document, () => {
                (0, syntaxHighlighter_1.updateDecorations)(editor, context);
                (0, hintProvider_1.updateHint)(editor, provider, context);
            }, { force: true });
        }
    });
    context.subscriptions.push(vscode.window.registerWebviewViewProvider("gcode.importView", importProvider, {
        webviewOptions: { retainContextWhenHidden: true }
    }));
    // ==========================================
    // 🚀 新規追加: 外部拡張機能（アドオン）連携用 公開API
    // ==========================================
    const publicApi = {
        /**
         * 外部のWorker Thread連携拡張機能から言語ID（辞書）を強制上書きする
         */
        updateLanguageId: async (uri, newLanguageId, dictPath) => {
            try {
                const document = await vscode.workspace.openTextDocument(uri);
                // 0. 辞書パスの指定があれば検証する（不正なら何も変更せず失敗を返す）
                let validatedDictPath = undefined;
                if (dictPath !== undefined) {
                    if (dictPath === null) {
                        validatedDictPath = null; // null = 手動割当の解除
                    }
                    else {
                        const segments = dictPath.split(/[\\/]/).filter(s => s.length > 0);
                        const fullPath = path.join(context.extensionUri.fsPath, 'data', ...segments);
                        const isValid = segments.length > 0
                            && !path.isAbsolute(dictPath)
                            && !segments.includes('..')
                            && fs.existsSync(fullPath)
                            && fs.statSync(fullPath).isDirectory();
                        if (!isValid) {
                            console.warn(`[NC Dictionary Core] 辞書パスの検証に失敗しました: ${dictPath}`);
                            return false;
                        }
                        validatedDictPath = segments.join('/');
                    }
                }
                // 1. VS Code標準機能で言語IDを強制上書き
                await vscode.languages.setTextDocumentLanguage(document, newLanguageId);
                // 1.5 辞書の手動割当を適用（指定時のみ。言語と辞書をセットで切り替える）
                if (validatedDictPath !== undefined) {
                    (0, memoryCache_1.setManualDictionaryPath)(document.uri.toString(), validatedDictPath);
                }
                // 2. 既存のキャッシュを安全にクリア（文字コード変更時のロジックを踏襲）
                (0, memoryCache_1.clearDictionaryCache)();
                (0, errorCheckerManager_1.clearAllInitialScanStates)();
                (0, hintProvider_2.clearEncodingCheckCache)();
                // 3. 画面の強制再描画（ハイライト・エラー判定・ヒントUIの最新化）
                if (vscode.window.activeTextEditor && vscode.window.activeTextEditor.document.uri.toString() === uri.toString()) {
                    const editor = vscode.window.activeTextEditor;
                    await refreshWithDictionaryLoading(editor.document, () => {
                        (0, errorCheckerManager_1.updateDiagnostics)(editor.document, context, undefined, true); // forceFullScan = true
                        (0, syntaxHighlighter_1.updateDecorations)(editor, context);
                        (0, hintProvider_1.updateHint)(editor, provider, context);
                    }, { force: true, dictionaryName: validatedDictPath ?? newLanguageId });
                }
                return true;
            }
            catch (error) {
                console.error('[NC Dictionary Core] 外部からの言語ID更新に失敗しました:', error);
                return false;
            }
        },
        /**
         * 外部のシミュレーター機能等から、現在のドキュメントに適用されている辞書データと設定を取得する
         */
        getEnvironmentData: (document) => {
            return (0, memoryCache_1.loadDictionary)(document, context);
        },
        /**
         * マクロエンジン等のアドオン向け: 解決先の独立辞書フォルダ1件分の
         * macro_rules.json / user_variables.json の生データを配列で返す
         * (独立辞書構成。階層・差分合成は無い。API名は互換のため維持)。
         */
        getDictionaryHierarchy: (document) => {
            return (0, memoryCache_1.getDictionaryHierarchy)(document, context);
        },
        /**
         * マクロ辞書編集アドオン向け最小API: 解決先の独立辞書フォルダ1件の
         * dataルート相対パスとdataルート絶対パスを返す (成立しない場合は null)。
         * 編集・検証・保存はアドオン側の責務。
         */
        getDictionaryLocation: (document) => {
            return (0, memoryCache_1.getDictionaryLocation)(document, context);
        },
        /**
         * アドオン (マクロ側の辞書編集等) が辞書を保存した後に呼ぶ
         * 辞書バックアップ保存。保存領域は拡張ごとに分かれるため、
         * 保存処理は本体側に一元化し、ここ経由で本体の
         * globalStorageUri へ現在バージョン名で上書き保存する。
         * 失敗時は例外を投げる (表示は呼び出し側の責務)。
         */
        saveDictionaryBackup: async () => {
            return (0, dictionaryBackup_1.saveDictionaryBackup)(context);
        },
        /**
         * アドオンが辞書ファイルを保存した後に呼ぶキャッシュ無効化。
         */
        invalidateDictionaryCache: () => {
            (0, memoryCache_1.clearDictionaryCache)();
            if (vscode.window.activeTextEditor) {
                const editor = vscode.window.activeTextEditor;
                void refreshWithDictionaryLoading(editor.document, () => {
                    (0, errorCheckerManager_1.updateDiagnostics)(editor.document, context, undefined, true);
                    (0, syntaxHighlighter_1.updateDecorations)(editor, context);
                    (0, hintProvider_1.updateHint)(editor, provider, context);
                }, { force: true });
            }
        }
    };
    // 💡 起動時: 旧バージョンの辞書バックアップがあれば上書きするか聞き、
    // その後そのバックアップを削除するか聞く (無ければ何も聞かない)。
    // activate をブロックしないよう待たずに実行する (公開APIの取得を
    // ダイアログ応答待ちにしない)。
    void (0, dictionaryBackup_1.promptRestoreOldDictionaryBackups)(context, async () => {
        (0, memoryCache_1.clearDictionaryCache)();
        (0, errorCheckerManager_1.clearAllInitialScanStates)();
        (0, hintProvider_2.clearEncodingCheckCache)();
        // 復旧でフォルダ構成が変わり得るため辞書一覧を取り直す
        dictPaths = scanDictionaries(dataDir);
        configProvider.setLanguages(dictPaths.map(p => ({ id: p, alias: p })));
        if (vscode.window.activeTextEditor) {
            const editor = vscode.window.activeTextEditor;
            await refreshWithDictionaryLoading(editor.document, () => {
                (0, errorCheckerManager_1.updateDiagnostics)(editor.document, context, undefined, true);
                (0, syntaxHighlighter_1.updateDecorations)(editor, context);
                (0, hintProvider_1.updateHint)(editor, provider, context);
            }, { force: true });
        }
    }).catch(error => {
        console.error('[GCode] 辞書バックアップの確認に失敗しました:', error);
        void vscode.window.showErrorMessage(`辞書バックアップの確認に失敗しました: ${error instanceof Error ? error.message : String(error)}`);
    });
    return publicApi; // 👈 これを外部へ公開
} // 👈 🚨 ここで activate 関数を正しく閉じています！これより下は独立した関数です。
// =========================================================================
// 🧩 独立した機能群（activateの外側）
// =========================================================================
function deactivate() {
    if (exports.diagnosticCollection) {
        exports.diagnosticCollection.dispose();
    }
    (0, syntaxHighlighter_1.disposeDecorations)();
}
//# sourceMappingURL=extension.js.map