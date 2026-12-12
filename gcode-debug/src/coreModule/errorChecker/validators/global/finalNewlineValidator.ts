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

        // 最終行のテキスト前後の空白を取り除いても文字が残る場合（＝改行で終わっていない状態）
        if (lastLine.length !== 0) {
            // エディタ上で見えやすいよう、最終行の末尾文字の位置に警告の波線を引く
            const range = new vscode.Range(
                lastLineIndex,
                0,
                lastLineIndex,
                lastLine.length
            );

            const diag = new vscode.Diagnostic(
                range,
                "NCプログラムの最終行には改行が必要です。",
                vscode.DiagnosticSeverity.Error
            );
            diag.source = 'gcode-global';
            diagnostics.push(diag);
        }

        return diagnostics;
    }
}