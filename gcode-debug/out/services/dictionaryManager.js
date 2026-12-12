"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.DictionaryManager = void 0;
// dictionaryManager.ts
const vscode = require("vscode");
const fs = require("fs");
const path = require("path");
const memoryCache_1 = require("./memoryCache");
const dictTypes_1 = require("./dictTypes");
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
                    keys[type] = Object.keys(data).map(k => k.toUpperCase());
                }
                catch (e) {
                    // parse失敗を空辞書と区別して表面化する (No.102)
                    parseErrors.push(`${type}.json (${e?.message ?? e})`);
                }
            }
        }
        if (parseErrors.length > 0) {
            console.warn(`[GCode] 辞書ファイルのparseに失敗しています (${machineName}): ${parseErrors.join(', ')}`);
            vscode.window.showErrorMessage(`辞書ファイルのparseに失敗しています: ${parseErrors.join(', ')}（空辞書として扱われています）`);
        }
        return keys;
    }
    async saveDictionary(items, machineName, onSaveComplete, view) {
        if (items.length === 0) {
            return;
        }
        const dataDir = path.join(this._context.extensionUri.fsPath, 'data');
        const targetDir = path.join(dataDir, machineName.replace(/\\/g, '/'));
        if (!fs.existsSync(targetDir)) {
            fs.mkdirSync(targetDir, { recursive: true });
        }
        // タイプごとに分類。dictTypeは辞書ファイル基準（属する辞書ファイル／
        // 取込元ファイル名／Excelの辞書タイプ欄／編集画面の明示選択）でのみ決まる。
        // コードの頭文字からの推測や既定値補完はしない。決まらない項目があれば
        // 保存全体を中止して明示エラーにする（黙ってgcode/mcodeに落とさない）。
        const validTypes = dictTypes_1.EDITABLE_DICT_TYPES;
        const untyped = items.filter(item => !validTypes.includes(item.dictType));
        if (untyped.length > 0) {
            const codes = untyped.map(item => item.code || '(コード名なし)').join(', ');
            vscode.window.showErrorMessage(`辞書タイプが未指定または不正な項目があるため保存を中止しました: ${codes}（辞書タイプは gcode/mcode/vars/funcs/mnemonics のいずれかを明示してください。user_variables は保存形式が異なるためこの保存経路の対象外です）`);
            return;
        }
        // 旧ラベル設定（接頭辞・文字種・桁数）は辞書エントリではなく settings.json の labels へ移行済み。
        // 旧形式の取込データは黙って落とさず、保存を中止して表面化する。
        const legacyLabel = items.filter(item => item.labelPrefix);
        if (legacyLabel.length > 0) {
            const codes = legacyLabel.map(item => item.code || '(コード名なし)').join(', ');
            vscode.window.showErrorMessage(`旧ラベル設定を含む項目があるため保存を中止しました: ${codes}（ラベル形式は settings.json の labels に、飛び先は辞書エントリの macroArgs の書き方（required に接頭辞トークン等）で記述してください）`);
            return;
        }
        const categorized = {};
        for (const item of items) {
            const type = item.dictType;
            if (!categorized[type]) {
                categorized[type] = [];
            }
            categorized[type].push(item);
        }
        // 既存辞書がparse失敗する場合は保存全体を中止する (No.102)。
        // 空辞書として読み直して上書きすると既存エントリが消えるため。
        for (const type in categorized) {
            const filePath = path.join(targetDir, `${type}.json`);
            if (fs.existsSync(filePath)) {
                try {
                    const existing = JSON.parse(fs.readFileSync(filePath, 'utf8'));
                    if (!existing || typeof existing !== 'object' || Array.isArray(existing)) {
                        throw new Error('JSONのトップレベルがオブジェクトではありません');
                    }
                }
                catch (e) {
                    vscode.window.showErrorMessage(`既存の辞書ファイル ${type}.json のparseに失敗しているため保存を中止しました: ${e?.message ?? e}（ファイルを直してから保存してください）`);
                    return;
                }
            }
        }
        for (const type in categorized) {
            const filePath = path.join(targetDir, `${type}.json`);
            let dict = {};
            if (fs.existsSync(filePath)) {
                dict = JSON.parse(fs.readFileSync(filePath, 'utf8'));
            }
            const typeItems = categorized[type];
            for (let i = typeItems.length - 1; i >= 0; i--) {
                const item = typeItems[i];
                const code = item.code.toUpperCase();
                const built = this.buildNestedObject(item);
                const existing = dict[code];
                if (existing && typeof existing === 'object') {
                    // 編集画面に項目が無いキー（未知キー）は元のエントリから引き継ぎ、保存で消えないようにする
                    const knownKeys = ['title', 'desc', 'example', 'exampleStyle', 'checkSpace', 'format', 'conflicts', 'macroArgs']; // labelはsettings側へ移行済み。旧labelキーは未知キーとして保持し、黙って消さない
                    const preserved = {};
                    Object.keys(existing).forEach(k => { if (!knownKeys.includes(k)) {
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
        vscode.window.showInformationMessage(`辞書データを [${machineName}] に保存しました。`);
        (0, memoryCache_1.clearDictionaryCache)();
        onSaveComplete();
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