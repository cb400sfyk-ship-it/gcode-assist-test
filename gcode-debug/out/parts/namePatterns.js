"use strict";
// namePatterns.ts
// 変数辞書 (vars.json) の名前形式 namePatterns の宣言検証と照合。
// 設計: research_notes/macro-engine-design/design-20261213.md 11。
//
// 宣言 (辞書へ正規表現は書かない):
//   { "form": "V.A.{axis}", "slots": { "axis": { "kind": "name", ... } },
//     "title": "...", "desc": "...", "example": "..." }
// - form の {名前} が置換部、それ以外が固定部。置換部は固定部で
//   隔てられ、先頭は固定部でなければならない (行内候補を固定部で
//   絞るため。置換部同士が接する形は境界が決まらないので不正)。
// - 置換部は number / name / choice の3種だけ。範囲・桁数・文字種は
//   マニュアルに定義がある場合だけ書く。書かれていない制限は
//   ここでも発明しない (number は数字列、name は英字・_ で始まる
//   英数字・_ の列、という種別そのものの形だけを見る)。
// - name の firstCharacters は先頭1文字、characters は2文字目以降の
//   許容文字 (firstCharacters が無ければ characters が先頭にも効く)。
//   例: 軸名は firstCharacters "XYZ…", characters "123456789",
//   maxLength 2 で X / X1 の形だけになる。
// - 書込み可否 access と writePrograms は個別・帯と同じ既存欄で、
//   本体は宣言として保持するだけ (必須化・値の意味判定はしない。
//   宣言なしは宣言なしのまま)。実行判定はマクロ側。
// - 数値帯 (patterns) とは別物。実行可否と値はマクロ側で、本体は
//   ヒントと色付けまで。個別登録 (entries) の優先は呼び出し側が行い、
//   ここでは名前形式同士の照合だけを見る。
//
// 照合:
// - 固定部・choice・文字種は大小を区別しない (本体のキー照合と同じ
//   foldCaseChar)。捕捉した置換部は元の表記のまま返す。
// - 順位は固定部の合計長。長い方が勝ち、同順位で複数が当たれば
//   どちらかへ黙って寄せず構成エラーとして返す。
// - 行内走査の境界: 直前が英数字・_・. なら語の途中なので始めない。
//   末尾が英数字・_ で直後も英数字・_ なら語の途中、直後が
//   「.英字」でも名前の続きとみて当たらない (任意名が後続の
//   区切り以降を飲むことも、途中で切って当てることもしない)。
//   [ ] = 演算子・空白などは境界になる (配列添字や代入の前で止まる)。
// - 1つの形式に複数の読みがある場合 (置換部の長さ等) は、境界を
//   通る最も長い一致をその形式の一致とする。
//
// アドオン契約 (validateNamePatterns):
// - 本体表示・編集・取込の parseNamePatterns は従来どおり全体検証で、
//   最初の不正で例外を投げる。契約側は同じ1件検証を共有しつつ、
//   不正1件・重複・明白な同順位の関係宣言だけを外して正常宣言を生かす。
// - 容器 (配列でない等) の不正は宣言エラーと分ける。access の語彙・
//   組合せ・必須はここでも判定しない (形だけ)。
// - 個別登録との重なりは、同じ vars の個別キー全件を検証済み宣言へ
//   全体照合して動的に作る (件数・名前の決め打ちなし)。戻りは全て
//   辞書キャッシュから切り離したコピー。
Object.defineProperty(exports, "__esModule", { value: true });
exports.parseNamePatterns = parseNamePatterns;
exports.validateNamePatterns = validateNamePatterns;
exports.matchNamePatternToken = matchNamePatternToken;
exports.findNamePatternsInLine = findNamePatternsInLine;
exports.scanKeysAndNamePatterns = scanKeysAndNamePatterns;
exports.individualKeyRanges = individualKeyRanges;
const keyTrie_1 = require("./keyTrie");
const commentSpec_1 = require("./commentSpec");
const SLOT_NAME_RE = /^[A-Za-z_][A-Za-z0-9_]*$/;
const DECLARATION_FIELDS = ['form', 'slots', 'title', 'desc', 'example', 'access', 'writePrograms'];
const SLOT_FIELDS = {
    number: ['kind', 'min', 'max', 'minDigits', 'maxDigits'],
    name: ['kind', 'firstCharacters', 'characters', 'minLength', 'maxLength'],
    choice: ['kind', 'values'],
};
function isPlainObject(value) {
    return value !== null && typeof value === 'object' && !Array.isArray(value);
}
// 文面は従来どおり。契約側が欄を機械判定できるよう field だけ添える。
class NamePatternInvalid extends Error {
    field;
    constructor(message, field) {
        super(message);
        this.field = field;
    }
}
function invalid(where, reason, field) {
    return new NamePatternInvalid(`namePatterns が不正です (${where}): ${reason}`, field);
}
function fold(text) {
    let result = '';
    for (let i = 0; i < text.length; i++) {
        result += (0, keyTrie_1.foldCaseChar)(text[i]);
    }
    return result;
}
function validateInteger(value, where, field, minimum, fieldPath = field) {
    if (!Number.isInteger(value) || value < minimum) {
        throw invalid(where, `${field} は ${minimum} 以上の整数でなければなりません`, fieldPath);
    }
    return value;
}
function validateCharacters(value, where, field, fieldPath = field) {
    if (typeof value !== 'string' || value === '' || /[{}]/.test(value)) {
        throw invalid(where, `${field} は波括弧を含まない空でない文字列でなければなりません`, fieldPath);
    }
    if (new Set(fold(value)).size !== value.length) {
        throw invalid(where, `${field} に大小同一視で重なる文字があります`, fieldPath);
    }
    return value;
}
function validateSlot(raw, where, fieldBase) {
    if (!isPlainObject(raw) || !SLOT_FIELDS[raw.kind]) {
        throw invalid(where, 'kind は number / name / choice のいずれかでなければなりません', `${fieldBase}.kind`);
    }
    for (const field of Object.keys(raw)) {
        if (!SLOT_FIELDS[raw.kind].includes(field)) {
            throw invalid(where, `未知のフィールド ${field}`, `${fieldBase}.${field}`);
        }
    }
    if (raw.kind === 'number') {
        const slot = { kind: 'number' };
        if (raw.min !== undefined) {
            slot.min = validateInteger(raw.min, where, 'min', 0, `${fieldBase}.min`);
        }
        if (raw.max !== undefined) {
            slot.max = validateInteger(raw.max, where, 'max', 0, `${fieldBase}.max`);
        }
        if (raw.minDigits !== undefined) {
            slot.minDigits = validateInteger(raw.minDigits, where, 'minDigits', 1, `${fieldBase}.minDigits`);
        }
        if (raw.maxDigits !== undefined) {
            slot.maxDigits = validateInteger(raw.maxDigits, where, 'maxDigits', 1, `${fieldBase}.maxDigits`);
        }
        if (slot.min !== undefined && slot.max !== undefined && slot.min > slot.max) {
            throw invalid(where, 'min が max より大きい', fieldBase);
        }
        if (slot.minDigits !== undefined && slot.maxDigits !== undefined && slot.minDigits > slot.maxDigits) {
            throw invalid(where, 'minDigits が maxDigits より大きい', fieldBase);
        }
        return slot;
    }
    if (raw.kind === 'name') {
        const slot = { kind: 'name' };
        if (raw.firstCharacters !== undefined) {
            slot.firstCharacters = validateCharacters(raw.firstCharacters, where, 'firstCharacters', `${fieldBase}.firstCharacters`);
        }
        if (raw.characters !== undefined) {
            slot.characters = validateCharacters(raw.characters, where, 'characters', `${fieldBase}.characters`);
        }
        if (raw.minLength !== undefined) {
            slot.minLength = validateInteger(raw.minLength, where, 'minLength', 1, `${fieldBase}.minLength`);
        }
        if (raw.maxLength !== undefined) {
            slot.maxLength = validateInteger(raw.maxLength, where, 'maxLength', 1, `${fieldBase}.maxLength`);
        }
        if (slot.minLength !== undefined && slot.maxLength !== undefined && slot.minLength > slot.maxLength) {
            throw invalid(where, 'minLength が maxLength より大きい', fieldBase);
        }
        return slot;
    }
    if (!Array.isArray(raw.values) || raw.values.length === 0
        || raw.values.some((v) => typeof v !== 'string' || v === '' || /[{}]/.test(v))) {
        throw invalid(where, 'values は波括弧を含まない空でない文字列の、空でない配列でなければなりません', `${fieldBase}.values`);
    }
    if (new Set(raw.values.map(fold)).size !== raw.values.length) {
        throw invalid(where, 'values に大小同一視で重なる値があります', `${fieldBase}.values`);
    }
    return { kind: 'choice', values: [...raw.values] };
}
// form を固定部と置換部へ割る。閉じていない波括弧・空の置換部名・
// 固定部で始まらない形・置換部同士の隣接・置換部の無い形は不正
// (置換部の無い名前は個別登録の担当)。
function parseForm(form, where) {
    const parts = [];
    let i = 0;
    while (i < form.length) {
        const open = form.indexOf('{', i);
        const close = form.indexOf('}', i);
        if (close >= 0 && (open < 0 || close < open)) {
            throw invalid(where, '対応する { の無い } があります', 'form');
        }
        if (open < 0) {
            parts.push({ fixed: form.slice(i) });
            break;
        }
        if (open > i) {
            parts.push({ fixed: form.slice(i, open) });
        }
        const end = form.indexOf('}', open);
        if (end < 0) {
            throw invalid(where, '閉じていない { があります', 'form');
        }
        const name = form.slice(open + 1, end);
        if (!SLOT_NAME_RE.test(name)) {
            throw invalid(where, `置換部名 ${JSON.stringify(name)} が不正です`, 'form');
        }
        parts.push({ slot: name });
        i = end + 1;
    }
    if (!parts.some(p => 'slot' in p)) {
        throw invalid(where, '置換部がありません (固定名は個別登録へ)', 'form');
    }
    if (!('fixed' in parts[0])) {
        throw invalid(where, '固定部で始まらなければなりません', 'form');
    }
    for (let j = 1; j < parts.length; j++) {
        if ('slot' in parts[j] && 'slot' in parts[j - 1]) {
            throw invalid(where, '置換部同士は固定部で隔てなければなりません', 'form');
        }
    }
    return parts;
}
const LETTERS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ_';
const DIGITS = '0123456789';
function firstSet(slot) {
    return slot.kind === 'number' ? DIGITS
        : fold(slot.firstCharacters ?? slot.characters ?? LETTERS);
}
function restSet(slot) {
    return slot.kind === 'number' ? DIGITS
        : fold(slot.characters ?? LETTERS + DIGITS);
}
function lengthRange(slot) {
    return slot.kind === 'number'
        ? [slot.minDigits ?? 1, slot.maxDigits ?? Number.MAX_SAFE_INTEGER]
        : [slot.minLength ?? 1, slot.maxLength ?? Number.MAX_SAFE_INTEGER];
}
// 置換部同士が同じ表記を取りうるか (宣言時の明白な重なり検出用)。
// 軸名と主軸名のように先頭文字が分かれる name 同士は重ならない。
// number の値範囲は number 同士でだけ見る。ここで拾えない重なり
// (固定部の切り方が違う形など) は照合時の同順位検出が拾う。
function slotsMayOverlap(a, b) {
    if (a.kind === 'choice' && b.kind === 'choice') {
        const values = new Set(a.values.map(fold));
        return b.values.some(v => values.has(fold(v)));
    }
    if (a.kind === 'choice' || b.kind === 'choice') {
        const choice = a.kind === 'choice' ? a : b;
        const other = a.kind === 'choice' ? b : a;
        return choice.values.some(v => slotEnds(other, v, 0, true).includes(v.length));
    }
    if (a.kind === 'number' && b.kind === 'number'
        && ((a.min ?? 0) > (b.max ?? Number.MAX_SAFE_INTEGER)
            || (b.min ?? 0) > (a.max ?? Number.MAX_SAFE_INTEGER))) {
        return false;
    }
    const [aMin, aMax] = lengthRange(a);
    const [bMin, bMax] = lengthRange(b);
    const shortest = Math.max(aMin, bMin);
    if (shortest > Math.min(aMax, bMax)) {
        return false;
    }
    if (![...firstSet(a)].some(ch => firstSet(b).includes(ch))) {
        return false;
    }
    return shortest === 1 || [...restSet(a)].some(ch => restSet(b).includes(ch));
}
// 固定部の並びが同じで、置換部が全て重なりうる2形式は、同じ表記に
// 同順位で当たる。置換部名や title が違っても構成エラー。
// 発見順は従来の全体検証と同じ (後の宣言から、先に在る宣言の順)。
function obviousTiePairs(items, patternOf) {
    const pairs = [];
    const bySkeleton = new Map();
    for (const item of items) {
        const pattern = patternOf(item);
        const skeleton = pattern.parts
            .map(p => 'fixed' in p ? `F${fold(p.fixed)}` : 'S').join('\0');
        const group = bySkeleton.get(skeleton) ?? [];
        for (const otherItem of group) {
            const other = patternOf(otherItem);
            const slots = pattern.parts.filter(p => 'slot' in p);
            const otherSlots = other.parts.filter(p => 'slot' in p);
            if (slots.every((s, i) => slotsMayOverlap(pattern.slots[s.slot], other.slots[otherSlots[i].slot]))) {
                pairs.push([otherItem, item]);
            }
        }
        group.push(item);
        bySkeleton.set(skeleton, group);
    }
    return pairs;
}
// 宣言1件の検証。本体表示・編集・取込とアドオン契約で共有する。
// onForm は form の形を見た直後に呼ぶ (全体検証の重複検査の順序を
// 従来どおりにするため。契約側の重複は正常宣言同士で後から見る)。
function validateDeclaration(entry, at, onForm) {
    if (!isPlainObject(entry)) {
        throw invalid(at, 'オブジェクトではありません');
    }
    for (const field of Object.keys(entry)) {
        if (!DECLARATION_FIELDS.includes(field)) {
            throw invalid(at, `未知のフィールド ${field}`, field);
        }
    }
    if (typeof entry.form !== 'string' || entry.form === '') {
        throw invalid(at, 'form は空でない文字列でなければなりません', 'form');
    }
    onForm?.(entry.form);
    if (typeof entry.title !== 'string' || typeof entry.desc !== 'string') {
        throw invalid(at, 'title と desc は文字列でなければなりません', typeof entry.title !== 'string' ? 'title' : 'desc');
    }
    if (entry.example !== undefined && typeof entry.example !== 'string') {
        throw invalid(at, 'example は文字列でなければなりません', 'example');
    }
    // 形だけ見る。値の語彙・組合せの意味判定は本体ではしない。
    if (entry.access !== undefined && typeof entry.access !== 'string') {
        throw invalid(at, 'access は文字列でなければなりません', 'access');
    }
    if (entry.writePrograms !== undefined
        && (!Array.isArray(entry.writePrograms)
            || entry.writePrograms.some((v) => typeof v !== 'string'))) {
        throw invalid(at, 'writePrograms は文字列の配列でなければなりません', 'writePrograms');
    }
    if (!isPlainObject(entry.slots)) {
        throw invalid(at, 'slots がオブジェクトではありません', 'slots');
    }
    const parts = parseForm(entry.form, at);
    const used = parts.filter(p => 'slot' in p).map(p => p.slot);
    if (new Set(used).size !== used.length) {
        throw invalid(at, '同じ置換部を2回以上使えません', 'form');
    }
    const slots = {};
    for (const name of Object.keys(entry.slots)) {
        if (!used.includes(name)) {
            throw invalid(at, `slots.${name} が form にありません`, `slots.${name}`);
        }
        slots[name] = validateSlot(entry.slots[name], `${at}.slots.${name}`, `slots.${name}`);
    }
    for (const name of used) {
        if (!slots[name]) {
            throw invalid(at, `置換部 ${name} の宣言が slots にありません`, `slots.${name}`);
        }
    }
    return {
        form: entry.form,
        slots,
        title: entry.title,
        desc: entry.desc,
        ...(entry.example !== undefined ? { example: entry.example } : {}),
        ...(entry.access !== undefined ? { access: entry.access } : {}),
        ...(entry.writePrograms !== undefined ? { writePrograms: [...entry.writePrograms] } : {}),
        fixedLength: parts.reduce((n, p) => n + ('fixed' in p ? p.fixed.length : 0), 0),
        parts,
    };
}
/**
 * namePatterns 宣言を検証して照合用集合にする。不正な宣言は例外を
 * 投げる (黙って空にしない。呼び出し側で表面化する)。
 * undefined は宣言なしとして空集合を返す。
 */
