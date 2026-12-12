//importViewProvider.ts
import * as vscode from 'vscode';
import * as path from 'path';
import { getImportHtmlContent } from '../views/importViewHtml';
import { DictionaryManager } from '../services/dictionaryManager';

export class ImportViewProvider implements vscode.WebviewViewProvider {
    private _view?: vscode.WebviewView;
    private _manager: DictionaryManager;

    constructor(
        private readonly _context: vscode.ExtensionContext,
        // 💡 変更：fileName を受け取れるように引数を追加
        private readonly _onExcelImported: (base64Data: string, fileName?: string) => void,
        private readonly _onSaveComplete: () => void
    ) {
        this._manager = new DictionaryManager(this._context);
    }

    public resolveWebviewView(webviewView: vscode.WebviewView) {
        this._view = webviewView;
        webviewView.webview.options = { enableScripts: true };

        // 🔧修正：ディレクトリ取得を先に行い、HTML生成の引数に渡す
        const dataDir = path.join(this._context.extensionUri.fsPath, 'data');
        const machineDirs = this._manager.getDirectories(dataDir);
        webviewView.webview.html = getImportHtmlContent(machineDirs);

        // ※元の webviewView.webview.postMessage({ command: 'init'... }); は削除

        webviewView.webview.onDidReceiveMessage(async message => {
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

    public addImportedItems(newItems: any[]) {
        if (this._view) {
            // 🔧修正：コマンド名を 'newItems' から 'addImportedItems' に統一
            this._view.webview.postMessage({ command: 'addImportedItems', items: newItems });
        }
    }
}