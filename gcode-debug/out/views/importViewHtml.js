"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.getImportHtmlContent = getImportHtmlContent;
//importViewHtml.ts
// 🔧修正：引数に machineDirs: string[] を追加
function getImportHtmlContent(machineDirs) {
    return `
    <!DOCTYPE html>
    <html lang="ja">
    <head>
        <meta charset="UTF-8">
        <style>
            body { font-family: sans-serif; padding: 15px; color: var(--vscode-foreground); background: var(--vscode-sideBar-background); }
            .form-group { margin-bottom: 15px; }
            label { display: block; font-size: 0.85em; margin-bottom: 6px; font-weight: bold; }
            input[type="text"] { width: 100%; box-sizing: border-box; background: var(--vscode-input-background); color: var(--vscode-input-foreground); border: 1px solid var(--vscode-input-border); padding: 6px; border-radius: 3px; }
            
            /* ボタン群のレイアウト */
            .action-area { display: flex; flex-direction: column; gap: 8px; margin-bottom: 20px; padding-bottom: 15px; border-bottom: 1px solid var(--vscode-panel-border); }
            button { background: var(--vscode-button-background); color: var(--vscode-button-foreground); border: none; padding: 8px 12px; cursor: pointer; border-radius: 3px; font-weight: bold; transition: background 0.2s; }
            button:hover { background: var(--vscode-button-hoverBackground); }
            .btn-clear { background: var(--vscode-errorForeground); color: white; }
            .btn-clear:hover { background: #c53030; }
            
            /* 保留リストのレイアウト */
            .list-header { font-size: 0.85em; font-weight: bold; margin-bottom: 8px; color: var(--vscode-descriptionForeground); display: flex; justify-content: space-between; }
            .pending-item { background: var(--vscode-editor-background); border: 1px solid var(--vscode-panel-border); border-left: 3px solid var(--vscode-focusBorder); padding: 8px; margin-bottom: 8px; border-radius: 3px; position: relative; word-wrap: break-word; }
            .item-code { font-weight: bold; color: var(--vscode-symbolIcon-keywordForeground); font-size: 1.1em; }
            .item-title { font-size: 0.9em; margin-left: 8px; color: var(--vscode-foreground); }
            .item-type { font-size: 0.75em; padding: 2px 4px; background: var(--vscode-badge-background); color: var(--vscode-badge-foreground); border-radius: 3px; margin-left: 5px; }
            .delete-btn { position: absolute; top: 8px; right: 8px; background: transparent; color: var(--vscode-descriptionForeground); border: none; padding: 2px 6px; cursor: pointer; font-size: 1.2em; }
            .delete-btn:hover { color: var(--vscode-errorForeground); background: transparent; }
        </style>
    </head>
    <body>
        
        <div class="form-group">
            <label>1. 反映先フォルダ</label>
            <input list="machineList" id="machineName" placeholder="例: FANUC/MAKINO/a61nx">
            <datalist id="machineList"></datalist>
        </div>

        <div class="form-group">
            <label>2. 読込</label>
            <button onclick="document.getElementById('fileInput').click()" style="width: 100%;">📁 Excel / JSONファイルを選択</button>
            <input type="file" id="fileInput" accept=".xlsx,.json" style="display: none;" />
        </div>

        <div class="action-area">
            <button id="btnSave" onclick="saveData()">📥 辞書ファイルへ一括反映</button>
            <button id="btnClear" class="btn-clear" onclick="clearList()">🗑️ 一括キャンセル</button>
        </div>

        <div class="list-header">
            <span>インポート保留リスト</span>
            <span id="itemCount">0 件</span>
        </div>
        <div id="pendingList"></div>

        <script>
            const vscode = acquireVsCodeApi();
            let pendingItems = [];

            // 🔧修正：Edit側と同様に、変数展開でプルダウンを直接生成
            const machineDirs = ${JSON.stringify(machineDirs)};
            const datalist = document.getElementById('machineList');
            machineDirs.forEach(dir => {
                const option = document.createElement('option');
                option.value = dir;
                datalist.appendChild(option);
            });

            // 拡張機能からのメッセージ受信
            window.addEventListener('message', event => {
                const message = event.data;
                switch (message.command) {
                    // ※元の case 'init': は削除
                    
                    case 'addImportedItems': {
                        const newItems = message.items || [];
                        if (newItems.length === 0) break;
                        
                        // 最新データ（Excelの上の行）が上に来るように逆順で先頭に追加
                        const reversed = [...newItems].reverse();
                        reversed.forEach(item => pendingItems.unshift(item));
                        renderList();
                        break;
                    }
                    case 'saveComplete': {
                        pendingItems = [];
                        renderList();
                        break;
                    }
                }
            });

            // ファイル読み込み処理
            document.getElementById('fileInput').addEventListener('change', (e) => {
                if (e.target.files.length > 0) {
                    const file = e.target.files[0];
                    const fileName = file.name; // 💡 追加：ファイル名を取得
                    const reader = new FileReader();
                    reader.onload = (e) => {
                        const arrayBuffer = e.target.result;
                        const bytes = new Uint8Array(arrayBuffer);
                        let binary = '';
                        const len = bytes.byteLength;
                        for (let i = 0; i < len; i++) { binary += String.fromCharCode(bytes[i]); }
                        const base64 = window.btoa(binary);
                        vscode.postMessage({ command: 'importExcel', base64: base64, fileName: file.name });
                    };
                    reader.onerror = () => {
                        const reason = (reader.error && (reader.error.message || reader.error.name)) || 'ファイルを読めません。';
                        vscode.postMessage({ command: 'showError', message: '取込失敗（' + fileName + '）: ' + reason });
                    };
                    reader.readAsArrayBuffer(file);
                    e.target.value = ''; // 連続インポート用にリセット
                }
            });

            // リストの描画処理
            function renderList() {
                const listDiv = document.getElementById('pendingList');
                listDiv.innerHTML = '';
                document.getElementById('itemCount').innerText = pendingItems.length + ' 件';

                pendingItems.forEach(item => {
                    const div = document.createElement('div');
                    div.className = 'pending-item';
                    
                    const codeSpan = document.createElement('span');
                    codeSpan.className = 'item-code';
                    codeSpan.innerText = item.code || '不明';

                    const typeSpan = document.createElement('span');
                    typeSpan.className = 'item-type';
                    typeSpan.innerText = item.dictType === '__namePatterns__' ? '名前形式' : item.dictType === '__varsPatterns__' ? '番号帯' : item.dictType === '__structuredJson__' ? item.structuredType + ' 構造保持' : item.dictType || '辞書タイプ未指定（保存不可）';

                    const titleSpan = document.createElement('span');
                    titleSpan.className = 'item-title';
                    titleSpan.innerText = item.title ? '- ' + item.title : '';

                    const delBtn = document.createElement('button');
                    delBtn.className = 'delete-btn';
                    delBtn.innerText = '×';
                    delBtn.onclick = () => {
                        pendingItems = pendingItems.filter(i => i.id !== item.id);
                        renderList();
                    };

                    div.appendChild(codeSpan);
                    div.appendChild(typeSpan);
                    div.appendChild(titleSpan);
                    div.appendChild(delBtn);
                    listDiv.appendChild(div);
                });
            }

            // 保存処理
            function saveData() {
                const machineName = document.getElementById('machineName').value.trim();
                if (!machineName) {
                    vscode.postMessage({ command: 'showError', message: '反映先フォルダを選択してください。' });
                    return;
                }
                if (pendingItems.length === 0) {
                    vscode.postMessage({ command: 'showError', message: 'データがありません。' });
                    return;
                }
                vscode.postMessage({ command: 'saveDictionary', machineName: machineName, items: pendingItems });
            }

            // 一括クリア処理
            function clearList() {
                pendingItems = [];
                renderList();
            }
        </script>
    </body>
    </html>
    `;
}
//# sourceMappingURL=importViewHtml.js.map