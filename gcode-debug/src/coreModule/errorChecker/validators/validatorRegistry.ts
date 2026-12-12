import { ILineValidator, IGlobalValidator } from '../types';

// 各バリデータのインポート
import { AxisRuleValidator } from './line/axisRuleValidator';
import { CommandFormatValidator } from './line/commandFormatValidator';
import { BlockNestingValidator } from './global/blockNestingValidator';
import { FinalNewlineValidator } from './global/finalNewlineValidator';
import { SyntaxRulesValidator } from './global/syntaxRulesValidator';

// 各バリデータのシングルトンインスタンス
const lineValidators: ILineValidator[] = [
    new AxisRuleValidator(),
    new CommandFormatValidator()
];

const globalValidators: IGlobalValidator[] = [
    new BlockNestingValidator(),
    new FinalNewlineValidator(),
    new SyntaxRulesValidator()
];

/**
 * 有効なライン群（1行独立型）バリデータのインスタンス配列を返します
 */
export function getLineValidators(): ILineValidator[] {
    return lineValidators;
}

/**
 * 有効なグローバル群（全体依存型）バリデータのインスタンス配列を返します
 */
export function getGlobalValidators(): IGlobalValidator[] {
    return globalValidators;
}