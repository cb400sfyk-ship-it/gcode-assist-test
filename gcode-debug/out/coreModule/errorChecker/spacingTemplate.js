"use strict";
// spacingTemplate.ts
// 辞書の format 記述を「スペース込みのテンプレート」として扱うための純粋関数群。
// カンマが項目の区切り、スペースは文字そのもの（期待するスペース）として解釈する。
// VS Code API に依存しないので、単体テストが可能。
Object.defineProperty(exports, "__esModule", { value: true });
exports.splitCommaList = splitCommaList;
exports.parseTemplateFragment = parseTemplateFragment;
exports.checkPrecedingGaps = checkPrecedingGaps;
exports.checkFollowingGaps = checkFollowingGaps;
const wordShape_1 = require("./wordShape");
/** カンマ区切りのリスト文字列を項目配列にする（各項目の前後スペースは除去、項目内のスペースは保持） */
function splitCommaList(str) {
    if (!str) {
        return [];
    }
    return str.split(',').map(s => s.trim()).filter(s => s.length > 0);
}
/** テンプレート文字列を項目とスペース列に分解する */
function parseTemplateFragment(str) {
    const items = [];
    const gaps = [];
    let buf = '';
    for (const piece of str.split(',')) {
        const lead = piece.match(/^ */)?.[0] ?? '';
        const trail = piece.match(/ *$/)?.[0] ?? '';
        const core = piece.trim();
        buf += lead;
        if (core) {
            items.push(core);
            gaps.push(buf);
            buf = trail;
        }
        else {
            buf += trail;
        }
    }
    gaps.push(buf);
    return { items, gaps };
}
function escapeRegex(str) {
    return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}
/** 項目を正規表現で探すためのパターン（'__' は数値のプレースホルダとして扱う） */
function itemPattern(item) {
    const parts = item.split('__').map(escapeRegex);
    return new RegExp(parts.join(wordShape_1.NUMBER_VALUE_SOURCE), 'i');
}
function findItem(region, item, from) {
    const m = itemPattern(item).exec(region.substring(from));
    if (!m || m[0].length === 0) {
        return null;
    }
    return { start: from + m.index, end: from + m.index + m[0].length };
}
const isAllSpaces = (s) => /^ *$/.test(s);
/**
 * 後方フラグメント用：各項目の「直前のギャップ」を照合する。
 * 項目が見つからない場合は対象外（内容の誤りは通常の精査が報告する）。
 * 間に別のトークンが挟まっている場合は隣接していないので照合しない。
 */
function checkPrecedingGaps(region, frag) {
    const issues = [];
    let cursor = 0;
    frag.items.forEach((item, i) => {
        const found = findItem(region, item, cursor);
        if (!found) {
            return;
        }
        const actual = region.substring(cursor, found.start);
        if (isAllSpaces(actual)) {
            const expected = frag.gaps[i];
            if (actual !== expected) {
                issues.push({
                    start: cursor, end: found.start, expected, actual,
                    prevItem: i > 0 ? frag.items[i - 1] : undefined,
                    nextItem: item
                });
            }
        }
        cursor = found.end;
    });
    return issues;
}
/**
 * 前方フラグメント用：各項目の「直後のギャップ」を照合する。
 * ルールは checkPrecedingGaps と対称。
 */
function checkFollowingGaps(region, frag) {
    const issues = [];
    const found = [];
    let cursor = 0;
    frag.items.forEach((item) => {
        const f = findItem(region, item, cursor);
        found.push(f);
        if (f) {
            cursor = f.end;
        }
    });
    frag.items.forEach((item, i) => {
        const f = found[i];
        if (!f) {
            return;
        }
        let nextStart = region.length;
        let nextItem;
        for (let j = i + 1; j < found.length; j++) {
            if (found[j]) {
                nextStart = found[j].start;
                nextItem = frag.items[j];
                break;
            }
        }
        const actual = region.substring(f.end, nextStart);
        if (isAllSpaces(actual)) {
            const expected = frag.gaps[i + 1];
            if (actual !== expected) {
                issues.push({
                    start: f.end, end: nextStart, expected, actual,
                    prevItem: item,
                    nextItem
                });
            }
        }
    });
    return issues;
}
//# sourceMappingURL=spacingTemplate.js.map