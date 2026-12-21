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
    // ビュー未生成・破棄後に来た取込。生成時に一度だけ、来た順に渡す。
    _queuedMessages = [];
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
                    await this._onExcelImported(message.base64, message.fileName);
                    break;
                case 'saveDictionary':
                    try {
                        await this._manager.saveDictionary(message.items, message.machineName, () => {
                            this._view?.webview.postMessage({ command: 'saveComplete' });
                            this._onSaveComplete();
                        }, this._view);
                    }
                    catch (e) {
                        vscode.window.showErrorMessage(`辞書保存失敗（取込画面・反映先 ${String(message.machineName)}）: ${e?.message ?? e}`);
                    }
                    break;
                case 'showError':
                    vscode.window.showErrorMessage(message.message);
                    break;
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
    addImportedItems(newItems) {
        const message = { command: 'addImportedItems', items: newItems };
        if (this._view) {
            void this._view.webview.postMessage(message);
        }
        else {
            this._queuedMessages.push(message);
        }
    }
}
exports.ImportViewProvider = ImportViewProvider;
//# sourceMappingURL=importViewProvider.js.map