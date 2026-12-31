// labelCheck.ts
// settings.json の labels 宣言を読むためのヘルパー（純粋関数のみ・vscode 非依存）。
// labels はラベル形式の宣言で、本体のプログラム検査はシーケンス番号と
// プログラム名の形式チェックにだけ使う（引数としての利用や、ラベルとして
// 働くか・飛び先が有るかの判定はしない。2026-12-28 の裁定）。色付け・
// ヒントは labels を読まない。辞書編集の保存時は検証しない（宣言は書かれた
// とおり保存される）。アドオン側（構文チェック等）は接頭辞を読む。
//
// charset: 'alnum'（英数字）/ 'number'（数字のみ）の別名に加え、
// 文字集合を文字クラス記法で直接書ける。例: "A-Z"（英字のみ）/ "0-9A-Z_"（英数字と_）/
// "a-z"（小文字のみ）/ "ABC"（列挙）。範囲は X-Y 形式、先頭・末尾の '-' はリテラル。
// 別名は大文字化して判定（小文字入力も可）。文字集合は書かれたとおり
// 大文字・小文字を区別して判定する。記法は自前でパース・検証し、正規表現を
// そのまま注入させない（空白・バックスラッシュ・角括弧・先頭 '^' は不正）。
// 不正な記法は要素除外となり、構成エラーとして表面化する（既定へ落とさない）。
//
// positionCharsets（桁位置別文字制限）: labels 要素への任意項目。位置ごとの
// charset 配列で、各要素は charset と同じ記法（別名/文字集合）。宣言がある場合は
// 位置別がその桁の文字種として権威を持ち、一律 charset との積集合にはしない。
// 配列より長い桁は最後の要素を繰り返す。positionCharsets と charsetSequence は
// 併用不可。空配列・非配列・不正な要素記法は要素除外となり構成エラーで表面化する。
//
// charsetSequence（文字群の順序制限）: labels 要素への任意項目。charset と
// 同じ記法の配列で、本体は宣言順の文字群を戻らずに進む。各群は0文字以上、
// 本体全体は1文字以上。宣言がある場合は順序が文字種として権威を持つ。
//
// minValue（数値下限）: labels 要素への任意項目。本体全体が数字だけのとき、
// 先行ゼロを数値として読んだ値が宣言値以上であることを求める。数字以外の
// 本体には効かない。0以上の安全な整数でない宣言は要素除外となり構成エラーで
// 表面化する。
//
// trailingSpaceOrTabRequired（ワード直後の空白必須）: labels 要素への任意項目。
// 本体形式に合う単独ワードの直後に別の文字がある場合だけ、半角スペースまたは
// タブを求める。
/** macroArgs の裸式形式トークン。0 / # / [] / A-Z や通常の引数名と衝突しない */
export const BARE_EXPRESSION_TOKEN = '<>';

export interface LabelSpec {
    prefix: string;    // ラベルの接頭辞（例: "N"）
    charset: string;   // 本体の文字種: 'alnum' / 'number' の別名、または文字集合記法（例: "0-9A-Z_"）
    maxLength: number; // 本体の最大桁数（接頭辞を除く、0=制限なし）
    positionCharsets?: string[]; // 桁位置別の文字種（任意）。配列より長い桁は最後の要素を繰り返す
    charsetSequence?: string[]; // 文字群の順序（任意）。各群0文字以上、戻らない。positionCharsets と併用不可
    minValue?: number; // 数字本体の数値下限（任意）。未宣言は制限なし
    trailingSpaceOrTabRequired?: boolean; // 単独ワード直後に別の文字がある場合のスペース／タブ必須（任意）
}

export interface ResolvedCharset {
    classBody: string; // 正規表現の文字クラス中身（検証・生成済み）
    alias: boolean;    // alnum/number 別名か（別名は大文字化して判定する従来挙動）
}

const escClassChar = (c: string) => c.replace(/[\\\]\^-]/g, '\\$&');

