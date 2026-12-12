"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.getLineValidators = getLineValidators;
exports.getGlobalValidators = getGlobalValidators;
// 各バリデータのインポート
const axisRuleValidator_1 = require("./line/axisRuleValidator");
const commandFormatValidator_1 = require("./line/commandFormatValidator");
const blockNestingValidator_1 = require("./global/blockNestingValidator");
const finalNewlineValidator_1 = require("./global/finalNewlineValidator");
const syntaxRulesValidator_1 = require("./global/syntaxRulesValidator");
// 各バリデータのシングルトンインスタンス
const lineValidators = [
    new axisRuleValidator_1.AxisRuleValidator(),
    new commandFormatValidator_1.CommandFormatValidator()
];
const globalValidators = [
    new blockNestingValidator_1.BlockNestingValidator(),
    new finalNewlineValidator_1.FinalNewlineValidator(),
    new syntaxRulesValidator_1.SyntaxRulesValidator()
];
/**
 * 有効なライン群（1行独立型）バリデータのインスタンス配列を返します
 */
function getLineValidators() {
    return lineValidators;
}
/**
 * 有効なグローバル群（全体依存型）バリデータのインスタンス配列を返します
 */
function getGlobalValidators() {
    return globalValidators;
}
//# sourceMappingURL=validatorRegistry.js.map