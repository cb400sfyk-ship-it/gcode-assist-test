"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.getHtmlContent = getHtmlContent;
// editViewHtml.ts
function getHtmlContent(machineDirs, styleMap) {
    const styleMapJson = JSON.stringify(styleMap);
    return `
    <!DOCTYPE html>
    <html lang="ja">
    <head>
        <meta charset="UTF-8">
        <style>
            body { font-family: sans-serif; padding: 10px; color: var(--vscode-foreground); background: var(--vscode-sideBar-background); }
            .form-group { margin-bottom: 12px; }
            .form-row { display: flex; align-items: center; gap: 8px; margin-bottom: 10px; }
            .form-row > div { flex: 1; min-width: 0; }
            label { display: block; font-size: 0.85em; margin-bottom: 4px; font-weight: bold; opacity: 0.9; }
            
            .required-label { color: var(--vscode-errorForeground); margin-left: 6px; font-weight: bold; font-size: 0.9em; }
            
            .checkbox-label { display: inline; font-size: 0.85em; font-weight: bold; cursor: pointer; }
            input, select, textarea { width: 100%; box-sizing: border-box; background: var(--vscode-input-background); color: var(--vscode-input-foreground); border: 1px solid var(--vscode-input-border); padding: 6px; border-radius: 3px; }
            input[type="checkbox"] { width: auto; cursor: pointer; }
            
            .header-panel { background: var(--vscode-welcomePage-tileBackground, rgba(0,0,0,0.2)); border: 1px solid var(--vscode-panel-border); padding: 10px; border-radius: 4px; margin-bottom: 15px; }
            
            /* 🌐 ボタンのベーススタイル */
            button { color: #ffffff; border: none; padding: 8px 12px; cursor: pointer; width: 100%; border-radius: 2px; font-weight: bold; transition: background-color 0.1s ease, transform 0.05s ease; }
            button:disabled { opacity: 0.4; cursor: not-allowed; background-color: #555555 !important; color: #aaaaaa !important; transform: none !important; }
            #saveBtn { background-color: #007acc; }
            #saveBtn:hover:not(:disabled) { background-color: #0098ff; } 
            #saveBtn:active:not(:disabled) { transform: translateY(1px); background-color: #005f9e; } 
            .tempSaveBtn { background-color: #2ea043; }
            .tempSaveBtn:hover:not(:disabled) { background-color: #3fb950; }
            .tempSaveBtn:active:not(:disabled) { transform: translateY(1px); background-color: #238636; }
            .clearBtn { background-color: #444444; }
            .clearBtn:hover:not(:disabled) { background-color: #555555; }
            .clearBtn:active:not(:disabled) { transform: translateY(1px); background-color: #333333; }
            #clearListBtn { background-color: #da3633; margin-top: 10px; }
            #clearListBtn:hover:not(:disabled) { background-color: #f85149; }
            #clearListBtn:active:not(:disabled) { transform: translateY(1px); background-color: #b62324; }
            
            .action-bar { display: flex; gap: 8px; margin: 12px 0; }
            .section-title { font-size: 0.9em; font-weight: bold; margin: 18px 0 8px 0; padding-bottom: 3px; border-bottom: 1px solid var(--vscode-panel-border); color: var(--vscode-textLink-foreground); }
            
            /* 🏰 【アコーディオン】 */
            .main-accordion { border: 1px solid #000000; border-radius: 3px; margin-bottom: 8px; background-color: #9ead2d9c; overflow: hidden; }
            .main-accordion > summary { padding: 8px 12px; font-size: 0.9em; font-weight: bold; cursor: pointer; background-color: #bb2b51b9; color: #ffffff; user-select: none; outline: none; }
            .main-accordion > summary:hover { background-color: #9ead2d25; }
            .main-content { padding: 5px; }

            .asub-accordion { border: 1px solid #00000000; border-radius: 1px; margin-bottom: 8px; background-color: #0c23a7cb; overflow: hidden; }
            .asub-accordion > summary { padding: 6px 11.5px; font-size: 0.85em; font-weight: bold; cursor: pointer; background-color: #2b3eae; color: #e0e0e0; user-select: none; outline: none; }
            .asub-accordion > summary:hover { background-color: #0c23a738; }
            .asub-content { padding: 10px; }

            .bsub-accordion { border: 1px solid #00000000; border-radius: 3px; margin-bottom: 8px; background-color: #b14c0cc0; overflow: hidden; }
            .bsub-accordion > summary { padding: 6px 11.5px; font-size: 0.85em; font-weight: bold; cursor: pointer; background-color: #b7632f; color: #e0e0e0; user-select: none; outline: none; }
            .bsub-accordion > summary:hover { background-color: #b14b0c83; }
            .bsub-content { padding: 10px; }

            .csub-accordion { border: 1px solid #00000000; border-radius: 3px; margin-bottom: 8px; background-color: #139eb0b2; overflow: hidden; }
            .csub-accordion > summary { padding: 6px 11.9px; font-size: 0.85em; font-weight: bold; cursor: pointer; background-color: #21a4b6c6; color: #e0e0e0; user-select: none; outline: none; }
            .csub-accordion > summary:hover { background-color: #139eb052; }
            .dsub-accordion { border: 1px solid #00000000; border-radius: 3px; margin-bottom: 8px; background-color: #7a5fb0b2; overflow: hidden; }
            .dsub-accordion > summary { padding: 6px 11.9px; font-size: 0.85em; font-weight: bold; cursor: pointer; background-color: #8a6fc0c6; color: #e0e0e0; user-select: none; outline: none; }
            .dsub-accordion > summary:hover { background-color: #7a5fb052; }
            .csub-content { padding: 10px; }

            .list-container { margin-top: 10px; max-height: 220px; overflow-y: auto; border: 1px solid var(--vscode-panel-border); background: var(--vscode-editor-background); border-radius: 3px; }
            .list-item { padding: 8px; border-bottom: 1px solid var(--vscode-panel-border); cursor: pointer; display: flex; align-items: center; justify-content: space-between; font-size: 0.85em; }
            .list-item:hover { background: var(--vscode-list-hoverBackground); color: var(--vscode-list-hoverForeground); }
            .item-info { display: flex; flex-direction: column; gap: 2px; flex-grow: 1; }
            .item-main { display: flex; align-items: center; gap: 6px; font-weight: bold; }
            .badge { font-size: 0.75em; padding: 1px 4px; border-radius: 2px; background: #3a3a3a; color: #ccc; }
            .badge.gcode { background: #1e4620; color: #cfc; }
            .badge.mcode { background: #461e1e; color: #fcc; }
            .badge.duplicate { background: #b86200; color: #fff; font-weight: bold; }
            .item-title { color: var(--vscode-descriptionForeground); font-size: 0.9em; }
            .delete-btn { background: none; color: var(--vscode-errorForeground); width: auto; margin: 0; padding: 2px 6px; font-size: 1.1em; opacity: 0.7; }
            .delete-btn:hover { background: none; opacity: 1; }

            /* 💡 記入例のリッチエディタとパレット */
            #example-editor {
                min-height: 32px;
                border: 1px solid var(--vscode-input-border);
                background: var(--vscode-input-background);
                color: var(--vscode-input-foreground);
                padding: 6px;
                border-radius: 3px;
                white-space: pre-wrap;
                outline: none;
                cursor: text;
                font-family: monospace;
            }

            #example-editor:empty:before {
                content: attr(data-placeholder);
                color: var(--vscode-input-placeholderForeground, #a6a6a6);
                pointer-events: none;
            }

            #color-palette-menu {
                position: fixed;
                z-index: 10000;
                background: var(--vscode-editorWidget-background);
                border: 1px solid var(--vscode-editorWidget-border);
                box-shadow: 0 4px 12px rgba(0,0,0,0.4);
                padding: 8px;
                border-radius: 6px;
                display: none;
                grid-template-columns: repeat(5, 1fr);
                gap: 8px;
            }

            /* 💡 ボタンサイズとホバー効果の微調整 */
            .color-swatch {
                width: 26px;
                height: 26px;
                border-radius: 50%;
                cursor: pointer;
                border: 2px solid #555;
                transition: transform 0.1s ease, border-color 0.1s ease;
            }

            .color-swatch:hover {
                transform: scale(1.15);
                border-color: #fff;
            }
        </style>
    </head>
    <body>
        <div id="color-palette-menu"></div>

        <div class="header-panel">
            <div class="form-group" style="margin-bottom: 0;">
                <label for="machineName">反映先マシンの階層（フォルダ名）</label>
                <input type="text" id="machineName" placeholder="例: osp" list="existingDirs">
                <datalist id="existingDirs">
                    ${machineDirs.map(d => `<option value="${d}">`).join('')}
                </datalist>
            </div>
        </div>

        <div class="section-title">📝 コード情報入力</div>
        
        <div class="form-row">
            <div style="flex: 1;">
                <label for="dictType">タイプ</label>
                <select id="dictType" onchange="validateForm();">
                    <option value="" selected>選択してください（必須）</option>
                    <option value="gcode">Gコード</option>
                    <option value="mcode">Mコード</option>
                    <option value="vars">変数</option>
                    <option value="funcs">関数</option>
                    <option value="mnemonics">ニーモニック</option>
                    <option value="user_variables">ユーザ変数定義（保存対象外）</option>
                </select>
            </div>
            <div style="flex: 1.2;">
                <label for="code">コード名<span class="required-label">（※必須入力）</span></label>
                <input type="text" id="code" placeholder="例: G01" oninput="validateCode(); validateForm();">
            </div>
        </div>

        <div class="form-row" style="margin-top: 8px;">
            <input type="checkbox" id="checkSpace">
            <label for="checkSpace" class="checkbox-label">スペースチェック（記述通りのスペースか、有無・個数まで照合する）</label>
        </div>

        <div class="form-group">
            <label for="title">タイトル<span class="required-label">（※必須入力）</span></label>
            <input type="text" id="title" placeholder="例: 直線補間" oninput="validateForm();">
        </div>

        <div class="form-group">
            <label for="desc">詳細な説明</label>
            <textarea id="desc" rows="2" placeholder="コードの説明文を入力..."></textarea>
        </div>

        <div class="form-group">
            <label>記入例 (範囲選択＋右クリックで色指定)</label>
            <div id="example-editor" contenteditable="true" data-placeholder="例: G01X100.0Z50.0F0.2" oninput="validateForm()"></div>
        </div>

        <div class="form-group" style="margin-top: 15px; margin-bottom: 15px;">
            <button id="saveBtn" onclick="saveData()" disabled>📥 辞書ファイルへ反映</button>
        </div>

        <div class="action-bar">
            <button class="tempSaveBtn" onclick="saveCurrentItem()" disabled style="flex: 2;">➕ 保留リストに一時保存</button>
            <button class="clearBtn" onclick="clearForm()" style="flex: 1;">🧹 クリア</button>
        </div>

        <details class="main-accordion">
            <summary>⚙️ 高度な設定</summary>
            <div class="main-content">
                
                <details class="asub-accordion">
                    <summary>🔍 記述フォーマット制約</summary>
                    <div class="asub-content">
                        <div class="form-group">
                            <label for="formatRequired">必須引数<br>（カンマ区切り）</label>
                            <input type="text" id="formatRequired" placeholder="例: X,Z">
                        </div>
                        <div class="form-row">
                            <div>
                                <label for="formatPreRequired">前必須<br>（カンマ区切り）</label>
                                <input type="text" id="formatPreRequired" placeholder="例: H">
                            </div>
                            <div>
                                <label for="formatPostRequired">後必須<br>（カンマ区切り）</label>
                                <input type="text" id="formatPostRequired" placeholder="例: F">
                            </div>
                        </div>
                        <div class="form-row">
                            <div>
                                <label for="formatPreOptional">前任意<br>（カンマ区切り）</label>
                                <input type="text" id="formatPreOptional" placeholder="例: G15">
                            </div>
                            <div>
                                <label for="formatPostOptional">後任意<br>（カンマ区切り）</label>
                                <input type="text" id="formatPostOptional" placeholder="例: I,J,K">
                            </div>
                        </div>
                        <div class="form-group">
                            <label for="formatSuffix">最後尾<br>（スペース区切り）</label>
                            <input type="text" id="formatSuffix" placeholder="例: M">
                        </div>
                        <div class="form-group">
                            <label for="formatRequireOneOf">最低1つ選択必須グループ<br>（カンマ区切り）</label>
                            <input type="text" id="formatRequireOneOf" placeholder="例: X,Y,Z">
                        </div>
                    </div>
                </details>

                <details class="bsub-accordion">
                    <summary>🚫 競合・記述位置制約</summary>
                    <div class="bsub-content">
                        <div class="form-group">
                            <label for="conflictsAnywhere">行内同時記述禁止コード<br>（カンマ区切り）</label>
                            <input type="text" id="conflictsAnywhere" placeholder="例: G00, G02, G03">
                        </div>
                        <div class="form-row">
                            <div>
                                <label for="conflictsPreForbidden">コマンド「前」禁止<br>（カンマ区切り）</label>
                                <input type="text" id="conflictsPreForbidden" placeholder="例: M03">
                            </div>
                            <div>
                                <label for="conflictsPostForbidden">コマンド「後」禁止<br>（カンマ区切り）</label>
                                <input type="text" id="conflictsPostForbidden" placeholder="例: M30">
                            </div>
                        </div>
                        <div class="form-row" style="margin-top: 8px;">
                            <input type="checkbox" id="conflictsAlone">
                            <label for="conflictsAlone" class="checkbox-label">このコードは単独行(ブロック)のみ許可</label>
                        </div>
                    </div>
                </details>

                <details class="csub-accordion">
                    <summary>✨ マクロ引数制約</summary>
                    <div class="csub-content">
                        <div class="form-group">
                            <label for="macroArgsRequired">マクロ必須引数（カンマ区切り）<br>GOTO等の飛び先はここに形式トークンで書く：接頭辞（例 N）=ラベル形式、先頭スペース付き=スペース必須、0=数字、#=変数、[]=式。ラベル形式自体は settings.json の labels 側</label>
                            <input type="text" id="macroArgsRequired" placeholder="例: A,B">
                        </div>
                        <div class="form-group">
                            <label for="macroArgsOptional">マクロ任意引数（カンマ区切り）</label>
                            <input type="text" id="macroArgsOptional" placeholder="例: I,J,K">
                        </div>
                        <div class="form-group">
                            <label for="macroArgsAllowedValues">マクロ値制限（カンマ区切り）<br>  例: A(1,2), B(4,5)</label>
                            <input type="text" id="macroArgsAllowedValues" placeholder="例: A(1,2), B(4,5)">
                        </div>
                    </div>
                </details>

            </div>
        </details>

        <div class="action-bar">
            <button class="tempSaveBtn" onclick="saveCurrentItem()" disabled style="flex: 2;">➕ 保留リストに一時保存</button>
            <button class="clearBtn" onclick="clearForm()" style="flex: 1;">🧹 クリア</button>
        </div>

        <div class="section-title" style="margin-top:25px;">⏳ 保留リスト (未反映データ)</div>
        
        <div id="list" class="list-container"></div>
        
        <button id="clearListBtn" onclick="clearList()" disabled>🗑️ 保留リストを全クリア</button>

        <script>
            const vscode = acquireVsCodeApi();
            let pendingItems = [];
            let currentEditId = null;

            const styleMap = ${styleMapJson};
            const editor = document.getElementById('example-editor');
            const palette = document.getElementById('color-palette-menu');
            let savedSelection = null;

            // パレットボタンの生成
            for (const [id, config] of Object.entries(styleMap)) {
                const swatch = document.createElement('div');
                swatch.className = 'color-swatch';
                swatch.style.backgroundColor = config.color === 'auto' ? '#888888' : config.color;
                swatch.title = "スタイル " + id;
                swatch.onclick = () => applyColor(id, config.color);
                palette.appendChild(swatch);
            }

            // 💡 右クリックでのパレット表示と画面はみ出し補正
            editor.addEventListener('contextmenu', (e) => {
                e.preventDefault();
                const sel = window.getSelection();
                if (!sel.isCollapsed) {
                    savedSelection = sel.getRangeAt(0).cloneRange();
                } else {
                    savedSelection = null;
                }

                // 一度不可視状態で描画し、幅と高さを計算する
                palette.style.visibility = 'hidden';
                palette.style.display = 'grid';

                const pWidth = palette.offsetWidth;
                const pHeight = palette.offsetHeight;

                let left = e.pageX;
                let top = e.pageY;

                // 画面右端での見切れを防止
                if (left + pWidth > window.innerWidth) {
                    left = window.innerWidth - pWidth - 15;
                }
                // 画面下端での見切れを防止
                if (top + pHeight > window.innerHeight) {
                    top = window.innerHeight - pHeight - 15;
                }

                palette.style.left = left + 'px';
                palette.style.top = top + 'px';
                palette.style.visibility = 'visible'; // 座標修正後に可視化
            });

            document.addEventListener('click', (e) => {
                if (!palette.contains(e.target)) {
                    palette.style.display = 'none';
                }
            });

            editor.addEventListener('paste', (e) => {
                e.preventDefault();
                const text = (e.originalEvent || e).clipboardData.getData('text/plain');
                document.execCommand('insertText', false, text);
            });

            function applyColor(id, color) {
                if (!savedSelection) return;
                const sel = window.getSelection();
                sel.removeAllRanges();
                sel.addRange(savedSelection);

                const range = sel.getRangeAt(0);
                const span = document.createElement('span');
                span.setAttribute('data-sid', id);
                span.style.color = color === 'auto' ? '' : color;

                try {
                    range.surroundContents(span);
                } catch (e) {
                    span.textContent = range.toString();
                    range.deleteContents();
                    range.insertNode(span);
                }

                sel.removeAllRanges();
                palette.style.display = 'none';
                validateForm();
            }

            function serializeExample() {
                let parts = [];
                let styles = [];

                function traverse(node, currentSid) {
                    if (node.nodeType === Node.TEXT_NODE) {
                        if (node.textContent && node.textContent.length > 0) {
                            parts.push(node.textContent);
                            styles.push(currentSid);
                        }
                    } else if (node.nodeType === Node.ELEMENT_NODE) {
                        let sid = node.getAttribute('data-sid') || currentSid;
                        for (let child of node.childNodes) {
                            traverse(child, sid);
                        }
                    }
                }

                traverse(editor, '0');

                return {
                    example: parts.join('|'),
                    exampleStyle: styles.join('')
                };
            }

            function deserializeExample(exampleStr, styleStr) {
                editor.innerHTML = '';
                if (!exampleStr) return;

                const parts = exampleStr.split('|');
                const styles = styleStr ? styleStr.split('') : [];

                for (let i = 0; i < parts.length; i++) {
                    const text = parts[i];
                    const sid = styles[i] || '0';
                    const config = styleMap[sid];

                    if (config && sid !== '0') {
                        const span = document.createElement('span');
                        span.setAttribute('data-sid', sid);
                        span.style.color = config.color === 'auto' ? '' : config.color;
                        span.textContent = text;
                        editor.appendChild(span);
                    } else {
                        editor.appendChild(document.createTextNode(text));
                    }
                }
            }

            function validateForm() {
                const code = document.getElementById('code').value.trim();
                const title = document.getElementById('title').value.trim();
                const dictType = document.getElementById('dictType').value;
                const tempSaveButtons = document.querySelectorAll('.tempSaveBtn');

                // user_variables は保存形式が異なるため保存対象外。
                const editableType = dictType && dictType !== 'user_variables';
                tempSaveButtons.forEach(btn => {
                    btn.disabled = !(code && title && editableType);
                });

                const saveBtn = document.getElementById('saveBtn');
                const clearListBtn = document.getElementById('clearListBtn');

                if (pendingItems.length > 0) {
                    saveBtn.disabled = false;
                    clearListBtn.disabled = false;
                } else {
                    saveBtn.disabled = true;
                    clearListBtn.disabled = true;
                }
            }

            function validateCode() {
                const codeInput = document.getElementById('code');
                codeInput.value = codeInput.value.toUpperCase().replace(/\\s+/g, '');
            }

            function saveCurrentItem() {
                const code = document.getElementById('code').value.trim();
                const title = document.getElementById('title').value.trim();

                if (!code || !title) return;
                // タイプは明示選択必須。既定でgcodeにしない。
                // user_variables は保存対象外。
                const selectedType = document.getElementById('dictType').value;
                if (!selectedType || selectedType === 'user_variables') return;

                const { example, exampleStyle } = serializeExample();

                const item = {
                    id: currentEditId || Date.now(),
                    dictType: document.getElementById('dictType').value,
                    code: code,
                    title: title,
                    desc: document.getElementById('desc').value.trim(),

                    example: example,
                    exampleStyle: exampleStyle,

                    formatRequired: document.getElementById('formatRequired').value,
                    formatPreRequired: document.getElementById('formatPreRequired').value,
                    formatPreOptional: document.getElementById('formatPreOptional').value,
                    formatPostRequired: document.getElementById('formatPostRequired').value,
                    formatOptional: document.getElementById('formatPostOptional').value,
                    formatSuffix: document.getElementById('formatSuffix').value.trim(),
                    formatRequireOneOf: document.getElementById('formatRequireOneOf').value,

                    conflictsAnywhere: document.getElementById('conflictsAnywhere').value.trim(),
                    conflictsPreForbidden: document.getElementById('conflictsPreForbidden').value.trim(),
                    conflictsPostForbidden: document.getElementById('conflictsPostForbidden').value.trim(),
                    conflictsAlone: document.getElementById('conflictsAlone').checked,
                    checkSpace: document.getElementById('checkSpace').checked,

                    macroArgsRequired: document.getElementById('macroArgsRequired').value.trimEnd(), // 先頭スペース保持（飛び先スペース必須）
                    macroArgsOptional: document.getElementById('macroArgsOptional').value.trim(),
                    macroArgsAllowedValues: document.getElementById('macroArgsAllowedValues').value.trim(),

                };

                if (currentEditId) {
                    pendingItems = pendingItems.map(i => i.id === currentEditId ? item : i);
                    currentEditId = null;
                } else {
                    pendingItems.push(item);
                }

                vscode.postMessage({ command: 'updatePending', items: pendingItems });
                renderList();
                clearForm();
            }

            function clearForm() {
                currentEditId = null;
                document.getElementById('dictType').value = '';
                document.getElementById('code').value = '';
                document.getElementById('title').value = '';
                document.getElementById('desc').value = '';

                editor.innerHTML = '';

                document.getElementById('formatRequired').value = '';
                document.getElementById('formatPreRequired').value = '';
                document.getElementById('formatPreOptional').value = '';
                document.getElementById('formatPostRequired').value = '';
                document.getElementById('formatPostOptional').value = '';
                document.getElementById('formatSuffix').value = '';
                document.getElementById('formatRequireOneOf').value = '';
                document.getElementById('conflictsAnywhere').value = '';
                document.getElementById('conflictsPreForbidden').value = '';
                document.getElementById('conflictsPostForbidden').value = '';
                document.getElementById('conflictsAlone').checked = false;
                document.getElementById('checkSpace').checked = false;

                document.getElementById('macroArgsRequired').value = '';
                document.getElementById('macroArgsOptional').value = '';
                document.getElementById('macroArgsAllowedValues').value = '';

                validateForm();
            }

            function renderList() {
                const listDiv = document.getElementById('list');
                listDiv.innerHTML = '';

                if (pendingItems.length === 0) {
                    listDiv.innerHTML = '<div style="padding:10px;color:gray;font-size:0.8em;text-align:center;">一時保存された項目はありません</div>';
                    validateForm();
                    return;
                }

                const codeCounts = {};
                pendingItems.forEach(i => {
                    if(i.code) {
                        const k = i.code.toUpperCase();
                        codeCounts[k] = (codeCounts[k] || 0) + 1;
                    }
                });

                pendingItems.forEach(item => {
                    const div = document.createElement('div');
                    div.className = 'list-item';
                    div.onclick = () => loadItemToForm(item);

                    const infoSpan = document.createElement('div');
                    infoSpan.className = 'item-info';

                    const mainDiv = document.createElement('div');
                    mainDiv.className = 'item-main';
                    mainDiv.innerText = item.code || '';

                    const typeBadge = document.createElement('span');
                    typeBadge.className = 'badge ' + (item.dictType || '');
                    typeBadge.innerText = item.dictType ? item.dictType.replace('code','').toUpperCase() : 'タイプ未指定';
                    mainDiv.appendChild(typeBadge);

                    if (item.code && codeCounts[item.code.toUpperCase()] > 1) {
                        const dupBadge = document.createElement('span');
                        dupBadge.className = 'badge duplicate';
                        dupBadge.innerText = '⚠️重複';
                        mainDiv.appendChild(dupBadge);
                    }

                    const titleSpan = document.createElement('div');
                    titleSpan.className = 'item-title';
                    titleSpan.innerText = item.title || '';

                    infoSpan.appendChild(mainDiv);
                    infoSpan.appendChild(titleSpan);

                    const delBtn = document.createElement('button');
                    delBtn.className = 'delete-btn';
                    delBtn.innerText = '×';
                    delBtn.onclick = (e) => {
                        e.stopPropagation();
                        pendingItems = pendingItems.filter(i => i.id !== item.id);
                        vscode.postMessage({ command: 'updatePending', items: pendingItems });
                        renderList();
                        if (currentEditId === item.id) clearForm();
                    };

                    div.appendChild(infoSpan);
                    div.appendChild(delBtn);
                    listDiv.appendChild(div);
                });

                validateForm();
            }

            function loadItemToForm(item) {
                currentEditId = item.id;
                document.getElementById('dictType').value = item.dictType || '';
                document.getElementById('code').value = item.code || '';
                document.getElementById('title').value = item.title || '';
                document.getElementById('desc').value = item.desc || '';

                deserializeExample(item.example, item.exampleStyle);

                document.getElementById('formatRequired').value = item.formatRequired || '';
                document.getElementById('formatPreRequired').value = item.formatPreRequired || '';
                document.getElementById('formatPreOptional').value = item.formatPreOptional || '';
                document.getElementById('formatPostRequired').value = item.formatPostRequired || '';
                document.getElementById('formatPostOptional').value = item.formatPostOptional || '';
                document.getElementById('formatSuffix').value = item.formatSuffix || '';
                document.getElementById('formatRequireOneOf').value = item.formatRequireOneOf || '';
                document.getElementById('conflictsAnywhere').value = item.conflictsAnywhere || '';
                document.getElementById('conflictsPreForbidden').value = item.conflictsPreForbidden || '';
                document.getElementById('conflictsPostForbidden').value = item.conflictsPostForbidden || '';
                document.getElementById('conflictsAlone').checked = !!item.conflictsAlone;
                document.getElementById('checkSpace').checked = !!item.checkSpace;

                document.getElementById('macroArgsRequired').value = item.macroArgsRequired || '';
                document.getElementById('macroArgsOptional').value = item.macroArgsOptional || '';
                document.getElementById('macroArgsAllowedValues').value = item.macroArgsAllowedValues || '';

                validateForm();
            }

            function saveData() {
                const machineName = document.getElementById('machineName').value.trim();
                if (!machineName) return;
                if (pendingItems.length === 0) return;
                vscode.postMessage({ command: 'saveDictionary', machineName: machineName, items: pendingItems });
            }

            function clearList() {
                pendingItems = [];
                vscode.postMessage({ command: 'updatePending', items: pendingItems });
                renderList();
                clearForm();
            }

            window.addEventListener('message', event => {
                const message = event.data;
                switch (message.command) {
                    case 'addImportedItems':
                        pendingItems = pendingItems.concat(message.items);
                        renderList();
                        break;
                    case 'saveComplete':
                        pendingItems = [];
                        renderList();
                        clearForm();
                        break;
                    case 'loadDefinition': {
                        const d = message.data || {};

                        document.getElementById('machineName').value = message.machineName || '';
                        document.getElementById('dictType').value = d.dictType || '';
                        document.getElementById('code').value = d.code || '';
                        document.getElementById('title').value = d.title || '';
                        document.getElementById('desc').value = d.desc || '';

                        deserializeExample(d.example, d.exampleStyle);

                        const fmt = d.format || {};
                        document.getElementById('formatRequired').value = fmt.required || '';
                        document.getElementById('formatPreRequired').value = fmt.preRequired || '';
                        document.getElementById('formatPreOptional').value = fmt.preOptional || '';
                        document.getElementById('formatPostRequired').value = fmt.postRequired || '';
                        document.getElementById('formatPostOptional').value = fmt.optional || '';
                        document.getElementById('formatSuffix').value = fmt.suffix || '';
                        document.getElementById('formatRequireOneOf').value = fmt.requireOneOf || '';

                        const cfl = d.conflicts || {};
                        document.getElementById('conflictsAnywhere').value = Array.isArray(cfl.anywhere) ? cfl.anywhere.join(', ') : (cfl.anywhere || '');
                        document.getElementById('conflictsPreForbidden').value = Array.isArray(cfl.preForbidden) ? cfl.preForbidden.join(', ') : (cfl.preForbidden || '');
                        document.getElementById('conflictsPostForbidden').value = Array.isArray(cfl.postForbidden) ? cfl.postForbidden.join(', ') : (cfl.postForbidden || '');
                        document.getElementById('conflictsAlone').checked = !!cfl.alone;

                        const mac = d.macroArgs || {};
                        document.getElementById('macroArgsRequired').value = mac.required || '';
                        document.getElementById('macroArgsOptional').value = mac.optional || '';
                        document.getElementById('macroArgsAllowedValues').value = (() => {
                            if (!mac.allowedValues) return '';
                            return Object.entries(mac.allowedValues)
                                .map(([k, v]) => k + '(' + v.join(', ') + ')')
                                .join(', ');
                        })();
                        document.getElementById('checkSpace').checked = !!d.checkSpace;

                        validateCode();
                        validateForm();
                        break;
                    }
                }
            });
        </script>
    </body>
    </html>
    `;
}
//# sourceMappingURL=editViewHtml.js.map