/** charset 宣言を検証して文字クラスへ解決する。不正な記法は null（構成エラー表面化） */
export function resolveCharset(charset: unknown): ResolvedCharset | null {
    if (charset === 'alnum') { return { classBody: '0-9A-Z', alias: true }; }
    if (charset === 'number') { return { classBody: '0-9', alias: true }; }
    if (typeof charset !== 'string' || charset.length === 0 || charset.length > 128) { return null; }
    if (/[\s\\\[\]]/.test(charset) || charset.startsWith('^')) { return null; }
    const parts: string[] = [];
    let i = 0;
    while (i < charset.length) {
        const c = charset[i];
        if (c === '-' && i > 0 && i < charset.length - 1) { return null; } // 範囲の '-' は下で消費する
        if (i + 2 < charset.length && charset[i + 1] === '-') {
            const lo = c.charCodeAt(0);
            const hi = charset[i + 2].charCodeAt(0);
            if (charset[i + 2] === '-' || hi < lo || hi - lo > 256) { return null; }
            parts.push(`${escClassChar(c)}-${escClassChar(charset[i + 2])}`);
            i += 3;
        } else {
            parts.push(escClassChar(c));
            i += 1;
        }
    }
    if (parts.length === 0) { return null; }
    return { classBody: parts.join(''), alias: false };
}

/** 文字種配列宣言の検証。未宣言は undefined、不正（空配列・非配列・不正記法・過長）は null */
function parseCharsetArray(raw: unknown): string[] | undefined | null {
    if (raw === undefined) { return undefined; }
    if (!Array.isArray(raw) || raw.length === 0 || raw.length > 128) { return null; }
    for (const charset of raw) {
        if (!resolveCharset(charset)) { return null; }
    }
    return [...raw];
}

/** 数値下限宣言の検証。未宣言は undefined、不正（非数値・非整数・負・安全でない整数）は null */
function parseMinValue(raw: unknown): number | undefined | null {
    if (raw === undefined) { return undefined; }
    return typeof raw === 'number' && Number.isSafeInteger(raw) && raw >= 0 ? raw : null;
}

/** settings.json の labels（配列・複数可）を読む。不正な要素は無視せず除外し、件数で表面化できるよう rawCount を返す */
export function parseSettingsLabels(settings: any): { specs: LabelSpec[]; rawCount: number } {
    const raw = settings?.labels;
    if (!Array.isArray(raw)) { return { specs: [], rawCount: 0 }; }
    const specs: LabelSpec[] = [];
    for (const e of raw) {
        if (!e || typeof e.prefix !== 'string' || !e.prefix) { continue; }
        if (!resolveCharset(e.charset)) { continue; } // 不正な文字集合記法は除外し構成エラーで表面化
        const positionCharsets = parseCharsetArray(e.positionCharsets);
        const charsetSequence = parseCharsetArray(e.charsetSequence);
        if (positionCharsets === null || charsetSequence === null) { continue; } // 不正な位置別・順序宣言も除外し構成エラーで表面化（一律へ落とさない）
        if (positionCharsets && charsetSequence) { continue; } // 併用は意味を二重にしないため不正
        const minValue = parseMinValue(e.minValue);
        if (minValue === null) { continue; } // 不正な数値下限も除外し構成エラーで表面化
        if (e.trailingSpaceOrTabRequired !== undefined && typeof e.trailingSpaceOrTabRequired !== 'boolean') { continue; }
        specs.push({
            prefix: e.prefix.toUpperCase(),
            charset: e.charset,
            maxLength: typeof e.maxLength === 'number' && e.maxLength > 0 ? e.maxLength : 0,
            ...(positionCharsets ? { positionCharsets } : {}),
            ...(charsetSequence ? { charsetSequence } : {}),
            ...(minValue !== undefined ? { minValue } : {}),
            ...(e.trailingSpaceOrTabRequired !== undefined ? { trailingSpaceOrTabRequired: e.trailingSpaceOrTabRequired } : {})
        });
    }
    return { specs, rawCount: raw.length };
}

const escRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** エラーメッセージ用の文字種表示 */
export function describeCharset(charset: string): string {
    if (charset === 'alnum') { return '英数字のみ'; }
    if (charset === 'number') { return '数字のみ'; }
    return `文字集合「${charset}」の文字のみ`;
}

/** エラーメッセージ用のラベル文字種表示（位置別宣言があれば桁位置ごとに示す） */
export function describeLabelSpec(spec: LabelSpec): string {
    const short = (charset: string): string =>
        charset === 'alnum' ? '英数字' : charset === 'number' ? '数字' : `文字集合「${charset}」`;
    const sequence = spec.charsetSequence;
    if (sequence && sequence.length > 0) {
        return `文字群の順序（${sequence.map(short).join('→')}、各群0文字以上）に従う文字のみ`;
    }
    const positions = spec.positionCharsets;
    if (!positions || positions.length === 0) { return describeCharset(spec.charset); }
    const parts = positions.map((charset, i) =>
        i === positions.length - 1
            ? `${i + 1}桁目以降: ${short(charset)}`
            : `${i + 1}桁目: ${short(charset)}`);
    return `桁位置別の文字種（${parts.join('、')}）の文字のみ`;
}

/** 文字種配列宣言が判定に使える形か（spec を直接組み立てた経路の防御） */
function validCharsetArray(charsets: string[] | undefined): string[] | null {
    if (charsets === undefined) { return null; }
    if (!Array.isArray(charsets) || charsets.length === 0 || charsets.length > 128) { return null; }
    return charsets.every(charset => resolveCharset(charset)) ? charsets : null;
}

/** spec を直接組み立てた経路でも不正な数値下限を通さない */
function validMinValue(minValue: number | undefined): boolean {
    return minValue === undefined || (Number.isSafeInteger(minValue) && minValue >= 0);
}

function validWordDeclarations(spec: LabelSpec): boolean {
    return spec.trailingSpaceOrTabRequired === undefined || typeof spec.trailingSpaceOrTabRequired === 'boolean';
}

/** 1文字が解決済み文字種に入るか。別名だけ従来どおり大文字化して判定する */
function charsetContains(resolved: ResolvedCharset, ch: string): boolean {
    return new RegExp(`^[${resolved.classBody}]$`).test(resolved.alias ? ch.toUpperCase() : ch);
}

/** 接頭辞の正規表現（英字は大文字・小文字どちらでも一致。従来の gi 相当） */
const prefixPattern = (prefix: string) => prefix.split('').map(c =>
    /[A-Za-z]/.test(c) ? `[${c.toUpperCase()}${c.toLowerCase()}]` : escRe(c)).join('');

export type LabelBodyIssue = 'charset' | 'length' | 'minValue';

/**
 * ラベル本体（接頭辞を除いた部分）の文字種・桁数を判定する。
 * body は生のまま渡すこと（大文字化しない）。別名（alnum/number）は従来どおり
 * 大文字化して判定し、文字集合記法は書かれたとおり大小を区別する。位置別宣言が
 * ある場合は桁ごとにその判定を行い、配列より長い桁は最後の要素を繰り返す。
 * 順序宣言がある場合は、文字群を戻らずに進めるかで判定する。
 */
