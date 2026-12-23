// labelCheck.ts
// settings.json の labels 宣言を読むためのヘルパー（純粋関数のみ・vscode 非依存）。
// labels はラベル形式の宣言で、辞書編集の保存時検証とアドオン側が使う。
// 本体のプログラム検査・色付け・ヒントは labels を読まない（ラベルとして
// 働くか、飛び先が有るかは本体の判定ではない）。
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
// reservedBodyPrefixes（予約された本体接頭辞）: labels 要素への任意項目。
// 本体がその接頭辞で始まり、さらに本体文字が続く、システム等に予約された
// 名前形式。不正な形は要素除外となり構成エラーで表面化する。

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
    reservedBodyPrefixes?: string[]; // 後続本体文字を伴う予約名前形式の本体接頭辞（任意。役割判定なしの禁止診断には使わない）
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

/** 予約本体接頭辞宣言の検証。未宣言は undefined、不正（空配列・非配列・空白入り等）は null */
function parseReservedBodyPrefixes(raw: unknown): string[] | undefined | null {
    if (raw === undefined) { return undefined; }
    if (!Array.isArray(raw) || raw.length === 0 || raw.length > 128
        || raw.some(v => typeof v !== 'string' || v.length === 0 || v.length > 128 || /\s/.test(v))
        || new Set(raw).size !== raw.length) { return null; }
    return [...raw];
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
        const reservedBodyPrefixes = parseReservedBodyPrefixes(e.reservedBodyPrefixes);
        if (reservedBodyPrefixes === null
            || (e.trailingSpaceOrTabRequired !== undefined && typeof e.trailingSpaceOrTabRequired !== 'boolean')) { continue; }
        specs.push({
            prefix: e.prefix.toUpperCase(),
            charset: e.charset,
            maxLength: typeof e.maxLength === 'number' && e.maxLength > 0 ? e.maxLength : 0,
            ...(positionCharsets ? { positionCharsets } : {}),
            ...(charsetSequence ? { charsetSequence } : {}),
            ...(minValue !== undefined ? { minValue } : {}),
            ...(e.trailingSpaceOrTabRequired !== undefined ? { trailingSpaceOrTabRequired: e.trailingSpaceOrTabRequired } : {}),
            ...(reservedBodyPrefixes ? { reservedBodyPrefixes } : {})
        });
    }
    return { specs, rawCount: raw.length };
}
