// varsDictionary.ts
// vars.json の読み込み側。旧形式 (平らな { "#1000": {title, desc}, ... }) と
// 二層形式 ({ entries: {...}, patterns: [...] }) の両方を受け、
// pattern 帯のエントリは参照されたキー分だけ遅延生成する
// (FANUC vars 40,210件のような帯を全展開しないため)。
//
// 二層形式の意味論:
// - pattern のキーは "#"+n (range[0] <= n <= range[1])。entries 優先、
//   無ければ pattern から生成。キー集合 = 帯範囲 ∪ entries。
// - title/desc 中の {名前} は vars の計算値で置換する。i = n - range[0]。
//   spec {period?, phase?, divMul?, modMul?, mul?, add?, pad?}:
//   period 有り: divMul*floor((i+phase)/period) + modMul*((i+phase)%period) + add
//     (divMul/modMul/phase/add の既定は 0。剰余は非負剰余)
//   period 無し: mul*i + add (mul 既定 1、add 既定 0)
//   pad 有り: ゼロ埋め幅。
// - {axisName} は vars.axis の値 a に対し、axisLetters[a-1] があれば
//   「第a軸・X軸」、無ければ「第a軸」。axisLetters は settings.json の
//   axisOrder（実軸名を第1軸から並べた宣言。呼び出し側が渡す）。
//   axisRules はアドレスの小数点規則であり、軸順には使わない。
// - entries の値に vars があればテンプレートエントリ: i=0 で同じ置換を行う。
//   生成結果からは vars を除く。他のフィールド (format 等) はそのまま残す。
// - 不正な二層形式 (range 不正・vars 不正・未知プレースホルダ等) は
//   コンストラクタで例外を投げる。黙って空にしない (呼び出し側で表面化する)。
// - pattern 同士が重なる場合は配列で先に現れた pattern が勝つ。

export interface VarsVarSpec {
    period?: number;
    phase?: number;
    divMul?: number;
    modMul?: number;
    mul?: number;
    add?: number;
    pad?: number;
}

export interface VarsPattern {
    range: [number, number];
    title: string;
    desc: string;
    vars?: Record<string, VarsVarSpec>;
}

function isPlainObject(value: any): boolean {
    return value !== null && typeof value === 'object' && !Array.isArray(value);
}

// entries が plain object かつ patterns が配列のときだけ二層形式とみなす。
export function isTwoLayerVars(raw: any): boolean {
    return isPlainObject(raw) && isPlainObject(raw.entries) && Array.isArray(raw.patterns);
}

const NUMERIC_KEY_RE = /^#(\d+)$/;
const VAR_NAME_RE = /^[A-Za-z_][A-Za-z0-9_]*$/;
const PLACEHOLDER_RE = /\{([^{}]*)\}/g;
const VAR_SPEC_FIELDS = ['period', 'phase', 'divMul', 'modMul', 'mul', 'add', 'pad'];

// "#1000" 形式のキーの数値。先行ゼロ付き ("#01000") も数値キーとして扱う
// (pattern のキー "#1000" とは別キー)。数値キーでなければ null。
function numericKeyValue(key: string): number | null {
    const m = NUMERIC_KEY_RE.exec(key);
    if (!m) { return null; }
    const n = Number(m[1]);
    return Number.isSafeInteger(n) ? n : null;
}

// pattern のキーとして一致しうる正準形 ("#"+n、先行ゼロ無し) の数値。
function canonicalNumericKeyValue(key: string): number | null {
    const n = numericKeyValue(key);
    return n !== null && key === '#' + n ? n : null;
}

function invalid(where: string, reason: string): Error {
    return new Error(`vars二層形式が不正です (${where}): ${reason}`);
}

/**
 * settings.json の axisOrder を読む。宣言なしは軸文字なし（axisRules の
 * キー順へは戻さない）。宣言がある場合は、空白を含まない空でない文字列の、
 * 重複のない空でない配列でなければならない。
 */
