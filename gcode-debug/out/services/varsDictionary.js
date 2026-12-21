"use strict";
// varsDictionary.ts
// vars.json の読み込み側。旧形式 (平らな { "#1000": {title, desc}, ... }) と
// 二層形式 ({ entries: {...}, patterns: [...] }) の両方を受け、
// pattern 帯のエントリは参照されたキー分だけ遅延生成する
// (FANUC vars 40,210件のような帯を全展開しないため)。
//
// 二層形式の意味論:
// - pattern のキーは、range の両端に書かれた形 (固定部 + 数値 + 固定部) で
//   決まる。両端の固定部は一致し、数値はその間を取る。entries 優先、
//   無ければ pattern から生成。キー集合 = 帯範囲 ∪ entries。
// - pattern の構造欄 range / vars 以外の項目欄は、既知・未知を問わず
//   生成項目へそのまま渡す (記入例・書式・保護宣言等を帯全体に付けられる。
//   欄の列挙を持たないので、将来の欄も落ちない)。配列・入れ子は生成の
//   たびに複製し、宣言や他の生成結果と参照を共有しない。
// - 項目欄の文字列 (入れ子・配列の中も) の {名前} は vars の計算値で
//   置換する。i = n - range[0]。未知の置換名・閉じていない波括弧は
//   title/desc と同じく不正。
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
// - 個別 entries の不正 (オブジェクトでない・title/desc の型・雛形の
//   vars/置換) はその項目だけを止め、場所と原因を entryErrors に残す。
//   帯の番号を上書きしていた不正項目は帯生成へ戻さず、そのキーは無い
//   ものとして扱う (正常に見せない。呼び出し側が構成エラーで表面化する)。
//   保存・取込は assertEntriesValid() で全体検証を従来どおり行う。
// - トップレベル・entries/patterns 自体の型崩れ、帯の不正 (range・vars・
//   未知プレースホルダ等) はコンストラクタで例外を投げる。黙って空にしない。
// - pattern 同士が重なる場合は配列で先に現れた pattern が勝つ。
//
// namePatterns (名前形式。namePatterns.ts) は平らな形式でも二層形式でも
// トップレベルの予約キーで、登録名ではない。宣言が不正な場合は vars 本体を
// 空にせず、名前形式だけを空にして namePatternsError に理由を残す
// (呼び出し側が構成エラーとして表面化する)。
Object.defineProperty(exports, "__esModule", { value: true });
exports.VarsDictionary = void 0;
exports.isTwoLayerVars = isTwoLayerVars;
exports.parseAxisOrder = parseAxisOrder;
exports.validateAxisOrder = validateAxisOrder;
exports.validateVarsNamePatterns = validateVarsNamePatterns;
const namePatterns_1 = require("./namePatterns");
const wordShape_1 = require("../coreModule/errorChecker/wordShape");
function isPlainObject(value) {
    return value !== null && typeof value === 'object' && !Array.isArray(value);
}
// entries が plain object かつ patterns が配列のときだけ二層形式とみなす。
function isTwoLayerVars(raw) {
    return isPlainObject(raw) && isPlainObject(raw.entries) && Array.isArray(raw.patterns);
}
const VAR_NAME_RE = /^[A-Za-z_][A-Za-z0-9_]*$/;
const PLACEHOLDER_RE = /\{([^{}]*)\}/g;
const VAR_SPEC_FIELDS = ['period', 'phase', 'divMul', 'modMul', 'mul', 'add', 'pad'];
function invalid(where, reason) {
    return new Error(`vars二層形式が不正です (${where}): ${reason}`);
}
/**
 * settings.json の axisOrder を読む。宣言なしは軸文字なし（axisRules の
 * キー順へは戻さない）。宣言がある場合は、空白を含まない空でない文字列の、
 * 重複のない空でない配列でなければならない。
 */
