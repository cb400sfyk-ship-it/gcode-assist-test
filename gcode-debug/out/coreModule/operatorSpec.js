"use strict";
// operatorSpec.ts
// 演算子色分けの宣言駆動ヘルパー（純粋関数のみ・vscode 非依存）
//
// 演算子の集合は制御盤ごとに違う（FANUC/OSP/Brother/Haas は + - * / と
// 単語演算子、Siemens は < <= <> == > >= << : 等の記号比較、
// HEIDENHAIN は ^ %、LinuxCNC は **、FAGOR は世代で別物）ため、
// 本体コードに決め打ちせず、辞書の既存宣言
// macro_rules.json の expressions.operators を読む。
//   notation: "symbol" の symbol だけが色分け対象。
//   notation: "word"（EQ/NE/AND/OR/MOD 等）は対象にしない。単語演算子は
//     多くの辞書で funcs.json にも登録されており function 色で拾われる上、
//     空白なし連結（IF[#1EQ2]）と変数名・アドレス列との境界が字形だけでは
//     決まらないため、operator 色で重ねると誤爆する。
// 代入記号は expressions.assignment の宣言で拾う:
//   operator（Siemens "="）/ compoundOperators（FAGOR 8060 "+=" 等）は
//     宣言された文字列そのもの。
//   statementForm 宣言がある辞書では代入文の "=" も対象にする
//     （従来 + - = を色分けしていた挙動の維持。宣言が無い辞書では出さない）。
// FAGOR のように expressions が世代別（gen8055/gen8060）に分かれている
// 辞書は、settings.fagorGeneration が世代キーを指していればその世代だけ、
// 指していなければ両世代の宣言の和集合を読む（色分けのみで、実行意味論の
// 世代判定はマクロエンジン側の担当）。
// 宣言が無い辞書では演算子色分けを一切しない（決め打ちに戻さない）。
Object.defineProperty(exports, "__esModule", { value: true });
exports.parseOperatorSymbols = parseOperatorSymbols;
exports.buildOperatorRegex = buildOperatorRegex;
/** macro_rules の演算子宣言から色分け対象の記号集合を読む。宣言なしは空配列 */
function parseOperatorSymbols(macroRules, settings) {
    const expressions = macroRules?.expressions;
    if (!expressions || typeof expressions !== 'object') {
        return [];
    }
    // 世代別に分かれている場合は対象の expressions 節を決める
    let sections = [expressions];
    if (!Array.isArray(expressions.operators) && !expressions.assignment) {
        const genKeys = Object.keys(expressions).filter(k => expressions[k] && typeof expressions[k] === 'object'
            && (Array.isArray(expressions[k].operators) || expressions[k].assignment));
        if (genKeys.length > 0) {
            const selected = settings?.fagorGeneration;
            sections = genKeys.includes(selected)
                ? [expressions[selected]]
                : genKeys.map(k => expressions[k]);
        }
    }
    const symbols = new Set();
    const add = (value) => {
        if (typeof value !== 'string') {
            return;
        }
        const symbol = value.trim();
        if (symbol.length === 0 || /\s/.test(symbol)) {
            return;
        }
        symbols.add(symbol);
    };
    for (const section of sections) {
        if (Array.isArray(section.operators)) {
            for (const op of section.operators) {
                if (op && op.notation === 'symbol') {
                    add(op.symbol);
                }
            }
        }
        const assignment = section.assignment;
        if (assignment && typeof assignment === 'object') {
            add(assignment.operator);
            if (Array.isArray(assignment.compoundOperators)) {
                for (const symbol of assignment.compoundOperators) {
                    add(symbol);
                }
            }
            if (assignment.statementForm === true) {
                add('=');
            }
        }
    }
    // 長い記号を優先する（<= を < と = に割らない、** を * 二つにしない）
    return [...symbols].sort((a, b) => b.length - a.length || a.localeCompare(b));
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