function parseNamePatterns(raw, where = 'namePatterns') {
    const set = { patterns: [], byFirstChar: new Map() };
    if (raw === undefined) {
        return set;
    }
    if (!Array.isArray(raw)) {
        throw invalid(where, '配列ではありません');
    }
    const forms = new Set();
    raw.forEach((entry, index) => {
        const at = `${where}[${index}]`;
        const pattern = validateDeclaration(entry, at, form => {
            if (forms.has(fold(form))) {
                throw invalid(at, `form が重複しています: ${form}`, 'form');
            }
            forms.add(fold(form));
        });
        set.patterns.push(pattern);
        const first = (0, keyTrie_1.foldCaseChar)(pattern.form[0]);
        const group = set.byFirstChar.get(first) ?? [];
        group.push(pattern);
        set.byFirstChar.set(first, group);
    });
    const tie = obviousTiePairs(set.patterns, pattern => pattern)[0];
    if (tie) {
        throw invalid(where, `同じ表記に同順位で当たる形式があります: ${tie[0].form} / ${tie[1].form}`);
    }
    return set;
}
// 契約へ出す複製。JSON 由来の形だけを辿る。
function cloneContractValue(value) {
    if (Array.isArray(value)) {
        return value.map(cloneContractValue);
    }
    if (isPlainObject(value)) {
        return Object.fromEntries(Object.entries(value)
            .map(([k, v]) => [k, cloneContractValue(v)]));
    }
    return value;
}
/**
 * アドオン契約用の名前形式検証。raw は vars の namePatterns そのもの、
 * entries は同じ vars の個別登録 (平らな形式では予約キーを除いた全件、
 * 二層形式では entries 全件。呼び出し側が容器を決める)。
 * - undefined は absent、配列でなければ invalidContainer。空配列は
 *   宣言0件の ok で、absent と混ぜない。
 * - 不正1件はその宣言だけ、重複 form (大小同一視) と明白な同順位は
 *   関係宣言だけを外し、正常宣言を生かす。配列順で先勝ちにしない。
 *   1件として不正な宣言は重複・同順位の相手にしない。
 * - errors の順は、1件不正 (index順)、重複、同順位の2件ごと、
 *   個別登録の access 等の形不正。
 * - individualOverlaps は個別キー全件を検証済み宣言へ全体照合した
 *   結果で、順位では絞らない。照合時の同順位二重一致はここでは
 *   判定しない (実行側が原文位置つきで止める)。access /
 *   writePrograms は在る場合に形だけ見て写し、形不正は欄を写さず
 *   errors へ残す (語彙・組合せ・必須は判定しない)。
 * - 戻りの宣言・parts・配列は全てキャッシュ実体から切り離したコピー。
 */