export function checkLabelBody(body: string, spec: LabelSpec): LabelBodyIssue | null {
    if (body.length === 0) { return 'charset'; }
    const positions = validCharsetArray(spec.positionCharsets);
    const sequence = validCharsetArray(spec.charsetSequence);
    if ((spec.positionCharsets && !positions) || (spec.charsetSequence && !sequence)
        || (positions && sequence) || !validMinValue(spec.minValue) || !validWordDeclarations(spec)) { return 'charset'; } // 不正・併用宣言は通さない
    if (positions) {
        for (let i = 0; i < body.length; i++) {
            const resolved = resolveCharset(positions[Math.min(i, positions.length - 1)])!;
            if (!charsetContains(resolved, body[i])) { return 'charset'; }
        }
    } else if (sequence) {
        const groups = sequence.map(charset => resolveCharset(charset)!);
        let group = 0;
        for (const ch of body) {
            // 現在の群に入る間は進まない。入らなければ、入る最初の後の群まで進む。
            // 群が重なっていても、早く進むより使える後の群が減らないため正確に判定できる。
            while (group < groups.length && !charsetContains(groups[group], ch)) { group++; }
            if (group >= groups.length) { return 'charset'; }
        }
    } else {
        const resolved = resolveCharset(spec.charset);
        if (!resolved) { return 'charset'; }
        const normalized = resolved.alias ? body.toUpperCase() : body;
        if (!new RegExp(`^[${resolved.classBody}]+$`).test(normalized)) { return 'charset'; }
    }
    if (spec.maxLength > 0 && body.length > spec.maxLength) { return 'length'; }
    // 数値下限は数字本体だけ。長い先行ゼロでも精度を落とさないよう整数のまま比べる
    if (spec.minValue !== undefined && /^[0-9]+$/.test(body)
        && BigInt(body) < BigInt(spec.minValue)) { return 'minValue'; }
    return null;
}

export interface LabelToken {
    token: string;  // ラベル全体（接頭辞＋本体）
    body: string;   // 本体（接頭辞を除いた部分、生のまま。大小の扱いは checkLabelBody 側）
    index: number;  // 行内での開始位置
}

/** 行テキストから接頭辞で始まるラベル候補トークンを抽出する（直前が英数字・# の場合は単語の一部とみなして除外） */
export function findLabelTokens(text: string, spec: LabelSpec): LabelToken[] {
    if (!spec.prefix) { return []; }
    const resolved = resolveCharset(spec.charset);
    if (!resolved) { return []; }
    if ((spec.positionCharsets && !validCharsetArray(spec.positionCharsets))
        || (spec.charsetSequence && !validCharsetArray(spec.charsetSequence))
        || (spec.positionCharsets && spec.charsetSequence)
        || !validMinValue(spec.minValue) || !validWordDeclarations(spec)) { return []; }
    // 候補本体は英数字＋一律・位置別・順序の宣言文字集合で広く拾い、文字種違反も
    // 検出できるようにする（位置別・順序でだけ許される文字も候補に入れる）
    const extraClasses = [resolved,
        ...(spec.positionCharsets ?? []).map(c => resolveCharset(c)!),
        ...(spec.charsetSequence ?? []).map(c => resolveCharset(c)!)]
        .filter(r => !r.alias).map(r => r.classBody);
    const candidate = `0-9A-Za-z${extraClasses.join('')}`;
    const re = new RegExp(`(?<![A-Za-z0-9#])${prefixPattern(spec.prefix)}([${candidate}]+)`, 'g');
    const tokens: LabelToken[] = [];
    let m: RegExpExecArray | null;
    while ((m = re.exec(text)) !== null) {
        tokens.push({ token: m[0], body: m[1], index: m.index });
    }
    return tokens;
}

/**
 * ワード形式だけで直後空白不足と確定できるか。直後に文字が無い行末は判定せず、
 * スペース／タブ以外の文字が実際に続く場合だけ不足とする。候補抽出が英数字を
 * 全体で拾うため、全体が有効な名前にもなる融合形を役割推測で分けることはない。
 */
export function missingRequiredTrailingSpaceOrTab(text: string, token: LabelToken, spec: LabelSpec): boolean {
    if (!spec.trailingSpaceOrTabRequired || !validWordDeclarations(spec)) { return false; }
    const next = text[token.index + token.token.length];
    return next !== undefined && next !== ' ' && next !== '\t';
}
