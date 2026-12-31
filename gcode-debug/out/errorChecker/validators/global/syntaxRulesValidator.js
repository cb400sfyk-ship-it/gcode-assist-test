"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.SyntaxRulesValidator = void 0;
const vscode = require("vscode");
/**
 * settings.json の syntaxRules を読むバリデータ。
 * データ側に規則 (fileNameRules / lineFormatCheck / requireEob) が
 * 書かれているのに読む側が無かったため実装した (No.027)。
 * 規則が無いユニットでは何もしない。
 * 正規表現が壊れている場合は黙って通さず、構成エラーとして表面化する。
 */
class SyntaxRulesValidator {
    id = 'syntaxRulesCheck';
    rules = undefined;
    prepare(settings, _dict) {
        this.rules = settings?.syntaxRules;
    }
    validateDocument(lines, fileName) {
        const diagnostics = [];
        const rules = this.rules;
        if (!rules || typeof rules !== 'object') {
            return diagnostics;
        }
        const push = (line, text, message) => {
            const diag = new vscode.Diagnostic(new vscode.Range(line, 0, line, Math.max(text.length, 1)), message, vscode.DiagnosticSeverity.Error);
            diag.source = 'gcode-global';
            diagnostics.push(diag);
        };
        const firstLine = lines.length > 0 ? lines[0] : '';
        // --- fileNameRules: 主名 (拡張子を除く部分) の長さと、ファイル名全体の文字種 ---
        const fn = rules.fileNameRules;
        if (fn && typeof fn === 'object' && fileName) {
            const message = typeof fn.errorMessage === 'string' && fn.errorMessage
                ? fn.errorMessage
                : `ファイル名「${fileName}」が規則に合いません。`;
            let ok = true;
            // minLen / maxLen は主名の文字数。主名は最後の '.' より前 ('.' が無ければ全体)
            const dotIndex = fileName.lastIndexOf('.');
            const baseName = dotIndex >= 0 ? fileName.slice(0, dotIndex) : fileName;
            if (typeof fn.minLen === 'number' && baseName.length < fn.minLen) {
                ok = false;
            }
            if (typeof fn.maxLen === 'number' && baseName.length > fn.maxLen) {
                ok = false;
            }
            if (typeof fn.allowedChars === 'string' && fn.allowedChars) {
                try {
                    if (!new RegExp(fn.allowedChars).test(fileName)) {
                        ok = false;
                    }
                }
                catch (e) {
                    push(0, firstLine, `[構成エラー] syntaxRules.fileNameRules.allowedChars の正規表現が不正です: ${fn.allowedChars}`);
                    ok = true; // 構成エラーで表面化済み。ファイル名自体は判定しない
                }
            }
            if (!ok) {
                push(0, firstLine, message);
            }
        }
        // --- lineFormatCheck: 指定行の形式 ---
        const lf = rules.lineFormatCheck;
        if (lf && typeof lf === 'object' && typeof lf.format === 'string' && lf.format) {
            const lineNumber = typeof lf.lineNumber === 'number' && lf.lineNumber >= 1 ? Math.floor(lf.lineNumber) : 1;
            const idx = lineNumber - 1;
            const text = idx < lines.length ? lines[idx] : '';
            try {
                if (!new RegExp(lf.format).test(text.trim())) {
                    // 合否は指定行（範囲外は空行扱い）のまま、診断範囲だけ実在する行へ収める
                    const diagLine = lines.length > 0 ? Math.min(idx, lines.length - 1) : 0;
                    push(diagLine, lines[diagLine] ?? '', typeof lf.errorMessage === 'string' && lf.errorMessage
                        ? lf.errorMessage
                        : `${lineNumber}行目が形式「${lf.format}」に合いません。`);
                }
            }
            catch (e) {
                push(0, firstLine, `[構成エラー] syntaxRules.lineFormatCheck.format の正規表現が不正です: ${lf.format}`);
            }
        }
        // --- requireEob: 各行末の指定文字 ---
        const eob = rules.requireEob;
        if (typeof eob === 'string' && eob) {
            lines.forEach((text, idx) => {
                const trimmed = text.trimEnd();
                if (trimmed.length === 0) {
                    return;
                }
                if (!trimmed.endsWith(eob)) {
                    push(idx, text, `行末に「${eob}」が必要です。`);
                }
            });
        }
        return diagnostics;
    }
}
exports.SyntaxRulesValidator = SyntaxRulesValidator;
//# sourceMappingURL=syntaxRulesValidator.js.map