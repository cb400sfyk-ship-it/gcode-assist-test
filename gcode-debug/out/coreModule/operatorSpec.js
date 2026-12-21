"use strict";
// operatorSpec.ts
// 演算記号の宣言駆動ヘルパー（純粋関数のみ・vscode 非依存）
//
// 演算記号の集合は制御盤ごとに違うため、本体コードに決め打ちせず、
// settings.json の operators 一覧（ユニットごとの指定）から読む。
// 色付けと未知の判定が同じ一覧を共有する。一覧に無い記号は
// 演算記号として扱わない（辞書のキーの形からは決めない）。
// "=" を演算記号に入れるかどうかも、一覧への記入による指定である。
Object.defineProperty(exports, "__esModule", { value: true });
exports.operatorSymbolErrors = operatorSymbolErrors;
exports.readOperatorSymbols = readOperatorSymbols;
exports.buildOperatorRegex = buildOperatorRegex;
/**
 * settings.json の operators 一覧から、演算記号の集合を読む。
 * 一覧はユニット（制御盤）ごとの指定で、書かれた文字列がそのまま
 * 演算記号になる。指定が無ければ空配列（演算記号は指定なし）。
 */
/**
 * operators 宣言のうち、読み手が黙って除いている要素を列挙する。
 * 読み込み時に構成エラーとして知らせるために使う。
 */
function operatorSymbolErrors(settings) {
    const list = settings?.operators;
    if (list === undefined) {
        return [];
    }
    if (!Array.isArray(list)) {
        return ['operators が配列ではないため読まない'];
    }
    const errors = [];
    for (const item of list) {
        if (typeof item !== 'string') {
            errors.push(`operators の要素 ${JSON.stringify(item)} は文字列ではないため除いて読む`);
        }
        else if (item.trim().length === 0) {
            errors.push('operators に空の要素があるため除いて読む');
        }
        else if (/\s/.test(item.trim())) {
            errors.push(`operators の要素 ${JSON.stringify(item)} は空白を含むため除いて読む`);
        }
    }
    return errors;
}
function readOperatorSymbols(settings) {
    const list = settings?.operators;
    if (!Array.isArray(list)) {
        return [];
    }
    const symbols = new Set();
    for (const item of list) {
        if (typeof item !== 'string') {
            continue;
        }
        const symbol = item.trim();
        if (symbol.length === 0 || /\s/.test(symbol)) {
            continue;
        }
        symbols.add(symbol);
    }
    return [...symbols];
}
function escapeRegex(str) {
    return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}
/** ハイライト用の演算子照合正規表現。対象記号が無ければ null */
function buildOperatorRegex(symbols) {
    const valid = (symbols || []).filter(s => typeof s === 'string' && s.length > 0 && !/\s/.test(s));
    if (valid.length === 0) {
        return null;
    }
    const sorted = [...new Set(valid)].sort((a, b) => b.length - a.length || a.localeCompare(b));
    const parts = sorted.map(symbol => {
        const esc = escapeRegex(symbol);
        // 英数字を含む記号は単語の一部を拾わないよう境界を付ける
        return /[A-Za-z0-9_]/.test(symbol)
            ? `(?<![A-Za-z0-9_])${esc}(?![A-Za-z0-9_])`
            : esc;
    });
    return new RegExp(`(${parts.join('|')})`, 'g');
}
//# sourceMappingURL=operatorSpec.js.map