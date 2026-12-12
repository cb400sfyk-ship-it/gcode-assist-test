"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.ImportViewProvider = void 0;
//importViewProvider.ts
const vscode = require("vscode");
const path = require("path");
const importViewHtml_1 = require("../views/importViewHtml");
const dictionaryManager_1 = require("../services/dictionaryManager");
class ImportViewProvider {
    _context;
    _onExcelImported;
    _onSaveComplete;
    _view;
    _manager;
    constructor(_context, 
    // 💡 変更：fileName を受け取れるように引数を追加
    _onExcelImported, _onSaveComplete) {
        this._context = _context;
        this._onExcelImported = _onExcelImported;
        this._onSaveComplete = _onSaveComplete;
        this._manager = new dictionaryManager_1.DictionaryManager(this._context);
    }
    resolveWebviewView(webviewView) {
        this._view = webviewView;
        webviewView.webview.options = { enableScripts: true };
        // 🔧修正：ディレクトリ取得を先に行い、HTML生成の引数に渡す
        const dataDir = path.join(this._context.extensionUri.fsPath, 'data');
        const machineDirs = this._manager.getDirectories(dataDir);
        webviewView.webview.html = (0, importViewHtml_1.getImportHtmlContent)(machineDirs);
        // ※元の webviewView.webview.postMessage({ command: 'init'... }); は削除
        webviewView.webview.onDidReceiveMessage(async (message) => {
            switch (message.command) {
                case 'importExcel':
                    // 💡 変更：fileName も渡す
                    this._onExcelImported(message.base64, message.fileName);
                    break;
                case 'saveDictionary':
                    await this._manager.saveDictionary(message.items, message.machineName, () => {
                        this._view?.webview.postMessage({ command: 'saveComplete' });
                        this._onSaveComplete();
                    }, this._view);
                    break;
                case 'showError':
                    vscode.window.showErrorMessage(message.message);
                    break;
            }
        });
    }
    addImportedItems(newItems) {
        if (this._view) {
            // 🔧修正：コマンド名を 'newItems' から 'addImportedItems' に統一
            this._view.webview.postMessage({ command: 'addImportedItems', items: newItems });
        }
    }
}
exports.ImportViewProvider = ImportViewProvider;
//# sourceMappingURL=importViewProvider.js.map