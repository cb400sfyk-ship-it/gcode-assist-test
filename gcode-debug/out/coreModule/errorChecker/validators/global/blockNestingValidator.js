"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.BlockNestingValidator = void 0;
const vscode = require("vscode");
class BlockNestingValidator {
    id = 'blockNestingCheck';
    blocksConfig = [];
    prepare(settings, dict) {
        // blocks 宣言が無い／空ならチェックしない（コード既定ペアは持たない）
        this.blocksConfig = (dict && Array.isArray(dict.blocks)) ? dict.blocks : [];
    }
    validateDocument(lines) {
        const diagnostics = [];
        this.blocksConfig.forEach((block) => {
            if (block.checkNesting === false || block.checkNesting === "false") {
                return;
            }
            const startStr = block.start;
            const endStr = block.end;
            if (!startStr || !endStr) {
                return;
            }
            // 入れ子の許可/不許可（未指定時は許可＝従来動作）。blocks.json でペアごとに指定する
            const allowNesting = !(block.allowNesting === false || block.allowNesting === "false");
            // エラー線を行全体に引くかどうか（未指定時は括弧位置のみ＝従来動作）。blocks.json でペアごとに指定する
            const highlightWholeLine = block.highlightWholeLine === true || block.highlightWholeLine === "true";
            const makeRange = (line, col, len) => {
                return highlightWholeLine
                    ? new vscode.Range(line, 0, line, lines[line].length)
                    : new vscode.Range(line, col, line, col + len);
            };
            const stack = [];
            lines.forEach((lineText, lineIndex) => {
                let colIndex = 0;
                while (colIndex < lineText.length) {
                    if (lineText.startsWith(startStr, colIndex)) {
                        if (!allowNesting && stack.length > 0) {
                            const diag = new vscode.Diagnostic(makeRange(lineIndex, colIndex, startStr.length), block.nestingErrorMessage || `'${startStr}' の入れ子は許可されていません。`, vscode.DiagnosticSeverity.Error);
                            diag.source = 'gcode-global';
                            diagnostics.push(diag);
                        }
                        stack.push({ line: lineIndex, col: colIndex });
                        colIndex += startStr.length;
                    }
                    else if (lineText.startsWith(endStr, colIndex)) {
                        if (stack.length > 0) {
                            stack.pop();
                        }
                        else {
                            const diag = new vscode.Diagnostic(makeRange(lineIndex, colIndex, endStr.length), block.unmatchedEndMessage || block.errorMessage || `対応する開き文字 '${startStr}' がありません。`, vscode.DiagnosticSeverity.Error);
                            diag.source = 'gcode-global';
                            diagnostics.push(diag);
                        }
                        colIndex += endStr.length;
                    }
                    else {
                        colIndex++;
                    }
                }
            });
            stack.forEach((pos) => {
                const diag = new vscode.Diagnostic(makeRange(pos.line, pos.col, startStr.length), block.errorMessage || `'${endStr}' が閉じられていません。`, vscode.DiagnosticSeverity.Error);
                diag.source = 'gcode-global';
                diagnostics.push(diag);
            });
        });
        return diagnostics;
    }
}
exports.BlockNestingValidator = BlockNestingValidator;
//# sourceMappingURL=blockNestingValidator.js.map