export function parseAxisOrder(settings: any): string[] {
    const axisOrder = settings?.axisOrder;
    if (!settings || !Object.prototype.hasOwnProperty.call(settings, 'axisOrder')) { return []; }
    if (!Array.isArray(axisOrder) || axisOrder.length === 0
        || axisOrder.some(a => typeof a !== 'string' || a === '' || /\s/.test(a))
        || new Set(axisOrder).size !== axisOrder.length) {
        throw new Error('axisOrder は空白を含まない空でない軸名を重複なく並べた、空でない配列でなければなりません');
    }
    return [...axisOrder];
}

// vars 宣言を検証し、外部からの変更に影響されないようコピーを返す。
function validateVars(vars: any, where: string): Record<string, VarsVarSpec> {
    if (!isPlainObject(vars)) {
        throw invalid(where, 'vars がオブジェクトではありません');
    }
    const result: Record<string, VarsVarSpec> = {};
    for (const name of Object.keys(vars)) {
        const specWhere = `${where}.vars.${name}`;
        if (!VAR_NAME_RE.test(name)) {
            throw invalid(specWhere, '変数名が不正です');
        }
        if (name === 'axisName') {
            throw invalid(specWhere, 'axisName は vars.axis から導出される予約プレースホルダです');
        }
        const spec = vars[name];
        if (!isPlainObject(spec)) {
            throw invalid(specWhere, 'spec がオブジェクトではありません');
        }
        for (const field of Object.keys(spec)) {
            if (!VAR_SPEC_FIELDS.includes(field)) {
                throw invalid(specWhere, `未知のフィールド ${field}`);
            }
            const value = spec[field];
            if (typeof value !== 'number' || !Number.isFinite(value)) {
                throw invalid(specWhere, `${field} が有限の数値ではありません`);
            }
        }
        const copy: VarsVarSpec = { ...spec };
        if (copy.period !== undefined) {
            if (!Number.isInteger(copy.period) || copy.period <= 0) {
                throw invalid(specWhere, 'period は正の整数でなければなりません');
            }
            if (copy.mul !== undefined) {
                throw invalid(specWhere, 'period 有りのとき mul は使えません');
            }
        } else {
            for (const field of ['phase', 'divMul', 'modMul'] as const) {
                if (copy[field] !== undefined) {
                    throw invalid(specWhere, `period 無しのとき ${field} は使えません`);
                }
            }
        }
        if (copy.phase !== undefined && !Number.isInteger(copy.phase)) {
            throw invalid(specWhere, 'phase は整数でなければなりません');
        }
        if (copy.pad !== undefined) {
            if (!Number.isInteger(copy.pad) || copy.pad < 0) {
                throw invalid(specWhere, 'pad は非負の整数でなければなりません');
            }
            // ゼロ埋めは整数値に対してのみ定義する。係数が整数でなければ
            // 帯の途中で非整数になりうるので、ここで弾く。
            const coefficients = copy.period !== undefined
                ? [copy.divMul ?? 0, copy.modMul ?? 0, copy.add ?? 0]
                : [copy.mul ?? 1, copy.add ?? 0];
            if (coefficients.some(c => !Number.isInteger(c))) {
                throw invalid(specWhere, 'pad 有りのとき係数は整数でなければなりません');
            }
        }
        result[name] = copy;
    }
    return result;
}

// title/desc 中のプレースホルダが全て vars (または axisName) で
// 解決できることを検証する。閉じていない波括弧も不正とする。
function validatePlaceholders(text: string, vars: Record<string, VarsVarSpec>, where: string): void {
    const rest = text.replace(PLACEHOLDER_RE, (_whole, name: string) => {
        if (name === 'axisName') {
            if (!vars.axis) {
                throw invalid(where, '{axisName} には vars.axis が必要です');
            }
        } else if (!Object.prototype.hasOwnProperty.call(vars, name)) {
            throw invalid(where, `未知のプレースホルダ {${name}}`);
        }
        return '';
    });
    if (rest.includes('{') || rest.includes('}')) {
        throw invalid(where, '波括弧がプレースホルダの形になっていません');
    }
}

function computeVarValue(spec: VarsVarSpec, i: number): number {
    if (spec.period !== undefined) {
        const t = i + (spec.phase ?? 0);
        const q = Math.floor(t / spec.period);
        const r = t - q * spec.period; // 非負剰余 (phase が負でも桁分解として一貫させる)
        return (spec.divMul ?? 0) * q + (spec.modMul ?? 0) * r + (spec.add ?? 0);
    }
    return (spec.mul ?? 1) * i + (spec.add ?? 0);
}

