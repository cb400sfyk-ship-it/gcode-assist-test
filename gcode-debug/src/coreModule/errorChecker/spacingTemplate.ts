// spacingTemplate.ts
// 辞書の format 記述を「スペース込みのテンプレート」として扱うための純粋関数群。
// カンマが項目の区切り、スペースは文字そのもの（期待するスペース）として解釈する。
// VS Code API に依存しないので、単体テストが可能。

/** カンマ区切りのリスト文字列を項目配列にする（各項目の前後スペースは除去、項目内のスペースは保持） */
export function splitCommaList(str?: string): string[] {
    if (!str) { return []; }
    return str.split(',').map(s => s.trim()).filter(s => s.length > 0);
}

/**
 * macroArgs のカンマ区切り欄で、宣言があるのに文字列でないものを返す。
 * 対象は required／optional だけ。macroArgs 自体や allowedValues 等の
 * 別の破損はここでは正常・異常とも決めず、従来の読み取りに残す。
 */
export function brokenMacroArgsListFields(
    macroArgs: unknown
): ('required' | 'optional')[] {
    if (!macroArgs || typeof macroArgs !== 'object') { return []; }
    const mac = macroArgs as Record<string, unknown>;
    return (['required', 'optional'] as const).filter(field =>
        field in mac && mac[field] !== undefined && typeof mac[field] !== 'string');
}

export interface MacroArgsDeclaration {
    required: string[];
    optional: string[];
    allowedValues: { [arg: string]: string[] };
}

/**
 * macroArgs 宣言の共有の読み。宣言が無い、または欄が壊れている
 * 宣言は使えないものとして undefined を返す。壊れていることの
 * 通知自体は brokenMacroArgsListFields を使う側の仕事。
 */
export function readMacroArgs(macroArgs: unknown): MacroArgsDeclaration | undefined {
    if (!macroArgs || typeof macroArgs !== 'object') { return undefined; }
    if (brokenMacroArgsListFields(macroArgs).length > 0) { return undefined; }
    const mac = macroArgs as { required?: string; optional?: string; allowedValues?: { [arg: string]: string[] } };
    return {
        required: splitCommaList(mac.required),
        optional: splitCommaList(mac.optional),
        allowedValues: mac.allowedValues || {}
    };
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

const isAllSpaces = (s: string): boolean => /^ *$/.test(s);

/**
 * 後方フラグメント用：各項目の「直前のギャップ」を照合する。
 * 項目が見つからない場合は対象外（内容の誤りは通常の精査が報告する）。
 * 間に別のトークンが挟まっている場合は隣接していないので照合しない。
 */
export interface LocatedItem { start: number; end: number; }

/**
 * 項目ごとの候補範囲（領域座標）から、並び順にカーソルを進めて
 * 各項目の位置を決める。候補は呼び出し側が宣言項目の共有範囲から渡す。
 */
export function locateInOrder(candidates: LocatedItem[][]): (LocatedItem | null)[] {
    const located: (LocatedItem | null)[] = [];
    let cursor = 0;
    for (const list of candidates) {
        const found = list.find(h => h.start >= cursor) ?? null;
        located.push(found);
        if (found) { cursor = found.end; }
    }
    return located;
}

export function checkPrecedingGaps(region: string, frag: TemplateFragment, located: (LocatedItem | null)[]): SpacingIssue[] {
    const issues: SpacingIssue[] = [];
    let cursor = 0;
    frag.items.forEach((item, i) => {
        const found = located[i];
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

export function checkFollowingGaps(region: string, frag: TemplateFragment, located: (LocatedItem | null)[]): SpacingIssue[] {
    const issues: SpacingIssue[] = [];
    frag.items.forEach((item, i) => {
        const f = located[i];
        if (!f) { return; }
        let nextStart = region.length;
        let nextItem: string | undefined;
        for (let j = i + 1; j < located.length; j++) {
            if (located[j]) { nextStart = located[j]!.start; nextItem = frag.items[j]; break; }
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