function parseAxisOrder(settings) {
    const axisOrder = settings?.axisOrder;
    if (!settings || !Object.prototype.hasOwnProperty.call(settings, 'axisOrder')) {
        return [];
    }
    if (!Array.isArray(axisOrder) || axisOrder.length === 0
        || axisOrder.some(a => typeof a !== 'string' || a === '' || /\s/.test(a))
        || new Set(axisOrder).size !== axisOrder.length) {
        throw new Error('axisOrder は空白を含まない空でない軸名を重複なく並べた、空でない配列でなければなりません');
    }
    return [...axisOrder];
}
/**
 * オブジェクトとして読めた settings 1件の axisOrder を、本体表示と
 * 同じ parseAxisOrder で検証する。values はコピー。ファイル不在・
 * 破損の扱いは呼び出し側 (memoryCache) がファイル状態から決める。
 */
function validateAxisOrder(settings) {
    if (!isPlainObject(settings)
        || !Object.prototype.hasOwnProperty.call(settings, 'axisOrder')) {
        return { state: 'absent' };
    }
    try {
        return { state: 'ok', values: parseAxisOrder(settings) };
    }
    catch (e) {
        return { state: 'error', message: String(e?.message ?? e) };
    }
}
/**
 * アドオン契約用。オブジェクトとして読めた vars 1件から、名前形式の
 * 検証結果を作る。容器の判定は VarsDictionary と同じ (entries /
 * patterns の片方だけ・型違いは二層形式の書き損じとして容器不正。
 * 平らな形式でも namePatterns は予約キー) だが、帯の中身と個別項目の
 * 表示検証まではここで繰り返さない。個別キーは不正項目も含め全件を
 * 重なり照合へ渡す。本体表示の VarsDictionary は従来どおり全体検証で、
 * 宣言不正なら名前形式だけを空にする (この契約で表示は変えない)。
 */