function validateNamePatterns(raw, entries, where = 'namePatterns') {
    if (raw === undefined) {
        return { state: 'absent', errors: [] };
    }
    if (!Array.isArray(raw)) {
        return {
            state: 'invalidContainer',
            errors: [{
                    code: 'invalidContainer',
                    message: invalid(where, '配列ではありません').message,
                    field: 'namePatterns',
                }],
        };
    }
    const errors = [];
    let items = [];
    raw.forEach((entry, index) => {
        try {
            items.push({ index, pattern: validateDeclaration(entry, `${where}[${index}]`) });
        }
        catch (e) {
            if (!(e instanceof NamePatternInvalid)) {
                throw e;
            }
            errors.push({
                code: 'invalidDeclaration',
                message: e.message,
                index,
                ...(isPlainObject(entry) && typeof entry.form === 'string' && entry.form !== ''
                    ? { form: entry.form } : {}),
                ...(e.field !== undefined ? { field: e.field } : {}),
            });
        }
    });
    const byForm = new Map();
    for (const item of items) {
        const key = fold(item.pattern.form);
        const group = byForm.get(key) ?? [];
        group.push(item);
        byForm.set(key, group);
    }
    const excluded = new Set();
    for (const group of byForm.values()) {
        if (group.length < 2) {
            continue;
        }
        const indexes = group.map(item => item.index);
        indexes.forEach(index => excluded.add(index));
        errors.push({
            code: 'duplicateForm',
            message: invalid(where, `form が重複しています: ${group[0].pattern.form} (宣言 ${indexes.join(', ')})`).message,
            index: indexes[0],
            form: group[0].pattern.form,
            relatedIndexes: [...indexes],
            field: 'form',
        });
    }
    items = items.filter(item => !excluded.has(item.index));
    const tied = new Set();
    for (const [a, b] of obviousTiePairs(items, item => item.pattern)) {
        tied.add(a.index);
        tied.add(b.index);
        errors.push({
            code: 'obviousTie',
            message: invalid(where, `同じ表記に同順位で当たる形式があります: ${a.pattern.form} / ${b.pattern.form}`
                + ` (宣言 ${a.index}, ${b.index})`).message,
            index: a.index,
            form: a.pattern.form,
            relatedIndexes: [a.index, b.index],
        });
    }
    items = items.filter(item => !tied.has(item.index));
    // 先頭固定部はキーの接頭辞でなければならないので、固定部そのもので
    // 候補を絞る (先頭1文字だけでは宣言の多い辞書で全件照合になる)。
    // 絞った後の全体照合は通常の matchPatternAt そのままで、意味は変えない。
    const byFirstFixed = new Map();
    for (const item of items) {
        const first = fold(item.pattern.parts[0].fixed);
        const group = byFirstFixed.get(first) ?? [];
        group.push(item);
        byFirstFixed.set(first, group);
    }
    const firstFixedLengths = [...new Set([...byFirstFixed.keys()].map(f => f.length))];
    const individualOverlaps = [];
    for (const key of Object.keys(entries)) {
        if (key === '') {
            continue;
        }
        const foldedKey = fold(key);
        const patternIndexes = firstFixedLengths
            .flatMap(length => byFirstFixed.get(foldedKey.slice(0, length)) ?? [])
            .sort((a, b) => a.index - b.index)
            .filter(item => matchPatternAt(item.pattern, key, 0, end => end === key.length))
            .map(item => item.index);
        if (patternIndexes.length === 0) {
            continue;
        }
        const overlap = { key, patternIndexes };
        const entry = entries[key];
        if (isPlainObject(entry)) {
            if (entry.access !== undefined) {
                if (typeof entry.access === 'string') {
                    overlap.access = entry.access;
                }
                else {
                    errors.push({
                        code: 'invalidIndividualAccess',
                        message: `vars 個別登録 ${JSON.stringify(key)} の access は文字列でなければなりません`,
                        field: 'access',
                    });
                }
            }
            if (entry.writePrograms !== undefined) {
                if (Array.isArray(entry.writePrograms)
                    && entry.writePrograms.every((v) => typeof v === 'string')) {
                    overlap.writePrograms = [...entry.writePrograms];
                }
                else {
                    errors.push({
                        code: 'invalidIndividualAccess',
                        message: `vars 個別登録 ${JSON.stringify(key)} の writePrograms は文字列の配列でなければなりません`,
                        field: 'writePrograms',
                    });
                }
            }
        }
        individualOverlaps.push(overlap);
    }
    return {
        state: 'ok',
        declarations: items.map(item => ({
            index: item.index,
            declaration: cloneContractValue(toNamePatternDeclaration(item.pattern)),
            parts: cloneContractValue(item.pattern.parts),
            fixedLength: item.pattern.fixedLength,
        })),
        errors,
        individualOverlaps,
    };
}
function characterAllowed(ch, characters, fallback, ci) {
    if (characters === undefined) {
        return fallback.test(ch);
    }
    if (!ci) {
        for (let i = 0; i < characters.length; i++) {
            if (characters[i] === ch) {
                return true;
            }
        }
        return false;
    }
    const folded = (0, keyTrie_1.foldCaseChar)(ch);
    for (let i = 0; i < characters.length; i++) {
        if ((0, keyTrie_1.foldCaseChar)(characters[i]) === folded) {
            return true;
        }
    }
    return false;
}
// text の pos から fixed が大小同一視で続くか。候補のほとんどは
// 固定部の途中で落ちるため、文字列を作らず1文字ずつ見る。
function fixedAt(text, pos, fixed, ci) {
    if (pos + fixed.length > text.length) {
        return false;
    }
    for (let i = 0; i < fixed.length; i++) {
        if (ci
            ? (0, keyTrie_1.foldCaseChar)(text[pos + i]) !== (0, keyTrie_1.foldCaseChar)(fixed[i])
            : text[pos + i] !== fixed[i]) {
            return false;
        }
    }
    return true;
}
// 置換部が text の start から取りうる終了位置を、長い順に返す。
function slotEnds(slot, text, start, ci) {
    const ends = [];
    if (slot.kind === 'choice') {
        for (const value of slot.values) {
            if (fixedAt(text, start, value, ci)) {
                ends.push(start + value.length);
            }
        }
        return ends.sort((a, b) => b - a);
    }
    if (slot.kind === 'number') {
        let end = start;
        while (end < text.length && /[0-9]/.test(text[end])
            && (slot.maxDigits === undefined || end - start < slot.maxDigits)) {
            end++;
        }
        for (let e = end; e > start; e--) {
            if (slot.minDigits !== undefined && e - start < slot.minDigits) {
                break;
            }
            const value = Number(text.slice(start, e));
            if (!Number.isSafeInteger(value)) {
                continue;
            }
            if (slot.min !== undefined && value < slot.min) {
                continue;
            }
            if (slot.max !== undefined && value > slot.max) {
                continue;
            }
            ends.push(e);
        }
        return ends;
    }
    if (start >= text.length
        || !characterAllowed(text[start], slot.firstCharacters ?? slot.characters, /[A-Za-z_]/, ci)) {
        return ends;
    }
    let end = start + 1;
    while (end < text.length
        && (slot.maxLength === undefined || end - start < slot.maxLength)
        && characterAllowed(text[end], slot.characters, /[A-Za-z0-9_]/, ci)) {
        end++;
    }
    for (let e = end; e > start; e--) {
        if (slot.minLength !== undefined && e - start < slot.minLength) {
            break;
        }
        ends.push(e);
    }
    return ends;
}
// 1形式の、start から始まる全ての読み。acceptEnd を通る終了位置だけ
// 残し、最も長い一致1件を返す (同じ長さの読みが複数あれば、置換部を
// 長く取る読みを先に試す順で決まる)。
function matchPatternAt(pattern, text, start, acceptEnd, ci = true) {
    let best;
    const walk = (part, pos, values) => {
        if (part === pattern.parts.length) {
            if (acceptEnd(pos) && (!best || pos > best.end)) {
                best = { pattern, start, end: pos, text: text.slice(start, pos), values: { ...values } };
            }
            return;
        }
        const current = pattern.parts[part];
        if ('fixed' in current) {
            if (fixedAt(text, pos, current.fixed, ci)) {
                walk(part + 1, pos + current.fixed.length, values);
            }
            return;
        }
        for (const end of slotEnds(pattern.slots[current.slot], text, pos, ci)) {
            values[current.slot] = text.slice(pos, end);
            walk(part + 1, end, values);
            delete values[current.slot];
        }
    };
    walk(0, start, {});
    return best;
}
// 候補から固定部最長のものを選ぶ。同順位が複数なら構成エラー。
function pickLongestFixed(candidates) {
    if (candidates.length === 0) {
        return {};
    }
    const longest = Math.max(...candidates.map(m => m.pattern.fixedLength));
    const top = candidates.filter(m => m.pattern.fixedLength === longest);
    if (top.length === 1) {
        return { match: top[0] };
    }
    return {
        error: {
            message: `同じ表記に同順位 (固定部${longest}文字) で当たる名前形式があります: `
                + top.map(m => m.pattern.form).join(' / '),
            start: top[0].start,
            end: Math.max(...top.map(m => m.end)),
            matches: top,
        },
    };
}
/** トークン全体への照合。個別登録の優先は呼び出し側が先に見ること。 */
function matchNamePatternToken(token, set) {
    if (token === '') {
        return { kind: 'none' };
    }
    const candidates = (set.byFirstChar.get((0, keyTrie_1.foldCaseChar)(token[0])) ?? [])
        .map(p => matchPatternAt(p, token, 0, end => end === token.length, set.caseInsensitive !== false))
        .filter((m) => m !== undefined);
    const picked = pickLongestFixed(candidates);
    if (picked.error) {
        return { kind: 'configurationError', error: picked.error };
    }
    return picked.match ? { kind: 'match', match: picked.match } : { kind: 'none' };
}
/**
 * 行内の一致を左から重ならずに返す。同じ開始位置では固定部最長が
 * 勝ち、同順位複数は errors へ入れてその範囲を飛ばす (黙って
 * どちらかを色付けしない)。コメントや文字列の除外、個別登録との
 * 優先付けは呼び出し側の担当。
 */
