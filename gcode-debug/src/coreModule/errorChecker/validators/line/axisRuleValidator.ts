import * as vscode from 'vscode';
import { ILineValidator, DictionaryItem } from '../../types';
import { splitCommaList } from '../../spacingTemplate';
import { CommentSpec, parseCommentSpec, stripComments } from '../../../commentSpec';
import { STANDARD_AXES, extractAxisWords, extractCommandWords } from '../../wordShape';

export class AxisRuleValidator implements ILineValidator {
    public readonly id = 'axisRuleCheck';
    private dict: { [key: string]: DictionaryItem } = {};
    private settings: any;
    private commentSpec: CommentSpec | null = null;

    public prepare(settings: any, dict: any, macroRules?: any): void {
        this.settings = settings;
        this.dict = dict;
        this.commentSpec = parseCommentSpec(macroRules);
    }

    public validateLine(text: string, lineIndex: number): vscode.Diagnostic[] {
        const diagnostics: vscode.Diagnostic[] = [];
        // 設定でチェックが無効になっていればスキップ
        if (!this.settings || this.settings.axisRuleCheck === false) {return diagnostics;}

        const cleanText = stripComments(text, this.commentSpec).trim();
        if (!cleanText) { return diagnostics; }

        // ---------------------------------------------------------
        // 🚨 【新規】マクロ引数の小数点チェックスルー処理
        // ---------------------------------------------------------
        const macroBypassLetters = new Set<string>();
        // コマンドワードとして切る（GOTO等の英字列を1文字ずつ拾わない）
        const words = extractCommandWords(cleanText);
        
        // 行内をスキャンし、辞書に「マクロ引数」として登録されているコマンドを探す
        words.forEach(word => {
            const cmd = word.toUpperCase();
            const info = this.dict[cmd];
            if (info && info.macroArgs) {
                const mac = info.macroArgs;
                const req = splitCommaList(mac.required);
                const opt = splitCommaList(mac.optional);
                const allowed = mac.allowedValues ? Object.keys(mac.allowedValues) : [];
                
                // マクロ引数として定義されているアルファベットを「スルー対象」として登録
                [...req, ...opt, ...allowed].forEach(letter => macroBypassLetters.add(letter.toUpperCase()));
            }
        });

        // ---------------------------------------------------------
        // 💡 CORE-8: settings.axisRules から動的に軸情報を取得
        // ---------------------------------------------------------
        const axisRules: { [key: string]: any } = this.settings.axisRules || {};
        const definedAxes = new Set<string>(Object.keys(axisRules).map(k => k.toUpperCase()));
        
        // ① 標準軸リスト
        const standardAxes = new Set(STANDARD_AXES);

        // ② 使ってはいけない禁止軸リスト（標準軸のうち、settingsに定義されていないもの）
        const forbiddenAxes = new Set([...standardAxes].filter(axis => !definedAxes.has(axis)));

        // requireDecimal: true が設定されている軸のみ小数点チェック対象
        const decimalRequiredAxes = new Set<string>();
        for (const [axis, rule] of Object.entries(axisRules)) {
            if (rule && (rule as any).requireDecimal === true) {
                decimalRequiredAxes.add(axis.toUpperCase());
            }
        }

        // ---------------------------------------------------------
        // 既存の小数点チェック処理（スルー対象は除外する）
        // ---------------------------------------------------------
        // 軸検索の対象は定義済み軸＋標準軸13字（未定義軸検出用）だけ。全アルファベットは検索しない
        const axisMatches = extractAxisWords(cleanText, new Set([...definedAxes, ...standardAxes]));
        
        axisMatches.forEach(axisStr => {
            const letter = axisStr.charAt(0).toUpperCase();
            
            // 💡 ここでマクロ引数のアルファベットなら、問答無用でチェックをスキップ！
            if (macroBypassLetters.has(letter)) {
                return;
            }

            // 💡 CORE-8修正: 禁止軸リストに含まれる場合は未定義エラー
            if (forbiddenAxes.has(letter)) {
                const idx = text.toUpperCase().indexOf(axisStr.toUpperCase());
                if (idx !== -1) {
                    const range = new vscode.Range(lineIndex, idx, lineIndex, idx + axisStr.length);
                    diagnostics.push(new vscode.Diagnostic(
                        range,
                        `[未定義軸エラー] アドレス ${letter} は settings.json の axisRules に定義されていません。`,
                        vscode.DiagnosticSeverity.Warning
                    ));
                }
                return;
            }

            // 指定されたアドレスが含まれており、かつ小数点(.)が無い場合は警告
            if (decimalRequiredAxes.has(letter) && !axisStr.includes('.')) {
                const idx = text.toUpperCase().indexOf(axisStr.toUpperCase());
                if (idx !== -1) {
                    const range = new vscode.Range(lineIndex, idx, lineIndex, idx + axisStr.length);
                    diagnostics.push(new vscode.Diagnostic(
                        range, 
                        `[小数点エラー] アドレス ${letter} には小数点が推奨されます。（※マクロ引数の場合は辞書に登録してください）`, 
                        vscode.DiagnosticSeverity.Warning
                    ));
                }
            }
        });

        diagnostics.forEach(d => d.source = 'gcode-line');
        return diagnostics;
    }
}
