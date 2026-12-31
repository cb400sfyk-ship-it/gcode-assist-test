// spacingTemplate.ts
// 辞書の format 記述と macroArgs 宣言を読むための純粋関数群。
// カンマが項目の区切り、スペースは文字そのもの（書かれたスペース）
// として解釈する。VS Code API に依存しないので、単体テストが可能。
// 間隔の測定はしない（スペースの問いは、スペース込みの形との
// 比べ直しで答える。commandFormatValidator のスペース照合）。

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

export interface NameRangeDesignation {
    prefix: string;   // 英字の前置部（文字範囲では空。前置部の大小は開始側の書かれ方で保持）
    min: number;      // 数値範囲では数値、文字範囲では文字コード
    max: number;
    width: number;    // 数値部の桁数（開始側の書かれ方。展開時の 0 詰めに使う）
    letters: boolean; // 単一英字同士の範囲か
}

/**
 * 名前の並び（conflicts の相手、macroArgs の名前、format の項目、
 * allowedValues のキー）における範囲指定の共有の読み。
 * 範囲になるのは次の2形だけ:
 *   - 前置部＋数値 ~ 前置部＋数値（前置部は同じ英字列。大小は
 *     問わずに同じと見る）: 例 "M00~M99"、"X1~X30"
 *   - 単一英字 ~ 単一英字: 例 "A~Z"
 * それ以外（~ が無い・複数ある・片端が空・前置部が違う・数値の
 * 大小が逆・数字だけの両端 等）は範囲ではなく undefined を返し、
 * 呼び出し側は従来どおり名前そのものとして読む。新しいエラーは
 * 作らない。
 */
export function parseNameRange(entry: string): NameRangeDesignation | undefined {
    const parts = entry.split('~');
    if (parts.length !== 2) { return undefined; }
    const lo = parts[0].trim();
    const hi = parts[1].trim();
    if (!lo || !hi) { return undefined; }
    const numRe = /^([A-Za-z]+)(\d+)$/;
    const lm = numRe.exec(lo);
    const hm = numRe.exec(hi);
    if (lm && hm) {
        if (lm[1].toUpperCase() !== hm[1].toUpperCase()) { return undefined; }
        const min = parseInt(lm[2], 10);
        const max = parseInt(hm[2], 10);
        if (min > max) { return undefined; }
        return { prefix: lm[1], min, max, width: lm[2].length, letters: false };
    }
    if (/^[A-Za-z]$/.test(lo) && /^[A-Za-z]$/.test(hi)) {
        const min = lo.charCodeAt(0);
        const max = hi.charCodeAt(0);
        if (min > max) { return undefined; }
        return { prefix: '', min, max, width: 0, letters: true };
    }
    return undefined;
}

/** 範囲が指す名前を全て書き出す（数値部は開始側の桁数で 0 詰めする） */
export function expandNameRange(range: NameRangeDesignation): string[] {
    const out: string[] = [];
    if (range.letters) {
        for (let c = range.min; c <= range.max; c++) { out.push(String.fromCharCode(c)); }
        return out;
    }
    for (let n = range.min; n <= range.max; n++) {
        out.push(range.prefix + String(n).padStart(range.width, '0'));
    }
    return out;
}

/**
 * 候補の名前が範囲に入るか。候補を前置部＋数値（または単一英字）
 * に分解して比べるので、桁数（M2 と M02）は問わない。前置部の
 * 大小の扱いは呼び出し側の畳み方に従う（範囲・候補とも同じ畳みを
 * 通した文字列同士で比べる前提）。
 */
export function nameInRange(range: NameRangeDesignation, name: string): boolean {
    if (range.letters) {
        return /^[A-Za-z]$/.test(name)
            && name.charCodeAt(0) >= range.min && name.charCodeAt(0) <= range.max;
    }
    const m = /^([A-Za-z]+)(\d+)$/.exec(name);
    if (!m || m[1] !== range.prefix) { return false; }
    const n = parseInt(m[2], 10);
    return n >= range.min && n <= range.max;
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
