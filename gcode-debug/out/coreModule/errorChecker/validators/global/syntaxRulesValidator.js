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
        // --- fileNameRules: ファイル名 (拡張子含む) の長さと文字種 ---
        const fn = rules.fileNameRules;
        if (fn && typeof fn === 'object' && fileName) {
            const message = typeof fn.errorMessage === 'string' && fn.errorMessage
                ? fn.errorMessage
                : `ファイル名「${fileName}」が規則に合いません。`;
            let ok = true;
            if (typeof fn.minLen === 'number' && fileName.length < fn.minLen) {
                ok = false;
            }
            if (typeof fn.maxLen === 'number' && fileName.length > fn.maxLen) {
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
        // --- matchProgramName: ファイル名の O番号とプログラム内 O番号の一致 ---
        if (rules.matchProgramName === true && fileName) {
            const fileMatch = fileName.match(/O(\d+)/i);
            let progMatch = null;
            let progLine = 0;
            for (let i = 0; i < lines.length; i++) {
                const m = lines[i].match(/^\s*O(\d+)\b/i);
                if (m) {
                    progMatch = m;
                    progLine = i;
                    break;
                }
            }
            if (fileMatch && !progMatch) {
                push(0, firstLine, `ファイル名のプログラム番号 O${fileMatch[1]} に対応する O番号がプログラム内にありません。`);
            }
            else if (fileMatch && progMatch && fileMatch[1] !== progMatch[1]) {
                push(progLine, lines[progLine], `プログラム番号 O${progMatch[1]} がファイル名の O${fileMatch[1]} と一致しません。`);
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
                    push(idx, text, typeof lf.errorMessage === 'string' && lf.errorMessage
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