// wordShape.ts
// ワード字形の共通定義（No.013）。箇所ごとに散っていた正規表現をここへ寄せ、
// 用途ごとの差異はこのファイルのコメントで明示する。VS Code API 非依存。
//
// 字形の使い分け:
// - 軸ワード: 対象軸文字1字＋次の英字までの区間。対象は settings.axisRules
//   定義済み軸と標準軸13字（未定義軸検出用）の和集合だけ。全アルファベットは
//   検索しない。空白は区切りとして使わない。区間の中は数字・点・# 以外の
//   文字で区切られ、数字と点だけの区切りが数値として扱われる（複数あれば
//   全てが判定の対象。# を含む区切りは変数参照として数えない）。
//   字形の誤りかどうかは検査側が判定する。
//   切り出す範囲は呼び出し側が決める
//   （軸検査は辞書と一致した範囲を除いた残りに対して呼ぶ）。
// - スペーステンプレートの数値プレースホルダ '__': マクロ引数の数値部と同じ字形。
//
// 行テキストの共通部品（名前の畳み込み、区間の切り出し）もここに置く。
// 空白入り登録名の照合そのものは本体共有の cmdTrie が担う。

import { foldCaseChar } from '../keyTrie';

/** 軸として指令され得る全体集合（No.001判断済み）。使える軸は settings.axisOrder が決める */
export const STANDARD_AXES: readonly string[] = ['X', 'Y', 'Z', 'A', 'B', 'C', 'I', 'J', 'K', 'U', 'V', 'W', 'R'];

export function isStandardAxis(letter: string): boolean {
    return STANDARD_AXES.includes(letter.toUpperCase());
}

/** コマンドの頭の英字部分（G01 → G、GOTO → GOTO）。無ければ空文字 */
export function headLetters(cmd: string): string {
    return cmd.match(/^[A-Z]+/)?.[0] ?? '';
}

/**
 * 軸ワードの切り出し。対象軸文字（大文字1字の集合）だけを検索する。
 * 対象が空なら何も返さない。
 */
/**
 * 軸ワードを位置つきで切り出す。拾わない表記が前にあっても、
 * 後ろの同じ表記の位置を取り違えないため、文字列だけで返さない。
 */