function formatVarValue(spec: VarsVarSpec, i: number): string {
    const value = computeVarValue(spec, i);
    if (spec.pad === undefined) { return String(value); }
    // pad 検証済みのため value は整数。符号は埋め幅の外に置く。
    const digits = String(Math.abs(value)).padStart(spec.pad, '0');
    return value < 0 ? '-' + digits : digits;
}

interface NormalizedPattern {
    range: [number, number];
    title: string;
    desc: string;
    vars: Record<string, VarsVarSpec>;
}

export class VarsDictionary {
    readonly twoLayer: boolean;
    private readonly entries: Record<string, any>;
    private readonly patterns: NormalizedPattern[];
    // テンプレートエントリ (vars 付き entries) の検証済み vars。キーは entries のキー。
    private readonly templateVars: Map<string, Record<string, VarsVarSpec>>;
    private readonly axisLetters: string[];
    private keysCache: string[] | null = null;

    constructor(raw: any, axisLetters?: string[]) {
        if (axisLetters !== undefined
            && (!Array.isArray(axisLetters)
                || axisLetters.some(a => typeof a !== 'string' || a === '' || /\s/.test(a))
                || new Set(axisLetters).size !== axisLetters.length)) {
            throw invalid('axisLetters', '空白を含まない空でない軸名を重複なく並べた配列でなければなりません');
        }
        this.axisLetters = axisLetters ? [...axisLetters] : [];
        if (!isPlainObject(raw)) {
            throw invalid('トップレベル', 'オブジェクトではありません');
        }
        this.templateVars = new Map();

        if (!isTwoLayerVars(raw)) {
            // entries / patterns の片方だけ、または型違いは、二層形式の
            // 書き損じとして表面化する (平らな辞書のコード名とはみなさない)。
            if ('entries' in raw || 'patterns' in raw) {
                throw invalid('トップレベル', 'entries (オブジェクト) と patterns (配列) の両方が必要です');
            }
            this.twoLayer = false;
            this.entries = raw;
            this.patterns = [];
            return;
        }

        this.twoLayer = true;
        this.entries = raw.entries;
        for (const key of Object.keys(this.entries)) {
            const entry = this.entries[key];
            const where = `entries[${JSON.stringify(key)}]`;
            if (!isPlainObject(entry)) {
                throw invalid(where, 'エントリがオブジェクトではありません');
            }
            for (const field of ['title', 'desc'] as const) {
                if (entry[field] !== undefined && typeof entry[field] !== 'string') {
                    throw invalid(where, `${field} が文字列ではありません`);
                }
            }
            if (entry.vars !== undefined) {
                const vars = validateVars(entry.vars, where);
                if (typeof entry.title === 'string') { validatePlaceholders(entry.title, vars, `${where}.title`); }
                if (typeof entry.desc === 'string') { validatePlaceholders(entry.desc, vars, `${where}.desc`); }
                this.templateVars.set(key, vars);
            }
        }

        this.patterns = raw.patterns.map((pattern: any, index: number): NormalizedPattern => {
            const where = `patterns[${index}]`;
            if (!isPlainObject(pattern)) {
                throw invalid(where, 'pattern がオブジェクトではありません');
            }
            const range = pattern.range;
            if (!Array.isArray(range) || range.length !== 2
                || !Number.isInteger(range[0]) || !Number.isInteger(range[1])
                || range[0] < 0 || range[0] > range[1]) {
                throw invalid(where, 'range は [start, end] (0 <= start <= end の整数) でなければなりません');
            }
            if (typeof pattern.title !== 'string' || typeof pattern.desc !== 'string') {
                throw invalid(where, 'title と desc は文字列でなければなりません');
            }
            const vars = pattern.vars !== undefined ? validateVars(pattern.vars, where) : {};
            validatePlaceholders(pattern.title, vars, `${where}.title`);
            validatePlaceholders(pattern.desc, vars, `${where}.desc`);
            return { range: [range[0], range[1]], title: pattern.title, desc: pattern.desc, vars };
        });
    }

