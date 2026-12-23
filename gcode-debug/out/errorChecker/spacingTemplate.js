"use strict";
// spacingTemplate.ts
// 辞書の format 記述を「スペース込みのテンプレート」として扱うための純粋関数群。
// カンマが項目の区切り、スペースは文字そのもの（期待するスペース）として解釈する。
// VS Code API に依存しないので、単体テストが可能。
Object.defineProperty(exports, "__esModule", { value: true });
exports.splitCommaList = splitCommaList;
exports.brokenMacroArgsListFields = brokenMacroArgsListFields;
exports.readMacroArgs = readMacroArgs;
exports.parseTemplateFragment = parseTemplateFragment;
exports.locateInOrder = locateInOrder;
exports.checkPrecedingGaps = checkPrecedingGaps;
exports.checkFollowingGaps = checkFollowingGaps;
/** カンマ区切りのリスト文字列を項目配列にする（各項目の前後スペースは除去、項目内のスペースは保持） */
function splitCommaList(str) {
    if (!str) {
        return [];
    }
    return str.split(',').map(s => s.trim()).filter(s => s.length > 0);
}
/**
 * macroArgs のカンマ区切り欄で、宣言があるのに文字列でないものを返す。
 * 対象は required／optional だけ。macroArgs 自体や allowedValues 等の
 * 別の破損はここでは正常・異常とも決めず、従来の読み取りに残す。
 */
function brokenMacroArgsListFields(macroArgs) {
    if (!macroArgs || typeof macroArgs !== 'object') {
        return [];
    }
    const mac = macroArgs;
    return ['required', 'optional'].filter(field => field in mac && mac[field] !== undefined && typeof mac[field] !== 'string');
}
/**
 * macroArgs 宣言の共有の読み。宣言が無い、または欄が壊れている
 * 宣言は使えないものとして undefined を返す。壊れていることの
 * 通知自体は brokenMacroArgsListFields を使う側の仕事。
 */
function readMacroArgs(macroArgs) {
    if (!macroArgs || typeof macroArgs !== 'object') {
        return undefined;
    }
    if (brokenMacroArgsListFields(macroArgs).length > 0) {
        return undefined;
    }
    const mac = macroArgs;
    return {
        required: splitCommaList(mac.required),
        optional: splitCommaList(mac.optional),
        allowedValues: mac.allowedValues || {}
    };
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
const isAllSpaces = (s) => /^ *$/.test(s);
/**
 * 項目ごとの候補範囲（領域座標）から、並び順にカーソルを進めて
 * 各項目の位置を決める。候補は呼び出し側が宣言項目の共有範囲から渡す。
 */
function locateInOrder(candidates) {
    const located = [];
    let cursor = 0;
    for (const list of candidates) {
        const found = list.find(h => h.start >= cursor) ?? null;
        located.push(found);
        if (found) {
            cursor = found.end;
        }
    }
    return located;
}
function checkPrecedingGaps(region, frag, located) {
    const issues = [];
    let cursor = 0;
    frag.items.forEach((item, i) => {
        const found = located[i];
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
function checkFollowingGaps(region, frag, located) {
    const issues = [];
    frag.items.forEach((item, i) => {
        const f = located[i];
        if (!f) {
            return;
        }
        let nextStart = region.length;
        let nextItem;
        for (let j = i + 1; j < located.length; j++) {
            if (located[j]) {
                nextStart = located[j].start;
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