function findNamePatternMatches(line, set) {
    const result = { matches: [], errors: [] };
    let pos = 0;
    while (pos < line.length) {
        const candidates = (set.byFirstChar.get((0, keyTrie_1.foldCaseChar)(line[pos])) ?? [])
            .map(p => matchPatternAt(p, line, pos, () => true, set.caseInsensitive !== false))
            .filter((m) => m !== undefined);
        const picked = pickLongestFixed(candidates);
        if (picked.match) {
            result.matches.push(picked.match);
            pos = picked.match.end;
        }
        else if (picked.error) {
            result.errors.push(picked.error);
            pos = picked.error.end;
        }
        else {
            pos++;
        }
    }
    return result;
}
/** 照合用形式から辞書宣言の形へ戻す (一覧表示・編集用)。 */
function toNamePatternDeclaration(pattern) {
    return {
        form: pattern.form,
        slots: pattern.slots,
        title: pattern.title,
        desc: pattern.desc,
        ...(pattern.example !== undefined ? { example: pattern.example } : {}),
        ...(pattern.access !== undefined ? { access: pattern.access } : {}),
        ...(pattern.writePrograms !== undefined ? { writePrograms: [...pattern.writePrograms] } : {}),
    };
}
/**
 * 本体 (ヒント・色付け・構成エラー) 用の行内照合。
 * - 辞書宣言のコメント範囲に触れる一致は拾わない。
 *   コメント宣言が無い辞書ではコメント除外もしない (本体の他の経路と同じ)。
 * - 個別登録の一致が形式全体を覆う場合は個別登録が優先し、形式も
 *   同順位の構成エラーも出さない。形式の内部にある短い部分一致
 *   (名前の先頭文字や括弧等) では形式を消さない。同じ表記の個別登録は
 *   形式全体を覆うため、設計の「個別登録を優先」はここで決まる。
 * - 同順位複数は errors のまま返す (黙って選ばない)。
 */
