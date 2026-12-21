//importViewProvider.ts
import * as vscode from 'vscode';
import * as path from 'path';
import { getImportHtmlContent } from '../views/importViewHtml';
import { DictionaryManager } from '../services/dictionaryManager';

export class ImportViewProvider implements vscode.WebviewViewProvider {
    private _view?: vscode.WebviewView;
    private _manager: DictionaryManager;
    // ビュー未生成・破棄後に来た取込。生成時に一度だけ、来た順に渡す。
    private _queuedMessages: any[] = [];

    constructor(
        private readonly _context: vscode.ExtensionContext,
        // 💡 変更：fileName を受け取れるように引数を追加
        private readonly _onExcelImported: (base64Data: string, fileName?: string) => Promise<void>,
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
                    await this._onExcelImported(message.base64, message.fileName);
                    break;
                case 'saveDictionary':
                    try {
                        await this._manager.saveDictionary(message.items, message.machineName, () => {
                            this._view?.webview.postMessage({ command: 'saveComplete' });
                            this._onSaveComplete();
                        }, this._view);
                    } catch (e: any) {
                        vscode.window.showErrorMessage(`辞書保存失敗（取込画面・反映先 ${String(message.machineName)}）: ${e?.message ?? e}`);
                    }
                    break;
                case 'showError':
                    vscode.window.showErrorMessage(message.message);
                    break;
            }
        });

        webviewView.onDidDispose?.(() => {
            if (this._view === webviewView) { this._view = undefined; }
        });

        // 渡し済みは再生成でも再送しないよう、先に待ち行列から外す。
        for (const message of this._queuedMessages.splice(0)) {
            void webviewView.webview.postMessage(message);
        }
    }

    public addImportedItems(newItems: any[]) {
        const message = { command: 'addImportedItems', items: newItems };
        if (this._view) {
            void this._view.webview.postMessage(message);
        } else {
            this._queuedMessages.push(message);
        }
    }
}