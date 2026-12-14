"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.getHtmlContent = getHtmlContent;
// editViewHtml.ts
const fs = require("fs");
const path = require("path");
function getHtmlContent(machineDirs, styleMap) {
    const styleMapJson = JSON.stringify(styleMap);
    // ラベル設定（settings.json の labels）編集用に、各フォルダの現在の labels を
    // 埋め込む。settings.json が無いフォルダは labels: null（保存不可。祖先の
    // settings.json を隠さないため新規作成しない）。parse失敗は error で表面化し、
    // そのフォルダへのラベル保存を止める。HTML生成時点の値なので、外部で
    // settings.json を書き換えた場合はビューを開き直すまで古い値が見える。
    const labelsByDir = {};
    const dataDir = path.join(__dirname, '..', '..', 'data');
    for (const dir of machineDirs) {
        const key = dir.replace(/\\/g, '/');
        const settingsPath = path.join(dataDir, dir, 'settings.json');
        if (!fs.existsSync(settingsPath)) {
            labelsByDir[key] = { labels: null };
            continue;
        }
        try {
            const settings = JSON.parse(fs.readFileSync(settingsPath, 'utf8'));
            if (!settings || typeof settings !== 'object' || Array.isArray(settings)) {
                throw new Error('JSONのトップレベルがオブジェクトではありません');
            }
            labelsByDir[key] = {
                labels: Array.isArray(settings.labels) ? settings.labels : [],
                ...(Object.prototype.hasOwnProperty.call(settings, 'axisOrder') ? { axisOrder: settings.axisOrder } : {})
            };
        }
        catch (e) {
            labelsByDir[key] = { labels: null, error: String(e?.message ?? e) };
        }
    }
    const labelsByDirJson = JSON.stringify(labelsByDir).replace(/</g, '\\u003c');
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

            /* 🏷️ ラベル設定（settings.json labels） */
            .label-entry { border: 1px solid var(--vscode-panel-border); border-radius: 3px; padding: 8px; margin-bottom: 8px; }
            .label-positions { display: flex; flex-wrap: wrap; gap: 6px; }
            .label-positions > div { flex: 1 1 30%; min-width: 0; }
            .label-note { font-size: 0.8em; opacity: 0.85; margin-bottom: 8px; }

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
                <label for="machineName">反映先フォルダ</label>
                <input type="text" id="machineName" placeholder="例: osp" list="existingDirs" onchange="loadLabelsForMachine()">
                <datalist id="existingDirs">
                    ${machineDirs.map(d => `<option value="${d}">`).join('')}
                </datalist>
            </div>
        </div>

        <div class="section-title">📝 コード情報</div>
        
        <div class="form-row">
            <div style="flex: 1;">
                <label for="dictType">タイプ</label>
                <select id="dictType" onchange="validateForm();">
                    <option value="" selected>必須</option>
                    <option value="gcode">Gコード</option>
                    <option value="mcode">Mコード</option>
                    <option value="vars">システム変数</option>
                    <option value="funcs">関数</option>
                    <option value="mnemonics">ニーモニック</option>
                    <option value="user_variables">ユーザ変数</option>
                </select>
            </div>
            <div style="flex: 1.2;">
                <label for="code">コード名<span class="required-label">（必須）</span></label>
                <input type="text" id="code" placeholder="例: G01" oninput="validateForm();">
            </div>
        </div>

        <div class="form-row" id="userVariableKindRow" style="display: none;">
            <div style="flex: 1;">
                <label for="userVariableKind">ユーザ変数の区分</label>
                <select id="userVariableKind">
                    <option value="usageNote" selected>使い方メモ</option>
                    <option value="definition">カテゴリ定義</option>
                </select>
            </div>
        </div>

        <div class="form-row" style="margin-top: 8px;">
            <input type="checkbox" id="checkSpace">
            <label for="checkSpace" class="checkbox-label">スペースチェック（有無・個数）</label>
        </div>

        <div class="form-group">
            <label for="title">タイトル<span class="required-label">（必須）</span></label>
            <input type="text" id="title" placeholder="例: 直線補間" oninput="validateForm();">
        </div>

        <div class="form-group">
            <label for="desc">説明</label>
            <textarea id="desc" rows="2" placeholder="説明"></textarea>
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
                    <summary>🔍 形式</summary>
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
                            <label for="formatRequireOneOf">最低1つ必須<br>（カンマ区切り）</label>
                            <input type="text" id="formatRequireOneOf" placeholder="例: X,Y,Z">
                        </div>
                    </div>
                </details>

                <details class="bsub-accordion">
                    <summary>🚫 競合</summary>
                    <div class="bsub-content">
                        <div class="form-group">
                            <label for="conflictsAnywhere">行内禁止<br>（カンマ区切り）</label>
                            <input type="text" id="conflictsAnywhere" placeholder="例: G00, G02, G03">
                        </div>
                        <div class="form-row">
                            <div>
                                <label for="conflictsPreForbidden">前禁止<br>（カンマ区切り）</label>
                                <input type="text" id="conflictsPreForbidden" placeholder="例: M03">
                            </div>
                            <div>
                                <label for="conflictsPostForbidden">後禁止<br>（カンマ区切り）</label>
                                <input type="text" id="conflictsPostForbidden" placeholder="例: M30">
                            </div>
                        </div>
                        <div class="form-row" style="margin-top: 8px;">
                            <input type="checkbox" id="conflictsAlone">
                            <label for="conflictsAlone" class="checkbox-label">単独行のみ</label>
                        </div>
                    </div>
                </details>

                <details class="csub-accordion">
                    <summary>✨ マクロ引数</summary>
                    <div class="csub-content">
                        <div class="form-group">
                            <label for="macroArgsRequired">マクロ必須引数（カンマ区切り）<br>飛び先: 接頭辞（N／O等）=ラベル、先頭スペース=スペース必須、0=数字、#=変数、[]=式、&lt;&gt;=裸式、A-Z=文字列。接頭辞／A-Z＋[]はO=式も可</label>
                            <input type="text" id="macroArgsRequired" placeholder="例: A,B">
                        </div>
                        <div class="form-group">
                            <label for="macroArgsOptional">マクロ任意引数（カンマ区切り）</label>
                            <input type="text" id="macroArgsOptional" placeholder="例: I,J,K">
                        </div>
                        <div class="form-group">
                            <label for="macroArgsAllowedValues">マクロ値制限</label>
                            <input type="text" id="macroArgsAllowedValues" placeholder="例: A(1,2), B(4,5)">
                        </div>
                    </div>
                </details>

                <details class="dsub-accordion">
                    <summary>🏷️ ラベル設定（settings.json labels）</summary>
                    <div class="csub-content">
                        <div class="label-note">
                            settings.jsonが無いフォルダには書けません。文字種: alnum／number／文字集合（A-Z、0-9A-Z_等）。位置別空欄=一律と同じ、全桁空欄=宣言なし。長い桁は最後を繰返し。文字群の順序と位置別は併用不可。
                        </div>
                        <div id="labelsStatus" class="label-note"></div>
                        <div id="labelEntries"></div>
                        <div class="action-bar">
                            <button class="tempSaveBtn" onclick="addLabelEntry()" style="flex: 1;">➕ ラベル追加</button>
                            <button class="clearBtn" onclick="clearLabelEntries()" style="flex: 1;">🧹 ラベル設定クリア</button>
                        </div>
                        <button id="labelsToPendingBtn" class="tempSaveBtn" onclick="saveLabelsToPending()" disabled>🏷️ ラベル設定を保留リストへ</button>
                    </div>
                </details>

                <details class="dsub-accordion">
                    <summary>軸順設定（settings.json axisOrder）</summary>
                    <div class="csub-content">
                        <div class="label-note">第1軸から空白区切り。空欄=宣言なし。</div>
                        <div id="axisOrderStatus" class="label-note"></div>
                        <div class="form-group">
                            <label for="axisOrder">軸順</label>
                            <input type="text" id="axisOrder" placeholder="例: X Y Z B">
                        </div>
                        <button id="axisOrderToPendingBtn" class="tempSaveBtn" onclick="saveAxisOrderToPending()" disabled>軸順設定を保留リストへ</button>
                    </div>
                </details>

            </div>
        </details>

        <div class="action-bar">
            <button class="tempSaveBtn" onclick="saveCurrentItem()" disabled style="flex: 2;">➕ 保留リストに一時保存</button>
            <button class="clearBtn" onclick="clearForm()" style="flex: 1;">🧹 クリア</button>
        </div>

        <div class="section-title" style="margin-top:25px;">⏳ 保留リスト</div>
        
        <div id="list" class="list-container"></div>
        
        <button id="clearListBtn" onclick="clearList()" disabled>🗑️ 保留リストを全クリア</button>

        <script>
            const vscode = acquireVsCodeApi();
            let pendingItems = [];
            let currentEditId = null;

            const styleMap = ${styleMapJson};
            // ラベル設定（settings.json labels）: フォルダごとの現在値（HTML生成時点）
            let labelsByDir = ${labelsByDirJson};
            let labelEntries = [];
            let labelsLoadedFor = null;
            let labelsSaveable = false;
            let pendingSaveLabels = null;
            let axisOrderInvalidText = null;
            let pendingSaveAxisOrder = null;

            function normalizeDirName(s) {
                return (s || '').trim().replace(/\\\\/g, '/').replace(/\\/+$/, '');
            }
            function escapeHtml(s) {
                return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;')
                    .replace(/>/g, '&gt;').replace(/"/g, '&quot;');
            }
            function setLabelsStatus(text) {
                document.getElementById('labelsStatus').textContent = text;
            }
            function setAxisOrderStatus(text) {
                document.getElementById('axisOrderStatus').textContent = text;
            }
            function loadAxisOrder(info) {
                const input = document.getElementById('axisOrder');
                const btn = document.getElementById('axisOrderToPendingBtn');
                axisOrderInvalidText = null;
                if (!info || info.error || info.labels === null) {
                    input.value = '';
                    btn.disabled = true;
                    setAxisOrderStatus('settings.jsonがあるフォルダのみ。');
                    return;
                }
                btn.disabled = false;
                if (!Object.prototype.hasOwnProperty.call(info, 'axisOrder')) {
                    input.value = '';
                    setAxisOrderStatus('軸順なし。');
                    return;
                }
                const raw = info.axisOrder;
                const shapeOk = Array.isArray(raw) && raw.length > 0
                    && raw.every(v => typeof v === 'string' && v !== '' && !/\\s/.test(v));
                input.value = shapeOk ? raw.join(' ') : JSON.stringify(raw);
                if (!shapeOk) { axisOrderInvalidText = input.value; }
                setAxisOrderStatus(shapeOk ? '現在の軸順。' : 'axisOrder不正。軸名を空白区切りで入力。');
            }
            function rawToLabelEntry(raw) {
                const r = (raw && typeof raw === 'object' && !Array.isArray(raw)) ? raw : {};
                const sequence = r.charsetSequence;
                // 文字種記法に空白は無いため、通常の宣言は空白区切りで正確に往復できる。
                // 形の違う宣言は消さずに見せ、保存時の検証で表面化させる。
                const sequenceShapeOk = sequence === undefined
                    || (Array.isArray(sequence) && sequence.length > 0
                        && sequence.every(v => typeof v === 'string' && v !== '' && !/\\s/.test(v)));
                const sequenceText = sequence === undefined ? ''
                    : (sequenceShapeOk ? sequence.join(' ') : JSON.stringify(sequence));
                const minValueShapeOk = r.minValue === undefined
                    || (typeof r.minValue === 'number' && Number.isSafeInteger(r.minValue) && r.minValue >= 0);
                const minValueText = r.minValue === undefined ? ''
                    : (minValueShapeOk ? String(r.minValue) : JSON.stringify(r.minValue));
                const trailingShapeOk = r.trailingSpaceOrTabRequired === undefined
                    || typeof r.trailingSpaceOrTabRequired === 'boolean';
                const trailingText = r.trailingSpaceOrTabRequired === undefined ? ''
                    : (trailingShapeOk ? String(r.trailingSpaceOrTabRequired) : JSON.stringify(r.trailingSpaceOrTabRequired));
                const reserved = r.reservedBodyPrefixes;
                const reservedShapeOk = reserved === undefined
                    || (Array.isArray(reserved) && reserved.length > 0
                        && reserved.every(v => typeof v === 'string' && v !== '' && !/\\s/.test(v))
                        && new Set(reserved).size === reserved.length);
                const reservedText = reserved === undefined ? ''
                    : (reservedShapeOk ? reserved.join(' ') : JSON.stringify(reserved));
                return {
                    raw: r,
                    prefix: typeof r.prefix === 'string' ? r.prefix : '',
                    charset: typeof r.charset === 'string' ? r.charset : '',
                    maxLength: (typeof r.maxLength === 'number' && r.maxLength > 0) ? r.maxLength : 0,
                    positions: Array.isArray(r.positionCharsets) ? r.positionCharsets.map(v => String(v)) : [],
                    sequenceText: sequenceText,
                    sequenceInvalidText: sequenceShapeOk ? null : sequenceText,
                    minValueText: minValueText,
                    minValueInvalidText: minValueShapeOk ? null : minValueText,
                    trailingText: trailingText,
                    trailingInvalidText: trailingShapeOk ? null : trailingText,
                    reservedText: reservedText,
                    reservedInvalidText: reservedShapeOk ? null : reservedText
                };
            }
            function loadLabelsForMachine() {
                const dir = normalizeDirName(document.getElementById('machineName').value);
                if (!dir || dir === labelsLoadedFor) return;
                // 反映先未選択のまま入力したラベル設定は、初回読込で消さない
                const keepEntries = labelsLoadedFor === null && labelEntries.length > 0;
                labelsLoadedFor = dir;
                const info = labelsByDir[dir];
                const btn = document.getElementById('labelsToPendingBtn');
                if (!info) {
                    labelEntries = [];
                    labelsSaveable = false;
                    btn.disabled = true;
                    setLabelsStatus('「' + dir + '」は一覧にありません。既存フォルダのみ編集可。');
                } else if (info.error) {
                    labelEntries = [];
                    labelsSaveable = false;
                    btn.disabled = true;
                    setLabelsStatus('「' + dir + '/settings.json」読込失敗: ' + info.error');
                } else if (info.labels === null) {
                    labelEntries = [];
                    labelsSaveable = false;
                    btn.disabled = true;
                    setLabelsStatus('「' + dir + '」にsettings.jsonがありません。新規作成しません。');
                } else if (keepEntries) {
                    labelsSaveable = true;
                    btn.disabled = false;
                    setLabelsStatus('入力中を保持。「' + dir + '」の現在値は未読込。反映でlabels全体を置換。');
                } else {
                    labelEntries = info.labels.map(rawToLabelEntry);
                    labelsSaveable = true;
                    btn.disabled = false;
                    setLabelsStatus('「' + dir + '/settings.json」labels ' + info.labels.length + '件。');
                }
                loadAxisOrder(info);
                renderLabelEntries();
            }
            function renderLabelEntries() {
                const container = document.getElementById('labelEntries');
                if (labelEntries.length === 0) {
                    container.innerHTML = '<div class="label-note">ラベルなし。このまま反映するとlabels: []。</div>';
                    return;
                }
                container.innerHTML = labelEntries.map(function(entry, i) {
                    const fieldCount = Math.min(Math.max(entry.maxLength, entry.positions.length), 128);
                    let positionsHtml = '';
                    for (let j = 0; j < fieldCount; j++) {
                        positionsHtml += '<div><label>' + (j + 1) + '桁目</label>'
                            + '<input type="text" value="' + escapeHtml(entry.positions[j] || '') + '" placeholder="空欄=一律と同じ"'
                            + ' oninput="updateLabelPosition(' + i + ',' + j + ',this.value)"></div>';
                    }
                    const overNote = Math.max(entry.maxLength, entry.positions.length) > 128
                        ? '<div class="label-note">表示は128桁まで。以降は保持。</div>' : '';
                    return '<div class="label-entry">'
                        + '<div class="form-row"><div><label>接頭辞</label>'
                        + '<input type="text" value="' + escapeHtml(entry.prefix) + '" placeholder="例: N" oninput="updateLabelField(' + i + ',\\'prefix\\',this.value)"></div>'
                        + '<div><label>一律文字種</label>'
                        + '<input type="text" value="' + escapeHtml(entry.charset) + '" placeholder="例: alnum / number / A-Z" oninput="updateLabelField(' + i + ',\\'charset\\',this.value)"></div>'
                        + '<div><label>最大桁数（空欄=制限なし）</label>'
                        + '<input type="number" min="0" max="128" value="' + (entry.maxLength > 0 ? entry.maxLength : '') + '" onchange="updateLabelMaxLength(' + i + ',this.value)"></div></div>'
                        + (fieldCount > 0 ? '<label>位置別文字種</label><div class="label-positions">' + positionsHtml + '</div>' : '')
                        + overNote
                        + '<label>文字群の順序（位置別と併用不可）</label>'
                        + '<input type="text" value="' + escapeHtml(entry.sequenceText || '') + '" placeholder="例: A-Za-z 0-9" oninput="updateLabelField(' + i + ',\\'sequenceText\\',this.value)">'
                        + '<label>数値下限（数字のみ）</label>'
                        + '<input type="text" inputmode="numeric" value="' + escapeHtml(entry.minValueText || '') + '" placeholder="例: 1" oninput="updateLabelField(' + i + ',\\'minValueText\\',this.value)">'
                        + '<label>直後スペース／タブ必須（true／false）</label>'
                        + '<input type="text" value="' + escapeHtml(entry.trailingText || '') + '" placeholder="例: true" oninput="updateLabelField(' + i + ',\\'trailingText\\',this.value)">'
                        + '<label>予約接頭辞（後続文字必須）</label>'
                        + '<input type="text" value="' + escapeHtml(entry.reservedText || '') + '" placeholder="例: O" oninput="updateLabelField(' + i + ',\\'reservedText\\',this.value)">'
                        + '<button class="delete-btn" onclick="removeLabelEntry(' + i + ')">削除</button>'
                        + '</div>';
                }).join('');
            }
            function addLabelEntry() {
                labelEntries.push({ raw: {}, prefix: '', charset: '', maxLength: 0, positions: [], sequenceText: '', minValueText: '', trailingText: '', reservedText: '' });
                renderLabelEntries();
            }
            function removeLabelEntry(i) {
                labelEntries.splice(i, 1);
                renderLabelEntries();
            }
            function clearLabelEntries() {
                labelEntries = [];
                renderLabelEntries();
                setLabelsStatus('クリア済み。反映するとlabels: []。');
            }
            function updateLabelField(i, field, value) {
                if (labelEntries[i]) labelEntries[i][field] = value;
            }
            function updateLabelPosition(i, j, value) {
                const entry = labelEntries[i];
                if (!entry) return;
                while (entry.positions.length <= j) entry.positions.push('');
                entry.positions[j] = value;
            }
            function updateLabelMaxLength(i, value) {
                const entry = labelEntries[i];
                if (!entry) return;
                const n = parseInt(value, 10);
                if (!isNaN(n) && n > 0) {
                    entry.maxLength = n;
                    // 桁数選択に連動して位置別欄の数を合わせる（超過分は落とす）
                    entry.positions = entry.positions.slice(0, n);
                    while (entry.positions.length < n) entry.positions.push('');
                } else {
                    // 制限なしに戻しても位置別宣言は残す（以降は最後の文字種を繰り返す）
                    entry.maxLength = 0;
                }
                renderLabelEntries();
            }
            function collectLabels() {
                const labels = [];
                for (let i = 0; i < labelEntries.length; i++) {
                    const entry = labelEntries[i];
                    const prefix = (entry.prefix || '').trim();
                    const charset = (entry.charset || '').trim();
                    if (!prefix || !charset) {
                        return { error: 'ラベル' + (i + 1) + '件目: 接頭辞・一律文字種は必須。' };
                    }
                    const fieldCount = Math.max(entry.maxLength, entry.positions.length);
                    const positions = [];
                    for (let j = 0; j < fieldCount; j++) positions.push((entry.positions[j] || '').trim());
                    const sequenceText = (entry.sequenceText || '').trim();
                    if (entry.sequenceInvalidText != null && sequenceText === entry.sequenceInvalidText) {
                        return { error: 'ラベル' + (i + 1) + '件目: 文字群の順序が不正。空白区切りで入力。' };
                    }
                    const sequence = sequenceText ? sequenceText.split(/\\s+/) : [];
                    if (positions.some(p => p !== '') && sequence.length > 0) {
                        return { error: 'ラベル' + (i + 1) + '件目: 位置別文字種と文字群の順序は併用できません。' };
                    }
                    const minValueText = (entry.minValueText || '').trim();
                    if (entry.minValueInvalidText != null && minValueText === entry.minValueInvalidText) {
                        return { error: 'ラベル' + (i + 1) + '件目: 数値下限は0以上の整数。' };
                    }
                    let minValue = null;
                    if (minValueText) {
                        if (!/^[0-9]+$/.test(minValueText) || !Number.isSafeInteger(Number(minValueText))) {
                            return { error: 'ラベル' + (i + 1) + '件目: 数値下限は0以上の整数。' };
                        }
                        minValue = Number(minValueText);
                    }
                    const trailingText = (entry.trailingText || '').trim();
                    if (entry.trailingInvalidText != null && trailingText === entry.trailingInvalidText) {
                        return { error: 'ラベル' + (i + 1) + '件目: 直後スペース／タブ必須はtrue／false。' };
                    }
                    if (trailingText && trailingText !== 'true' && trailingText !== 'false') {
                        return { error: 'ラベル' + (i + 1) + '件目: 直後スペース／タブ必須はtrue／false。' };
                    }
                    const reservedText = (entry.reservedText || '').trim();
                    if (entry.reservedInvalidText != null && reservedText === entry.reservedInvalidText) {
                        return { error: 'ラベル' + (i + 1) + '件目: 予約接頭辞が不正。空白区切りで入力。' };
                    }
                    const reserved = reservedText ? reservedText.split(/\\s+/) : [];
                    if (new Set(reserved).size !== reserved.length) {
                        return { error: 'ラベル' + (i + 1) + '件目: 予約接頭辞が重複。' };
                    }
                    const obj = Object.assign({}, entry.raw, { prefix: prefix, charset: charset });
                    if (entry.maxLength > 0) { obj.maxLength = entry.maxLength; } else { delete obj.maxLength; }
                    if (positions.some(p => p !== '')) {
                        obj.positionCharsets = positions.map(p => p || charset);
                    } else {
                        delete obj.positionCharsets;
                    }
                    if (sequence.length > 0) { obj.charsetSequence = sequence; } else { delete obj.charsetSequence; }
                    if (minValue !== null) { obj.minValue = minValue; } else { delete obj.minValue; }
                    if (trailingText) { obj.trailingSpaceOrTabRequired = trailingText === 'true'; } else { delete obj.trailingSpaceOrTabRequired; }
                    if (reserved.length > 0) { obj.reservedBodyPrefixes = reserved; } else { delete obj.reservedBodyPrefixes; }
                    labels.push(obj);
                }
                return { labels: labels };
            }
            function saveLabelsToPending() {
                const machineName = document.getElementById('machineName').value.trim();
                if (!machineName) {
                    setLabelsStatus('反映先フォルダを入力してください。');
                    return;
                }
                loadLabelsForMachine();
                if (!labelsSaveable) return;
                const collected = collectLabels();
                if (collected.error) {
                    setLabelsStatus(collected.error);
                    return;
                }
                const item = {
                    id: '__labels__',
                    dictType: '__labels__',
                    code: '(ラベル設定)',
                    title: 'settings.json labels（' + collected.labels.length + '件）',
                    machineName: machineName,
                    labels: collected.labels
                };
                const existingIndex = pendingItems.findIndex(i => i.dictType === '__labels__');
                if (existingIndex !== -1) { pendingItems[existingIndex] = item; } else { pendingItems.push(item); }
                vscode.postMessage({ command: 'updatePending', items: pendingItems });
                renderList();
                setLabelsStatus('保留リストへ追加。反映先: ' + machineName + '/settings.json');
            }
            function saveAxisOrderToPending() {
                const machineName = document.getElementById('machineName').value.trim();
                if (!machineName) {
                    setAxisOrderStatus('反映先フォルダを入力してください。');
                    return;
                }
                loadLabelsForMachine();
                if (document.getElementById('axisOrderToPendingBtn').disabled) return;
                const text = document.getElementById('axisOrder').value.trim();
                if (axisOrderInvalidText != null && text === axisOrderInvalidText) {
                    setAxisOrderStatus('axisOrder不正。軸名を空白区切りで入力。');
                    return;
                }
                const axisOrder = text ? text.split(/\\s+/) : null;
                if (axisOrder && new Set(axisOrder).size !== axisOrder.length) {
                    setAxisOrderStatus('軸名が重複。');
                    return;
                }
                const item = {
                    id: '__axisOrder__',
                    dictType: '__axisOrder__',
                    code: '(軸順設定)',
                    title: axisOrder ? 'settings.json axisOrder（' + axisOrder.join(' ') + '）' : 'settings.json axisOrder（宣言なし）',
                    machineName: machineName,
                    axisOrder: axisOrder
                };
                const existingIndex = pendingItems.findIndex(i => i.dictType === '__axisOrder__');
                if (existingIndex !== -1) { pendingItems[existingIndex] = item; } else { pendingItems.push(item); }
                vscode.postMessage({ command: 'updatePending', items: pendingItems });
                renderList();
                setAxisOrderStatus('保留リストへ追加。反映先: ' + machineName + '/settings.json');
            }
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
                const isUserVariables = dictType === 'user_variables';
                document.getElementById('userVariableKindRow').style.display = isUserVariables ? 'flex' : 'none';
                document.getElementById('code').placeholder = isUserVariables ? '例: #500' : '例: G01';
                document.getElementById('title').placeholder = isUserVariables ? '例: ワーク個数カウンタ' : '例: 直線補間';
                const tempSaveButtons = document.querySelectorAll('.tempSaveBtn');

                // user_variables も保存できる (表示項目を定義ノードへ書き戻す方式)。
                const editableType = !!dictType;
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

            function saveCurrentItem() {
                const code = document.getElementById('code').value.trim();
                const title = document.getElementById('title').value.trim();

                if (!code || !title) return;
                // タイプは明示選択必須。既定でgcodeにしない。
                const selectedType = document.getElementById('dictType').value;
                if (!selectedType) return;

                const { example, exampleStyle } = serializeExample();

                const item = {
                    id: currentEditId || Date.now(),
                    dictType: document.getElementById('dictType').value,
                    userVariableKind: selectedType === 'user_variables'
                        ? document.getElementById('userVariableKind').value : '',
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
                document.getElementById('userVariableKind').value = 'usageNote';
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
                    listDiv.innerHTML = '<div style="padding:10px;color:gray;font-size:0.8em;text-align:center;">保留なし</div>';
                    validateForm();
                    return;
                }

                const codeCounts = {};
                pendingItems.forEach(i => {
                    if(i.code && i.dictType !== '__labels__' && i.dictType !== '__axisOrder__') {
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
                    typeBadge.innerText = item.dictType === '__labels__' ? 'LABELS' : item.dictType === '__axisOrder__' ? 'AXIS'
                        : item.dictType ? item.dictType.replace('code','').toUpperCase() : 'タイプ未指定';
                    mainDiv.appendChild(typeBadge);

                    if (item.dictType === 'user_variables') {
                        const kindBadge = document.createElement('span');
                        kindBadge.className = 'badge';
                        kindBadge.innerText = item.userVariableKind === 'definition' ? 'カテゴリ定義' : '使い方メモ';
                        mainDiv.appendChild(kindBadge);
                    }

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
                if (item.dictType === '__labels__') {
                    document.getElementById('machineName').value = item.machineName || '';
                    labelsLoadedFor = null;
                    labelEntries = [];
                    loadLabelsForMachine();
                    if (!labelsSaveable) return;
                    labelEntries = (item.labels || []).map(rawToLabelEntry);
                    renderLabelEntries();
                    setLabelsStatus('保留中のラベル設定。変更後は保留リストへ戻してください。');
                    return;
                }
                if (item.dictType === '__axisOrder__') {
                    document.getElementById('machineName').value = item.machineName || '';
                    labelsLoadedFor = null;
                    labelEntries = [];
                    loadLabelsForMachine();
                    if (document.getElementById('axisOrderToPendingBtn').disabled) return;
                    document.getElementById('axisOrder').value = Array.isArray(item.axisOrder) ? item.axisOrder.join(' ') : '';
                    axisOrderInvalidText = null;
                    setAxisOrderStatus('保留中の軸順設定。変更後は保留リストへ戻してください。');
                    return;
                }
                currentEditId = item.id;
                document.getElementById('dictType').value = item.dictType || '';
                document.getElementById('userVariableKind').value = item.userVariableKind || 'usageNote';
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
                const labelsItem = pendingItems.find(i => i.dictType === '__labels__');
                pendingSaveLabels = labelsItem ? { machineName: machineName, labels: labelsItem.labels } : null;
                const axisOrderItem = pendingItems.find(i => i.dictType === '__axisOrder__');
                pendingSaveAxisOrder = axisOrderItem ? { machineName: machineName, axisOrder: axisOrderItem.axisOrder } : null;
                vscode.postMessage({ command: 'saveDictionary', machineName: machineName, items: pendingItems });
            }

            function clearList() {
                if (pendingItems.some(i => i.dictType === '__labels__')) {
                    setLabelsStatus('保留中のラベル設定を削除。入力は保持。');
                }
                if (pendingItems.some(i => i.dictType === '__axisOrder__')) {
                    setAxisOrderStatus('保留中の軸順設定を削除。入力は保持。');
                }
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
                        if (pendingSaveLabels) {
                            const dir = normalizeDirName(pendingSaveLabels.machineName);
                            labelsByDir[dir] = Object.assign({}, labelsByDir[dir], { labels: pendingSaveLabels.labels });
                            pendingSaveLabels = null;
                        }
                        if (pendingSaveAxisOrder) {
                            const dir = normalizeDirName(pendingSaveAxisOrder.machineName);
                            labelsByDir[dir] = Object.assign({}, labelsByDir[dir]);
                            if (pendingSaveAxisOrder.axisOrder === null) { delete labelsByDir[dir].axisOrder; }
                            else { labelsByDir[dir].axisOrder = pendingSaveAxisOrder.axisOrder; }
                            pendingSaveAxisOrder = null;
                        }
                        pendingItems = [];
                        renderList();
                        clearForm();
                        break;
                    case 'loadDefinition': {
                        const d = message.data || {};

                        document.getElementById('machineName').value = message.machineName || '';
                        loadLabelsForMachine();
                        document.getElementById('dictType').value = d.dictType || '';
                        document.getElementById('userVariableKind').value = d.userVariableKind || 'usageNote';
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