function validateVarsNamePatterns(raw) {
    if (!isPlainObject(raw)) {
        return {
            state: 'invalidContainer',
            errors: [{
                    code: 'invalidContainer',
                    message: 'vars.json のトップレベルがオブジェクトではありません',
                }],
        };
    }
    if (('entries' in raw || 'patterns' in raw) && !isTwoLayerVars(raw)) {
        return {
            state: 'invalidContainer',
            errors: [{
                    code: 'invalidContainer',
                    message: invalid('トップレベル', 'entries (オブジェクト) と patterns (配列) の両方が必要です').message,
                }],
        };
    }
    const entries = isTwoLayerVars(raw)
        ? raw.entries
        : Object.fromEntries(Object.entries(raw).filter(([key]) => key !== 'namePatterns'));
    return (0, namePatterns_1.validateNamePatterns)(raw.namePatterns, entries, 'vars.json namePatterns');
}
// vars 宣言を検証し、外部からの変更に影響されないようコピーを返す。
function validateVars(vars, where) {
    if (!isPlainObject(vars)) {
        throw invalid(where, 'vars がオブジェクトではありません');
    }
    const result = {};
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
        const copy = { ...spec };
        if (copy.period !== undefined) {
            if (!Number.isInteger(copy.period) || copy.period <= 0) {
                throw invalid(specWhere, 'period は正の整数でなければなりません');
            }
            if (copy.mul !== undefined) {
                throw invalid(specWhere, 'period 有りのとき mul は使えません');
            }
        }
        else {
            for (const field of ['phase', 'divMul', 'modMul']) {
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
// 文字列中のプレースホルダが全て vars (または axisName) で
// 解決できることを検証する。閉じていない波括弧も不正とする。
function validatePlaceholders(text, vars, where) {
    const rest = text.replace(PLACEHOLDER_RE, (_whole, name) => {
        if (name === 'axisName') {
            if (!vars.axis) {
                throw invalid(where, '{axisName} には vars.axis が必要です');
            }
        }
        else if (!Object.prototype.hasOwnProperty.call(vars, name)) {
            throw invalid(where, `未知のプレースホルダ {${name}}`);
        }
        return '';
    });
    if (rest.includes('{') || rest.includes('}')) {
        throw invalid(where, '波括弧がプレースホルダの形になっていません');
    }
}
// 項目欄の全文字列 (配列・入れ子の中も) に同じプレースホルダ規則を掛ける。
function validatePlaceholdersInValue(value, vars, where) {
    if (typeof value === 'string') {
        validatePlaceholders(value, vars, where);
    }
    else if (Array.isArray(value)) {
        value.forEach((item, index) => validatePlaceholdersInValue(item, vars, `${where}[${index}]`));
    }
    else if (isPlainObject(value)) {
        for (const key of Object.keys(value)) {
            validatePlaceholdersInValue(value[key], vars, `${where}.${key}`);
        }
    }
}
// 配列・入れ子の複製。JSON 由来でない値 (数値・真偽値・null 等) はそのまま。
function cloneValue(value) {
    if (Array.isArray(value)) {
        return value.map(cloneValue);
    }
    if (isPlainObject(value)) {
        return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, cloneValue(v)]));
    }
    return value;
}
function computeVarValue(spec, i) {
    if (spec.period !== undefined) {
        const t = i + (spec.phase ?? 0);
        const q = Math.floor(t / spec.period);
        const r = t - q * spec.period; // 非負剰余 (phase が負でも桁分解として一貫させる)
        return (spec.divMul ?? 0) * q + (spec.modMul ?? 0) * r + (spec.add ?? 0);
    }
    return (spec.mul ?? 1) * i + (spec.add ?? 0);
}
function formatVarValue(spec, i) {
    const value = computeVarValue(spec, i);
    if (spec.pad === undefined) {
        return String(value);
    }
    // pad 検証済みのため value は整数。符号は埋め幅の外に置く。
    const digits = String(Math.abs(value)).padStart(spec.pad, '0');
    return value < 0 ? '-' + digits : digits;
}
class VarsDictionary {
    twoLayer;
    /** 名前形式 namePatterns。宣言なし・不正宣言は空集合。 */
    namePatterns;
    /** namePatterns 宣言が不正な場合の理由 (構成エラー表示用)。 */
    namePatternsError;
    /** 不正で止めた個別項目の場所と原因 (1項目1件。構成エラー表示用)。 */
    entryErrors = [];
    invalidEntryKeys = new Set();
    entries;
    patterns;
    // テンプレートエントリ (vars 付き entries) の検証済み vars。キーは entries のキー。
    templateVars;
    axisLetters;
    keysCache = null;
    constructor(raw, axisLetters) {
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
        try {
            this.namePatterns = (0, namePatterns_1.parseNamePatterns)(raw.namePatterns, 'vars.json namePatterns');
        }
        catch (e) {
            this.namePatterns = (0, namePatterns_1.parseNamePatterns)(undefined);
            this.namePatternsError = String(e?.message ?? e);
        }
        if (!isTwoLayerVars(raw)) {
            // entries / patterns の片方だけ、または型違いは、二層形式の
            // 書き損じとして表面化する (平らな辞書のコード名とはみなさない)。
            if ('entries' in raw || 'patterns' in raw) {
                throw invalid('トップレベル', 'entries (オブジェクト) と patterns (配列) の両方が必要です');
            }
            this.twoLayer = false;
            // namePatterns は予約キー。平らな辞書でも登録名として読まない。
            const { namePatterns: _reserved, ...entries } = raw;
            this.entries = entries;
            this.patterns = [];
            return;
        }
        this.twoLayer = true;
        // 個別項目の不正はその項目だけ止める。正常な項目と帯は生かし、
        // 不正キーは帯生成へも戻さない (invalidEntryKeys)。
        this.entries = {};
        for (const key of Object.keys(raw.entries)) {
            const entry = raw.entries[key];
            const where = `entries[${JSON.stringify(key)}]`;
            try {
                if (!isPlainObject(entry)) {
                    throw invalid(where, 'エントリがオブジェクトではありません');
                }
                for (const field of ['title', 'desc']) {
                    if (entry[field] !== undefined && typeof entry[field] !== 'string') {
                        throw invalid(where, `${field} が文字列ではありません`);
                    }
                }
                if (entry.vars !== undefined) {
                    const vars = validateVars(entry.vars, where);
                    if (typeof entry.title === 'string') {
                        validatePlaceholders(entry.title, vars, `${where}.title`);
                    }
                    if (typeof entry.desc === 'string') {
                        validatePlaceholders(entry.desc, vars, `${where}.desc`);
                    }
                    this.templateVars.set(key, vars);
                }
            }
            catch (e) {
                this.templateVars.delete(key);
                this.invalidEntryKeys.add(key);
                this.entryErrors.push(String(e?.message ?? e));
                continue;
            }
            this.entries[key] = entry;
        }
        this.patterns = raw.patterns.map((pattern, index) => {
            const where = `patterns[${index}]`;
            if (!isPlainObject(pattern)) {
                throw invalid(where, 'pattern がオブジェクトではありません');
            }
            const range = pattern.range;
            if (!Array.isArray(range) || range.length !== 2
                || typeof range[0] !== 'string' || typeof range[1] !== 'string') {
                throw invalid(where, 'range は [始まりのキー, 終わりのキー] (書かれたままの文字列) でなければなりません');
            }
            const startForm = (0, wordShape_1.splitBandForm)(range[0]);
            const endForm = (0, wordShape_1.splitBandForm)(range[1]);
            if (!startForm || !endForm
                || startForm.head !== endForm.head || startForm.tail !== endForm.tail) {
                throw invalid(where, 'range の両端は、数値の部分以外が同じ形でなければなりません');
            }
            const rangeFrom = Number(startForm.digits);
            const rangeTo = Number(endForm.digits);
            if (!Number.isSafeInteger(rangeFrom) || !Number.isSafeInteger(rangeTo)
                || rangeFrom > rangeTo) {
                throw invalid(where, 'range の数値は、始まり <= 終わり でなければなりません');
            }
            let pad = 0;
            if (startForm.digits.length > String(rangeFrom).length) {
                if (endForm.digits.length !== startForm.digits.length) {
                    throw invalid(where, 'range の両端は、数値の桁数が揃っていなければなりません');
                }
                pad = startForm.digits.length;
            }
            else if (endForm.digits.length > String(rangeTo).length) {
                throw invalid(where, 'range の両端は、数値の桁数が揃っていなければなりません');
            }
            if (typeof pattern.title !== 'string' || typeof pattern.desc !== 'string') {
                throw invalid(where, 'title と desc は文字列でなければなりません');
            }
            const vars = pattern.vars !== undefined ? validateVars(pattern.vars, where) : {};
            // 構造欄以外は列挙せず全部を項目欄とする。型の意味まではここで
            // 判定しない (個別項目と同じ。保存・取込の既知欄検証が担う)。
            const { range: _range, vars: _vars, ...fields } = pattern;
            for (const key of Object.keys(fields)) {
                validatePlaceholdersInValue(fields[key], vars, `${where}.${key}`);
            }
            return { range: [rangeFrom, rangeTo], head: startForm.head, tail: startForm.tail, pad, vars, fields: cloneValue(fields) };
        });
    }
    // 帯の形に合うキーを数値昇順、その後それ以外の entries を元の順。
    // 重複なし。数値が同値の別キー (生成形と先行ゼロ付き) は生成形を先にする。
    keys() {
        if (this.keysCache) {
            return [...this.keysCache];
        }
        const numeric = [];
        const nonNumeric = [];
        const seen = new Set();
        let seq = 0;
        for (const key of Object.keys(this.entries)) {
            if (seen.has(key)) {
                continue;
            }
            seen.add(key);
            const band = this.bandKeyValue(key);
            if (band === null) {
                nonNumeric.push(key);
            }
            else {
                numeric.push({ n: band.n, key, canonical: band.canonical, seq: seq++ });
            }
        }
        for (const pattern of this.patterns) {
            for (let n = pattern.range[0]; n <= pattern.range[1]; n++) {
                const key = (0, wordShape_1.bandKeyText)(pattern, n);
                if (seen.has(key) || this.invalidEntryKeys.has(key)) {
                    continue;
                }
                seen.add(key);
                numeric.push({ n, key, canonical: true, seq: seq++ });
            }
        }
        numeric.sort((a, b) => a.n - b.n
            || Number(b.canonical) - Number(a.canonical)
            || a.seq - b.seq);
        this.keysCache = [...numeric.map(e => e.key), ...nonNumeric];
        return [...this.keysCache];
    }
    /** 個別登録 (entries) のキーだけ。pattern 帯と予約キーは含まない。 */
    entryKeys() {
        return Object.keys(this.entries);
    }
    /** 保存・取込用。不正な個別項目が1件でもあれば全体を止める。 */
    assertEntriesValid() {
        if (this.entryErrors.length > 0) {
            throw new Error(this.entryErrors.join(' / '));
        }
    }
    has(key) {
        if (this.invalidEntryKeys.has(key)) {
            return false;
        }
        return Object.prototype.hasOwnProperty.call(this.entries, key)
            || this.patternFor(key) !== undefined;
    }
    // entries 優先、無ければ pattern 生成。テンプレートエントリは生成して返す。
    // 平らな個別エントリは元のオブジェクトをそのまま返す (従来挙動)。
    get(key) {
        if (this.invalidEntryKeys.has(key)) {
            return undefined;
        }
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
    getGenerated(key) {
        if (this.invalidEntryKeys.has(key)) {
            return undefined;
        }
        const template = this.templateVars.get(key);
        if (template) {
            return this.generateTemplate(key, template);
        }
        const found = this.patternFor(key);
        return found ? this.generatePattern(found.pattern, found.n) : undefined;
    }
    expandAll() {
        const result = {};
        for (const key of this.keys()) {
            result[key] = this.get(key);
        }
        return result;
    }
    // 帯の形に合うキーの数値。どの帯の形にも合わなければ null。
    // canonical は、その帯の生成形 (桁の埋め方まで一致) のとき true。
    bandKeyValue(key) {
        for (const pattern of this.patterns) {
            const n = (0, wordShape_1.bandLooseValue)(pattern, key);
            if (n !== null) {
                return { n, canonical: key === (0, wordShape_1.bandKeyText)(pattern, n) };
            }
        }
        return null;
    }
    patternFor(key) {
        for (const pattern of this.patterns) {
            const n = (0, wordShape_1.bandCanonicalValue)(pattern, key);
            if (n !== null && n >= pattern.range[0] && n <= pattern.range[1]) {
                return { pattern, n };
            }
        }
        return undefined;
    }
    generatePattern(pattern, n) {
        const i = n - pattern.range[0];
        return this.substituteValue(pattern.fields, pattern.vars, i);
    }
    // 文字列は置換し、配列・入れ子は複製しながら辿る (宣言と参照を共有しない)。
    substituteValue(value, vars, i) {
        if (typeof value === 'string') {
            return this.substitute(value, vars, i);
        }
        if (Array.isArray(value)) {
            return value.map(item => this.substituteValue(item, vars, i));
        }
        if (isPlainObject(value)) {
            return Object.fromEntries(Object.entries(value)
                .map(([k, v]) => [k, this.substituteValue(v, vars, i)]));
        }
        return value;
    }
    generateTemplate(key, vars) {
        const entry = this.entries[key];
        const result = { ...entry };
        delete result.vars;
        if (typeof entry.title === 'string') {
            result.title = this.substitute(entry.title, vars, 0);
        }
        if (typeof entry.desc === 'string') {
            result.desc = this.substitute(entry.desc, vars, 0);
        }
        return result;
    }
    substitute(text, vars, i) {
        return text.replace(PLACEHOLDER_RE, (_whole, name) => {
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
exports.VarsDictionary = VarsDictionary;
//# sourceMappingURL=varsDictionary.js.map