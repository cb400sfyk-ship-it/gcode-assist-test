"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.resolveLanguageId = resolveLanguageId;
exports.enforceCorrectLanguageId = enforceCorrectLanguageId;
exports.getLanguageEncoding = getLanguageEncoding;
//environmentResolver.ts
const vscode = require("vscode");
const path = require("path");
const fs = require("fs");
const languageEncoding_1 = require("./languageEncoding");
function resolveLanguageId(documentOrName, defaultLanguageId = '') {
    let fileName;
    if (typeof documentOrName === 'string') {
        fileName = documentOrName;
    }
    else if (documentOrName && typeof documentOrName.fileName === 'string') {
        fileName = documentOrName.fileName;
    }
    else {
        return defaultLanguageId;
    }
    try {
        // 💡 必須の変更: 階層が1つ深くなるため、'..' を1つ追加して package.json を正しく指すようにします
        const packageJsonPath = path.join(__dirname, '..', '..', 'package.json');
        if (fs.existsSync(packageJsonPath)) {
            const packageJson = JSON.parse(fs.readFileSync(packageJsonPath, 'utf8'));
            const languages = packageJson?.contributes?.languages;
            if (Array.isArray(languages)) {
                const ext = path.extname(fileName);
                for (const lang of languages) {
                    if (lang.id && Array.isArray(lang.extensions) && lang.extensions.includes(ext)) {
                        return lang.id;
                    }
                }
                const extLower = ext.toLowerCase();
                for (const lang of languages) {
                    if (lang.id && Array.isArray(lang.extensions)) {
                        const hasMatch = lang.extensions.some((e) => e.toLowerCase() === extLower);
                        if (hasMatch) {
                            return lang.id;
                        }
                    }
                }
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
        return;
    }
    const correctLangId = resolveLanguageId(document.fileName);
    if (correctLangId && document.languageId !== correctLangId) {
        vscode.languages.setTextDocumentLanguage(document, correctLangId);
    }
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
        const packageJsonPath = path.join(__dirname, '..', '..', 'package.json');
        if (fs.existsSync(packageJsonPath)) {
            const declared = (0, languageEncoding_1.declaredEncodingFromPackage)(JSON.parse(fs.readFileSync(packageJsonPath, 'utf8')), languageId);
            if (declared) {
                return declared;
            }
        }
    }
    catch (error) {
        console.error('Failed to read declared encoding:', error);
    }
    return 'utf8';
}
//# sourceMappingURL=environmentResolver.js.map