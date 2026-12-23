"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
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
const importViewProvider_1 = require("./providers/importViewProvider");
const memoryCache_1 = require("./services/memoryCache");
const dictionaryManager_1 = require("./services/dictionaryManager");
const dictionaryJson_1 = require("./parts/dictionaryJson");
const errorCheckerManager_1 = require("./errorChecker/errorCheckerManager");
const hintProvider_2 = require("./providers/hintProvider");
const syntaxHighlighter_1 = require("./syntax/syntaxHighlighter");
let editViewProvider;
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
    // 言語と有効／無効は package.json の宣言から読む。制御盤名は直書きしない。
    let targetLanguages = [];
    let quickPickItems = [];
    const languageMap = new Map();
    const packageJSON = context.extension.packageJSON;
    const declaredLanguages = (0, environmentResolver_1.getDeclaredLanguages)(packageJSON);
    for (const lang of declaredLanguages) {
        languageMap.set(lang.id, {
            alias: lang.aliases?.[0] || lang.id,
            encoding: (0, environmentResolver_1.getLanguageEncoding)(lang.id)
        });
    }
    const refreshLanguageLists = () => {
        const enabled = (0, environmentResolver_1.getEnabledLanguages)(packageJSON);
        targetLanguages = enabled.map(lang => lang.id);
        quickPickItems = enabled.map(lang => {
            const info = languageMap.get(lang.id);
            return { label: `${info.alias} : ${info.encoding}`, description: lang.id };
        });
    };
    refreshLanguageLists();
    let refreshDictionaryDropdown = () => { };
    // 💡 NC専用のステータスバーとコマンドの登録
    const statusBarItem = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Right, 100);
    statusBarItem.command = 'gcode.selectMachineLanguage';
    statusBarItem.tooltip = 'NC言語を切り替える';
    context.subscriptions.push(statusBarItem);
    // 💡 修正箇所：タブ切り替え時の強制上書き合戦を防ぐため、初回のみ強制するURIリスト
    const enforcedUris = new Set();
    const pendingEnforcedDeletes = new Map();
    const manualLanguageUris = new Set();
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
            placeHolder: 'NC言語を選択'
        });
        if (selected && selected.description && vscode.window.activeTextEditor) {
            const doc = vscode.window.activeTextEditor.document;
            enforcedUris.add(doc.uri.toString()); // ユーザー手動選択を保護
            manualLanguageUris.add(doc.uri.toString());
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
        const pendingDelete = pendingEnforcedDeletes.get(uriString);
        if (pendingDelete !== undefined) {
            // 言語変更でも close/open が対で来る。実際の終了ではないので
            // 判別済みを残し、手動言語をファイル名判別で上書きしない。
            clearTimeout(pendingDelete);
            pendingEnforcedDeletes.delete(uriString);
        }
        else if (!enforcedUris.has(uriString)) {
            // まだこのセッションで言語の強制判定をやっていない場合のみ実行
            enforcedUris.add(uriString);
            (0, environmentResolver_1.enforceCorrectLanguageId)(doc);
        }
        if (vscode.window.activeTextEditor && vscode.window.activeTextEditor.document === doc) {
            updateStatusBarItem(doc);
        }
    }));
    // 実際に閉じられたら判別済みだけ消し、開き直しで再判別する。
    // 言語変更の close は直後の open で取り消される。
    // あわせて、その文書だけの記録 (診断の状態、手動の辞書割当、
    // プログラム名キャッシュ) も、実際に閉じたままのときだけ消す。
    const pendingCloseCleanups = new Map();
    context.subscriptions.push(vscode.workspace.onDidCloseTextDocument((doc) => {
        const uriString = doc.uri.toString();
        if (enforcedUris.has(uriString)) {
            clearTimeout(pendingEnforcedDeletes.get(uriString));
            pendingEnforcedDeletes.set(uriString, setTimeout(() => {
                pendingEnforcedDeletes.delete(uriString);
                if (!vscode.workspace.textDocuments.some(d => d.uri.toString() === uriString)) {
                    enforcedUris.delete(uriString);
                }
            }, 0));
        }
        clearTimeout(pendingCloseCleanups.get(uriString));
        pendingCloseCleanups.set(uriString, setTimeout(() => {
            pendingCloseCleanups.delete(uriString);
            if (vscode.workspace.textDocuments.some(d => d.uri.toString() === uriString)) {
                return;
            }
            (0, errorCheckerManager_1.forgetDocumentDiagnostics)(doc.uri);
            if ((0, memoryCache_1.getManualDictionaryPath)(uriString) !== undefined) {
                (0, memoryCache_1.setManualDictionaryPath)(uriString, null);
            }
        }, 0));
    }));
    // 💡 タブ切り替え時は強制上書き（enforceCorrectLanguageId）を実行しない！
    context.subscriptions.push(vscode.window.onDidChangeActiveTextEditor((editor) => {
        // UIの更新などは後続ループ等で処理されるため、ここでは何もしない
        updateStatusBarItem(editor?.document);
    }));
    // 起動前から開いていた非アクティブ文書も初回だけ判別する。
    // 拡張子なしは VS Code の言語登録だけでは決まらないため。
    for (const doc of vscode.workspace.textDocuments) {
        const uriString = doc.uri.toString();
        if (!enforcedUris.has(uriString)) {
            enforcedUris.add(uriString);
            (0, environmentResolver_1.enforceCorrectLanguageId)(doc);
        }
    }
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
    context.subscriptions.push((0, errorCheckerManager_1.initDiagnosticCollection)());
    // 辞書の供給と、保存後のキャッシュ消去の依頼先を各枝へ登録する
    (0, errorCheckerManager_1.setDictionaryLoader)(memoryCache_1.loadDictionary);
    (0, errorCheckerManager_1.setDictionaryTargetPeeker)(memoryCache_1.peekDictionaryTarget);
    (0, syntaxHighlighter_1.setDictionaryLoader)(memoryCache_1.loadDictionary);
    (0, hintProvider_1.setDictionaryService)({ loadDictionary: memoryCache_1.loadDictionary, isDictionaryLoadPending: memoryCache_1.isDictionaryLoadPending, getExtensionConfig: memoryCache_1.getExtensionConfig, getManualDictionaryPath: memoryCache_1.getManualDictionaryPath, peekDictionaryTarget: memoryCache_1.peekDictionaryTarget });
    (0, dictionaryManager_1.setCacheInvalidationHandler)(() => (0, memoryCache_1.clearDictionaryCache)());
    const provider = new hintProvider_1.GCodeHintProvider(context);
    (0, hintProvider_1.setDiagnosticsReader)((uri) => (0, errorCheckerManager_1.getDocumentDiagnostics)(uri));
    (0, hintProvider_1.setCheckRefreshHandler)((editor, ranges, forceFull) => {
        (0, errorCheckerManager_1.updateDiagnostics)(editor.document, context, ranges, forceFull);
        (0, syntaxHighlighter_1.updateDecorations)(editor, context);
    });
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
    let visibleDictPaths = [];
    const configProvider = new configViewProvider_1.ConfigViewProvider(context.extensionUri, async (dictPath) => {
        // 空欄は「特定できない」表示で、切り替え指示ではない。
        // 前の機械を固定せず、手動割当も消さない。
        if (!dictPath) {
            return;
        }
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
            vscode.window.showInformationMessage('NCファイルを開いてください。');
        }
    });
    context.subscriptions.push(vscode.window.registerWebviewViewProvider('gcode.configView', configProvider, {
        webviewOptions: { retainContextWhenHidden: true }
    }));
    refreshDictionaryDropdown = () => {
        visibleDictPaths = dictPaths.filter(p => targetLanguages.includes(p.split('/')[0]));
        configProvider.setLanguages(visibleDictPaths.map(p => ({ id: p, alias: p })));
    };
    refreshDictionaryDropdown();
    // プルダウン表示追随の実体。解決済み辞書パス (peekDictionaryTarget の
    // name = segments の '/' 区切り。dbPath は既定辞書では言語IDのみで
    // 項目idと一致しないため使わない) が項目に在るときだけ表示を合わせる。
    // 特定できないファイル (制御盤汎用の空解決・NC以外) やアクティブ文書が
    // 無いときは空欄にする。前の機械名を残すと、実際に使われている辞書と
    // 食い違い、そのまま切り替えを押した時に前の機械を手動固定してしまう。
    // setManualDictionaryPath は呼ばない (表示追随のみ)。
    syncConfigDropdown = (document) => {
        const resolvedPath = document ? (0, memoryCache_1.peekDictionaryTarget)(document, context).name : '';
        configProvider.updateActiveLanguage(visibleDictPaths.includes(resolvedPath) ? resolvedPath : '');
    };
    syncConfigDropdown(vscode.window.activeTextEditor?.document);
    // 💡 辞書バックアップ (バージョンアップ対策)
    // 保存タイミングは編集画面・インポート画面からの保存完了時だけ。
    // 起動時の保存はしない。失敗は握り潰さず表示する (辞書自体の保存は
    // 完了しているため、その旨を文面で分ける)。
    const backupDictionaryAfterSave = () => {
        void (0, dictionaryManager_1.saveDictionaryBackupFile)(context).catch(error => {
            console.error('[GCode] 辞書バックアップの保存に失敗しました:', error);
            void vscode.window.showErrorMessage(`辞書は保存済み。バックアップ失敗: ${error instanceof Error ? error.message : String(error)}`);
        });
    };
    // 💡 辞書マネージャーの登録
    editViewProvider = new editViewProvider_1.EditViewProvider(context, () => {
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
    (0, hintProvider_1.setEditViewOpener)((data, machineName) => editViewProvider.sendExistingDefinition(data, machineName));
    context.subscriptions.push(vscode.window.registerWebviewViewProvider("gcode.editView", editViewProvider, {
        webviewOptions: { retainContextWhenHidden: true }
    }));
    // 💡 エンコーディング設定変更の監視イベント
    context.subscriptions.push(vscode.workspace.onDidChangeConfiguration(async (e) => {
        // settings.json の同時編集では1回の通知に複数の設定が入る。
        // 関係する群を先に全部拾い、キャッシュ破棄→言語再判別→
        // 診断・色→ヒントの順で、文書ごとの更新を1回にまとめる。
        const controllersChanged = (0, environmentResolver_1.getControllerSettingKeys)(packageJSON).some(key => e.affectsConfiguration(key));
        const encodingChanged = e.affectsConfiguration('files.encoding');
        const memoryCacheChanged = e.affectsConfiguration('gcode.useMemoryCache');
        const highlightChanged = e.affectsConfiguration('gcode.highlight');
        const validatorsChanged = e.affectsConfiguration('gcode.validators') || e.affectsConfiguration('gcode.checkMode');
        if (!controllersChanged && !encodingChanged && !memoryCacheChanged && !highlightChanged && !validatorsChanged) {
            return;
        }
        if (controllersChanged) {
            (0, memoryCache_1.removeDisabledManualDictionaryPaths)();
            refreshLanguageLists();
            refreshDictionaryDropdown();
        }
        // キャッシュOFFへの切替では保持分を捨てる (ONは次回ロードから)。
        if (controllersChanged || encodingChanged || memoryCacheChanged) {
            (0, memoryCache_1.clearDictionaryCache)();
        }
        if (controllersChanged || encodingChanged) {
            (0, errorCheckerManager_1.clearAllInitialScanStates)();
            (0, hintProvider_2.clearEncodingCheckCache)();
        }
        const targetUris = new Set();
        if (controllersChanged) {
            // 裏で開いている実文書も、アクティブ文書と同じ規則で
            // 再判別する。仮想文書・Untitledは、従来どおり
            // アクティブだった場合だけを対象にする。
            const initialActiveUri = vscode.window.activeTextEditor?.document.uri.toString();
            for (const doc of vscode.workspace.textDocuments) {
                const scheme = doc.uri.scheme;
                if (doc.uri.toString() === initialActiveUri
                    || (!doc.isUntitled && (!scheme || scheme === 'file' || scheme === 'vscode-remote'))) {
                    targetUris.add(doc.uri.toString());
                }
            }
            if (initialActiveUri) {
                targetUris.add(initialActiveUri);
            }
            for (const uri of targetUris) {
                // 言語変更や終了で文書実体が入れ替わり得るため、
                // 処理する時点で開いている実体を取り直す。
                const doc = vscode.workspace.textDocuments.find(d => d.uri.toString() === uri)
                    ?? (uri === initialActiveUri ? vscode.window.activeTextEditor?.document : undefined);
                if (!doc) {
                    continue;
                }
                enforcedUris.add(uri);
                const manualPath = (0, memoryCache_1.getManualDictionaryPath)(uri);
                let languageId;
                if (manualPath) {
                    languageId = manualPath.split(/[\\/]/)[0];
                }
                else if (!(manualLanguageUris.has(uri) && targetLanguages.includes(doc.languageId))) {
                    manualLanguageUris.delete(uri);
                    const resolved = (0, environmentResolver_1.resolveLanguageId)(doc);
                    if (resolved) {
                        languageId = resolved;
                    }
                    else if (declaredLanguages.some(lang => lang.id === doc.languageId)) {
                        languageId = 'plaintext';
                    }
                }
                if (languageId && doc.languageId !== languageId) {
                    await vscode.languages.setTextDocumentLanguage(doc, languageId);
                }
            }
        }
        // 出し直す範囲を群ごとに足し、同じ文書・同じエディタは1回にする。
        // 制御盤: 表示中の対象文書。文字コードと検査: 画面外・裏に古い
        // 波線が残らないよう開いた文書全部を全文。色と文字コード:
        // 分割相手も含む表示中全部。Manualで止まるのは文字入力時の
        // 自動検査だけで、設定変更そのものは検査する。
        const activeEditor = vscode.window.activeTextEditor;
        const activeUri = activeEditor?.document.uri.toString();
        const visibleEditors = [...vscode.window.visibleTextEditors];
        if (activeEditor && !visibleEditors.includes(activeEditor)) {
            visibleEditors.push(activeEditor);
        }
        const diagDocs = new Map();
        const decorEditors = new Map();
        const addDiag = (doc) => diagDocs.set(doc.uri.toString(), doc);
        const addDecor = (editor) => {
            const uri = editor.document.uri.toString();
            const editors = decorEditors.get(uri) ?? [];
            if (!editors.includes(editor)) {
                editors.push(editor);
            }
            decorEditors.set(uri, editors);
        };
        if (controllersChanged) {
            for (const editor of visibleEditors) {
                if (targetUris.has(editor.document.uri.toString())) {
                    addDiag(editor.document);
                    addDecor(editor);
                }
            }
        }
        if (encodingChanged || validatorsChanged) {
            for (const doc of vscode.workspace.textDocuments) {
                addDiag(doc);
            }
        }
        if (encodingChanged || highlightChanged) {
            for (const editor of visibleEditors) {
                addDecor(editor);
            }
        }
        // 辞書ロード中表示は最新分だけが担うため、表示更新は並行させず、
        // ヒントがアクティブ文書に残るようアクティブを最後にする。
        const uris = [...new Set([...diagDocs.keys(), ...decorEditors.keys()])]
            .sort((a, b) => Number(a === activeUri) - Number(b === activeUri));
        for (const uri of uris) {
            const editors = decorEditors.get(uri) ?? [];
            const doc = diagDocs.get(uri) ?? editors[0].document;
            if (editors.length === 0 && uri !== activeUri) {
                (0, errorCheckerManager_1.updateDiagnostics)(doc, context, undefined, true);
                continue;
            }
            if (controllersChanged && uri === activeUri) {
                updateStatusBarItem(doc);
            }
            await refreshWithDictionaryLoading(doc, () => {
                if (diagDocs.has(uri)) {
                    (0, errorCheckerManager_1.updateDiagnostics)(doc, context, undefined, true);
                }
                for (const editor of editors) {
                    (0, syntaxHighlighter_1.updateDecorations)(editor, context);
                }
            }, { force: true });
            if (controllersChanged && uri === activeUri) {
                updateStatusBarItem(doc);
            }
        }
        // 手動用の再検査ボタンはヒント表示の checkMode で出る。
        if ((controllersChanged || encodingChanged || validatorsChanged) && activeEditor) {
            (0, hintProvider_1.updateHint)(activeEditor, provider, context);
        }
        // 項目の作り直し後も、現在の文書で表示を決める (アクティブが
        // 無ければ空欄。表示更新の対象が無かった場合もここで合わせる)。
        if (controllersChanged) {
            syncConfigDropdown(vscode.window.activeTextEditor?.document);
        }
    }));
    // 💡 エディタ監視イベントの登録
    context.subscriptions.push(vscode.workspace.onDidChangeTextDocument(e => {
        // 範囲キャッシュへの反映は同期的に先に済ませる (表示外の文書や
        // 辞書ロード待ちでも版をずらさない)。
        (0, syntaxHighlighter_1.applyDecorationRangeEdits)(e.document, e.contentChanges);
        const { checkMode } = (0, memoryCache_1.getExtensionConfig)();
        const activeEditor = vscode.window.activeTextEditor;
        const visibleRanges = activeEditor && activeEditor.document === e.document ? activeEditor.visibleRanges : undefined;
        // 塗り直しはこの文書を表示しているエディタごとの表示範囲だけ
        // (前後50行は色分け側の現行設定)。開いた時・辞書や設定の切替
        // 等の初回・全体経路は従来どおり全体を塗る。
        const editors = vscode.window.visibleTextEditors.filter(editor => editor.document === e.document);
        if (activeEditor && activeEditor.document === e.document && !editors.includes(activeEditor)) {
            editors.push(activeEditor);
        }
        // Manual は色だけ追随させる。表示が無ければ診断も読込も走らせない。
        if (checkMode === 'Manual' && editors.length === 0) {
            return;
        }
        const work = () => {
            if (checkMode !== 'Manual') {
                (0, errorCheckerManager_1.updateDiagnostics)(e.document, context, visibleRanges);
            }
            for (const editor of editors) {
                if (editor.document === e.document && editor.visibleRanges.length > 0) {
                    (0, syntaxHighlighter_1.updateDecorations)(editor, context, editor.visibleRanges);
                }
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
        else {
            syncConfigDropdown(undefined);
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
        await (0, dictionaryManager_1.exportDictionaryTemplate)();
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
            await vscode.window.showWarningMessage('マクロエンジン拡張が見つかりません。');
        }
    }));
    // 💡 インポート専用プロバイダの登録
    // ※ importViewProviderの引数にキャッシュクリア用コールバック（3つ目の引数）も追加されています
    // 💡 インポート専用プロバイダの登録
    const importProvider = new importViewProvider_1.ImportViewProvider(context, async (base64Data, fileName) => {
        try {
            await vscode.window.withProgress({
                location: vscode.ProgressLocation.Notification,
                title: "読込中…",
                cancellable: false
            }, async () => {
                const parsedItems = await (0, dictionaryManager_1.parseImportExcel)(base64Data, fileName);
                if (parsedItems.length > 0) {
                    // ⭕ 修正箇所：editViewProvider ではなく、自分自身の画面(importProvider)にデータを送る
                    importProvider.addImportedItems(parsedItems);
                    vscode.window.showInformationMessage(`${parsedItems.length}件を読込。確認して反映してください。`);
                }
                else {
                    vscode.window.showWarningMessage('有効なデータがありません。');
                }
            });
        }
        catch (e) {
            await vscode.window.showErrorMessage(`取込失敗（${fileName || 'ファイル名なし'}）: ${e?.message ?? e}`);
        }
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
                            && segments[0] === newLanguageId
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
                // 1.6 成功した言語指定は手動選択と同じ扱いで、開いている間
                // 保持する。辞書を固定しない指定でも、無関係な制御盤スイッチ
                // 変更でファイル名判別へ戻さない。指定制御盤自体を切れば
                // 手動と同じく再判別し、実際に閉じて開き直せばファイル名で
                // 判別する。検証失敗・未登録言語はここへ来ないので残らない。
                enforcedUris.add(document.uri.toString());
                manualLanguageUris.add(document.uri.toString());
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
         * アドオン向け: dataルート相対パスで指定したフォルダの辞書
         * ファイル状態と、辞書フォルダからdataルートまでの
         * settings.json 全段を返す (不正な指定は null)。成立判定・
         * 合成はしない。data はキャッシュ実体で書き換え禁止。同じ
         * 戻りへ validatedVars.namePatterns (宣言1件単位の検証結果と
         * 個別登録の重なり。コピー) と settings 候補ごとの axisOrder
         * 検証結果も付ける。access の意味判定・必須化は本体ではしない。
         */
        getDictionaryFiles: (relativePath) => {
            return (0, memoryCache_1.getDictionaryFiles)(relativePath, context);
        },
        /**
         * アドオン向け: プログラム本文のバイト列を、その言語の宣言
         * 文字コードで非fatalに復号する。未知の文字コード名は例外。
         */
        decodeProgramText: (languageId, bytes) => {
            return (0, dictionaryJson_1.decodeProgramText)(languageId, bytes);
        },
        /**
         * アドオン (マクロ側の辞書編集等) が辞書を保存した後に呼ぶ
         * 辞書バックアップ保存。保存領域は拡張ごとに分かれるため、
         * 保存処理は本体側に一元化し、ここ経由で本体の
         * globalStorageUri へ現在バージョン名で上書き保存する。
         * 失敗時は例外を投げる (表示は呼び出し側の責務)。
         */
        saveDictionaryBackup: async () => {
            return (0, dictionaryManager_1.saveDictionaryBackupFile)(context);
        },
        /**
         * アドオンが指定した独立辞書・原文1行・桁で、ヒント詳細だけを追従させる。
         * 呼ばれた時だけ動き、文書から辞書を再解決しない。カーソル、ファイル、
         * 辞書割当、診断、色付け、一覧、編集画面には触れない。不正な指定は false。
         */
        showHintDetailForDictionaryLine: (request) => {
            if (!request || typeof request.dictionaryPath !== 'string'
                || typeof request.lineText !== 'string'
                || /[\r\n]/.test(request.lineText)
                || !Number.isInteger(request.character)
                || request.character < 0 || request.character > request.lineText.length) {
                return false;
            }
            let selectedRange;
            if (request.selection !== undefined) {
                const { start, end } = request.selection ?? {};
                if (!Number.isInteger(start) || !Number.isInteger(end)
                    || start < 0 || start >= end || end > request.lineText.length) {
                    return false;
                }
                selectedRange = { start, end };
            }
            const loaded = (0, memoryCache_1.loadDictionaryByRelativePath)(request.dictionaryPath, context);
            if (!loaded) {
                return false;
            }
            provider.showExternalHintDetail((0, hintProvider_1.lookupExternalHintDetail)(loaded, request.lineText, request.character, selectedRange));
            return true;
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
    void (0, dictionaryManager_1.promptOldDictionaryBackupRestore)(context, async () => {
        (0, memoryCache_1.clearDictionaryCache)();
        (0, errorCheckerManager_1.clearAllInitialScanStates)();
        (0, hintProvider_2.clearEncodingCheckCache)();
        // 復旧でフォルダ構成が変わり得るため辞書一覧を取り直す
        dictPaths = scanDictionaries(dataDir);
        refreshDictionaryDropdown();
        await editViewProvider.refreshDictionaryData();
        if (vscode.window.activeTextEditor) {
            const editor = vscode.window.activeTextEditor;
            await refreshWithDictionaryLoading(editor.document, () => {
                (0, errorCheckerManager_1.updateDiagnostics)(editor.document, context, undefined, true);
                (0, syntaxHighlighter_1.updateDecorations)(editor, context);
                (0, hintProvider_1.updateHint)(editor, provider, context, false); // 編集欄の入力中を上書きしない
            }, { force: true });
        }
    }).catch(error => {
        console.error('[GCode] バックアップ確認失敗:', error);
        void vscode.window.showErrorMessage(`バックアップ確認失敗: ${error instanceof Error ? error.message : String(error)}`);
    });
    return publicApi; // 👈 これを外部へ公開
} // 👈 🚨 ここで activate 関数を正しく閉じています！これより下は独立した関数です。
// =========================================================================
// 🧩 独立した機能群（activateの外側）
// =========================================================================
function deactivate() {
    (0, errorCheckerManager_1.disposeDiagnosticCollection)();
    (0, syntaxHighlighter_1.disposeDecorations)();
}
//# sourceMappingURL=extension.js.map