    // 数値キー昇順、その後非数値 entries を元の順。重複なし。
    // 数値が同値の別キー ("#1000" と "#01000") は正準形を先にする。
    keys(): string[] {
        if (this.keysCache) { return [...this.keysCache]; }
        const numeric: { n: number, key: string, canonical: boolean, seq: number }[] = [];
        const nonNumeric: string[] = [];
        const seen = new Set<string>();
        let seq = 0;
        for (const key of Object.keys(this.entries)) {
            if (seen.has(key)) { continue; }
            seen.add(key);
            const n = numericKeyValue(key);
            if (n === null) {
                nonNumeric.push(key);
            } else {
                numeric.push({ n, key, canonical: key === '#' + n, seq: seq++ });
            }
        }
        for (const pattern of this.patterns) {
            for (let n = pattern.range[0]; n <= pattern.range[1]; n++) {
                const key = '#' + n;
                if (seen.has(key)) { continue; }
                seen.add(key);
                numeric.push({ n, key, canonical: true, seq: seq++ });
            }
        }
        numeric.sort((a, b) =>
            a.n - b.n
            || Number(b.canonical) - Number(a.canonical)
            || a.seq - b.seq);
        this.keysCache = [...numeric.map(e => e.key), ...nonNumeric];
        return [...this.keysCache];
    }

    has(key: string): boolean {
        return Object.prototype.hasOwnProperty.call(this.entries, key)
            || this.patternFor(key) !== undefined;
    }

    // entries 優先、無ければ pattern 生成。テンプレートエントリは生成して返す。
    // 平らな個別エントリは元のオブジェクトをそのまま返す (従来挙動)。
    get(key: string): any | undefined {
        if (Object.prototype.hasOwnProperty.call(this.entries, key)) {
            const template = this.templateVars.get(key);
            return template ? this.generateTemplate(key, template) : this.entries[key];
        }
        const found = this.patternFor(key);
        return found ? this.generatePattern(found.pattern, found.n) : undefined;
    }

    // pattern 生成、またはテンプレートエントリ生成。
    // 平らな個別エントリしか無い場合・キーが無い場合は undefined
    // (保存側が「生成で再現できるか」を判定するための入口)。
    getGenerated(key: string): any | undefined {
        const template = this.templateVars.get(key);
        if (template) { return this.generateTemplate(key, template); }
        const found = this.patternFor(key);
        return found ? this.generatePattern(found.pattern, found.n) : undefined;
    }

    expandAll(): Record<string, any> {
        const result: Record<string, any> = {};
        for (const key of this.keys()) {
            result[key] = this.get(key);
        }
        return result;
    }

    private patternFor(key: string): { pattern: NormalizedPattern, n: number } | undefined {
        const n = canonicalNumericKeyValue(key);
        if (n === null) { return undefined; }
        for (const pattern of this.patterns) {
            if (n >= pattern.range[0] && n <= pattern.range[1]) {
                return { pattern, n };
            }
        }
        return undefined;
    }

    private generatePattern(pattern: NormalizedPattern, n: number): any {
        const i = n - pattern.range[0];
        return {
            title: this.substitute(pattern.title, pattern.vars, i),
            desc: this.substitute(pattern.desc, pattern.vars, i)
        };
    }

    private generateTemplate(key: string, vars: Record<string, VarsVarSpec>): any {
        const entry = this.entries[key];
        const result: any = { ...entry };
        delete result.vars;
        if (typeof entry.title === 'string') { result.title = this.substitute(entry.title, vars, 0); }
        if (typeof entry.desc === 'string') { result.desc = this.substitute(entry.desc, vars, 0); }
        return result;
    }

    private substitute(text: string, vars: Record<string, VarsVarSpec>, i: number): string {
        return text.replace(PLACEHOLDER_RE, (_whole, name: string) => {
            if (name === 'axisName') {
                // vars.axis の存在は検証済み。
                const a = computeVarValue(vars.axis, i);
                const letter = Number.isInteger(a) && a >= 1 ? this.axisLetters[a - 1] : undefined;
                return letter !== undefined ? `第${a}軸・${letter}軸` : `第${a}軸`;
            }
            return formatVarValue(vars[name], i);
        });
    }
}
