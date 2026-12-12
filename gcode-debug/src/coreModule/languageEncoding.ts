// languageEncoding.ts
// 言語別文字コードの正は package.json の contributes.configurationDefaults
// ([OSP]=shiftjis / [FANUC]=utf8 / [brother]=windows1252) のみ。
// コード側は VS Code 設定 (言語別 files.encoding。configurationDefaults を含む)
// から読む。lang-config.json のような第二の宣言場所は持たない。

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
