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
        webviewView.webview.html = (0, editViewHtml_1.getHtmlContent)(machineDirs, syntaxHighlighter_1.exampleStyleMap);
        webviewView.webview.onDidReceiveMessage(async (message) => {
            switch (message.command) {
                case 'updatePending': {
                    this._pendingItems = message.items;
                    break;
                }
                case 'saveDictionary': {
                    await this._manager.saveDictionary(message.items, message.machineName, () => {
                        this._pendingItems = [];
                        this._view?.webview.postMessage({ command: 'saveComplete' });
                        this._onSaveComplete();
                    }, this._view);
                    break;
                }
                case 'exportTemplate': {
                    vscode.window.showInformationMessage("Excel雛形出力機能は現在準備中です。");
                    break;
                }
            }
        });
    }
    sendExistingDefinition(data, machineName) {
        if (this._view) {
            this._view.webview.postMessage({
                command: 'loadDefinition',
                data: data,
                machineName: machineName
            });
        }
    }
    addImportedItems(newItems) {
        if (this._view) {
            this._view.webview.postMessage({
                command: 'addImportedItems',
                items: newItems
            });
        }
    }
    async showDepartureWarning() {
        const choice = await vscode.window.showWarningMessage("未反映の辞書データがあります。反映せずに移動すると変更は破棄されます。", { modal: true }, "破棄してクリア", "キャンセル（編集に戻る）");
        if (choice === "破棄してクリア") {
            this._pendingItems = [];
            this._view?.webview.postMessage({ command: 'saveComplete' });
        }
    }
}
exports.EditViewProvider = EditViewProvider;
//# sourceMappingURL=editViewProvider.js.map