export function extractAxisWordMatches(
    text: string, targetAxes: ReadonlySet<string>, caseSensitive = false
): { word: string; start: number; end: number; pieces: { text: string; start: number; end: number }[] }[] {
    const letters = new Set([...targetAxes].filter(l => /^[A-Z]$/.test(l)));
    if (letters.size === 0) { return []; }
    const out: { word: string; start: number; end: number; pieces: { text: string; start: number; end: number }[] }[] = [];
    let i = 0;
    while (i < text.length) {
        const ch = text[i];
        const key = caseSensitive ? ch : ch.toUpperCase();
        if (!/^[A-Za-z]$/.test(ch) || !letters.has(key)) { i++; continue; }
        // 区間は軸文字から次の英字まで。空白は区切りとして使わない
        // （区間にも数値にも数えない）。値として何も書かれていなければ
        // 軸ワードではない。
        let j = i + 1;
        while (j < text.length && !/^[A-Za-z]$/.test(text[j])) { j++; }
        if (!/[^ \t]/.test(text.slice(i + 1, j))) { i++; continue; }
        // 区間の中を、数字・点・# 以外の文字（演算子・括弧など）で区切る。
        // 空白は区切りの途中でも素通りする。# を含む区切りは変数参照として
        // 数値に数えず、数字と点だけの区切りを数値として見る
        // （複数あれば全てが対象）。
        const pieces: { text: string; start: number; end: number }[] = [];
        let k = i + 1;
        while (k < j) {
            if (text[k] === ' ' || text[k] === '\t') { k++; continue; }
            if (!/[0-9.#]/.test(text[k])) { k++; continue; }
            const ps = k;
            let piece = '';
            while (k < j) {
                const c = text[k];
                if (c === ' ' || c === '\t') { k++; continue; }
                if (!/[0-9.#]/.test(c)) { break; }
                piece += c; k++;
            }
            if (!piece.includes('#') && /[0-9]/.test(piece)) {
                pieces.push({ text: piece, start: ps, end: k });
            }
        }
        out.push({ word: text.slice(i, j), start: i, end: j, pieces });
        i = j;
    }
    return out;
}

/** keyTrie と同じ大小同一視で名前を畳む（長さは変わらない） */
export function foldName(name: string): string {
    let out = '';
    for (let i = 0; i < name.length; i++) { out += foldCaseChar(name[i]); }
    return out;
}

/** 畳んだ名前 → 辞書の実キー (最初に現れたキーが勝つ)。検査器の準備で共有する */
export function buildKeyByFolded(dict: { [key: string]: unknown } | undefined | null): Map<string, string> {
    const map = new Map<string, string>();
    for (const key of Object.keys(dict || {})) {
        const folded = foldName(key);
        if (!map.has(folded)) { map.set(folded, key); }
    }
    return map;
}

export interface TextSegment {
    text: string;
    start: number; // 元の照合テキスト内での開始位置
}

/** 指定範囲を除いた残り（通常ワードの切り出し対象） */
/** 範囲同士の関係。検査器の各所で同じ形で書かれていたものをここに置く。 */
export interface RangeSpan { start: number; end: number }

/** a と b が重なっているか */
export function rangeOverlaps(a: RangeSpan, b: RangeSpan): boolean {
    return a.start < b.end && b.start < a.end;
}

export function segmentsOutside(text: string, spans: { start: number; end: number }[]): TextSegment[] {
    const segments: TextSegment[] = [];
    let pos = 0;
    for (const span of spans) {
        if (span.start > pos) { segments.push({ text: text.substring(pos, span.start), start: pos }); }
        pos = Math.max(pos, span.end);
    }
    if (pos < text.length) { segments.push({ text: text.substring(pos), start: pos }); }
    return segments;
}

// 帯の形（固定部＋数値＋固定部）。辞書の帯の宣言に書かれた両端の形から
// 取り出す。変数辞書の帯とユーザー変数の帯で共有する。
// 書かれたキーの形を、最後の数値の並びで「固定部 (前) / 数値 / 固定部 (後)」
// に分ける。数値の並びが無ければ null。
export function splitBandForm(text: string): { head: string; digits: string; tail: string } | null {
    const m = /^(.*?)(\d+)(\D*)$/.exec(text);
    if (!m) { return null; }
    return { head: m[1], digits: m[2], tail: m[3] };
}

// 帯の中の数値の書き方。pad はゼロ埋めの桁数 (0 は埋めない)。
export interface BandForm { head: string; tail: string; pad: number }

export function bandNumberText(form: BandForm, n: number): string {
    return form.pad > 0 ? String(n).padStart(form.pad, '0') : String(n);
}

export function bandKeyText(form: BandForm, n: number): string {
    return form.head + bandNumberText(form, n) + form.tail;
}

// キーが帯の形に合うか (桁の書き方は問わない)。合えば数値、合わなければ
// null。先行ゼロ付きのキーも数値として扱う (帯の生成形とは別キー)。
export function bandLooseValue(form: BandForm, key: string): number | null {
    if (!key.startsWith(form.head) || !key.endsWith(form.tail)) { return null; }
    const mid = key.slice(form.head.length, key.length - form.tail.length);
    if (!/^\d+$/.test(mid)) { return null; }
    const n = Number(mid);
    return Number.isSafeInteger(n) ? n : null;
}

// 帯の生成形そのまま (正準形) のときだけ数値を返す。
export function bandCanonicalValue(form: BandForm, key: string): number | null {
    const n = bandLooseValue(form, key);
    if (n === null) { return null; }
    return key === bandKeyText(form, n) ? n : null;
}

