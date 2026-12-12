"use strict";
// wordShape.ts
// ワード字形の共通定義（No.013）。箇所ごとに散っていた正規表現をここへ寄せ、
// 用途ごとの差異はこのファイルのコメントで明示する。VS Code API 非依存。
//
// 字形の使い分け:
// - コマンドワード: 英字列＋数字・小数点（G01 / GOTO / VC1）。複数文字を1語として切る。
//   軸側のマクロ引数スルー判定もこれを使う（旧: 1文字単位で切り、GOTO を
//   G/O/T/O と拾っていた）。
// - 軸ワード: 対象軸文字1字＋符号付き数値。対象は settings.axisRules 定義済み軸と
//   標準軸13字（未定義軸検出用）の和集合だけ。全アルファベットは検索しない。
//   数値は小数点1つまで（軸値の字形）。直前が英字のものは英字列の一部として拾わない
//   （例: XA1 の A）。直前が数字の連結形（G01X10）は拾う。
// - マクロ引数: 引数名（英字列＋記号、または #番号＋記号）＋任意の数値。
//   値が空でも引数名として拾うため、数値部は空を許す（軸ワードと違う点）。
// - スペーステンプレートの数値プレースホルダ '__': マクロ引数の数値部と同じ字形。
Object.defineProperty(exports, "__esModule", { value: true });
exports.NUMBER_VALUE_SOURCE = exports.STANDARD_AXES = void 0;
exports.isStandardAxis = isStandardAxis;
exports.extractCommandWords = extractCommandWords;
exports.headLetters = headLetters;
exports.extractAxisWords = extractAxisWords;
exports.macroArgRegex = macroArgRegex;
/** 軸として指令され得る全体集合（No.001判断済み）。使える軸は settings.axisRules が決める */
exports.STANDARD_AXES = ['X', 'Y', 'Z', 'A', 'B', 'C', 'I', 'J', 'K', 'U', 'V', 'W', 'R'];
function isStandardAxis(letter) {
    return exports.STANDARD_AXES.includes(letter.toUpperCase());
}
/** 数値部の字形（符号可・空可）。マクロ引数の値とテンプレート '__' で共通 */
exports.NUMBER_VALUE_SOURCE = '-?\\d*\\.?\\d*';
/** コマンドワードの切り出し（英字列＋数字・小数点、または #番号） */
function extractCommandWords(text) {
    return text.match(/[A-Z]+[0-9.]*|#[0-9]+/gi) || [];
}
/** コマンドの頭の英字部分（G01 → G、GOTO → GOTO）。無ければ空文字 */
function headLetters(cmd) {
    return cmd.match(/^[A-Z]+/)?.[0] ?? '';
}
/**
 * 軸ワードの切り出し。対象軸文字（大文字1字の集合）だけを検索する。
 * 対象が空なら何も返さない。
 */
function extractAxisWords(text, targetAxes) {
    const letters = [...targetAxes].filter(l => /^[A-Z]$/.test(l));
    if (letters.length === 0) {
        return [];
    }
    const re = new RegExp(`(?<![A-Z])[${letters.join('')}]-?\\d+(?:\\.\\d*)?`, 'gi');
    return text.match(re) || [];
}
/** マクロ引数抽出用（引数名＋数値）。global 正規表現なので毎回新規に作る */
function macroArgRegex() {
    return new RegExp(`([A-Z]+[^0-9.\\s-]*|#[0-9]+[^0-9.\\s-]*)\\s*(${exports.NUMBER_VALUE_SOURCE})`, 'gi');
}
//# sourceMappingURL=wordShape.js.map