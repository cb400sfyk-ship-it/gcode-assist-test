import * as vscode from 'vscode';

export class ConfigViewProvider implements vscode.WebviewViewProvider {
    private _view?: vscode.WebviewView;
    private _languages: { id: string, alias: string }[] = [];
    // 現在開いているファイルの解決済み辞書パス（表示追随専用。
    // 手動設定の保存はしない。ビュー未生成時に来た分も保持して生成後に送る）
    private _activeLangId: string = '';

    constructor(
        private readonly _extensionUri: vscode.Uri,
        private readonly _onLanguageChanged: (langId: string) => void
    ) { }

    public setLanguages(langs: { id: string, alias: string }[]) {
        this._languages = langs;
        // 項目から消えた辞書は保持しない (空欄)。
        if (!langs.some(lang => lang.id === this._activeLangId)) {
            this._activeLangId = '';
        }
        this._updateWebview();
    }

    public updateActiveLanguage(langId: string) {
        this._activeLangId = langId;
        if (this._view) {
            this._view.webview.postMessage({ type: 'updateActive', langId });
        }
    }

    public resolveWebviewView(
        webviewView: vscode.WebviewView,
        context: vscode.WebviewViewResolveContext,
        _token: vscode.CancellationToken,
    ) {
        this._view = webviewView;
        webviewView.webview.options = {
            enableScripts: true,
            localResourceRoots: [this._extensionUri]
        };

        webviewView.webview.html = this._getHtmlForWebview();

        webviewView.webview.onDidReceiveMessage(data => {
            switch (data.type) {
                case 'languageSelected':
                    this._onLanguageChanged(data.value);
                    break;
            }
        });

        this._updateWebview();
    }

    private _updateWebview() {
        if (this._view) {
            this._view.webview.postMessage({ type: 'setLanguages', languages: this._languages });
            // 項目を作り直すと選択が先頭に戻るため、空欄も含めて必ず再送する
            this._view.webview.postMessage({ type: 'updateActive', langId: this._activeLangId });
        }
    }

    private _getHtmlForWebview() {
        return `<!DOCTYPE html>
<html lang="ja">
<head>
    <meta charset="UTF-8">
    <meta name="viewport" content="width=device-width, initial-scale=1.0">
    <title>言語・辞書設定</title>
    <style>
        body { font-family: var(--vscode-font-family); padding: 5px 1px; color: var(--vscode-foreground); }
        label { display: block; margin-bottom: 1px; font-weight: 600; font-size: 0.95em; }
        select { 
            width: 100%; 
            padding: 6px; 
            margin-bottom: 0px; 
            background: var(--vscode-dropdown-background); 
            color: var(--vscode-dropdown-foreground); 
            border: 1px solid var(--vscode-dropdown-border); 
            border-radius: 2px;
        }
        .info { font-size: 0.85em; color: var(--vscode-descriptionForeground); line-height: 1.4; }
        button {
            width: 100%;
            padding: 6px;
            margin-top: 4px;
            background: var(--vscode-button-background);
            color: var(--vscode-button-foreground);
            border: none;
            border-radius: 2px;
            cursor: pointer;
        }
        button:hover { background: var(--vscode-button-hoverBackground); }
    </style>
</head>
<body>
    <label for="lang-select">NC機械（辞書）</label>
    <select id="lang-select">
        <option value="">読込中...</option>
    </select>
    <button id="lang-switch" type="button">切り替え</button>

    <script>
        const vscode = acquireVsCodeApi();
        const select = document.getElementById('lang-select');
        const switchButton = document.getElementById('lang-switch');

        window.addEventListener('message', event => {
            const message = event.data;
            if (message.type === 'setLanguages') {
                select.innerHTML = '';
                message.languages.forEach(lang => {
                    const option = document.createElement('option');
                    option.value = lang.id;
                    option.textContent = lang.alias;
                    select.appendChild(option);
                });
            } else if (message.type === 'updateActive') {
                // 特定できない時・項目に無い値では空欄にする。
                // 空の項目は足さず、未選択で表示する。
                if ([...select.options].some(o => o.value === message.langId)) {
                    select.value = message.langId;
                } else {
                    select.selectedIndex = -1;
                }
            }
        });

        switchButton.addEventListener('click', () => {
            if (!select.value) { return; }
            vscode.postMessage({
                type: 'languageSelected',
                value: select.value
            });
        });
    </script>
</body>
</html>`;
    }
}