function findNamePatternsInLine(line, set, commentSpecs, individualRanges = []) {
    if (set.patterns.length === 0) {
        return { matches: [], errors: [] };
    }
    const comments = (0, commentSpec_1.findCommentRanges)(line, commentSpecs);
    const excluded = comments;
    const outside = (range) => !excluded.some(r => range.start < r.end && r.start < range.end);
    const raw = findNamePatternMatches(line, set);
    const matches = raw.matches.filter(outside);
    const errors = raw.errors.filter(outside);
    if (matches.length === 0 && errors.length === 0) {
        return { matches, errors };
    }
    // 個別登録の走査は、形式候補のある行でだけ払う。
    const individuals = typeof individualRanges === 'function' ? individualRanges() : individualRanges;
    const notCovered = (range) => !individuals.some(r => r.start <= range.start && r.end >= range.end);
    return {
        matches: matches.filter(notCovered),
        errors: errors.filter(notCovered),
    };
}
/**
 * [試行B] 辞書キーと名前形式を1回の走査で競わせる統合走査。
 * 形式は固定文字列ではないので trie のノードには入れられない。
 * 代わりに各開始位置で、trie の最長キー一致 (matchKeyTrieAt) と
 * その位置から始まる形式一致 (matchPatternAt) を並べて比べる。
 * - 走査は最も早い開始位置から進む。その位置にキーと形式の両方の
 *   一致があれば長い方を採る。同長なら個別登録のキーを採る
 *   (同順位の形式同士は従来どおり構成エラーとして返す)。
 * - 採用した一致の末尾から再開する。したがってキー内部の位置から
 *   形式が始まることも、形式内部からキーが始まることもない
 *   (GOTO100 では GOTO が [0,4) を消費し、O100 は候補にならない)。
 * - コメント範囲に触れる形式一致は候補にしない
 *   (findNamePatternsInLine と同じ)。キー一致は従来どおり全て返し、
 *   コメント内の遮断は呼び出し側の占有判定に任せる。
 */
