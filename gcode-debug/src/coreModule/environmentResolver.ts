//environmentResolver.ts
import * as vscode from 'vscode';
import * as path from 'path';
import * as fs from 'fs';

export interface DeclaredLanguage {
    id: string;
    aliases?: string[];
    extensions?: string[];
}

function packageJsonPath(): string {
    return path.join(__dirname, '..', '..', 'package.json');
}

function readPackageJson(): any {
    const filePath = packageJsonPath();
    return fs.existsSync(filePath) ? JSON.parse(fs.readFileSync(filePath, 'utf8')) : {};
}

// 言語と有効／無効設定の正は package.json の宣言だけ。
// 設定キーは gcode.controllers.<言語ID>.enabled とし、コードへ制御盤名を置かない。
export function getDeclaredLanguages(packageJson: any = readPackageJson()): DeclaredLanguage[] {
    const languages = packageJson?.contributes?.languages;
    return Array.isArray(languages)
        ? languages.filter((lang: any) => typeof lang?.id === 'string' && lang.id)
        : [];
}

export function getControllerSettingKeys(packageJson: any = readPackageJson()): string[] {
    const properties = packageJson?.contributes?.configuration?.properties ?? {};
    return getDeclaredLanguages(packageJson)
        .map(lang => `gcode.controllers.${lang.id}.enabled`)
        .filter(key => Object.prototype.hasOwnProperty.call(properties, key));
}

export function isControllerEnabled(languageId: string, packageJson: any = readPackageJson()): boolean {
    const key = `gcode.controllers.${languageId}.enabled`;
    const declaration = packageJson?.contributes?.configuration?.properties?.[key];
    if (!declaration) { return true; }
    const declaredDefault = typeof declaration.default === 'boolean' ? declaration.default : true;
    try {
        const value = vscode.workspace.getConfiguration().get<boolean>(key, declaredDefault);
        return typeof value === 'boolean' ? value : declaredDefault;
    } catch {
        return declaredDefault;
    }
}

export function getEnabledLanguages(packageJson: any = readPackageJson()): DeclaredLanguage[] {
    return getDeclaredLanguages(packageJson)
        .filter(lang => isControllerEnabled(lang.id, packageJson));
}

export function resolveLanguageId(documentOrName: vscode.TextDocument | string, defaultLanguageId: string = ''): string {
    let fileName: string;
    if (typeof documentOrName === 'string') {
        fileName = documentOrName;
    } else if (documentOrName && typeof documentOrName.fileName === 'string') {
        // 出力・差分等の仮想文書はファイルではないため、拡張子なしにも当てない。
        const scheme = documentOrName.uri?.scheme;
        if (scheme && scheme !== 'file' && scheme !== 'vscode-remote') {
            return defaultLanguageId;
        }
        fileName = documentOrName.fileName;
    } else {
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
    } catch (error) {
        console.error('Failed to resolve language ID:', error);
    }
    return defaultLanguageId;
}

export function enforceCorrectLanguageId(document: vscode.TextDocument): string {
    if (document.isUntitled) { return ''; }
    const correctLangId = resolveLanguageId(document);
    if (correctLangId) {
        if (document.languageId !== correctLangId) {
            void vscode.languages.setTextDocumentLanguage(document, correctLangId);
        }
    } else if (getDeclaredLanguages().some(lang => lang.id === document.languageId)) {
        // 候補が全て無効なら、VS Codeが先に付けたNC言語表示も残さない。
        void vscode.languages.setTextDocumentLanguage(document, 'plaintext');
    }
    return correctLangId;
}

// 言語の文字コード。VS Code 設定 (言語別 files.encoding) から読む。
// package.json の configurationDefaults がその既定値であり、正はそこだけ。
// 設定が引けない場合は package.json の宣言を直接読む。
export function getLanguageEncoding(languageId: string): string {
    try {
        const enc = vscode.workspace.getConfiguration('files', { languageId }).get<string>('encoding');
        if (typeof enc === 'string' && enc) { return enc; }
    } catch { /* 設定が引けない環境では宣言へ落とす */ }
    try {
        const declared = declaredEncodingFromPackage(readPackageJson(), languageId);
        if (declared) { return declared; }
    } catch (error) {
        console.error('Failed to read declared encoding:', error);
    }
    return 'utf8';
}

/** package.json の configurationDefaults から言語の宣言 encoding を引く */
export function declaredEncodingFromPackage(packageJson: any, languageId: string): string | undefined {
    const defaults = packageJson?.contributes?.configurationDefaults;
    if (!defaults || typeof defaults !== 'object') { return undefined; }
    const enc = defaults[`[${languageId}]`]?.['files.encoding'];
    return typeof enc === 'string' && enc ? enc : undefined;
}

/** VS Code のエンコード選択画面での表示名。未知の encoding はそのまま返す */
export function encodingDisplayName(encoding: string): string {
    const names: { [key: string]: string } = {
        'shiftjis': 'Japanese (Shift JIS)',
        'utf8': 'UTF-8',
        'windows1252': 'Western (Windows 1252)'
    };
    return names[encoding.toLowerCase()] ?? encoding;
}
