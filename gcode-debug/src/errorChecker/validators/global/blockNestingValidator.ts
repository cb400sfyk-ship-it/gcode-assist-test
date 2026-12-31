import * as vscode from 'vscode';
import { IGlobalValidator } from '../../types';
import { buildKeyTrie, scanKeyTrie } from '../../../parts/keyTrie';

export class BlockNestingValidator implements IGlobalValidator {
    public readonly id = 'blockNestingCheck';
    private blocksConfig: any[] = [];

    public prepare(settings: any, dict: any): void {
        // blocks 宣言が無い／空ならチェックしない（コード既定ペアは持たない）
        this.blocksConfig = (dict && Array.isArray(dict.blocks)) ? dict.blocks : [];
    }

    public validateDocument(lines: string[]): vscode.Diagnostic[] {
        const diagnostics: vscode.Diagnostic[] = [];

        this.blocksConfig.forEach((block) => {
            if (block.checkNesting === false || block.checkNesting === "false") { return; }

            const startStr = block.start;
            const endStr = block.end;
            if (!startStr || !endStr) { return; }
            // 入れ子の許可/不許可（未指定時は許可＝従来動作）。blocks.json でペアごとに指定する
            const allowNesting = !(block.allowNesting === false || block.allowNesting === "false");
            // エラー線を行全体に引くかどうか（未指定時は括弧位置のみ＝従来動作）。blocks.json でペアごとに指定する
            const highlightWholeLine = block.highlightWholeLine === true || block.highlightWholeLine === "true";
            const makeRange = (line: number, col: number, len: number): vscode.Range => {
                return highlightWholeLine
                    ? new vscode.Range(line, 0, line, lines[line].length)
                    : new vscode.Range(line, col, line, col + len);
            };
            const stack: { line: number; col: number }[] = [];

            // 開始・終了の出現は、宣言文字列そのものをキーとする走査で
            // 取る（自前の1文字走査はしない）。大小は区別する
            // （宣言文字列との文字どおりの一致）。
            const trie = buildKeyTrie([startStr, endStr], true);
            lines.forEach((lineText, lineIndex) => {
                scanKeyTrie(trie, lineText, undefined, (m) => {
                    if (m.text === startStr) {
                        if (!allowNesting && stack.length > 0) {
                            const diag = new vscode.Diagnostic(
                                makeRange(lineIndex, m.start, startStr.length),
                                block.nestingErrorMessage || `'${startStr}' の入れ子は許可されていません。`,
                                vscode.DiagnosticSeverity.Error
                            );
                            diag.source = 'gcode-global';
                            diagnostics.push(diag);
                        }
                        stack.push({ line: lineIndex, col: m.start });
                    } else if (m.text === endStr) {
                        if (stack.length > 0) {
                            stack.pop();
                        } else {
                            const diag = new vscode.Diagnostic(
                                makeRange(lineIndex, m.start, endStr.length),
                                block.unmatchedEndMessage || block.errorMessage || `対応する開き文字 '${startStr}' がありません。`,
                                vscode.DiagnosticSeverity.Error
                            );
                            diag.source = 'gcode-global';
                            diagnostics.push(diag);
                        }
                    }
                });
            });

            stack.forEach((pos) => {
                const diag = new vscode.Diagnostic(
                    makeRange(pos.line, pos.col, startStr.length),
                    block.errorMessage || `'${endStr}' が閉じられていません。`,
                    vscode.DiagnosticSeverity.Error
                );
                diag.source = 'gcode-global';
                diagnostics.push(diag);
            });
        });

        return diagnostics;
    }
}
