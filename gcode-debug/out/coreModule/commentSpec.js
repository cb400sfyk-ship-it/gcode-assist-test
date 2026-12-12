"use strict";
// commentSpec.ts
// コメント形式の宣言駆動ヘルパー（純粋関数のみ・vscode 非依存）
//
// コメント形式は制御盤ごとに違う（FANUC/OSP/Brother/Haas は () ブロック、
// Siemens は ; 行コメント、FAGOR 8055 は () が指示そのもの等）ため、
// 本体コードに決め打ちせず、辞書の既存宣言
// macro_rules.json の expressions.brackets.comment を読む。
//   ["(", ")"] … ブロックコメント（開始〜終了）
//   [";", ""]  … 行コメント（終了が空文字 = 行末まで）
// 宣言が無い辞書ではコメント除去を一切しない（決め打ちに戻さない）。
// FANUC の ; はコメントではなく EOB 表示記号であり、OSP では使えないため、
// 宣言に無い記号以降を捨てる処理は誤りになる。
Object.defineProperty(exports, "__esModule", { value: true });
exports.parseCommentSpec = parseCommentSpec;
exports.findCommentRanges = findCommentRanges;
exports.stripComments = stripComments;
exports.maskComments = maskComments;
exports.extractCommentContent = extractCommentContent;
exports.buildCommentRegex = buildCommentRegex;
/** macro_rules の expressions.brackets.comment 宣言を読む。無ければ null */
function parseCommentSpec(macroRules) {
    const decl = macroRules?.expressions?.brackets?.comment;
    if (!Array.isArray(decl) || decl.length < 2) {
        return null;
    }
    const [start, end] = decl;
    if (typeof start !== 'string' || start.length === 0) {
        return null;
    }
    if (typeof end !== 'string') {
        return null;
    }
    return { start, end };
}
/** 行テキスト中のコメント範囲を列挙する。宣言なしは空配列 */
function findCommentRanges(text, spec) {
    if (!spec) {
        return [];
    }
    const ranges = [];
    let pos = 0;
    while (pos < text.length) {
        const startIdx = text.indexOf(spec.start, pos);
        if (startIdx === -1) {
            break;
        }
        if (spec.end === '') {
            ranges.push({ start: startIdx, end: text.length });
            break;
        }
        const endIdx = text.indexOf(spec.end, startIdx + spec.start.length);
        if (endIdx === -1) {
            break;
        } // 閉じていないコメントは範囲にしない（従来の正規表現と同じ）
        ranges.push({ start: startIdx, end: endIdx + spec.end.length });
        pos = endIdx + spec.end.length;
    }
    return ranges;
}
/** コメント部分を除去したテキストを返す。宣言なしはそのまま返す */
function stripComments(text, spec) {
    if (!spec) {
        return text;
    }
    const ranges = findCommentRanges(text, spec);
    if (ranges.length === 0) {
        return text;
    }
    let out = '';
    let pos = 0;
    for (const r of ranges) {
        out += text.substring(pos, r.start);
        pos = r.end;
    }
    out += text.substring(pos);
    return out;
}
/**
 * コメント部分を空白でマスクする（文字数を維持し、波線位置をずらさない）。
 * ブロックコメントは開始・終了記号を残して内側だけ空白化する（従来動作）。
 * 行コメントは開始記号から行末まで空白化する。宣言なしはそのまま返す。
 */
function maskComments(text, spec) {
    if (!spec) {
        return text;
    }
    const ranges = findCommentRanges(text, spec);
    if (ranges.length === 0) {
        return text;
    }
    const chars = text.split('');
    for (const r of ranges) {
        const innerStart = spec.end === '' ? r.start : r.start + spec.start.length;
        const innerEnd = spec.end === '' ? r.end : r.end - spec.end.length;
        for (let i = innerStart; i < innerEnd; i++) {
            chars[i] = ' ';
        }
    }
    return chars.join('');
}
/**
 * 行テキスト中の最初のコメントの中身を返す。宣言なし・コメントなしは null。
 * ブロックコメントは開始〜終了記号の内側、行コメントは開始記号以降行末まで。
 * 空のブロックコメント () は中身が無いので次のコメントを探す
 * （従来の /\(([^)]+)\)/ と同じ挙動）。
 */
function extractCommentContent(text, spec) {
    if (!spec) {
        return null;
    }
    for (const r of findCommentRanges(text, spec)) {
        const innerStart = r.start + spec.start.length;
        const innerEnd = spec.end === '' ? r.end : r.end - spec.end.length;
        const inner = text.substring(innerStart, innerEnd);
        if (inner.length > 0) {
            return inner;
        }
    }
    return null;
}
function escapeRegex(str) {
    return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}
/** ハイライト用のコメント照合正規表現。宣言なしは null */
function buildCommentRegex(spec) {
    if (!spec) {
        return null;
    }
    if (spec.end === '') {
        return new RegExp(`${escapeRegex(spec.start)}.*`, 'g');
    }
    return new RegExp(`${escapeRegex(spec.start)}[\\s\\S]*?${escapeRegex(spec.end)}`, 'g');
}
//# sourceMappingURL=commentSpec.js.map