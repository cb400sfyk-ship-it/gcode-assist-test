// editViewProvider.ts
import * as vscode from 'vscode';
import * as path from 'path';
import { getHtmlContent } from '../views/editViewHtml';
import { DictionaryManager } from '../services/dictionaryManager';
import { exampleStyleMap } from '../syntax/syntaxHighlighter'; // 💡 追加: スタイルマップのインポート

export class EditViewProvider implements vscode.WebviewViewProvider {
    private _view?: vscode.WebviewView;
    private _pendingItems: any[] = [];
    private _manager: DictionaryManager;

    constructor(
        private readonly _context: vscode.ExtensionContext,
        private readonly _onSaveComplete: () => void
    ) {
        this._manager = new DictionaryManager(this._context);
        vscode.window.onDidChangeActiveTextEditor(editor => {
            if (this._pendingItems.length > 0) {
                this.showDepartureWarning();
            }
        });
    }

    public resolveWebviewView(webviewView: vscode.WebviewView) {
        this._view = webviewView;
        webviewView.webview.options = {
            enableScripts: true,
            localResourceRoots: [this._context.extensionUri]
        };

        const dataDir = path.join(this._context.extensionUri.fsPath, 'data');
        const machineDirs = this._manager.getDirectories(dataDir);
        
        // 💡 変更: マスターデータ(exampleStyleMap)をHTMLジェネレータに渡す
        webviewView.webview.html = getHtmlContent(machineDirs, exampleStyleMap);

        webviewView.webview.onDidReceiveMessage(async message => {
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

    public sendExistingDefinition(data: any, machineName: string) {
        if (this._view) {
            this._view.webview.postMessage({
                command: 'loadDefinition',
                data: data,
                machineName: machineName
            });
        }
    }

    public addImportedItems(newItems: any[]) {
        if (this._view) {
            this._view.webview.postMessage({
                command: 'addImportedItems',
                items: newItems
            });
        }
    }

    private async showDepartureWarning() {
        const choice = await vscode.window.showWarningMessage(
            "未反映の辞書データがあります。反映せずに移動すると変更は破棄されます。",
            { modal: true },
            "破棄してクリア", "キャンセル（編集に戻る）"
        );

        if (choice === "破棄してクリア") {
            this._pendingItems = [];
            this._view?.webview.postMessage({ command: 'saveComplete' });
        }
    }
}