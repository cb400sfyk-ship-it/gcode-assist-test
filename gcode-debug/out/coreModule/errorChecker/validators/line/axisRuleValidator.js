"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.AxisRuleValidator = void 0;
const vscode = require("vscode");
const spacingTemplate_1 = require("../../spacingTemplate");
const commentSpec_1 = require("../../../commentSpec");
const wordShape_1 = require("../../wordShape");
class AxisRuleValidator {
    id = 'axisRuleCheck';
    dict = {};
    settings;
    commentSpec = null;
    prepare(settings, dict, macroRules) {
        this.settings = settings;
        this.dict = dict;
        this.commentSpec = (0, commentSpec_1.parseCommentSpec)(macroRules);
    }
    validateLine(text, lineIndex) {
        const diagnostics = [];
        // 設定でチェックが無効になっていればスキップ
        if (!this.settings || this.settings.axisRuleCheck === false) {
            return diagnostics;
        }
        const cleanText = (0, commentSpec_1.stripComments)(text, this.commentSpec).trim();
        if (!cleanText) {
            return diagnostics;
        }
        // ---------------------------------------------------------
        // 🚨 【新規】マクロ引数の小数点チェックスルー処理
        // ---------------------------------------------------------
        const macroBypassLetters = new Set();
        // コマンドワードとして切る（GOTO等の英字列を1文字ずつ拾わない）
        const words = (0, wordShape_1.extractCommandWords)(cleanText);
        // 行内をスキャンし、辞書に「マクロ引数」として登録されているコマンドを探す
        words.forEach(word => {
            const cmd = word.toUpperCase();
            const info = this.dict[cmd];
            if (info && info.macroArgs) {
                const mac = info.macroArgs;
                const req = (0, spacingTemplate_1.splitCommaList)(mac.required);
                const opt = (0, spacingTemplate_1.splitCommaList)(mac.optional);
                const allowed = mac.allowedValues ? Object.keys(mac.allowedValues) : [];
                // マクロ引数として定義されているアルファベットを「スルー対象」として登録
                [...req, ...opt, ...allowed].forEach(letter => macroBypassLetters.add(letter.toUpperCase()));
            }
        });
        // ---------------------------------------------------------
        // 💡 CORE-8: settings.axisRules から動的に軸情報を取得
        // ---------------------------------------------------------
        const axisRules = this.settings.axisRules || {};
        const definedAxes = new Set(Object.keys(axisRules).map(k => k.toUpperCase()));
        // ① 標準軸リスト
        const standardAxes = new Set(wordShape_1.STANDARD_AXES);
        // ② 使ってはいけない禁止軸リスト（標準軸のうち、settingsに定義されていないもの）
        const forbiddenAxes = new Set([...standardAxes].filter(axis => !definedAxes.has(axis)));
        // requireDecimal: true が設定されている軸のみ小数点チェック対象
        const decimalRequiredAxes = new Set();
        for (const [axis, rule] of Object.entries(axisRules)) {
            if (rule && rule.requireDecimal === true) {
                decimalRequiredAxes.add(axis.toUpperCase());
            }
        }
        // ---------------------------------------------------------
        // 既存の小数点チェック処理（スルー対象は除外する）
        // ---------------------------------------------------------
        // 軸検索の対象は定義済み軸＋標準軸13字（未定義軸検出用）だけ。全アルファベットは検索しない
        const axisMatches = (0, wordShape_1.extractAxisWords)(cleanText, new Set([...definedAxes, ...standardAxes]));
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
                    diagnostics.push(new vscode.Diagnostic(range, `[未定義軸エラー] アドレス ${letter} は settings.json の axisRules に定義されていません。`, vscode.DiagnosticSeverity.Warning));
                }
                return;
            }
            // 指定されたアドレスが含まれており、かつ小数点(.)が無い場合は警告
            if (decimalRequiredAxes.has(letter) && !axisStr.includes('.')) {
                const idx = text.toUpperCase().indexOf(axisStr.toUpperCase());
                if (idx !== -1) {
                    const range = new vscode.Range(lineIndex, idx, lineIndex, idx + axisStr.length);
                    diagnostics.push(new vscode.Diagnostic(range, `[小数点エラー] アドレス ${letter} には小数点が推奨されます。（※マクロ引数の場合は辞書に登録してください）`, vscode.DiagnosticSeverity.Warning));
                }
            }
        });
        diagnostics.forEach(d => d.source = 'gcode-line');
        return diagnostics;
    }
}
exports.AxisRuleValidator = AxisRuleValidator;
//# sourceMappingURL=axisRuleValidator.js.map