import * as vscode from 'vscode';
import { IGlobalValidator } from '../../types';

export class FinalNewlineValidator implements IGlobalValidator {
    id = 'finalNewlineCheck';

    // ★追加：インターフェースのルールを満たすための空メソッド
    prepare(settings: any, dict: any): void {
        // 最終行の改行チェックには辞書データや設定が不要なため、何もしません
    }

    /**
     * ファイル全体（行の配列）を検証し、最終行に改行（空行）がない場合に警告を生成します
     */
    validateDocument(lines: string[]): vscode.Diagnostic[] {
        const diagnostics: vscode.Diagnostic[] = [];

        // 空ファイルの場合はチェックをスキップ
        if (lines.length === 0) {
            return diagnostics;
        }

        // 配列の最後（最終行）のインデックスとテキストを取得
        const lastLineIndex = lines.length - 1;
        const lastLine = lines[lastLineIndex];

        // lines は '\n' 分割なので、最終行が空・空白・タブだけなら、
        // 内容のある行は改行で終わっている（CRLF の '\r' も空白扱い）。
        // 空白だけのファイルも内容なし。内容が残る最終行だけ診断する。
        if (!/^[ \t\r]*$/.test(lastLine)) {
            // エディタ上で見えやすいよう、最終行の末尾文字の位置に警告の波線を引く
            const range = new vscode.Range(
                lastLineIndex,
                0,
                lastLineIndex,
                lastLine.length
            );

            const diag = new vscode.Diagnostic(
                range,
                "最終行に改行が必要です。",
                vscode.DiagnosticSeverity.Error
            );
            diag.source = 'gcode-global';
            diagnostics.push(diag);
        }

        return diagnostics;
    }
}