"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.EditViewProvider = void 0;
// editViewProvider.ts
const vscode = require("vscode");
const path = require("path");
const editViewHtml_1 = require("../views/editViewHtml");
const dictionaryManager_1 = require("../services/dictionaryManager");
const syntaxHighlighter_1 = require("../syntax/syntaxHighlighter"); // 💡 追加: スタイルマップのインポート
class EditViewProvider {
    _context;
    _onSaveComplete;
    _view;
    _pendingItems = [];
    // ビュー未生成・破棄後に来た送信。生成時に一度だけ、来た順に渡す。
    _queuedMessages = [];
    _manager;
    constructor(_context, _onSaveComplete) {
        this._context = _context;
        this._onSaveComplete = _onSaveComplete;
        this._manager = new dictionaryManager_1.DictionaryManager(this._context);
        vscode.window.onDidChangeActiveTextEditor(editor => {
            if (this._pendingItems.length > 0) {
                this.showDepartureWarning();
            }
        });
    }
    resolveWebviewView(webviewView) {
        this._view = webviewView;
        webviewView.webview.options = {
            enableScripts: true,
            localResourceRoots: [this._context.extensionUri]
        };
        const dataDir = path.join(this._context.extensionUri.fsPath, 'data');
        const machineDirs = this._manager.getDirectories(dataDir);
        // 💡 変更: マスターデータ(exampleStyleMap)をHTMLジェネレータに渡す
        webviewView.webview.html = (0, editViewHtml_1.getHtmlContent)(machineDirs, syntaxHighlighter_1.exampleStyleMap, dataDir);
        webviewView.webview.onDidReceiveMessage(async (message) => {
            switch (message.command) {
                case 'updatePending': {
                    this._pendingItems = message.items;
                    break;
                }
                case 'saveDictionary': {
                    try {
                        await this._manager.saveDictionary(message.items, message.machineName, () => {
                            this._pendingItems = [];
                            this._view?.webview.postMessage({ command: 'saveComplete' });
                            this._onSaveComplete();
                        }, this._view);
                    }
                    catch (e) {
                        vscode.window.showErrorMessage(`辞書保存失敗（編集画面・反映先 ${String(message.machineName)}）: ${e?.message ?? e}`);
                    }
                    break;
                }
                case 'showError': {
                    vscode.window.showErrorMessage(message.message);
                    break;
                }
            }
        });
        webviewView.onDidDispose?.(() => {
            if (this._view === webviewView) {
                this._view = undefined;
            }
        });
        // 渡し済みは再生成でも再送しないよう、先に待ち行列から外す。
        for (const message of this._queuedMessages.splice(0)) {
            void webviewView.webview.postMessage(message);
        }
    }
    // 辞書復旧後、生成済み画面の辞書由来データだけを入れ替える。画面を
    // 作り直さないので保留と入力中は画面側に残る。未生成・破棄後は次回
    // 生成で現行を読むため送らず、復旧前の定義の送信待ちだけ落とす
    // (取込の保留は利用者の未保存分なので残す)。
    async refreshDictionaryData() {
        this._queuedMessages = this._queuedMessages.filter(m => m.command !== 'loadDefinition');
        if (!this._view) {
            return;
        }
        const dataDir = path.join(this._context.extensionUri.fsPath, 'data');
        const data = (0, editViewHtml_1.readEditDictionaryData)(this._manager.getDirectories(dataDir), dataDir);
        await this._view.webview.postMessage({ command: 'refreshDictionaryData', ...data });
    }
    sendExistingDefinition(data, machineName) {
        const message = {
            command: 'loadDefinition',
            data: data,
            machineName: machineName
        };
        if (this._view) {
            void this._view.webview.postMessage(message);
            return;
        }
        // ヒント更新のたびに来て、画面のフォームは1件だけ。
        // 未生成中は古い定義を溜めず、最新分だけを最後の位置に残す。
        this._queuedMessages = this._queuedMessages.filter(m => m.command !== 'loadDefinition');
        this._queuedMessages.push(message);
    }
    async showDepartureWarning() {
        const choice = await vscode.window.showWarningMessage("未反映データがあります。移動すると破棄されます。", { modal: true }, "破棄してクリア", "キャンセル");
        if (choice === "破棄してクリア") {
            this._pendingItems = [];
            // 保存完了とは別通知。失敗した保存の未保存分を画面の現在値にしない。
            this._view?.webview.postMessage({ command: 'discardPending' });
        }
    }
}
exports.EditViewProvider = EditViewProvider;
//# sourceMappingURL=editViewProvider.js.map