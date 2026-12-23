"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.getDeclaredLanguages = getDeclaredLanguages;
exports.getControllerSettingKeys = getControllerSettingKeys;
exports.isControllerEnabled = isControllerEnabled;
exports.getEnabledLanguages = getEnabledLanguages;
exports.resolveLanguageId = resolveLanguageId;
exports.enforceCorrectLanguageId = enforceCorrectLanguageId;
exports.getLanguageEncoding = getLanguageEncoding;
exports.declaredEncodingFromPackage = declaredEncodingFromPackage;
exports.encodingDisplayName = encodingDisplayName;
//environmentResolver.ts
const vscode = require("vscode");
const path = require("path");
const fs = require("fs");
function packageJsonPath() {
    return path.join(__dirname, '..', '..', 'package.json');
}
function readPackageJson() {
    const filePath = packageJsonPath();
    return fs.existsSync(filePath) ? JSON.parse(fs.readFileSync(filePath, 'utf8')) : {};
}
// 言語と有効／無効設定の正は package.json の宣言だけ。
// 設定キーは gcode.controllers.<言語ID>.enabled とし、コードへ制御盤名を置かない。
function getDeclaredLanguages(packageJson = readPackageJson()) {
    const languages = packageJson?.contributes?.languages;
    return Array.isArray(languages)
        ? languages.filter((lang) => typeof lang?.id === 'string' && lang.id)
        : [];
}
function getControllerSettingKeys(packageJson = readPackageJson()) {
    const properties = packageJson?.contributes?.configuration?.properties ?? {};
    return getDeclaredLanguages(packageJson)
        .map(lang => `gcode.controllers.${lang.id}.enabled`)
        .filter(key => Object.prototype.hasOwnProperty.call(properties, key));
}
function isControllerEnabled(languageId, packageJson = readPackageJson()) {
    const key = `gcode.controllers.${languageId}.enabled`;
    const declaration = packageJson?.contributes?.configuration?.properties?.[key];
    if (!declaration) {
        return true;
    }
    const declaredDefault = typeof declaration.default === 'boolean' ? declaration.default : true;
    try {
        const value = vscode.workspace.getConfiguration().get(key, declaredDefault);
        return typeof value === 'boolean' ? value : declaredDefault;
    }
    catch {
        return declaredDefault;
    }
}
function getEnabledLanguages(packageJson = readPackageJson()) {
    return getDeclaredLanguages(packageJson)
        .filter(lang => isControllerEnabled(lang.id, packageJson));
}
function resolveLanguageId(documentOrName, defaultLanguageId = '') {
    let fileName;
    if (typeof documentOrName === 'string') {
        fileName = documentOrName;
    }
    else if (documentOrName && typeof documentOrName.fileName === 'string') {
        // 出力・差分等の仮想文書はファイルではないため、拡張子なしにも当てない。
        const scheme = documentOrName.uri?.scheme;
        if (scheme && scheme !== 'file' && scheme !== 'vscode-remote') {
            return defaultLanguageId;
        }
        fileName = documentOrName.fileName;
    }
    else {
        return defaultLanguageId;
    }
    try {
        const languages = getEnabledLanguages();
        const ext = path.extname(fileName);
        // 宣言順で、完全一致を全件先に、次に大小無視。空文字は拡張子なし。
        for (const lang of languages) {
            if (Array.isArray(lang.extensions) && lang.extensions.includes(ext)) {
                return lang.id;
            }
        }
        const extLower = ext.toLowerCase();
        for (const lang of languages) {
            if (Array.isArray(lang.extensions)
                && lang.extensions.some(e => typeof e === 'string' && e.toLowerCase() === extLower)) {
                return lang.id;
            }
        }
    }
    catch (error) {
        console.error('Failed to resolve language ID:', error);
    }
    return defaultLanguageId;
}
function enforceCorrectLanguageId(document) {
    if (document.isUntitled) {
        return '';
    }
    const correctLangId = resolveLanguageId(document);
    if (correctLangId) {
        if (document.languageId !== correctLangId) {
            void vscode.languages.setTextDocumentLanguage(document, correctLangId);
        }
    }
    else if (getDeclaredLanguages().some(lang => lang.id === document.languageId)) {
        // 候補が全て無効なら、VS Codeが先に付けたNC言語表示も残さない。
        void vscode.languages.setTextDocumentLanguage(document, 'plaintext');
    }
    return correctLangId;
}
// 言語の文字コード。VS Code 設定 (言語別 files.encoding) から読む。
// package.json の configurationDefaults がその既定値であり、正はそこだけ。
// 設定が引けない場合は package.json の宣言を直接読む。
function getLanguageEncoding(languageId) {
    try {
        const enc = vscode.workspace.getConfiguration('files', { languageId }).get('encoding');
        if (typeof enc === 'string' && enc) {
            return enc;
        }
    }
    catch { /* 設定が引けない環境では宣言へ落とす */ }
    try {
        const declared = declaredEncodingFromPackage(readPackageJson(), languageId);
        if (declared) {
            return declared;
        }
    }
    catch (error) {
        console.error('Failed to read declared encoding:', error);
    }
    return 'utf8';
}
/** package.json の configurationDefaults から言語の宣言 encoding を引く */
function declaredEncodingFromPackage(packageJson, languageId) {
    const defaults = packageJson?.contributes?.configurationDefaults;
    if (!defaults || typeof defaults !== 'object') {
        return undefined;
    }
    const enc = defaults[`[${languageId}]`]?.['files.encoding'];
    return typeof enc === 'string' && enc ? enc : undefined;
}
/** VS Code のエンコード選択画面での表示名。未知の encoding はそのまま返す */
function encodingDisplayName(encoding) {
    const names = {
        'shiftjis': 'Japanese (Shift JIS)',
        'utf8': 'UTF-8',
        'windows1252': 'Western (Windows 1252)'
    };
    return names[encoding.toLowerCase()] ?? encoding;
}
//# sourceMappingURL=environmentResolver.js.map