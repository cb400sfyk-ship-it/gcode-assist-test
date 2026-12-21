"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.readEditDictionaryData = readEditDictionaryData;
exports.getHtmlContent = getHtmlContent;
// editViewHtml.ts
const fs = require("fs");
const path = require("path");
const exampleFormat_1 = require("../services/exampleFormat");
const dictionaryJson_1 = require("../services/dictionaryJson");
// 編集画面へ埋める辞書由来データ。生成時と辞書復旧後の更新で同じ読込を使う
// (復旧後だけ古い値・別の読み方にならないよう、列挙や判定を複製しない)。
function readEditDictionaryData(machineDirs, dataDir) {
    // ラベル設定（settings.json の labels）編集用に、各フォルダの現在の labels を
    // 埋め込む。settings.json が無いフォルダは labels: null（保存不可。祖先の
    // settings.json を隠さないため新規作成しない）。parse失敗・labels非配列は error で表面化し、
    // そのフォルダへのラベル保存を止める。読込時点の値なので、外部で
    // settings.json を書き換えた場合は、復旧時の更新かビュー再生成まで古い値が見える。
    const labelsByDir = {};
    for (const dir of machineDirs) {
        const key = dir.replace(/\\/g, '/');
        const settingsPath = path.join(dataDir, dir, 'settings.json');
        if (!fs.existsSync(settingsPath)) {
            labelsByDir[key] = { labels: null };
            continue;
        }
        try {
            const settings = (0, dictionaryJson_1.readDictionaryJsonObject)(settingsPath, (0, dictionaryJson_1.dictionaryLanguageId)(dir));
            if (Object.prototype.hasOwnProperty.call(settings, 'labels') && !Array.isArray(settings.labels)) {
                throw new Error('labelsが配列ではありません');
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
    // 名前形式（vars.json namePatterns）編集用。専用フォームと、互換のため
    // 宣言配列そのものの JSON 欄を併置する。vars.json が無い既存フォルダは
    // 空宣言から編集可（保存側が vars.json を新規作成する）。parse失敗だけ
    // error で止める。不正宣言でも JSON はそのまま見せて直せるようにする。
    const namePatternsByDir = {};
    for (const dir of machineDirs) {
        const key = dir.replace(/\\/g, '/');
        const varsPath = path.join(dataDir, dir, 'vars.json');
        if (!fs.existsSync(varsPath)) {
            namePatternsByDir[key] = { declarations: [], missing: true };
            continue;
        }
        try {
            const vars = (0, dictionaryJson_1.readDictionaryJsonObject)(varsPath, (0, dictionaryJson_1.dictionaryLanguageId)(dir));
            namePatternsByDir[key] = {
                declarations: Object.prototype.hasOwnProperty.call(vars, 'namePatterns')
                    ? vars.namePatterns : []
            };
        }
        catch (e) {
            namePatternsByDir[key] = { declarations: null, error: String(e?.message ?? e) };
        }
    }
    return { machineDirs, labelsByDir, namePatternsByDir };
}
function getHtmlContent(machineDirs, styleMap, dataDir = path.join(__dirname, '..', '..', 'data')) {
    const styleMapJson = JSON.stringify(styleMap);
    const { labelsByDir, namePatternsByDir } = readEditDictionaryData(machineDirs, dataDir);
    const labelsByDirJson = JSON.stringify(labelsByDir).replace(/</g, '\\u003c');
    const namePatternsByDirJson = JSON.stringify(namePatternsByDir).replace(/</g, '\\u003c');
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
            <input type="checkbox" id="commentOnly" onchange="commentOnlyChanged()">
            <label for="commentOnly" class="checkbox-label">コメント内のみ</label>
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
                            <label for="conflictsAnywhere">行内禁止<br>（カンマ区切り。カンマ入り名は二重引用符）</label>
                            <input type="text" id="conflictsAnywhere" placeholder="例: G00, G02, G03">
                        </div>
                        <div class="form-row">
                            <div>
                                <label for="conflictsPreForbidden">前禁止<br>（カンマ区切り。カンマ入り名は二重引用符）</label>
                                <input type="text" id="conflictsPreForbidden" placeholder="例: M03">
                            </div>
                            <div>
                                <label for="conflictsPostForbidden">後禁止<br>（カンマ区切り。カンマ入り名は二重引用符）</label>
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
                            <button id="addLabelBtn" class="tempSaveBtn" onclick="addLabelEntry()" style="flex: 1;">➕ ラベル追加</button>
                            <button class="clearBtn" onclick="clearLabelEntries()" style="flex: 1;">🧹 ラベル設定クリア</button>
                        </div>
                        <button id="labelsToPendingBtn" class="tempSaveBtn" onclick="saveLabelsToPending()">🏷️ ラベル設定を保留リストへ</button>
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
                        <button id="axisOrderToPendingBtn" class="tempSaveBtn" onclick="saveAxisOrderToPending()">軸順設定を保留リストへ</button>
                    </div>
                </details>

                <details class="dsub-accordion">
                    <summary>名前形式（vars.json namePatterns）</summary>
                    <div class="csub-content">
                        <div class="label-note">formの{名前}が置換部（number／name／choice）。数値空欄=宣言なし、choice値はJSON配列。フォームとJSONの両方を変更したらどちらかへ同期。反映でnamePatterns全体を置換。</div>
                        <div id="namePatternsStatus" class="label-note"></div>
                        <div class="form-group">
                            <label for="namePatternSelect">宣言</label>
                            <select id="namePatternSelect" onchange="selectNamePattern()" disabled></select>
                        </div>
                        <div class="action-bar">
                            <button id="addNamePatternBtn" class="clearBtn" onclick="addNamePattern()" style="flex: 1;" disabled>➕ 宣言追加</button>
                            <button id="deleteNamePatternBtn" class="clearBtn" onclick="deleteNamePattern()" style="flex: 1;" disabled>宣言削除</button>
                        </div>
                        <div id="namePatternEditor"></div>
                        <div class="action-bar">
                            <button id="namePatternsFormToJsonBtn" class="clearBtn" onclick="syncNamePatternsFormToJson()" style="flex: 1;" disabled>フォーム→JSON</button>
                            <button id="namePatternsJsonToFormBtn" class="clearBtn" onclick="syncNamePatternsJsonToForm()" style="flex: 1;" disabled>JSON→フォーム</button>
                        </div>
                        <div class="form-group">
                            <label for="namePatterns">namePatterns JSON</label>
                            <textarea id="namePatterns" rows="10" spellcheck="false" placeholder="[]"></textarea>
                        </div>
                        <button id="namePatternsToPendingBtn" class="tempSaveBtn" onclick="saveNamePatternsToPending()">名前形式を保留リストへ</button>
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
            // 取込項目だけが持つ状態。画面に欄が無いため再編集の間だけ保持する。
            // labelPrefix は旧ラベル設定として保存中止させる印、commentOnly
            // 未指定は既存宣言を変えない指定で、false (宣言を外す) とは別。
            // customColor は色入力を置かず欄の保持だけ。null は欄なしで、
            // 明示空文字とは別（通常編集で既存の色指定を消さない）。
            let currentLabelPrefix = '';
            let currentUnknownEntryKeys = null;
            let currentCustomColor = null;
            let commentOnlyUnspecified = false;
            function setCommentOnlyState(value) {
                const el = document.getElementById('commentOnly');
                commentOnlyUnspecified = typeof value !== 'boolean';
                el.checked = value === true;
                el.indeterminate = commentOnlyUnspecified;
            }
            function commentOnlyChanged() {
                commentOnlyUnspecified = false;
                document.getElementById('commentOnly').indeterminate = false;
            }

            const styleMap = ${styleMapJson};
            ${exampleFormat_1.exampleFormatWebviewScript}
            // ラベル設定（settings.json labels）: フォルダごとの現在値（HTML生成時点）
            let labelsByDir = ${labelsByDirJson};
            let labelEntries = [];
            let labelsLoadedFor = null;
            let labelsSaveable = false;
            let pendingSaveLabels = null;
            let axisOrderInvalidText = null;
            let pendingSaveAxisOrder = null;
            let namePatternsByDir = ${namePatternsByDirJson};
            let pendingSaveNamePatterns = null;
            // 名前形式フォームの下書き。宣言全件を保持し、描画は選択中の1件だけ。
            // 欄の文字はそのまま下書きへ入れ、収集時にDOMを読み直さない
            // （前後空白・改行を落とさない。JSONとの同期規則は保留処理参照）。
            let namePatternDrafts = [];
            let namePatternSelected = -1;
            let namePatternsAvailable = false;
            let namePatternsArrayLoaded = false;
            let namePatternFormDirty = false;
            let namePatternJsonBaseline = '';
            let namePatternKeepOnLoad = false;

            function normalizeDirName(s) {
                return (s || '').trim().replace(/\\\\/g, '/').replace(/\\/+$/, '');
            }
            function requireMachineName() {
                const machineName = document.getElementById('machineName').value.trim();
                if (!machineName) {
                    vscode.postMessage({ command: 'showError', message: '反映先フォルダを選択してください。' });
                    return null;
                }
                return machineName;
            }
            function formatForbiddenNames(names) {
                return names.map(value => {
                    const name = String(value);
                    return /[\\s,]/.test(name) ? '"' + name + '"' : name;
                }).join(', ');
            }
            function forbiddenFieldError(raw, field) {
                const parts = [];
                let start = 0;
                let quoted = false;
                for (let i = 0; i < raw.length; i++) {
                    if (raw[i] === '"') quoted = !quoted;
                    else if (raw[i] === ',' && !quoted) { parts.push(raw.substring(start, i)); start = i + 1; }
                }
                if (quoted) return '禁止欄が不正（' + field + '）: 引用符が閉じていません。';
                parts.push(raw.substring(start));
                for (const part of parts) {
                    const token = part.trim();
                    if (!token) continue;
                    if (token.startsWith('"') || token.endsWith('"')) {
                        if (token.length < 2 || !token.startsWith('"') || !token.endsWith('"')
                            || token.substring(1, token.length - 1).includes('"')) {
                            return '禁止欄が不正（' + field + '）: 引用符の位置が不正です。';
                        }
                        if (!token.substring(1, token.length - 1).trim()) {
                            return '禁止欄が不正（' + field + '）: 空の引用です。';
                        }
                    } else if (token.includes('"')) {
                        return '禁止欄が不正（' + field + '）: 引用符の位置が不正です。';
                    }
                }
                return null;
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
            function setNamePatternsStatus(text) {
                document.getElementById('namePatternsStatus').textContent = text;
            }
            // 名前形式（vars.json namePatterns）の専用フォーム。宣言の形は
            // src/services/namePatterns.ts の現行宣言そのもの
            // （{form,slots,title,desc,example?}、置換部は number/name/choice。
            // 正規表現は書かず、任意部は別宣言）。選択中の1件だけ描画し、
            // 未保存編集は下書きに保持する。フォームで表せない宣言
            // （未知キー・型不正・slots と form の不一致等）は理由付きで残し、
            // フォームからの保留・同期を明示エラーにする（JSONで直す）。
            // 同順位の重なり等、宣言全体の最終検証は保存側 parseNamePatterns。
            function namePatternFold(text) {
                // keyTrie の foldCaseChar と同じ大小同一視
                let result = '';
                for (let i = 0; i < text.length; i++) {
                    const ch = text[i];
                    const upper = ch.toUpperCase();
                    result += (upper.length !== 1
                        || (ch.charCodeAt(0) >= 128 && upper.charCodeAt(0) < 128)) ? ch : upper;
                }
                return result;
            }
            function parseNamePatternForm(form) {
                const parts = [];
                let i = 0;
                while (i < form.length) {
                    const open = form.indexOf('{', i);
                    const close = form.indexOf('}', i);
                    if (close >= 0 && (open < 0 || close < open)) {
                        return { error: '対応する { の無い }' };
                    }
                    if (open < 0) { parts.push({ fixed: form.slice(i) }); break; }
                    if (open > i) { parts.push({ fixed: form.slice(i, open) }); }
                    const end = form.indexOf('}', open);
                    if (end < 0) { return { error: '閉じていない {' }; }
                    const name = form.slice(open + 1, end);
                    if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(name)) {
                        return { error: '置換部名 ' + JSON.stringify(name) + ' が不正' };
                    }
                    parts.push({ slot: name });
                    i = end + 1;
                }
                return { parts: parts, names: parts.filter(p => 'slot' in p).map(p => p.slot) };
            }
            function newNamePatternSlot() {
                // 種類を変えて戻しても設定を落とさないよう、全種類の欄を持つ。
                // 数値は文字のまま（空欄=宣言なし、0と不正入力を区別する）。
                return {
                    kind: 'number',
                    min: '', max: '', minDigits: '', maxDigits: '',
                    firstCharactersPresent: false, firstCharacters: '',
                    charactersPresent: false, characters: '',
                    minLength: '', maxLength: '',
                    valuesText: '[]'
                };
            }
            function newNamePatternDraft() {
                return { form: '', title: '', desc: '', examplePresent: false, example: '', slots: {} };
            }
            function rawToNamePatternDraft(raw) {
                const bad = reason => ({ error: reason, raw: raw });
                const plain = v => v !== null && typeof v === 'object' && !Array.isArray(v);
                const has = (o, k) => Object.prototype.hasOwnProperty.call(o, k);
                if (!plain(raw)) { return bad('オブジェクトではありません'); }
                const unknown = Object.keys(raw)
                    .filter(k => !['form', 'slots', 'title', 'desc', 'example', 'access', 'writePrograms'].includes(k));
                if (unknown.length > 0) { return bad('未知キー ' + unknown.join(', ')); }
                for (const field of ['form', 'slots', 'title', 'desc']) {
                    if (!has(raw, field)) { return bad(field + 'がありません'); }
                }
                for (const field of ['form', 'title', 'desc']) {
                    if (typeof raw[field] !== 'string') { return bad(field + 'が文字列ではありません'); }
                }
                if (has(raw, 'example') && typeof raw.example !== 'string') {
                    return bad('exampleが文字列ではありません');
                }
                // 書込み可否はフォーム欄を増やさず下書きに保持して戻す
                // (形だけ見る。意味判定はしない。修正はJSON欄)。
                if (has(raw, 'access') && typeof raw.access !== 'string') {
                    return bad('accessが文字列ではありません');
                }
                if (has(raw, 'writePrograms') && (!Array.isArray(raw.writePrograms)
                    || raw.writePrograms.some(v => typeof v !== 'string'))) {
                    return bad('writeProgramsが文字列の配列ではありません');
                }
                if (!plain(raw.slots)) { return bad('slotsがオブジェクトではありません'); }
                const parsed = parseNamePatternForm(raw.form);
                if (parsed.error) { return bad('form: ' + parsed.error); }
                const used = [...new Set(parsed.names)];
                const extra = Object.keys(raw.slots).filter(k => !used.includes(k));
                if (extra.length > 0) { return bad('slots.' + extra.join(', slots.') + ' がformにありません'); }
                const missing = used.filter(k => !has(raw.slots, k));
                if (missing.length > 0) { return bad('置換部 ' + missing.join(', ') + ' がslotsにありません'); }
                const slotFields = {
                    number: ['kind', 'min', 'max', 'minDigits', 'maxDigits'],
                    name: ['kind', 'firstCharacters', 'characters', 'minLength', 'maxLength'],
                    choice: ['kind', 'values']
                };
                const slots = {};
                for (const name of used) {
                    const slot = raw.slots[name];
                    const at = 'slots.' + name;
                    if (!plain(slot) || !slotFields[slot.kind]) {
                        return bad(at + '.kindは number / name / choice');
                    }
                    const slotUnknown = Object.keys(slot).filter(k => !slotFields[slot.kind].includes(k));
                    if (slotUnknown.length > 0) { return bad(at + 'に未知キー ' + slotUnknown.join(', ')); }
                    const draft = newNamePatternSlot();
                    draft.kind = slot.kind;
                    const numbers = slot.kind === 'number'
                        ? ['min', 'max', 'minDigits', 'maxDigits']
                        : slot.kind === 'name' ? ['minLength', 'maxLength'] : [];
                    for (const field of numbers) {
                        if (!has(slot, field)) { continue; }
                        if (typeof slot[field] !== 'number') { return bad(at + '.' + field + 'が数値ではありません'); }
                        draft[field] = String(slot[field]);
                    }
                    if (slot.kind === 'name') {
                        for (const field of ['firstCharacters', 'characters']) {
                            if (!has(slot, field)) { continue; }
                            if (typeof slot[field] !== 'string') { return bad(at + '.' + field + 'が文字列ではありません'); }
                            draft[field + 'Present'] = true;
                            draft[field] = slot[field];
                        }
                    }
                    if (slot.kind === 'choice') {
                        if (!has(slot, 'values') || slot.values === undefined) { return bad(at + '.valuesがありません'); }
                        // カンマ・空白入りでも正確に往復するようJSONのまま持つ
                        draft.valuesText = JSON.stringify(slot.values);
                    }
                    slots[name] = draft;
                }
                return {
                    form: raw.form, title: raw.title, desc: raw.desc,
                    examplePresent: has(raw, 'example'),
                    example: has(raw, 'example') ? raw.example : '',
                    access: has(raw, 'access') ? raw.access : undefined,
                    writePrograms: has(raw, 'writePrograms') ? raw.writePrograms.slice() : undefined,
                    slots: slots
                };
            }
            function namePatternOptionLabel(draft, i) {
                const form = draft.error
                    ? (draft.raw && typeof draft.raw.form === 'string' ? draft.raw.form : '(不正な宣言)')
                    : draft.form;
                return (i + 1) + '. ' + (form || '(form空)') + (draft.error ? '（フォーム不可）' : '');
            }
            function updateNamePatternControls() {
                const usable = namePatternsAvailable && namePatternsArrayLoaded;
                document.getElementById('namePatternSelect').disabled = !usable || namePatternDrafts.length === 0;
                document.getElementById('addNamePatternBtn').disabled = !usable;
                document.getElementById('deleteNamePatternBtn').disabled = !usable || namePatternSelected < 0;
                document.getElementById('namePatternsFormToJsonBtn').disabled = !usable;
                document.getElementById('namePatternsJsonToFormBtn').disabled = !namePatternsAvailable;
                document.getElementById('namePatternsToPendingBtn').disabled = !namePatternsAvailable;
                document.getElementById('namePatterns').disabled = !namePatternsAvailable;
            }
            function renderNamePatternSelect() {
                const select = document.getElementById('namePatternSelect');
                select.innerHTML = '';
                namePatternDrafts.forEach((draft, i) => {
                    const option = document.createElement('option');
                    option.value = String(i);
                    option.textContent = namePatternOptionLabel(draft, i);
                    select.appendChild(option);
                });
                select.value = namePatternSelected >= 0 ? String(namePatternSelected) : '';
                updateNamePatternControls();
            }
            function namePatternNote(text) {
                const note = document.createElement('div');
                note.className = 'label-note';
                note.textContent = text;
                return note;
            }
            function namePatternField(labelText, control) {
                const group = document.createElement('div');
                group.className = 'form-group';
                const label = document.createElement('label');
                label.textContent = labelText;
                group.appendChild(label);
                group.appendChild(control);
                return group;
            }
            function namePatternRow(fields) {
                const row = document.createElement('div');
                row.className = 'form-row';
                fields.forEach(f => row.appendChild(f));
                return row;
            }
            // 文字は value へ直接入れる（innerHTMLだと textarea 先頭の改行等が落ちる）
            function namePatternTextarea(value, rows, onText) {
                const el = document.createElement('textarea');
                el.rows = rows;
                el.spellcheck = false;
                el.value = value;
                el.addEventListener('input', () => { namePatternFormDirty = true; onText(el.value); });
                return el;
            }
            function namePatternOptionalField(labelText, present, value, rows, onPresent, onText) {
                const group = document.createElement('div');
                group.className = 'form-group';
                const head = document.createElement('div');
                head.className = 'form-row';
                const checkbox = document.createElement('input');
                checkbox.type = 'checkbox';
                checkbox.checked = present;
                const label = document.createElement('label');
                label.className = 'checkbox-label';
                label.textContent = labelText;
                head.appendChild(checkbox);
                head.appendChild(label);
                const textarea = namePatternTextarea(value, rows, onText);
                textarea.disabled = !present;
                checkbox.addEventListener('change', () => {
                    namePatternFormDirty = true;
                    textarea.disabled = !checkbox.checked;
                    onPresent(checkbox.checked);
                });
                group.appendChild(head);
                group.appendChild(textarea);
                return group;
            }
            function namePatternNumberField(slot, field, labelText) {
                // type=number は不正文字を空欄へ潰すため text で受ける
                const el = document.createElement('input');
                el.type = 'text';
                el.inputMode = 'numeric';
                el.value = slot[field];
                el.setAttribute('data-name-pattern-field', field);
                el.addEventListener('input', () => { namePatternFormDirty = true; slot[field] = el.value; });
                return namePatternField(labelText, el);
            }
            function renderNamePatternSlotFields(container, slot) {
                container.innerHTML = '';
                if (slot.kind === 'number') {
                    container.appendChild(namePatternRow([
                        namePatternNumberField(slot, 'min', '最小値 min'),
                        namePatternNumberField(slot, 'max', '最大値 max')
                    ]));
                    container.appendChild(namePatternRow([
                        namePatternNumberField(slot, 'minDigits', '最小桁数 minDigits'),
                        namePatternNumberField(slot, 'maxDigits', '最大桁数 maxDigits')
                    ]));
                } else if (slot.kind === 'name') {
                    container.appendChild(namePatternOptionalField(
                        '先頭文字 firstCharacters', slot.firstCharactersPresent, slot.firstCharacters, 1,
                        v => { slot.firstCharactersPresent = v; }, v => { slot.firstCharacters = v; }));
                    container.appendChild(namePatternOptionalField(
                        '2文字目以降 characters', slot.charactersPresent, slot.characters, 1,
                        v => { slot.charactersPresent = v; }, v => { slot.characters = v; }));
                    container.appendChild(namePatternRow([
                        namePatternNumberField(slot, 'minLength', '最小長 minLength'),
                        namePatternNumberField(slot, 'maxLength', '最大長 maxLength')
                    ]));
                } else {
                    const values = namePatternTextarea(slot.valuesText, 3, v => { slot.valuesText = v; });
                    values.setAttribute('data-name-pattern-field', 'values');
                    container.appendChild(namePatternField('値 values（JSON配列）', values));
                }
            }
            function renderNamePatternSlots() {
                const container = document.getElementById('namePatternSlots');
                if (!container) { return; }
                container.innerHTML = '';
                const draft = namePatternDrafts[namePatternSelected];
                if (!draft || draft.error) { return; }
                const parsed = parseNamePatternForm(draft.form);
                if (parsed.error) {
                    container.appendChild(namePatternNote('form不正: ' + parsed.error + '。置換部の設定は保持。'));
                    return;
                }
                const names = [...new Set(parsed.names)];
                if (names.length === 0) {
                    container.appendChild(namePatternNote('置換部なし。'));
                    return;
                }
                names.forEach(name => {
                    // formから消えた置換部も下書きに残し、同名が戻れば設定も戻る
                    if (!draft.slots[name]) { draft.slots[name] = newNamePatternSlot(); }
                    const slot = draft.slots[name];
                    const entry = document.createElement('div');
                    entry.className = 'label-entry';
                    entry.setAttribute('data-name-pattern-slot', name);
                    const kind = document.createElement('select');
                    [['number', 'number（番号）'], ['name', 'name（名前）'], ['choice', 'choice（選択）']]
                        .forEach(([value, text]) => {
                            const option = document.createElement('option');
                            option.value = value;
                            option.textContent = text;
                            kind.appendChild(option);
                        });
                    kind.value = slot.kind;
                    kind.setAttribute('data-name-pattern-field', 'kind');
                    const fields = document.createElement('div');
                    kind.addEventListener('change', () => {
                        namePatternFormDirty = true;
                        slot.kind = kind.value;
                        renderNamePatternSlotFields(fields, slot);
                    });
                    entry.appendChild(namePatternField('置換部 {' + name + '}', kind));
                    entry.appendChild(fields);
                    renderNamePatternSlotFields(fields, slot);
                    container.appendChild(entry);
                });
            }
            function renderNamePatternEditor() {
                const container = document.getElementById('namePatternEditor');
                container.innerHTML = '';
                if (!namePatternsAvailable) { return; }
                if (!namePatternsArrayLoaded) {
                    container.appendChild(namePatternNote('namePatternsが配列ではありません。JSONで修正し、JSON→フォーム。'));
                    return;
                }
                const draft = namePatternDrafts[namePatternSelected];
                if (!draft) {
                    container.appendChild(namePatternNote('名前形式なし。'));
                    return;
                }
                if (draft.error) {
                    container.appendChild(namePatternNote(
                        'フォームで表せません: ' + draft.error + '。JSONで修正し、JSON→フォーム。'));
                    const raw = document.createElement('pre');
                    raw.className = 'label-note';
                    raw.style.whiteSpace = 'pre-wrap';
                    raw.textContent = JSON.stringify(draft.raw, null, 4);
                    container.appendChild(raw);
                    return;
                }
                const form = namePatternTextarea(draft.form, 1, v => {
                    draft.form = v;
                    const select = document.getElementById('namePatternSelect');
                    if (select.options[namePatternSelected]) {
                        select.options[namePatternSelected].textContent =
                            namePatternOptionLabel(draft, namePatternSelected);
                    }
                    renderNamePatternSlots();
                });
                form.id = 'namePatternForm';
                container.appendChild(namePatternField('形式 form', form));
                const slots = document.createElement('div');
                slots.id = 'namePatternSlots';
                container.appendChild(slots);
                renderNamePatternSlots();
                const title = namePatternTextarea(draft.title, 2, v => { draft.title = v; });
                title.id = 'namePatternTitle';
                container.appendChild(namePatternField('タイトル title', title));
                const desc = namePatternTextarea(draft.desc, 3, v => { draft.desc = v; });
                desc.id = 'namePatternDesc';
                container.appendChild(namePatternField('説明 desc', desc));
                // チェックなし=example無し、チェックあり空欄=空文字
                container.appendChild(namePatternOptionalField(
                    '記入例 example', draft.examplePresent, draft.example, 2,
                    v => { draft.examplePresent = v; }, v => { draft.example = v; }));
            }
            function setNamePatternDeclarations(declarations) {
                namePatternDrafts = declarations.map(rawToNamePatternDraft);
                namePatternsArrayLoaded = true;
                namePatternSelected = namePatternDrafts.length === 0 ? -1
                    : Math.min(Math.max(namePatternSelected, 0), namePatternDrafts.length - 1);
                renderNamePatternSelect();
                renderNamePatternEditor();
            }
            function showNamePatterns(declarations) {
                const input = document.getElementById('namePatterns');
                input.value = JSON.stringify(declarations, null, 4);
                namePatternJsonBaseline = input.value;
                namePatternFormDirty = false;
                if (Array.isArray(declarations)) {
                    setNamePatternDeclarations(declarations);
                } else {
                    namePatternDrafts = [];
                    namePatternSelected = -1;
                    namePatternsArrayLoaded = false;
                    renderNamePatternSelect();
                    renderNamePatternEditor();
                }
            }
            function selectNamePattern() {
                namePatternSelected = Number(document.getElementById('namePatternSelect').value);
                renderNamePatternEditor();
                updateNamePatternControls();
            }
            function addNamePattern() {
                if (!namePatternsAvailable || !namePatternsArrayLoaded) { return; }
                namePatternDrafts.push(newNamePatternDraft());
                namePatternSelected = namePatternDrafts.length - 1;
                namePatternFormDirty = true;
                renderNamePatternSelect();
                renderNamePatternEditor();
            }
            function deleteNamePattern() {
                if (!namePatternsAvailable || !namePatternsArrayLoaded || namePatternSelected < 0) { return; }
                namePatternDrafts.splice(namePatternSelected, 1);
                namePatternSelected = namePatternDrafts.length === 0 ? -1
                    : Math.min(namePatternSelected, namePatternDrafts.length - 1);
                namePatternFormDirty = true;
                renderNamePatternSelect();
                renderNamePatternEditor();
            }
            function collectNamePatternSlot(slot, where) {
                const result = { kind: slot.kind };
                const numbers = slot.kind === 'number'
                    ? [['min', 0], ['max', 0], ['minDigits', 1], ['maxDigits', 1]]
                    : slot.kind === 'name' ? [['minLength', 1], ['maxLength', 1]] : [];
                for (const [field, minimum] of numbers) {
                    const text = slot[field];
                    if (text === '') { continue; }
                    if (!/^-?[0-9]+$/.test(text) || !Number.isSafeInteger(Number(text))
                        || Number(text) < minimum) {
                        return { error: where + ' ' + field + 'は' + minimum + '以上の整数。' };
                    }
                    result[field] = Number(text);
                }
                if (slot.kind === 'name') {
                    for (const field of ['firstCharacters', 'characters']) {
                        if (!slot[field + 'Present']) { continue; }
                        const text = slot[field];
                        if (text === '' || /[{}]/.test(text)
                            || new Set(namePatternFold(text)).size !== text.length) {
                            return { error: where + ' ' + field + 'は波括弧・大小重なりなしの空でない文字列。' };
                        }
                        result[field] = text;
                    }
                }
                if (slot.kind === 'choice') {
                    let values;
                    try {
                        values = JSON.parse(slot.valuesText);
                    } catch (e) {
                        return { error: where + ' valuesのJSON不正: ' + e.message };
                    }
                    if (!Array.isArray(values) || values.length === 0
                        || values.some(v => typeof v !== 'string' || v === '' || /[{}]/.test(v))
                        || new Set(values.map(namePatternFold)).size !== values.length) {
                        return { error: where + ' valuesは波括弧・大小重なりなしの空でない文字列の、空でない配列。' };
                    }
                    result.values = values;
                }
                for (const [low, high] of [['min', 'max'], ['minDigits', 'maxDigits'], ['minLength', 'maxLength']]) {
                    if (result[low] !== undefined && result[high] !== undefined && result[low] > result[high]) {
                        return { error: where + ' ' + low + 'が' + high + 'より大きい。' };
                    }
                }
                // 宣言の並びに合わせ、文字種を長さの前へ戻す
                if (slot.kind !== 'name') { return { slot: result }; }
                const ordered = { kind: 'name' };
                ['firstCharacters', 'characters', 'minLength', 'maxLength']
                    .forEach(f => { if (result[f] !== undefined) { ordered[f] = result[f]; } });
                return { slot: ordered };
            }
            function collectNamePatternsFromForm() {
                if (!namePatternsArrayLoaded) {
                    return { error: 'namePatternsが配列ではありません。JSONで修正してください。' };
                }
                const declarations = [];
                const forms = new Set();
                for (let i = 0; i < namePatternDrafts.length; i++) {
                    const draft = namePatternDrafts[i];
                    const where = '名前形式' + (i + 1) + '件目:';
                    if (draft.error) {
                        return { error: where + ' フォームで表せません（' + draft.error + '）。JSONで修正してください。' };
                    }
                    if (draft.form === '') { return { error: where + ' formが空。' }; }
                    const parsed = parseNamePatternForm(draft.form);
                    if (parsed.error) { return { error: where + ' form: ' + parsed.error + '。' }; }
                    if (parsed.names.length === 0) { return { error: where + ' 置換部がありません（固定名は個別登録へ）。' }; }
                    if (!('fixed' in parsed.parts[0])) { return { error: where + ' 固定部で始まらなければなりません。' }; }
                    for (let j = 1; j < parsed.parts.length; j++) {
                        if ('slot' in parsed.parts[j] && 'slot' in parsed.parts[j - 1]) {
                            return { error: where + ' 置換部同士は固定部で隔てなければなりません。' };
                        }
                    }
                    if (new Set(parsed.names).size !== parsed.names.length) {
                        return { error: where + ' 同じ置換部を2回以上使えません。' };
                    }
                    if (forms.has(namePatternFold(draft.form))) {
                        return { error: where + ' formが重複: ' + draft.form };
                    }
                    forms.add(namePatternFold(draft.form));
                    const slots = {};
                    for (const name of parsed.names) {
                        if (!draft.slots[name]) { draft.slots[name] = newNamePatternSlot(); }
                        const collected = collectNamePatternSlot(draft.slots[name], where + ' {' + name + '}');
                        if (collected.error) { return collected; }
                        slots[name] = collected.slot;
                    }
                    const declaration = { form: draft.form, slots: slots, title: draft.title, desc: draft.desc };
                    if (draft.examplePresent) { declaration.example = draft.example; }
                    if (draft.access !== undefined) { declaration.access = draft.access; }
                    if (draft.writePrograms !== undefined) { declaration.writePrograms = draft.writePrograms.slice(); }
                    declarations.push(declaration);
                }
                return { declarations: declarations };
            }
            function syncNamePatternsFormToJson() {
                if (!namePatternsAvailable) { return; }
                const collected = collectNamePatternsFromForm();
                if (collected.error) { setNamePatternsStatus(collected.error); return; }
                const input = document.getElementById('namePatterns');
                input.value = JSON.stringify(collected.declarations, null, 4);
                namePatternJsonBaseline = input.value;
                namePatternFormDirty = false;
                setNamePatternsStatus('フォームをJSONへ反映（' + collected.declarations.length + '件）。');
            }
            function syncNamePatternsJsonToForm() {
                if (!namePatternsAvailable) { return; }
                const input = document.getElementById('namePatterns');
                let declarations;
                try {
                    declarations = JSON.parse(input.value);
                } catch (e) {
                    setNamePatternsStatus('JSON不正: ' + e.message);
                    return;
                }
                if (!Array.isArray(declarations)) {
                    setNamePatternsStatus('namePatternsは配列必須。');
                    return;
                }
                namePatternJsonBaseline = input.value;
                namePatternFormDirty = false;
                setNamePatternDeclarations(declarations);
                setNamePatternsStatus('JSONをフォームへ反映（' + declarations.length + '件）。');
            }
            function loadNamePatterns(dir) {
                const info = namePatternsByDir[dir];
                if (info && Object.prototype.hasOwnProperty.call(info, 'error')) {
                    // vars.json parse失敗は従来どおり止める
                    // （namePatterns: null は配列でないだけで、JSONで直せる）
                    namePatternsAvailable = false;
                    if (!namePatternKeepOnLoad) {
                        document.getElementById('namePatterns').value = '';
                        namePatternJsonBaseline = '';
                        namePatternDrafts = [];
                        namePatternSelected = -1;
                        namePatternsArrayLoaded = false;
                        namePatternFormDirty = false;
                    }
                    renderNamePatternSelect();
                    renderNamePatternEditor();
                    setNamePatternsStatus('「' + dir + '/vars.json」読込失敗: ' + (info.error || '不正'));
                    return;
                }
                namePatternsAvailable = true;
                if (namePatternKeepOnLoad) {
                    // 反映先未選択の保留項目を再編集した分は、初回読込で消さない
                    namePatternKeepOnLoad = false;
                    renderNamePatternSelect();
                    renderNamePatternEditor();
                    setNamePatternsStatus('保留中の名前形式を保持。反映でnamePatterns全体を置換。');
                    return;
                }
                namePatternSelected = -1;
                showNamePatterns(info ? info.declarations : []);
                setNamePatternsStatus(!info ? '新規フォルダ。空から編集可。'
                    : info.missing ? '「' + dir + '」にvars.jsonなし。空から編集可。'
                    : '「' + dir + '/vars.json」namePatterns '
                        + (Array.isArray(info.declarations) ? info.declarations.length + '件。' : '不正。配列で入力。'));
            }
            // 同期規則: 最後に同期した時点から、フォームだけ変更ならフォーム、
            // JSONだけ変更なら従来どおりそのJSON（配列確認まで。宣言検証は
            // 保存側）、両方変更なら保留せず明示エラー。同期ボタンで残す側を
            // 選ぶ。変更なしはJSONそのまま（フォーム不可宣言も落とさない）。
            function saveNamePatternsToPending() {
                const machineName = requireMachineName();
                if (!machineName) return;
                loadLabelsForMachine();
                if (!namePatternsAvailable) return;
                const input = document.getElementById('namePatterns');
                const jsonDirty = input.value !== namePatternJsonBaseline;
                if (namePatternFormDirty && jsonDirty) {
                    setNamePatternsStatus('フォームとJSONの両方が変更。どちらかへ同期してから保留。');
                    return;
                }
                let declarations;
                if (namePatternFormDirty) {
                    const collected = collectNamePatternsFromForm();
                    if (collected.error) {
                        setNamePatternsStatus(collected.error);
                        return;
                    }
                    declarations = collected.declarations;
                    input.value = JSON.stringify(declarations, null, 4);
                    namePatternJsonBaseline = input.value;
                    namePatternFormDirty = false;
                } else {
                    try {
                        declarations = JSON.parse(input.value);
                    } catch (e) {
                        setNamePatternsStatus('JSON不正: ' + e.message);
                        return;
                    }
                    if (!Array.isArray(declarations)) {
                        setNamePatternsStatus('namePatternsは配列必須。');
                        return;
                    }
                    if (jsonDirty) {
                        // 保留したJSONへフォームも合わせ、古い下書きで上書きしない
                        namePatternJsonBaseline = input.value;
                        setNamePatternDeclarations(declarations);
                    }
                }
                const item = {
                    id: '__namePatterns__',
                    dictType: '__namePatterns__',
                    code: '(名前形式)',
                    title: 'vars.json namePatterns（' + declarations.length + '件）',
                    machineName: machineName,
                    namePatterns: declarations
                };
                const existingIndex = pendingItems.findIndex(i => i.dictType === '__namePatterns__');
                if (existingIndex !== -1) { pendingItems[existingIndex] = item; } else { pendingItems.push(item); }
                vscode.postMessage({ command: 'updatePending', items: pendingItems });
                renderList();
                setNamePatternsStatus('保留リストへ追加。反映先: ' + machineName + '/vars.json');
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
                if (!dir) {
                    labelsLoadedFor = null;
                    ['labelsToPendingBtn', 'axisOrderToPendingBtn', 'namePatternsToPendingBtn']
                        .forEach(id => { document.getElementById(id).disabled = false; });
                    return;
                }
                if (dir === labelsLoadedFor) return;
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
                    setLabelsStatus('「' + dir + '/settings.json」読込失敗: ' + info.error);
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
                loadNamePatterns(dir);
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
                const machineName = requireMachineName();
                if (!machineName) return;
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
                const machineName = requireMachineName();
                if (!machineName) return;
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
                    // 文字列へ潰すと DIV/BR の改行が落ちるため、選択内容そのものを移す。
                    span.appendChild(range.extractContents());
                    range.insertNode(span);
                }

                sel.removeAllRanges();
                palette.style.display = 'none';
                validateForm();
            }

            // contenteditable の改行は、表示用 BR、Enter／貼り付けでできる
            // DIV、本文中の LF の形がある。末尾空行を見せるための BR だけ
            // 印を付け、保存時は本文に数えない。
            function examplePlaceholder() {
                const br = document.createElement('br');
                br.setAttribute('data-example-placeholder', 'true');
                return br;
            }

            editor.addEventListener('keydown', (e) => {
                if (e.key !== 'Enter' || !e.shiftKey) return;
                const sel = window.getSelection();
                if (!sel || sel.rangeCount === 0) return;
                e.preventDefault();
                const range = sel.getRangeAt(0);
                range.deleteContents();
                const br = document.createElement('br');
                range.insertNode(br);
                const rest = document.createRange();
                rest.selectNodeContents(editor);
                rest.setStartAfter(br);
                const fragment = rest.cloneContents();
                const hasContent = !!fragment.textContent
                    || !!fragment.querySelector('br:not([data-example-placeholder]), div, p');
                if (!hasContent && !fragment.querySelector('[data-example-placeholder]')) {
                    br.after(examplePlaceholder());
                }
                range.setStartAfter(br);
                range.collapse(true);
                sel.removeAllRanges();
                sel.addRange(range);
                validateForm();
            });

            function serializeExample() {
                const parts = [];
                let started = false;
                let afterBlock = false;

                function add(text, sid) {
                    if (text) { parts.push({ text: text, sid: sid }); }
                }
                function ensureLine(sid) {
                    if (afterBlock) { add('\\n', sid); afterBlock = false; }
                    started = true;
                }
                function blockKind(node) {
                    let text = false;
                    let breaks = 0;
                    function walk(n) {
                        for (const child of n.childNodes) {
                            if (child.nodeType === Node.TEXT_NODE) {
                                if (child.textContent) { text = true; }
                            } else if (child.nodeType === Node.ELEMENT_NODE) {
                                if ((child.tagName || '').toUpperCase() === 'BR') {
                                    if (!child.getAttribute('data-example-placeholder')) { breaks++; }
                                } else { walk(child); }
                            }
                        }
                    }
                    walk(node);
                    if (!text && breaks === 0) { return 'empty'; }
                    if (!text && breaks === 1) { return 'blankLine'; }
                    return 'content';
                }
                function traverse(node, currentSid) {
                    if (node.nodeType === Node.TEXT_NODE) {
                        const text = (node.textContent || '').replace(/\\r\\n?/g, '\\n');
                        if (text) { ensureLine(currentSid); add(text, currentSid); }
                        return;
                    }
                    if (node.nodeType !== Node.ELEMENT_NODE) { return; }
                    const tag = (node.tagName || '').toUpperCase();
                    if (tag === 'BR') {
                        if (node.getAttribute('data-example-placeholder')) { return; }
                        ensureLine(currentSid);
                        add('\\n', currentSid);
                        return;
                    }
                    const sid = node.getAttribute('data-sid') || currentSid;
                    if (tag === 'DIV' || tag === 'P') {
                        const kind = blockKind(node);
                        if (kind === 'empty') {
                            // 色付けで残る空 DIV 等は行境界だけで、空行ではない。
                            if (started) { afterBlock = true; }
                            return;
                        }
                        if (started) { add('\\n', sid); }
                        started = true;
                        afterBlock = false;
                        if (kind === 'content') {
                            for (const child of node.childNodes) { traverse(child, sid); }
                        }
                        afterBlock = true;
                        return;
                    }
                    for (const child of node.childNodes) { traverse(child, sid); }
                }

                // 全削除直後の単独 BR は空欄。改行だけの記入例は表示用
                // placeholder を伴うため、ここには当たらない。
                const onlyBreak = editor.childNodes.length === 1
                    && editor.childNodes[0].nodeType === Node.ELEMENT_NODE
                    && (editor.childNodes[0].tagName || '').toUpperCase() === 'BR'
                    && !editor.childNodes[0].getAttribute('data-example-placeholder');
                if (!onlyBreak) {
                    for (const child of editor.childNodes) { traverse(child, '0'); }
                }
                return encodeExampleParts(parts);
            }

            function deserializeExample(exampleStr, styleStr) {
                editor.innerHTML = '';
                const parts = decodeExampleParts(exampleStr, styleStr);
                function appendText(parent, text) {
                    text.split('\\n').forEach((line, i) => {
                        if (i > 0) { parent.appendChild(document.createElement('br')); }
                        if (line) { parent.appendChild(document.createTextNode(line)); }
                    });
                }
                for (const part of parts) {
                    if (!part.text) { continue; }
                    if (part.sid !== '0') {
                        const span = document.createElement('span');
                        span.setAttribute('data-sid', part.sid);
                        const config = styleMap[part.sid];
                        if (config) { span.style.color = config.color === 'auto' ? '' : config.color; }
                        appendText(span, part.text);
                        editor.appendChild(span);
                    } else {
                        appendText(editor, part.text);
                    }
                }
                if (parts.map(part => part.text).join('').endsWith('\\n')) {
                    editor.appendChild(examplePlaceholder());
                }
            }

            function validateForm() {
                const code = document.getElementById('code').value.trim();
                const dictType = document.getElementById('dictType').value;
                const isUserVariables = dictType === 'user_variables';
                // ユーザ変数のタイトルは空白も含めて名前として扱い、落とさない。
                const title = isUserVariables
                    ? document.getElementById('title').value
                    : document.getElementById('title').value.trim();
                document.getElementById('userVariableKindRow').style.display = isUserVariables ? 'flex' : 'none';
                document.getElementById('code').placeholder = isUserVariables ? '例: #500' : '例: G01';
                document.getElementById('title').placeholder = isUserVariables ? '例: ワーク個数カウンタ' : '例: 直線補間';
                const tempSaveButtons = document.querySelectorAll('.tempSaveBtn');

                // user_variables も保存できる (表示項目を定義ノードへ書き戻す方式)。
                const editableType = !!dictType;
                tempSaveButtons.forEach(btn => {
                    // 設定専用ボタンは各設定の読込状態で決める
                    if (['addLabelBtn', 'labelsToPendingBtn', 'axisOrderToPendingBtn', 'namePatternsToPendingBtn'].includes(btn.id)) return;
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
                if (!requireMachineName()) return;
                const code = document.getElementById('code').value.trim();
                // タイプは明示選択必須。既定でgcodeにしない。
                const selectedType = document.getElementById('dictType').value;
                if (!selectedType) return;
                // ユーザ変数のタイトルは空白も含めて名前として扱い、落とさない。
                const title = selectedType === 'user_variables'
                    ? document.getElementById('title').value
                    : document.getElementById('title').value.trim();

                if (!code || !title) return;

                for (const [id, field] of [['conflictsAnywhere', '行内禁止'], ['conflictsPreForbidden', '前禁止'], ['conflictsPostForbidden', '後禁止']]) {
                    const error = forbiddenFieldError(document.getElementById(id).value.trim(), field);
                    if (error) {
                        vscode.postMessage({ command: 'showError', message: error });
                        return;
                    }
                }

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
                    ...(commentOnlyUnspecified ? {} : { commentOnly: document.getElementById('commentOnly').checked }),
                    ...(currentLabelPrefix ? { labelPrefix: currentLabelPrefix } : {}),
                    ...(currentUnknownEntryKeys ? { unknownEntryKeys: currentUnknownEntryKeys } : {}),
                    ...(currentCustomColor !== null ? { customColor: currentCustomColor } : {}),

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
                currentLabelPrefix = '';
                currentUnknownEntryKeys = null;
                currentCustomColor = null;
                setCommentOnlyState(false);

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
                    if(i.code && i.dictType !== '__labels__' && i.dictType !== '__axisOrder__' && i.dictType !== '__namePatterns__' && i.dictType !== '__structuredJson__') {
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
                    typeBadge.innerText = item.dictType === '__labels__' ? 'LABELS' : item.dictType === '__axisOrder__' ? 'AXIS' : item.dictType === '__namePatterns__' ? '名前形式' : item.dictType === '__structuredJson__' ? item.structuredType + ' 構造保持'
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
                if (item.dictType === '__structuredJson__') {
                    vscode.postMessage({ command: 'showError', message: '構造保持取込はファイル単位です。個別編集は保存後に行ってください。' });
                    return;
                }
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
                if (item.dictType === '__namePatterns__') {
                    if (item.machineName) {
                        document.getElementById('machineName').value = item.machineName;
                        labelsLoadedFor = null;
                        labelEntries = [];
                        namePatternKeepOnLoad = false;
                        loadLabelsForMachine();
                        if (!namePatternsAvailable) return;
                    } else if (labelsLoadedFor === null) {
                        // 取込項目は反映先を持たない。フォルダ選択時の初回読込で消さない
                        namePatternsAvailable = true;
                        namePatternKeepOnLoad = true;
                    } else if (!namePatternsAvailable) {
                        namePatternKeepOnLoad = true;
                    }
                    namePatternSelected = -1;
                    showNamePatterns(item.namePatterns === undefined ? [] : item.namePatterns);
                    setNamePatternsStatus('保留中の名前形式。変更後は保留リストへ戻してください。');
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
                document.getElementById('formatPostOptional').value = item.formatOptional || '';
                document.getElementById('formatSuffix').value = item.formatSuffix || '';
                document.getElementById('formatRequireOneOf').value = item.formatRequireOneOf || '';
                document.getElementById('conflictsAnywhere').value = item.conflictsAnywhere || '';
                document.getElementById('conflictsPreForbidden').value = item.conflictsPreForbidden || '';
                document.getElementById('conflictsPostForbidden').value = item.conflictsPostForbidden || '';
                document.getElementById('conflictsAlone').checked = !!item.conflictsAlone;
                document.getElementById('checkSpace').checked = !!item.checkSpace;
                currentLabelPrefix = item.labelPrefix || '';
                currentUnknownEntryKeys = item.unknownEntryKeys && Object.keys(item.unknownEntryKeys).length > 0
                    ? JSON.parse(JSON.stringify(item.unknownEntryKeys)) : null;
                currentCustomColor = typeof item.customColor === 'string' ? item.customColor : null;
                setCommentOnlyState(item.commentOnly);

                document.getElementById('macroArgsRequired').value = item.macroArgsRequired || '';
                document.getElementById('macroArgsOptional').value = item.macroArgsOptional || '';
                document.getElementById('macroArgsAllowedValues').value = item.macroArgsAllowedValues || '';

                validateForm();
            }

            function saveData() {
                const machineName = requireMachineName();
                if (!machineName) return;
                if (pendingItems.length === 0) return;
                const labelsItem = pendingItems.find(i => i.dictType === '__labels__');
                pendingSaveLabels = labelsItem ? { machineName: machineName, labels: labelsItem.labels } : null;
                const axisOrderItem = pendingItems.find(i => i.dictType === '__axisOrder__');
                pendingSaveAxisOrder = axisOrderItem ? { machineName: machineName, axisOrder: axisOrderItem.axisOrder } : null;
                const namePatternsItem = pendingItems.find(i => i.dictType === '__namePatterns__');
                pendingSaveNamePatterns = namePatternsItem ? { machineName: machineName, namePatterns: namePatternsItem.namePatterns } : null;
                vscode.postMessage({ command: 'saveDictionary', machineName: machineName, items: pendingItems });
            }

            function clearList() {
                if (pendingItems.some(i => i.dictType === '__labels__')) {
                    setLabelsStatus('保留中のラベル設定を削除。入力は保持。');
                }
                if (pendingItems.some(i => i.dictType === '__axisOrder__')) {
                    setAxisOrderStatus('保留中の軸順設定を削除。入力は保持。');
                }
                if (pendingItems.some(i => i.dictType === '__namePatterns__')) {
                    setNamePatternsStatus('保留中の名前形式を削除。入力は保持。');
                }
                pendingItems = [];
                vscode.postMessage({ command: 'updatePending', items: pendingItems });
                renderList();
                clearForm();
            }


            // 辞書復旧後の更新。画面を作り直さず、辞書由来データだけを入れ替える。
            // 保留リストとコード欄には触れない。ラベル・軸順・名前形式は、
            // 読込時の値から変わっていない欄だけ復旧後へ読み直し、入力中の欄は
            // そのまま残して明示する (保存可否は復旧後のフォルダ状態に従う)。
            function refreshDictionaryData(message) {
                const dir = labelsLoadedFor;
                const current = dir !== null
                    && normalizeDirName(document.getElementById('machineName').value) === dir;
                const oldLabels = dir === null ? undefined : labelsByDir[dir];
                const oldNamePatterns = dir === null ? undefined : namePatternsByDir[dir];
                const expectedLabels = oldLabels && Array.isArray(oldLabels.labels)
                    ? oldLabels.labels.map(rawToLabelEntry) : [];
                const axisShapeOk = raw => Array.isArray(raw) && raw.length > 0
                    && raw.every(v => typeof v === 'string' && v !== '' && !/\\s/.test(v));
                const expectedAxis = !oldLabels || oldLabels.error || oldLabels.labels === null
                    || !Object.prototype.hasOwnProperty.call(oldLabels, 'axisOrder') ? ''
                    : axisShapeOk(oldLabels.axisOrder) ? oldLabels.axisOrder.join(' ')
                    : JSON.stringify(oldLabels.axisOrder);
                const expectedNamePatterns = oldNamePatterns
                    && Object.prototype.hasOwnProperty.call(oldNamePatterns, 'error') ? ''
                    : JSON.stringify(oldNamePatterns ? oldNamePatterns.declarations : [], null, 4);
                const keep = !current ? null : {
                    labels: JSON.stringify(labelEntries) !== JSON.stringify(expectedLabels)
                        ? labelEntries : null,
                    axis: document.getElementById('axisOrder').value !== expectedAxis
                        ? { value: document.getElementById('axisOrder').value, invalidText: axisOrderInvalidText } : null,
                    namePatterns: namePatternFormDirty || namePatternKeepOnLoad
                        || document.getElementById('namePatterns').value !== expectedNamePatterns
                        ? {
                            json: document.getElementById('namePatterns').value,
                            baseline: namePatternJsonBaseline, drafts: namePatternDrafts,
                            selected: namePatternSelected, arrayLoaded: namePatternsArrayLoaded,
                            formDirty: namePatternFormDirty
                        } : null
                };

                const list = document.getElementById('existingDirs');
                list.innerHTML = '';
                for (const d of message.machineDirs || []) {
                    const option = document.createElement('option');
                    option.value = d;
                    list.appendChild(option);
                }
                labelsByDir = message.labelsByDir || {};
                namePatternsByDir = message.namePatternsByDir || {};
                // 未選択・反映先を打ち替え中は、確定した時に新しいデータで読む
                if (!keep) { return; }

                labelsLoadedFor = null;
                labelEntries = [];
                namePatternKeepOnLoad = false;
                loadLabelsForMachine();
                if (keep.labels) {
                    labelEntries = keep.labels;
                    renderLabelEntries();
                    setLabelsStatus('辞書復旧済み。入力中のラベル設定を保持。反映でlabels全体を置換。');
                }
                if (keep.axis) {
                    document.getElementById('axisOrder').value = keep.axis.value;
                    axisOrderInvalidText = keep.axis.invalidText;
                    setAxisOrderStatus('辞書復旧済み。入力中の軸順を保持。');
                }
                if (keep.namePatterns) {
                    document.getElementById('namePatterns').value = keep.namePatterns.json;
                    namePatternJsonBaseline = keep.namePatterns.baseline;
                    namePatternDrafts = keep.namePatterns.drafts;
                    namePatternSelected = keep.namePatterns.selected;
                    namePatternsArrayLoaded = keep.namePatterns.arrayLoaded;
                    namePatternFormDirty = keep.namePatterns.formDirty;
                    renderNamePatternSelect();
                    renderNamePatternEditor();
                    setNamePatternsStatus('辞書復旧済み。入力中の名前形式を保持。反映でnamePatterns全体を置換。');
                }
            }

            window.addEventListener('message', event => {
                const message = event.data;
                switch (message.command) {
                    case 'refreshDictionaryData':
                        refreshDictionaryData(message);
                        break;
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
                        if (pendingSaveNamePatterns) {
                            const dir = normalizeDirName(pendingSaveNamePatterns.machineName);
                            namePatternsByDir[dir] = { declarations: pendingSaveNamePatterns.namePatterns };
                            pendingSaveNamePatterns = null;
                        }
                        pendingItems = [];
                        renderList();
                        clearForm();
                        break;
                    case 'discardPending': {
                        // 離脱警告の破棄。送信済みの未保存分は現在値へ反映しない。
                        // 破棄したラベルを表示中の辞書なら、入力も現在値へ戻す
                        // (そのまま再保留で破棄値が書かれないように)。保留に無い
                        // ラベル入力と、別の辞書の表示には触れない。
                        const labelsItem = pendingItems.find(i => i.dictType === '__labels__');
                        const discarded = pendingSaveLabels ? pendingSaveLabels.machineName
                            : labelsItem ? labelsItem.machineName : null;
                        pendingSaveLabels = null;
                        pendingSaveAxisOrder = null;
                        pendingSaveNamePatterns = null;
                        pendingItems = [];
                        renderList();
                        clearForm();
                        const dir = discarded ? normalizeDirName(discarded) : null;
                        if (dir !== null && dir === labelsLoadedFor) {
                            const info = labelsByDir[dir];
                            labelEntries = info && Array.isArray(info.labels)
                                ? info.labels.map(rawToLabelEntry) : [];
                            renderLabelEntries();
                            setLabelsStatus('保留を破棄。現在値を表示。');
                        }
                        break;
                    }
                    case 'loadDefinition': {
                        const d = message.data || {};

                        // 反映先は利用者が選ぶ。ヒントの辞書パスで初期化・上書きしない。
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
                        document.getElementById('conflictsAnywhere').value = Array.isArray(cfl.anywhere) ? formatForbiddenNames(cfl.anywhere) : (cfl.anywhere || '');
                        document.getElementById('conflictsPreForbidden').value = Array.isArray(cfl.preForbidden) ? formatForbiddenNames(cfl.preForbidden) : (cfl.preForbidden || '');
                        document.getElementById('conflictsPostForbidden').value = Array.isArray(cfl.postForbidden) ? formatForbiddenNames(cfl.postForbidden) : (cfl.postForbidden || '');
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
                        currentLabelPrefix = '';
                        currentUnknownEntryKeys = null;
                        // 通常編集は欄なし。既存の色指定は保存側の未知キー保持に残る。
                        currentCustomColor = null;
                        setCommentOnlyState(!!d.commentOnly);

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