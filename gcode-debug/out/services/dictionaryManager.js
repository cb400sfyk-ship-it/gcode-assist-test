"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.DictionaryManager = void 0;
exports.setCacheInvalidationHandler = setCacheInvalidationHandler;
exports.parseImportExcel = parseImportExcel;
exports.exportDictionaryTemplate = exportDictionaryTemplate;
exports.saveDictionaryBackupFile = saveDictionaryBackupFile;
exports.promptOldDictionaryBackupRestore = promptOldDictionaryBackupRestore;
// dictionaryManager.ts
const vscode = require("vscode");
const fs = require("fs");
const path = require("path");
// 保存後のキャッシュ消去は、入口が登録した依頼先へ頼む（読込の実体を import しない）
let cacheInvalidationHandler;
function setCacheInvalidationHandler(handler) {
    cacheInvalidationHandler = handler;
}
const dictionaryJson_1 = require("../parts/dictionaryJson");
const dictTypes_1 = require("../parts/dictTypes");
const varsDictionary_1 = require("../parts/varsDictionary");
const userVariables_1 = require("../parts/userVariables");
const namePatterns_1 = require("../parts/namePatterns");
const dictionaryBackup_1 = require("./dictionaryBackup");
const forbiddenField_1 = require("./forbiddenField");
const importParser_1 = require("./importParser");
const importParser_2 = require("./importParser");
const templateExporter_1 = require("./templateExporter");
class DictionaryManager {
    _context;
    constructor(_context) {
        this._context = _context;
    }
    // 保存中に例外になる入力形と、例外にならず辞書の型を崩す既知欄を、
    // フォルダ生成・書き込み前に全件検査する。未指定は従来どおり許し、
    // 未知欄や値の意味まではここで直さない。
    validateSaveInput(items, machineName) {
        if (!Array.isArray(items)) {
            return '辞書保存入力が不正（items）: 配列必須。保存中止。';
        }
        if (typeof machineName !== 'string') {
            return '辞書保存入力が不正（machineName）: 文字列必須。保存中止。';
        }
        const specialTypes = ['__labels__', '__axisOrder__', '__namePatterns__', '__varsPatterns__', importParser_1.STRUCTURED_JSON_IMPORT_TYPE];
        for (let i = 0; i < items.length; i++) {
            const item = items[i];
            const place = `項目${i + 1}`;
            if (!item || typeof item !== 'object' || Array.isArray(item)) {
                return `辞書保存入力が不正（${place}）: オブジェクト必須。保存中止。`;
            }
            try {
                JSON.stringify(item);
            }
            catch (e) {
                return `辞書保存入力が不正（${place}）: JSON化不可（${e?.message ?? e}）。保存中止。`;
            }
            if (specialTypes.includes(item.dictType)) {
                continue;
            }
            const itemPlace = `${place}（${typeof item.dictType === 'string' && item.dictType ? item.dictType : '辞書タイプ未指定'}）`;
            if (typeof item.code !== 'string') {
                return `辞書保存入力が不正（${itemPlace} code）: 文字列必須。保存中止。`;
            }
            const stringFields = ['title', 'desc', 'example', 'exampleStyle', 'customColor',
                'userVariableKind', 'labelPrefix',
                'formatRequired', 'formatPreRequired', 'formatPreOptional', 'formatPostRequired',
                'formatOptional', 'formatSuffix', 'formatRequireOneOf',
                'conflictsAnywhere', 'conflictsPreForbidden', 'conflictsPostForbidden',
                'macroArgsRequired', 'macroArgsOptional', 'macroArgsAllowedValues'];
            for (const field of stringFields) {
                if (item[field] !== undefined && typeof item[field] !== 'string') {
                    return `辞書保存入力が不正（${itemPlace} ${item.code} ${field}）: 文字列必須。保存中止。`;
                }
            }
            for (const field of ['checkSpace', 'conflictsAlone', 'commentOnly']) {
                if (item[field] !== undefined && typeof item[field] !== 'boolean') {
                    return `辞書保存入力が不正（${itemPlace} ${item.code} ${field}）: 真偽値必須。保存中止。`;
                }
            }
            if (item.unknownEntryKeys !== undefined) {
                if (!item.unknownEntryKeys || typeof item.unknownEntryKeys !== 'object'
                    || Array.isArray(item.unknownEntryKeys)) {
                    return `辞書保存入力が不正（${itemPlace} ${item.code} unknownEntryKeys）: オブジェクト必須。保存中止。`;
                }
                const handled = [...dictTypes_1.KNOWN_ENTRY_KEYS, 'commentOnly', 'customColor', 'vars'];
                const invalid = Object.keys(item.unknownEntryKeys).filter(k => handled.includes(k));
                if (invalid.length > 0) {
                    return `辞書保存入力が不正（${itemPlace} ${item.code} unknownEntryKeys）: 既知キー (${invalid.join(', ')}) は含められません。保存中止。`;
                }
                if (item.dictType === 'user_variables' && Object.keys(item.unknownEntryKeys).length > 0) {
                    return `辞書保存入力が不正（${itemPlace} ${item.code} unknownEntryKeys）: user_variablesには対応項目がありません。保存中止。`;
                }
            }
            try {
                this.buildNestedObject(item);
            }
            catch (e) {
                return `辞書保存入力が不正（${itemPlace} ${item.code}）: ${e?.message ?? e}。保存中止。`;
            }
        }
        return null;
    }
    async saveDictionary(items, machineName, onSaveComplete, view) {
        if (Array.isArray(items) && items.length === 0) {
            return;
        }
        const inputError = this.validateSaveInput(items, machineName);
        if (inputError) {
            vscode.window.showErrorMessage(inputError);
            return;
        }
        const dataDir = path.join(this._context.extensionUri.fsPath, 'data');
        const targetDir = path.join(dataDir, machineName.replace(/\\/g, '/'));
        // 既存辞書は読込側と同じ文字コード判定で読む。読めなければ保存全体を
        // 中止し、化けた内容で上書きしない (dictionaryJson)。
        const languageId = (0, dictionaryJson_1.dictionaryLanguageId)(machineName);
        // JSONの二層vars／user_variablesはファイル単位で届く。保存先ファイルが
        // 無い、または {} のときだけ構造そのものを書き、非空の既存辞書では
        // 従来の通常取込項目へ展開してマージする（全体置換しない）。
        // 取込画面に個別編集欄はなく、×はファイル単位の取消し。同種の個別
        // 保留と混ぜると勝敗を推測することになるため、黙って無視せず中止する。
        const structuredItems = items.filter(item => item.dictType === importParser_1.STRUCTURED_JSON_IMPORT_TYPE);
        const structuredToSave = {};
        const expandedStructuredItems = [];
        for (const item of structuredItems) {
            const type = item.structuredType;
            if (type !== 'vars' && type !== 'user_variables') {
                vscode.window.showErrorMessage(`構造保持取込の辞書タイプが不正（${String(type)}）。保存中止。`);
                return;
            }
            if (structuredItems.filter(other => other.structuredType === type).length > 1
                || items.some(other => other.dictType === type)
                || (type === 'vars' && items.some(other => other.dictType === '__namePatterns__' || other.dictType === '__varsPatterns__'))) {
                vscode.window.showErrorMessage(`${type}.jsonの構造保持取込と同種の個別保留は同時に保存できません。保存中止（分けて保存）。`);
                return;
            }
            const sourceFile = typeof item.sourceFile === 'string' && item.sourceFile
                ? item.sourceFile : `${type}.json`;
            let legacyLabelCodes;
            try {
                legacyLabelCodes = (0, importParser_1.validateStructuredJsonImport)(type, item.data, sourceFile);
            }
            catch (e) {
                vscode.window.showErrorMessage(`${e?.message ?? e}`);
                return;
            }
            if (legacyLabelCodes.length > 0) {
                vscode.window.showErrorMessage(`旧ラベル設定: ${legacyLabelCodes.join(', ')}。保存中止（labels／macroArgsへ移行）。`);
                return;
            }
            if (type === 'vars' && Object.prototype.hasOwnProperty.call(item.data.entries, 'namePatterns')) {
                vscode.window.showErrorMessage('namePatternsはvars.jsonの予約キーです。保存中止。');
                return;
            }
            const filePath = path.join(targetDir, `${type}.json`);
            let existing = null;
            if (fs.existsSync(filePath)) {
                try {
                    existing = (0, dictionaryJson_1.readDictionaryJsonObject)(filePath, languageId);
                }
                catch (e) {
                    vscode.window.showErrorMessage(`${type}.json parse失敗。保存中止: ${e?.message ?? e}`);
                    return;
                }
            }
            if (existing === null || Object.keys(existing).length === 0) {
                structuredToSave[type] = JSON.parse(JSON.stringify(item.data));
            }
            else {
                let expanded;
                try {
                    expanded = (0, importParser_1.expandStructuredJsonImport)(item);
                }
                catch (e) {
                    vscode.window.showErrorMessage(`${e?.message ?? e}`);
                    return;
                }
                if (expanded.length === 0) {
                    vscode.window.showErrorMessage(`${type}.jsonには既存辞書へ反映できる項目がありません。保存中止（未知トップ構造は新規／空ファイルのみ）。`);
                    return;
                }
                expandedStructuredItems.push(...expanded);
            }
        }
        const effectiveItems = [
            ...items.filter(item => item.dictType !== importParser_1.STRUCTURED_JSON_IMPORT_TYPE),
            ...expandedStructuredItems,
        ];
        // settings.json の labels / axisOrder は編集画面の保留リストに
        // 専用項目として相乗りして届く（保存経路はこの saveDictionary のみ）。
        // 辞書項目とは分けて先に検証し、不正なら何も書かずに中止する。
        const labelItems = effectiveItems.filter(item => item.dictType === '__labels__');
        const axisOrderItems = effectiveItems.filter(item => item.dictType === '__axisOrder__');
        const namePatternsItems = effectiveItems.filter(item => item.dictType === '__namePatterns__');
        const varsPatternItems = effectiveItems.filter(item => item.dictType === '__varsPatterns__');
        const dictItems = effectiveItems.filter(item => item.dictType !== '__labels__' && item.dictType !== '__axisOrder__' && item.dictType !== '__namePatterns__' && item.dictType !== '__varsPatterns__');
        let settingsToSave = null;
        if (labelItems.length > 1 || axisOrderItems.length > 1 || namePatternsItems.length > 1 || varsPatternItems.length > 1) {
            vscode.window.showErrorMessage('設定保留項目が重複。保存中止（各1件）。');
            return;
        }
        // vars.json の名前形式 namePatterns も専用保留項目で届く。編集画面の
        // JSON欄と vars.json 取込の両方がこの経路で、宣言全体を置き換える。
        // 空配列は宣言削除。取込項目は反映先を持たないため保存先へ書く。
        let namePatternsToSave = null;
        if (namePatternsItems.length === 1) {
            const item = namePatternsItems[0];
            const normalizeDir = (value) => value.replace(/\\/g, '/').replace(/\/+$/, '');
            if (item.machineName !== undefined
                && (typeof item.machineName !== 'string'
                    || normalizeDir(item.machineName) !== normalizeDir(machineName))) {
                vscode.window.showErrorMessage(`反映先（${item.machineName ?? '未指定'}）と保存先（${machineName}）が不一致。保存中止。`);
                return;
            }
            if (!Array.isArray(item.namePatterns)) {
                vscode.window.showErrorMessage('namePatternsは配列必須。保存中止。');
                return;
            }
            try {
                (0, namePatterns_1.parseNamePatterns)(item.namePatterns, 'vars.json namePatterns');
            }
            catch (e) {
                vscode.window.showErrorMessage(`${e?.message ?? e}。保存中止。`);
                return;
            }
            const varsPath = path.join(targetDir, 'vars.json');
            // vars.json が無ければ {} から新規作成する（名前形式だけでも、
            // vars通常項目と同時でも可。空配列なら {} のまま）。実際の
            // フォルダ生成・書き込みは、全事前検証後の現行位置で行う。
            // 既存ファイルのparse失敗・不正は従来どおり保存全体を中止する。
            let existing = {};
            if (fs.existsSync(varsPath)) {
                try {
                    existing = (0, dictionaryJson_1.readDictionaryJsonObject)(varsPath, languageId);
                    new varsDictionary_1.VarsDictionary(existing).assertEntriesValid();
                }
                catch (e) {
                    vscode.window.showErrorMessage(`vars.json不正。保存中止: ${e?.message ?? e}`);
                    return;
                }
            }
            namePatternsToSave = { declarations: item.namePatterns, existing };
        }
        // vars.json の番号帯 patterns も専用保留項目で届き、宣言全体を置き換える。
        // 土台 (baseRaw) は常に二層形式で用意する: 既存が平らな形式なら
        // 登録名を entries へ移し (namePatterns は予約キーのまま残す)、
        // ファイルが無ければ空の二層から作る。帯だけの保存でも、vars通常項目と
        // 同時でも、書き込みはこの土台の patterns を差し替えて行う。
        let varsPatternsToSave = null;
        if (varsPatternItems.length === 1) {
            const item = varsPatternItems[0];
            const normalizeDir = (value) => value.replace(/\\/g, '/').replace(/\/+$/, '');
            if (item.machineName !== undefined
                && (typeof item.machineName !== 'string'
                    || normalizeDir(item.machineName) !== normalizeDir(machineName))) {
                vscode.window.showErrorMessage(`反映先（${item.machineName ?? '未指定'}）と保存先（${machineName}）が不一致。保存中止。`);
                return;
            }
            if (!Array.isArray(item.varsPatterns)) {
                vscode.window.showErrorMessage('varsPatternsは配列必須。保存中止。');
                return;
            }
            try {
                new varsDictionary_1.VarsDictionary({ entries: {}, patterns: item.varsPatterns }, []);
            }
            catch (e) {
                vscode.window.showErrorMessage(`vars patterns不正。保存中止: ${e?.message ?? e}`);
                return;
            }
            const varsPath = path.join(targetDir, 'vars.json');
            let existing = null;
            if (fs.existsSync(varsPath)) {
                try {
                    existing = (0, dictionaryJson_1.readDictionaryJsonObject)(varsPath, languageId);
                    const existingDict = new varsDictionary_1.VarsDictionary(existing);
                    existingDict.assertEntriesValid();
                }
                catch (e) {
                    vscode.window.showErrorMessage(`vars.json不正。保存中止: ${e?.message ?? e}`);
                    return;
                }
            }
            let baseRaw;
            if (existing === null || Object.keys(existing).length === 0) {
                baseRaw = { entries: {}, patterns: [] };
            }
            else if ((0, varsDictionary_1.isTwoLayerVars)(existing)) {
                baseRaw = JSON.parse(JSON.stringify(existing));
            }
            else if ('entries' in existing || 'patterns' in existing) {
                // 片方だけ・型違いは上の VarsDictionary で中止済みのはず。
                vscode.window.showErrorMessage('vars.json不正。保存中止: entries／patternsの形が不正です。');
                return;
            }
            else {
                const { namePatterns: existingNamePatterns, ...flatEntries } = existing;
                baseRaw = { entries: flatEntries, patterns: [] };
                if (existingNamePatterns !== undefined) {
                    baseRaw.namePatterns = existingNamePatterns;
                }
            }
            varsPatternsToSave = {
                declarations: JSON.parse(JSON.stringify(item.varsPatterns)),
                baseRaw,
            };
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
                // 形ガード（配列であること）だけは保存の仕組みに必要なので
                // 残す: labels は配列として settings.json へ書かれる。
                // 宣言内容の検証（パース件数の不一致での保存中止）はしない。
                // 宣言は書かれたとおり保存され、形式の判定は本体の検査側が
                // 読みの時点で行う（2026-12-28 の裁定）。
                if (!Array.isArray(labelItem.labels)) {
                    vscode.window.showErrorMessage('labelsは配列必須。保存中止。');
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
            const settingsPath = path.join(targetDir, 'settings.json');
            let settings;
            if (fs.existsSync(settingsPath)) {
                try {
                    settings = (0, dictionaryJson_1.readDictionaryJsonObject)(settingsPath, languageId);
                }
                catch (e) {
                    vscode.window.showErrorMessage(`settings.json parse失敗。保存中止: ${e?.message ?? e}`);
                    return;
                }
            }
            else {
                // フォルダに settings.json が無い場合は、引き継いでいる祖先の
                // settings.json を複写して作る。最小限だけ新規作成すると祖先の
                // 設定（axisRules 等）を丸ごと隠してしまうため。複写元は読込側
                // と同じ規則で決める（親へ data の根まで遡り、最初に見つかった
                // 非空のもの。parse失敗では遡行を止めて保存を中止する）。
                // どの祖先にも無ければ空から作る（実効設定は変わらない）。
                settings = {};
                const segments = machineName.replace(/\\/g, '/').split('/').filter(seg => seg.length > 0);
                for (let i = segments.length - 1; i >= 0; i--) {
                    const ancestorPath = path.join(dataDir, ...segments.slice(0, i), 'settings.json');
                    if (!fs.existsSync(ancestorPath)) {
                        continue;
                    }
                    let ancestor;
                    try {
                        ancestor = (0, dictionaryJson_1.readDictionaryJsonObject)(ancestorPath, languageId);
                    }
                    catch (e) {
                        vscode.window.showErrorMessage(`settings.json parse失敗。保存中止: ${e?.message ?? e}`);
                        return;
                    }
                    if (ancestor && Object.keys(ancestor).length > 0) {
                        settings = ancestor;
                        break;
                    }
                }
            }
            if (Object.prototype.hasOwnProperty.call(settings, 'labels') && !Array.isArray(settings.labels)) {
                vscode.window.showErrorMessage(`${machineName}/settings.json のlabelsが配列ではありません。保存中止。`);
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
        if (dictItems.some(item => item.dictType === 'vars' && typeof item.code === 'string' && item.code.trim() === 'namePatterns')) {
            vscode.window.showErrorMessage('namePatternsはvars.jsonの予約キーです。保存中止。');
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
                    existing = (0, dictionaryJson_1.readDictionaryJsonObject)(filePath, languageId);
                }
                catch (e) {
                    vscode.window.showErrorMessage(`${type}.json parse失敗。保存中止: ${e?.message ?? e}`);
                    return;
                }
            }
            // 番号帯の置換がある場合、vars の土台は二層形式の baseRaw に差し替える
            // (平らな既存でも通常項目を entries 側へ合流させるため)。
            if (type === 'vars' && varsPatternsToSave) {
                existing = JSON.parse(JSON.stringify(varsPatternsToSave.baseRaw));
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
                    (0, userVariables_1.applyUserVariableEdits)(edited, categorized[type], this.resolveCaseSensitive(dataDir, machineName));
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
                    // 読込は不正項目だけ止めるが、保存は壊れた既存辞書を
                    // 欠落で上書きしないよう全体中止のまま。
                    withAxis.assertEntriesValid();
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
        // 全ての事前検証・準備が通ってから、書き込み直前に生成する。
        // 保存中止で新しい反映先の空フォルダを候補へ残さない。
        if (!fs.existsSync(targetDir)) {
            fs.mkdirSync(targetDir, { recursive: true });
        }
        for (const type in categorized) {
            const filePath = path.join(targetDir, `${type}.json`);
            const typeItems = categorized[type];
            if (type === 'user_variables') {
                // 定義構造とキー順は保持したまま、検証済みの複製をそのまま書く
                // (sortDictionary は平らな辞書用なので通さない)。
                await (0, dictionaryBackup_1.writeFileAtomic)(filePath, JSON.stringify(prepared[type].userVariablesEdited, null, 4));
                continue;
            }
            if (prepared[type].varsTwoLayer) {
                // 二層形式vars: patternsとトップレベルの未知キーは保持したまま
                // entriesだけを更新する。
                const dict = this.buildTwoLayerVarsForSave(prepared[type].existing, prepared[type].varsTwoLayer.withAxis, prepared[type].varsTwoLayer.noAxis, typeItems);
                if (varsPatternsToSave) {
                    dict.patterns = varsPatternsToSave.declarations;
                }
                if (namePatternsToSave) {
                    this.applyNamePatterns(dict, namePatternsToSave.declarations);
                }
                await (0, dictionaryBackup_1.writeFileAtomic)(filePath, JSON.stringify(dict, null, 4));
                continue;
            }
            let dict = prepared[type].existing ?? {};
            // 平らな vars の予約キーは登録名として並べ替えない。保存後に戻す。
            const existingNamePatterns = type === 'vars' && Object.prototype.hasOwnProperty.call(dict, 'namePatterns')
                ? dict.namePatterns : undefined;
            if (type === 'vars') {
                dict = { ...dict };
                delete dict.namePatterns;
            }
            const saveKeys = this.resolveSaveKeys(typeItems, Object.keys(dict));
            for (let i = typeItems.length - 1; i >= 0; i--) {
                const item = typeItems[i];
                const code = saveKeys[i];
                const built = this.buildNestedObject(item);
                const existing = dict[code];
                const preserved = this.mergeUnknownEntryKeys(existing && typeof existing === 'object' ? existing : undefined, item);
                dict[code] = { ...preserved, ...built };
                this.applyCommentOnly(dict[code], item);
            }
            dict = this.sortDictionary(dict);
            if (type === 'vars') {
                if (namePatternsToSave) {
                    this.applyNamePatterns(dict, namePatternsToSave.declarations);
                }
                else if (existingNamePatterns !== undefined) {
                    dict.namePatterns = existingNamePatterns;
                }
            }
            await (0, dictionaryBackup_1.writeFileAtomic)(filePath, JSON.stringify(dict, null, 4));
        }
        for (const type of Object.keys(structuredToSave)) {
            await (0, dictionaryBackup_1.writeFileAtomic)(path.join(targetDir, `${type}.json`), JSON.stringify(structuredToSave[type], null, 4));
        }
        if (varsPatternsToSave && !categorized.vars) {
            const dict = JSON.parse(JSON.stringify(varsPatternsToSave.baseRaw));
            dict.patterns = varsPatternsToSave.declarations;
            if (namePatternsToSave) {
                this.applyNamePatterns(dict, namePatternsToSave.declarations);
            }
            await (0, dictionaryBackup_1.writeFileAtomic)(path.join(targetDir, 'vars.json'), JSON.stringify(dict, null, 4));
        }
        if (namePatternsToSave && !categorized.vars && !varsPatternsToSave) {
            const dict = { ...namePatternsToSave.existing };
            this.applyNamePatterns(dict, namePatternsToSave.declarations);
            await (0, dictionaryBackup_1.writeFileAtomic)(path.join(targetDir, 'vars.json'), JSON.stringify(dict, null, 4));
        }
        if (settingsToSave) {
            // 変更対象以外のキー（未知キー含む）とキー順は保持する
            await (0, dictionaryBackup_1.writeFileAtomic)(settingsToSave.settingsPath, JSON.stringify(settingsToSave.settings, null, 4));
        }
        vscode.window.showInformationMessage(`[${machineName}]へ保存済み。`);
        cacheInvalidationHandler?.();
        onSaveComplete();
    }
    applyNamePatterns(dict, declarations) {
        if (declarations.length === 0) {
            delete dict.namePatterns;
        }
        else {
            dict.namePatterns = declarations;
        }
    }
    // 既存エントリの未知キーを土台にし、JSON取込元に同じキーがあれば
    // 取込元を優先する。取込元に無い既存未知キーは消さない。
    mergeUnknownEntryKeys(existing, item, excludeVars = false) {
        const existingUnknown = existing
            ? Object.fromEntries(Object.entries(existing).filter(([k]) => !dictTypes_1.KNOWN_ENTRY_KEYS.includes(k) && (!excludeVars || k !== 'vars')))
            : {};
        return { ...existingUnknown, ...(item.unknownEntryKeys ?? {}) };
    }
    // commentOnly は明示された真偽値のときだけ変える。欄の無い取込
    // (旧Excel・宣言の無いJSON) で既存宣言を消さないため、未知キー保持の
    // ままにし、false の明示でだけ外す。
    applyCommentOnly(entry, item) {
        if (item.commentOnly === true) {
            entry.commentOnly = true;
        }
        else if (item.commentOnly === false) {
            delete entry.commentOnly;
        }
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
                settings = (0, dictionaryJson_1.readDictionaryJsonObject)(settingsPath, (0, dictionaryJson_1.dictionaryLanguageId)(machineName));
            }
            catch (e) {
                throw new Error(`${relPath} parse失敗。保存中止: ${e?.message ?? e}`);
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
    // 保存判定用の caseSensitive を、実行時の読みと同じ遡行規則
    // (対象フォルダから data ルートまで、最初に見つかった非空の
    // settings.json を丸ごと使う) で解決する。parse 失敗で遡行は止まり、
    // 実行時と同じく大小区別あり (既定) として扱う。
    resolveCaseSensitive(dataDir, machineName) {
        const segments = machineName.replace(/\\/g, '/').split('/').filter(s => s !== '' && s !== '.');
        for (let i = segments.length; i >= 0; i--) {
            const settingsPath = path.join(dataDir, ...segments.slice(0, i), 'settings.json');
            if (!fs.existsSync(settingsPath)) {
                continue;
            }
            let settings;
            try {
                settings = (0, dictionaryJson_1.readDictionaryJsonObject)(settingsPath, (0, dictionaryJson_1.dictionaryLanguageId)(machineName));
            }
            catch {
                return true;
            }
            if (!settings || Object.keys(settings).length === 0) {
                continue;
            }
            return settings.caseSensitive !== false;
        }
        return true;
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
            const matchedGenerated = (generated !== undefined && this.entryMatchesGenerated(built, generated)) ? generated
                : (generatedNoAxis !== undefined && this.entryMatchesGenerated(built, generatedNoAxis))
                    ? generatedNoAxis : undefined;
            const plainExisting = existing && typeof existing === 'object' && !Array.isArray(existing)
                ? existing : undefined;
            // 編集画面に無い欄 (帯・個別の保護宣言等) も一致判定と例外化の
            // 土台に含める。現在の実効分は既存エントリ、無ければ帯生成分で、
            // 取込元の未知キーがあればそれを優先する (無いキーでは消さない)。
            // これが無いと、帯の保護がタイトル編集で落ち、個別の保護が
            // 既知欄の生成一致で消え、同じ帯のJSON取込が例外を量産する。
            const baseGenerated = matchedGenerated ?? generated;
            const generatedUnknown = baseGenerated
                ? this.mergeUnknownEntryKeys(baseGenerated, {}, true) : {};
            const intendedUnknown = {
                ...(plainExisting ? this.mergeUnknownEntryKeys(plainExisting, {}, true) : generatedUnknown),
                ...(item.unknownEntryKeys ?? {})
            };
            if (item.commentOnly === false) {
                delete intendedUnknown.commentOnly;
            }
            // 明示された色指定は既存・帯の欄より優先する。一致判定は
            // 空値を同一視するため、色指定だけは欄の有無と値をそのまま
            // 比べる（明示空文字が帯同文で消えたり、既存の空文字が
            // 欄なし保存で落ちたりしないように）。
            if (typeof item.customColor === 'string') {
                intendedUnknown.customColor = item.customColor;
            }
            const customColorMatchesGenerated = Object.prototype.hasOwnProperty.call(intendedUnknown, 'customColor')
                === Object.prototype.hasOwnProperty.call(generatedUnknown, 'customColor')
                && intendedUnknown.customColor === generatedUnknown.customColor;
            const unknownMatchesGenerated = baseGenerated !== undefined
                && customColorMatchesGenerated
                && this.deepEqualNormalized(this.normalizeEntryValue(intendedUnknown), this.normalizeEntryValue(generatedUnknown));
            if (matchedGenerated !== undefined && item.commentOnly !== true) {
                if (isTemplateEntry) {
                    // テンプレート自体を保持し、未知キーと明示された色指定だけ取込元優先で重ねる。
                    entries[existingKey] = { ...existing, ...(item.unknownEntryKeys ?? {}),
                        ...(typeof item.customColor === 'string' ? { customColor: item.customColor } : {}) };
                    if (existingKey !== code) {
                        delete entries[code];
                    }
                }
                else if (!unknownMatchesGenerated) {
                    // 既知欄が雛形一致でも、保護等の未知キーが違えば落とさず個別例外にする。
                    if (existingKey !== undefined && existingKey !== code) {
                        delete entries[existingKey];
                    }
                    entries[code] = { ...intendedUnknown, ...built };
                    this.applyCommentOnly(entries[code], item);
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
            // 雛形と違う／帯の外: 個別例外として書く。未知キーは現在の実効分
            // (既存、無ければ帯生成) を土台に取込元優先。ただし vars キーは
            // 生成用なので持ち越さない（テンプレートエントリを例外化する場合）。
            const preserved = intendedUnknown;
            if (existingKey !== undefined && existingKey !== code) {
                delete entries[existingKey];
            }
            entries[code] = { ...preserved, ...built };
            this.applyCommentOnly(entries[code], item);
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
    // built（保存対象項目）と雛形生成文の既知欄の一致判定。title/desc等の
    // 既知キーは全項目比較する。未知キー（保護宣言等の編集画面に無いキー）は
    // 呼び出し側が別に比べ、生成用 vars キーは除く。欠落と空値（'' / false / 空の
    // オブジェクト・配列）は同一視する（built は空項目を書かないため）。
    entryMatchesGenerated(built, generated) {
        if (!generated || typeof generated !== 'object' || Array.isArray(generated)) {
            return false;
        }
        return dictTypes_1.KNOWN_ENTRY_KEYS.every(k => this.deepEqualNormalized(this.normalizeEntryValue(built[k]), this.normalizeEntryValue(generated[k])));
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
        // 色指定欄の保持だけ（色付けは読んでいない）。明示された文字列は
        // 空文字も書く。欄が無ければ書かず、既存エントリの欄は未知キー
        // 保持の土台に残る。
        if (typeof item.customColor === 'string') {
            result.customColor = item.customColor;
        }
        if (item.checkSpace) {
            result.checkSpace = true;
        }
        if (item.commentOnly === true) {
            result.commentOnly = true;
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
            conflicts.anywhere = (0, forbiddenField_1.parseForbiddenList)(item.conflictsAnywhere, '行内禁止');
        }
        if (item.conflictsPreForbidden) {
            conflicts.preForbidden = (0, forbiddenField_1.parseForbiddenList)(item.conflictsPreForbidden, '前禁止');
        }
        if (item.conflictsPostForbidden) {
            conflicts.postForbidden = (0, forbiddenField_1.parseForbiddenList)(item.conflictsPostForbidden, '後禁止');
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
            const regex = /(\[\]|<>|0|[A-Z]+[^()]*?)\s*\(([^)]+)\)/gi;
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
// 編集の枝の入口。入口（extension）はこの枝の内部（取込の変換・雛形の出力・控え）へ
// 直接触れず、ここを通す。
async function parseImportExcel(base64Data, fileName) {
    return (0, importParser_2.parseExcel)(base64Data, fileName);
}
async function exportDictionaryTemplate() {
    return (0, templateExporter_1.exportExcelTemplate)();
}
async function saveDictionaryBackupFile(context) {
    return (0, dictionaryBackup_1.saveDictionaryBackup)(context);
}
async function promptOldDictionaryBackupRestore(context, onRestored) {
    return (0, dictionaryBackup_1.promptRestoreOldDictionaryBackups)(context, onRestored);
}
//# sourceMappingURL=dictionaryManager.js.map