// spacingTemplate.ts
// 辞書の format 記述を「スペース込みのテンプレート」として扱うための純粋関数群。
// カンマが項目の区切り、スペースは文字そのもの（期待するスペース）として解釈する。
// VS Code API に依存しないので、単体テストが可能。

import { NUMBER_VALUE_SOURCE } from './wordShape';

/** カンマ区切りのリスト文字列を項目配列にする（各項目の前後スペースは除去、項目内のスペースは保持） */
export function splitCommaList(str?: string): string[] {
    if (!str) { return []; }
    return str.split(',').map(s => s.trim()).filter(s => s.length > 0);
}

export interface TemplateFragment {
    items: string[]; // カンマで区切られた項目（前後のスペースは除去済み）
    gaps: string[];  // gaps[i] = items[i] の直前にあるスペース列。gaps[items.length] = 末尾のスペース列
}

/** テンプレート文字列を項目とスペース列に分解する */
export function parseTemplateFragment(str: string): TemplateFragment {
    const items: string[] = [];
    const gaps: string[] = [];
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
        } else {
            buf += trail;
        }
    }
    gaps.push(buf);
    return { items, gaps };
}

export interface SpacingIssue {
    start: number;      // region 内のギャップ開始位置
    end: number;        // region 内のギャップ終了位置
    expected: string;   // 期待するスペース列
    actual: string;     // 実際のギャップ文字列
    prevItem?: string;  // ギャップの前にある項目（あれば）
    nextItem?: string;  // ギャップの後ろにある項目（あれば）
}

function escapeRegex(str: string): string {
    return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** 項目を正規表現で探すためのパターン（'__' は数値のプレースホルダとして扱う） */
function itemPattern(item: string): RegExp {
    const parts = item.split('__').map(escapeRegex);
    return new RegExp(parts.join(NUMBER_VALUE_SOURCE), 'i');
}

function findItem(region: string, item: string, from: number): { start: number; end: number } | null {
    const m = itemPattern(item).exec(region.substring(from));
    if (!m || m[0].length === 0) { return null; }
    return { start: from + m.index, end: from + m.index + m[0].length };
}

const isAllSpaces = (s: string): boolean => /^ *$/.test(s);

/**
 * 後方フラグメント用：各項目の「直前のギャップ」を照合する。
 * 項目が見つからない場合は対象外（内容の誤りは通常の精査が報告する）。
 * 間に別のトークンが挟まっている場合は隣接していないので照合しない。
 */
export function checkPrecedingGaps(region: string, frag: TemplateFragment): SpacingIssue[] {
    const issues: SpacingIssue[] = [];
    let cursor = 0;
    frag.items.forEach((item, i) => {
        const found = findItem(region, item, cursor);
        if (!found) { return; }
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
export function checkFollowingGaps(region: string, frag: TemplateFragment): SpacingIssue[] {
    const issues: SpacingIssue[] = [];
    const found: ({ start: number; end: number } | null)[] = [];
    let cursor = 0;
    frag.items.forEach((item) => {
        const f = findItem(region, item, cursor);
        found.push(f);
        if (f) { cursor = f.end; }
    });
    frag.items.forEach((item, i) => {
        const f = found[i];
        if (!f) { return; }
        let nextStart = region.length;
        let nextItem: string | undefined;
        for (let j = i + 1; j < found.length; j++) {
            if (found[j]) { nextStart = found[j]!.start; nextItem = frag.items[j]; break; }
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