function scanKeysAndNamePatterns(trie, line, set, commentSpecs, acceptKey) {
    const results = [];
    const comments = set.patterns.length > 0 ? (0, commentSpec_1.findCommentRanges)(line, commentSpecs) : [];
    const touchesComment = (start, end) => comments.some(r => start < r.end && r.start < end);
    const ci = set.caseInsensitive !== false;
    let pos = 0;
    while (pos < line.length) {
        let emitted = false;
        for (let start = pos; start < line.length && !emitted; start++) {
            const keyEnd = (0, keyTrie_1.matchKeyTrieAt)(trie, line, start, acceptKey);
            let picked = {};
            if (set.patterns.length > 0) {
                const candidates = (set.byFirstChar.get((0, keyTrie_1.foldCaseChar)(line[start])) ?? [])
                    .map(p => matchPatternAt(p, line, start, () => true, ci))
                    .filter((m) => m !== undefined)
                    .filter(m => !touchesComment(m.start, m.end));
                picked = pickLongestFixed(candidates);
            }
            if (keyEnd < 0 && !picked.match && !picked.error) {
                continue;
            }
            if (picked.error && (keyEnd < 0 || keyEnd <= picked.error.end)) {
                results.push({ kind: 'patternError', error: picked.error });
                pos = picked.error.end;
            }
            else if (picked.match && picked.match.end > keyEnd) {
                results.push({ kind: 'pattern', match: picked.match });
                pos = picked.match.end;
            }
            else {
                results.push({ kind: 'key', start, end: keyEnd, text: line.slice(start, keyEnd) });
                pos = keyEnd;
            }
            emitted = true;
        }
        if (!emitted) {
            break;
        }
    }
    return results;
}
/** 個別登録キーの行内一致範囲 (ヒント照合と同じ trie の最長一致)。 */
function individualKeyRanges(line, trie, excludedKeys = [], caseInsensitive = true) {
    const excluded = new Set(excludedKeys.map(k => caseInsensitive ? fold(k) : k));
    const ranges = [];
    (0, keyTrie_1.scanKeyTrie)(trie, line, undefined, match => {
        // commentOnly 等、通常コードでない登録は個別優先の対象にしない
        if (!excluded.has(caseInsensitive ? fold(match.text) : match.text)) {
            ranges.push({ start: match.start, end: match.end });
        }
    });
    return ranges;
}
//# sourceMappingURL=namePatterns.js.map