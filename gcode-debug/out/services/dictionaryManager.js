"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.DictionaryManager = void 0;
// dictionaryManager.ts
const vscode = require("vscode");
const fs = require("fs");
const path = require("path");
const memoryCache_1 = require("./memoryCache");
const dictTypes_1 = require("./dictTypes");
const varsDictionary_1 = require("./varsDictionary");
const userVariables_1 = require("./userVariables");
const labelCheck_1 = require("../coreModule/errorChecker/labelCheck");
// 編集画面に項目がある既知キー。labelはsettings側へ移行済み。旧labelキーは
// 未知キーとして保持し、黙って消さない。
const KNOWN_ENTRY_KEYS = ['title', 'desc', 'example', 'exampleStyle', 'checkSpace', 'format', 'conflicts', 'macroArgs'];
class DictionaryManager {
    _context;
    constructor(_context) {
        this._context = _context;
    }
    getExistingKeys(machineName) {
        if (!machineName) {
            return {};
        }
        const dataDir = path.join(this._context.extensionUri.fsPath, 'data');
        const targetDir = path.join(dataDir, machineName.replace(/\\/g, '/'));
        const dictTypes = dictTypes_1.EDITABLE_DICT_TYPES;
        const keys = {};
        const parseErrors = [];
        for (const type of dictTypes) {
            keys[type] = [];
            const filePath = path.join(targetDir, `${type}.json`);
            if (fs.existsSync(filePath)) {
                try {
                    const data = JSON.parse(fs.readFileSync(filePath, 'utf8'));
                    if (!data || typeof data !== 'object' || Array.isArray(data)) {
                        throw new Error('JSONのトップレベルがオブジェクトではありません');
                    }
                    if (type === 'vars' && ((0, varsDictionary_1.isTwoLayerVars)(data) || 'entries' in data || 'patterns' in data)) {
                        // 二層形式では entries/patterns というキー名自体は項目ではない。
                        // pattern帯のコードも含めた実キー集合を返す。entries/patterns の
                        // 片方だけ・型違い等の書き損じも平らな形式とみなさず、
                        // VarsDictionary構築例外として下のparse失敗表面化に乗せる。
                        keys[type] = new varsDictionary_1.VarsDictionary(data).keys();
                    }
                    else if (type === 'user_variables') {
                        // 平らなキーではなく、ユーザ変数タブに載る表示 code の集合。
                        keys[type] = [...new Set((0, userVariables_1.buildUserVariableListEntries)(data).map(e => e.code.toUpperCase()))];
                    }
                    else {
                        keys[type] = Object.keys(data);
                    }
                }
                catch (e) {
                    // parse失敗を空辞書と区別して表面化する (No.102)
                    parseErrors.push(`${type}.json (${e?.message ?? e})`);
                }
            }
        }
        if (parseErrors.length > 0) {
            console.warn(`[GCode] 辞書ファイルのparseに失敗しています (${machineName}): ${parseErrors.join(', ')}`);
            vscode.window.showErrorMessage(`辞書parse失敗: ${parseErrors.join(', ')}（空辞書扱い）`);
        }
        return keys;
    }
    async saveDictionary(items, machineName, onSaveComplete, view) {
        if (items.length === 0) {
            return;
        }
        const dataDir = path.join(this._context.extensionUri.fsPath, 'data');
        const targetDir = path.join(dataDir, machineName.replace(/\\/g, '/'));
        // settings.json の labels / axisOrder は編集画面の保留リストに
        // 専用項目として相乗りして届く（保存経路はこの saveDictionary のみ）。
        // 辞書項目とは分けて先に検証し、不正なら何も書かずに中止する。
        const labelItems = items.filter(item => item.dictType === '__labels__');
        const axisOrderItems = items.filter(item => item.dictType === '__axisOrder__');
        const dictItems = items.filter(item => item.dictType !== '__labels__' && item.dictType !== '__axisOrder__');
        let settingsToSave = null;
        if (labelItems.length > 1 || axisOrderItems.length > 1) {
            vscode.window.showErrorMessage('settings.json保留項目が重複。保存中止（各1件）。');
            return;
        }
        if (labelItems.length === 1 || axisOrderItems.length === 1) {
            const normalizeDir = (value) => value.replace(/\\/g, '/').replace(/\/+$/, '');
            for (const item of [...labelItems, ...axisOrderItems]) {
                if (typeof item.machineName !== 'string'
                    || normalizeDir(item.machineName) !== normalizeDir(machineName)) {
                    vscode.window.showErrorMessage(`反映先（${item.machineName ?? '未指定'}）と保存先（${machineName}）が不一致。保存中止。`);
                    return;
                }
            }
            const labelItem = labelItems[0];
            if (labelItem) {
                if (!Array.isArray(labelItem.labels)) {
                    vscode.window.showErrorMessage('labelsは配列必須。保存中止。');
                    return;
                }
                const parsed = (0, labelCheck_1.parseSettingsLabels)({ labels: labelItem.labels });
                if (parsed.rawCount !== parsed.specs.length) {
                    vscode.window.showErrorMessage('labelsが不正。保存中止（prefix・charset必須。positionCharsets／charsetSequenceは空でない配列・併用不可。minValueは0以上の整数、trailingSpaceOrTabRequiredは真偽値、reservedBodyPrefixesは空白なし文字列の配列）。');
                    return;
                }
            }
            const axisOrderItem = axisOrderItems[0];
            let axisOrder = null;
            if (axisOrderItem && axisOrderItem.axisOrder !== null) {
                try {
                    axisOrder = (0, varsDictionary_1.parseAxisOrder)({ axisOrder: axisOrderItem.axisOrder });
                }
                catch (e) {
                    vscode.window.showErrorMessage(`軸順不正。保存中止: ${e?.message ?? e}`);
                    return;
                }
            }
            // settings.json が無いフォルダには書かない。新規作成すると祖先の
            // settings.json（axisRules 等）を丸ごと隠してしまうため。
            const settingsPath = path.join(targetDir, 'settings.json');
            if (!fs.existsSync(settingsPath)) {
                vscode.window.showErrorMessage(`${machineName}にsettings.jsonがありません。新規作成しません。`);
                return;
            }
            let settings;
            try {
                settings = JSON.parse(fs.readFileSync(settingsPath, 'utf8'));
                if (!settings || typeof settings !== 'object' || Array.isArray(settings)) {
                    throw new Error('JSONのトップレベルがオブジェクトではありません');
                }
            }
            catch (e) {
                vscode.window.showErrorMessage(`settings.json parse失敗。保存中止: ${e?.message ?? e}`);
                return;
            }
            const updated = { ...settings };
            if (labelItem) {
                updated.labels = labelItem.labels;
            }
            if (axisOrderItem) {
                if (axisOrder === null) {
                    delete updated.axisOrder;
                }
                else {
                    updated.axisOrder = axisOrder;
                }
            }
            settingsToSave = { settingsPath, settings: updated };
        }
        if (!fs.existsSync(targetDir)) {
            fs.mkdirSync(targetDir, { recursive: true });
        }
        // タイプごとに分類。dictTypeは辞書ファイル基準（属する辞書ファイル／
        // 取込元ファイル名／Excelの辞書タイプ欄／編集画面の明示選択）でのみ決まる。
        // コードの頭文字からの推測や既定値補完はしない。決まらない項目があれば
        // 保存全体を中止して明示エラーにする（黙ってgcode/mcodeに落とさない）。
        const validTypes = dictTypes_1.EDITABLE_DICT_TYPES;
        const untyped = dictItems.filter(item => !validTypes.includes(item.dictType));
        if (untyped.length > 0) {
            const codes = untyped.map(item => item.code || '(コード名なし)').join(', ');
            vscode.window.showErrorMessage(`辞書タイプ未指定／不正: ${codes}。保存中止。`);
            return;
        }
        // 旧ラベル設定（接頭辞・文字種・桁数）は辞書エントリではなく settings.json の labels へ移行済み。
        // 旧形式の取込データは黙って落とさず、保存を中止して表面化する。
        const legacyLabel = dictItems.filter(item => item.labelPrefix);
        if (legacyLabel.length > 0) {
            const codes = legacyLabel.map(item => item.code || '(コード名なし)').join(', ');
            vscode.window.showErrorMessage(`旧ラベル設定: ${codes}。保存中止（labels／macroArgsへ移行）。`);
            return;
        }
        const categorized = {};
        for (const item of dictItems) {
            const type = item.dictType;
            if (!categorized[type]) {
                categorized[type] = [];
            }
            categorized[type].push(item);
        }
        // 既存辞書がparse失敗する場合は保存全体を中止する (No.102)。
        // 空辞書として読み直して上書きすると既存エントリが消えるため。
        // 二層形式varsの不正（VarsDictionary構築例外）と、生成文照合に使う
        // settings.json のparse失敗も、他タイプを書き始める前にここで検出して
        // 保存全体を中止する（部分書き込みを残さない）。
        const prepared = {};
        for (const type in categorized) {
            const filePath = path.join(targetDir, `${type}.json`);
            let existing = null;
            if (fs.existsSync(filePath)) {
                try {
                    existing = JSON.parse(fs.readFileSync(filePath, 'utf8'));
                    if (!existing || typeof existing !== 'object' || Array.isArray(existing)) {
                        throw new Error('JSONのトップレベルがオブジェクトではありません');
                    }
                }
                catch (e) {
                    vscode.window.showErrorMessage(`${type}.json parse失敗。保存中止: ${e?.message ?? e}`);
                    return;
                }
            }
            prepared[type] = { existing };
            if (type === 'user_variables') {
                // 表示項目の書き戻しは複製に対して先に全件検証する。対応付け
                // できない項目があれば、他タイプを書き始める前に保存全体を中止する。
                if (!existing) {
                    vscode.window.showErrorMessage(`user_variables.jsonがありません。新規作成しません。`);
                    return;
                }
                try {
                    const edited = JSON.parse(JSON.stringify(existing));
                    (0, userVariables_1.applyUserVariableEdits)(edited, categorized[type]);
                    prepared[type].userVariablesEdited = edited;
                }
                catch (e) {
                    vscode.window.showErrorMessage(`${e?.message ?? e}`);
                    return;
                }
            }
            // entries/patterns の片方だけ・型違いも二層形式の書き損じとして
            // VarsDictionary構築例外で保存全体を中止する（平らな形式として
            // 上書きしない）。
            if (type === 'vars' && existing
                && ((0, varsDictionary_1.isTwoLayerVars)(existing) || 'entries' in existing || 'patterns' in existing)) {
                let axisLetters;
                try {
                    axisLetters = this.resolveAxisLetters(dataDir, machineName);
                }
                catch (e) {
                    vscode.window.showErrorMessage(`${e?.message ?? e}`);
                    return;
                }
                try {
                    const withAxis = new varsDictionary_1.VarsDictionary(existing, axisLetters);
                    const noAxis = new varsDictionary_1.VarsDictionary(existing, []);
                    // 保存対象コードの生成文が引けることも書き込み前に確かめる
                    for (const item of categorized[type]) {
                        const code = item.code.trim();
                        withAxis.getGenerated(code);
                        noAxis.getGenerated(code);
                    }
                    prepared[type].varsTwoLayer = { withAxis, noAxis };
                }
                catch (e) {
                    vscode.window.showErrorMessage(`vars.json不正。保存中止: ${e?.message ?? e}`);
                    return;
                }
            }
        }
        for (const type in categorized) {
            const filePath = path.join(targetDir, `${type}.json`);
            const typeItems = categorized[type];
            if (type === 'user_variables') {
                // 定義構造とキー順は保持したまま、検証済みの複製をそのまま書く
                // (sortDictionary は平らな辞書用なので通さない)。
                fs.writeFileSync(filePath, JSON.stringify(prepared[type].userVariablesEdited, null, 4), 'utf8');
                continue;
            }
            if (prepared[type].varsTwoLayer) {
                // 二層形式vars: patternsとトップレベルの未知キーは保持したまま
                // entriesだけを更新する。
                const dict = this.buildTwoLayerVarsForSave(prepared[type].existing, prepared[type].varsTwoLayer.withAxis, prepared[type].varsTwoLayer.noAxis, typeItems);
                fs.writeFileSync(filePath, JSON.stringify(dict, null, 4), 'utf8');
                continue;
            }
            let dict = prepared[type].existing ?? {};
            const saveKeys = this.resolveSaveKeys(typeItems, Object.keys(dict));
            for (let i = typeItems.length - 1; i >= 0; i--) {
                const item = typeItems[i];
                const code = saveKeys[i];
                const built = this.buildNestedObject(item);
                const existing = dict[code];
                if (existing && typeof existing === 'object') {
                    // 編集画面に項目が無いキー（未知キー）は元のエントリから引き継ぎ、保存で消えないようにする
                    const preserved = {};
                    Object.keys(existing).forEach(k => { if (!KNOWN_ENTRY_KEYS.includes(k)) {
                        preserved[k] = existing[k];
                    } });
                    dict[code] = { ...preserved, ...built };
                }
                else {
                    dict[code] = built;
                }
            }
            dict = this.sortDictionary(dict);
            fs.writeFileSync(filePath, JSON.stringify(dict, null, 4), 'utf8');
        }
        if (settingsToSave) {
            // 変更対象以外のキー（未知キー含む）とキー順は保持する
            fs.writeFileSync(settingsToSave.settingsPath, JSON.stringify(settingsToSave.settings, null, 4), 'utf8');
        }
        vscode.window.showInformationMessage(`[${machineName}]へ保存済み。`);
        (0, memoryCache_1.clearDictionaryCache)();
        onSaveComplete();
    }
    // 登録名は内部空白・大小を含めそのまま使う（前後空白だけ画面と同じく除く）。
    // 既存は完全一致を優先し、無ければ大小無視で一致する実キーへ書く。
    // 新規の大小違い重複は先頭項目の表記へまとめる。
    resolveSaveKeys(items, existingKeys) {
        const assigned = [];
        return items.map(item => {
            const code = item.code.trim();
            const key = existingKeys.includes(code) ? code
                : existingKeys.find(k => k.toUpperCase() === code.toUpperCase())
                    ?? assigned.find(k => k.toUpperCase() === code.toUpperCase())
                    ?? code;
            if (!assigned.includes(key)) {
                assigned.push(key);
            }
            return key;
        });
    }
    // 対象フォルダの settings.json の axisOrder を返す。宣言なしは空。
    // settings.json が無ければ祖先フォルダを data 直下まで遡る（読み込み側
    // memoryCache と同じ遡り方: 最初に見つかった非空settingsをそのまま使い、
    // キー単位のマージはしない。空オブジェクトのsettingsは「無い」扱いで遡る）。
    // 壊れた settings.json は祖先のもので黙って代替せず、例外で表面化する。
    resolveAxisLetters(dataDir, machineName) {
        const segments = machineName.replace(/\\/g, '/').split('/').filter(s => s !== '' && s !== '.');
        for (let i = segments.length; i >= 0; i--) {
            const settingsPath = path.join(dataDir, ...segments.slice(0, i), 'settings.json');
            if (!fs.existsSync(settingsPath)) {
                continue;
            }
            const relPath = path.relative(dataDir, settingsPath);
            let settings;
            try {
                settings = JSON.parse(fs.readFileSync(settingsPath, 'utf8'));
            }
            catch (e) {
                throw new Error(`${relPath} parse失敗。保存中止: ${e?.message ?? e}`);
            }
            if (!settings || typeof settings !== 'object' || Array.isArray(settings)) {
                throw new Error(`${relPath} のトップレベルがオブジェクトではないため保存を中止しました`);
            }
            if (Object.keys(settings).length === 0) {
                continue;
            }
            try {
                return (0, varsDictionary_1.parseAxisOrder)(settings);
            }
            catch (e) {
                throw new Error(`${relPath} の ${e?.message ?? e}ため保存を中止しました`);
            }
        }
        return [];
    }
    // 二層形式varsの保存用オブジェクトを組み立てる。patterns（range開始順の
    // まま）とトップレベルの未知キーは保持し、entriesだけを更新する。
    // 保存対象項目が雛形生成文（軸文字あり／なしのどちらか）と一致すれば
    // 個別例外を書かず、既存の平らな例外は消して雛形に戻す。テンプレート
    // エントリ（entriesに vars を持つ）が既存ならそれを保持する。違えば
    // entries[code] に例外として書く。帯の外の新規コードも entries に入る。
    buildTwoLayerVarsForSave(raw, withAxis, noAxis, items) {
        const originalEntries = (raw.entries && typeof raw.entries === 'object' && !Array.isArray(raw.entries))
            ? raw.entries : {};
        const entries = { ...originalEntries };
        // 従来の平らな保存と同じく逆順に処理し、同一コードが複数あれば
        // 先頭の項目が最終結果になるようにする。既存エントリの参照は常に
        // 保存前の originalEntries に対して行う（重複項目の途中結果に引きずられない）。
        const saveKeys = this.resolveSaveKeys(items, Object.keys(originalEntries));
        for (let i = items.length - 1; i >= 0; i--) {
            const item = items[i];
            const code = saveKeys[i];
            const built = this.buildNestedObject(item);
            const existingKey = Object.prototype.hasOwnProperty.call(originalEntries, code)
                ? code : undefined;
            const existing = existingKey !== undefined ? originalEntries[existingKey] : undefined;
            const isTemplateEntry = !!(existing && typeof existing === 'object' && !Array.isArray(existing)
                && Object.prototype.hasOwnProperty.call(existing, 'vars'));
            const generated = withAxis.getGenerated(code);
            const generatedNoAxis = noAxis.getGenerated(code);
            const matchesGenerated = (generated !== undefined && this.entryMatchesGenerated(built, generated)) ||
                (generatedNoAxis !== undefined && this.entryMatchesGenerated(built, generatedNoAxis));
            if (matchesGenerated) {
                if (isTemplateEntry) {
                    // テンプレートエントリ自体を保持する（重複項目が書いた例外は消す）
                    entries[existingKey] = existing;
                    if (existingKey !== code) {
                        delete entries[code];
                    }
                }
                else {
                    // 既存の平らな例外があれば消して雛形（pattern生成）に戻す
                    if (existingKey !== undefined) {
                        delete entries[existingKey];
                    }
                    delete entries[code];
                }
                continue;
            }
            // 雛形と違う／帯の外: 個別例外として書く。未知キーは従来通り
            // 既存エントリから引き継ぐ。ただし vars キーは生成用なので
            // 持ち越さない（テンプレートエントリを例外化する場合）。
            const preserved = {};
            if (existing && typeof existing === 'object' && !Array.isArray(existing)) {
                Object.keys(existing).forEach(k => {
                    if (!KNOWN_ENTRY_KEYS.includes(k) && k !== 'vars') {
                        preserved[k] = existing[k];
                    }
                });
            }
            if (existingKey !== undefined && existingKey !== code) {
                delete entries[existingKey];
            }
            entries[code] = { ...preserved, ...built };
        }
        const sortedEntries = this.sortDictionary(entries);
        const result = {};
        if (!Object.prototype.hasOwnProperty.call(raw, 'entries')) {
            result.entries = sortedEntries;
        }
        for (const key of Object.keys(raw)) {
            result[key] = key === 'entries' ? sortedEntries : raw[key];
        }
        return result;
    }
    // built（保存対象項目）と雛形生成文の一致判定。title/desc等の既知キーは
    // 全項目比較し、未知キー（保持分・生成文側の編集画面に無いキー）と
    // 生成用 vars キーは比較から除く。欠落と空値（'' / false / 空の
    // オブジェクト・配列）は同一視する（built は空項目を書かないため）。
    entryMatchesGenerated(built, generated) {
        if (!generated || typeof generated !== 'object' || Array.isArray(generated)) {
            return false;
        }
        return KNOWN_ENTRY_KEYS.every(k => this.deepEqualNormalized(this.normalizeEntryValue(built[k]), this.normalizeEntryValue(generated[k])));
    }
    normalizeEntryValue(value) {
        if (value === undefined || value === null || value === '' || value === false) {
            return undefined;
        }
        if (Array.isArray(value)) {
            const normalized = value.map(v => this.normalizeEntryValue(v)).filter(v => v !== undefined);
            return normalized.length > 0 ? normalized : undefined;
        }
        if (typeof value === 'object') {
            const normalized = {};
            for (const k of Object.keys(value)) {
                const v = this.normalizeEntryValue(value[k]);
                if (v !== undefined) {
                    normalized[k] = v;
                }
            }
            return Object.keys(normalized).length > 0 ? normalized : undefined;
        }
        return value;
    }
    deepEqualNormalized(a, b) {
        if (a === b) {
            return true;
        }
        if (Array.isArray(a) && Array.isArray(b)) {
            return a.length === b.length && a.every((v, idx) => this.deepEqualNormalized(v, b[idx]));
        }
        if (a && b && typeof a === 'object' && typeof b === 'object') {
            const keysA = Object.keys(a);
            const keysB = Object.keys(b);
            return keysA.length === keysB.length
                && keysA.every(k => Object.prototype.hasOwnProperty.call(b, k) && this.deepEqualNormalized(a[k], b[k]));
        }
        return false;
    }
    buildNestedObject(item) {
        const result = {
            title: item.title || '',
            desc: item.desc || ''
        };
        // 💡 追加: 記入例データの保存
        if (item.example) {
            result.example = item.example;
        }
        if (item.exampleStyle) {
            result.exampleStyle = item.exampleStyle;
        }
        if (item.checkSpace) {
            result.checkSpace = true;
        }
        const format = {};
        if (item.formatRequired) {
            format.required = item.formatRequired;
        }
        if (item.formatPreRequired) {
            format.preRequired = item.formatPreRequired;
        }
        if (item.formatPreOptional) {
            format.preOptional = item.formatPreOptional;
        }
        if (item.formatPostRequired) {
            format.postRequired = item.formatPostRequired;
        }
        if (item.formatOptional) {
            format.optional = item.formatOptional;
        }
        if (item.formatSuffix) {
            format.suffix = item.formatSuffix;
        }
        if (item.formatRequireOneOf) {
            format.requireOneOf = item.formatRequireOneOf;
        }
        if (Object.keys(format).length > 0) {
            result.format = format;
        }
        const conflicts = {};
        if (item.conflictsAnywhere) {
            conflicts.anywhere = item.conflictsAnywhere.split(',').map((s) => s.trim()).filter((s) => s);
        }
        if (item.conflictsPreForbidden) {
            conflicts.preForbidden = item.conflictsPreForbidden.split(',').map((s) => s.trim()).filter((s) => s);
        }
        if (item.conflictsPostForbidden) {
            conflicts.postForbidden = item.conflictsPostForbidden.split(',').map((s) => s.trim()).filter((s) => s);
        }
        if (item.conflictsAlone) {
            conflicts.alone = true;
        }
        if (Object.keys(conflicts).length > 0) {
            result.conflicts = conflicts;
        }
        const macroArgs = {};
        if (item.macroArgsRequired) {
            macroArgs.required = item.macroArgsRequired;
        }
        if (item.macroArgsOptional) {
            macroArgs.optional = item.macroArgsOptional;
        }
        if (item.macroArgsAllowedValues) {
            const allowed = {};
            const regex = /([A-Z]+[^()]*?)\s*\(([^)]+)\)/gi;
            let match;
            while ((match = regex.exec(item.macroArgsAllowedValues)) !== null) {
                const arg = match[1].toUpperCase().trim();
                const vals = match[2].split(',').map(s => s.trim()).filter(s => s);
                allowed[arg] = vals;
            }
            if (Object.keys(allowed).length > 0) {
                macroArgs.allowedValues = allowed;
            }
        }
        if (Object.keys(macroArgs).length > 0) {
            result.macroArgs = macroArgs;
        }
        return result;
    }
    sortDictionary(dict) {
        const sortedKeys = Object.keys(dict).filter(k => k !== 'blocks').sort((a, b) => {
            const charA = a.charAt(0).toUpperCase();
            const charB = b.charAt(0).toUpperCase();
            if (charA !== charB) {
                return charA.localeCompare(charB);
            }
            if (a.length !== b.length) {
                return a.length - b.length;
            }
            const numA = parseInt(a.replace(/^[A-Z]+/i, ''), 10) || 0;
            const numB = parseInt(b.replace(/^[A-Z]+/i, ''), 10) || 0;
            return numA - numB;
        });
        const sortedDict = {};
        if (dict.blocks) {
            sortedDict.blocks = dict.blocks;
        }
        sortedKeys.forEach(k => sortedDict[k] = dict[k]);
        return sortedDict;
    }
    getDirectories(srcPath, relativePath = '') {
        let dirs = [];
        if (!fs.existsSync(srcPath)) {
            return dirs;
        }
        const items = fs.readdirSync(srcPath, { withFileTypes: true });
        for (const item of items) {
            if (item.isDirectory()) {
                const itemRelPath = path.join(relativePath, item.name);
                dirs.push(itemRelPath);
                dirs = dirs.concat(this.getDirectories(path.join(srcPath, item.name), itemRelPath));
            }
        }
        return dirs;
    }
}
exports.DictionaryManager = DictionaryManager;
//# sourceMappingURL=dictionaryManager.js.map