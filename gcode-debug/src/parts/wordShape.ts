// wordShape.ts
// ワード字形の共通定義（No.013）。箇所ごとに散っていた正規表現をここへ寄せ、
// 用途ごとの差異はこのファイルのコメントで明示する。VS Code API 非依存。
//
// 字形の使い分け:
// - 軸ワード: 対象軸文字1字＋次の英字までの区間。対象は settings.axisRules
//   定義済み軸と標準軸13字（未定義軸検出用）の和集合だけ。全アルファベットは
//   検索しない。空白は区切りとして使わない。切り出した区間（軸語）が
//   材料であり、その中身の判定はここではしない。
//   切り出す範囲は呼び出し側が決める
//   （軸検査は辞書と一致した範囲を除いた残りに対して呼ぶ）。
// - 数値の判定と演算記号の照合: 材料に対して並列に行う組。演算記号の
//   照合は settings の宣言から来た記号だけを材料の中で探し、数値の
//   判定は演算記号で分かれた部分をプラットフォームの数値処理へ渡して
//   成立するかと値を得る。どちらも相手の入力を切らない。結果の使い方は
//   呼び出し側の判定（小数点・字形・値の照合）が決める。
// - スペーステンプレートの数値プレースホルダ '__': マクロ引数の数値部と同じ字形。
//
// 行テキストの共通部品（名前の畳み込み、区間の切り出し）もここに置く。
// 空白入り登録名の照合そのものは本体共有の cmdTrie が担う。

import { foldCaseChar } from './keyTrie';

/** 軸として指令され得る全体集合（No.001判断済み）。使える軸は settings.axisOrder が決める */
export const STANDARD_AXES: readonly string[] = ['X', 'Y', 'Z', 'A', 'B', 'C', 'I', 'J', 'K', 'U', 'V', 'W', 'R'];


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
): { word: string; start: number; end: number }[] {
    const letters = new Set([...targetAxes].filter(l => /^[A-Z]$/.test(l)));
    if (letters.size === 0) { return []; }
    const out: { word: string; start: number; end: number }[] = [];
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
        out.push({ word: text.slice(i, j), start: i, end: j });
        i = j;
    }
    return out;
}

/**
 * 演算記号の照合: 材料の中で、宣言された演算記号と合う範囲を探す。
 * 記号同士が重なる場合は長い方を優先する（最長一致）。相手の処理の
 * 入力を切るためのものではなく、結果の範囲だけを返す。
 */
export function findOperatorSpans(
    material: string, symbols: readonly string[]
): { start: number; end: number }[] {
    const sorted = [...new Set(symbols)].filter(s => s.length > 0)
        .sort((a, b) => b.length - a.length);
    const spans: { start: number; end: number }[] = [];
    if (sorted.length === 0) { return spans; }
    let pos = 0;
    while (pos < material.length) {
        const hit = sorted.find(s => material.startsWith(s, pos));
        if (hit) {
            spans.push({ start: pos, end: pos + hit.length });
            pos += hit.length;
        } else { pos++; }
    }
    return spans;
}

/**
 * 数値の判定: 材料をプラットフォームの数値処理に渡し、成立するかと
 * 値を返す。それだけをする。材料が無ければ成立しない。
 */
export function judgeNumber(material: string): { stands: boolean; value: number } {
    if (material === '') { return { stands: false, value: NaN }; }
    const value = Number(material);
    return { stands: !Number.isNaN(value), value };
}

/** 材料のうち、演算記号の外にある部分1つと、その数値の判定結果 */
export interface MaterialPart {
    text: string; // 空白を除いた材料（数値の判定へ渡した形）
    start: number; // 材料内での範囲（前後の空白を除いた位置）
    end: number;
    stands: boolean; // 数値として成立するか
    value: number;
}

/**
 * 材料に対する並列の組: 演算記号の照合と数値の判定を、同じ材料に
 * 対して行う。演算記号の範囲は切り分けにだけ使い、数値の判定は
 * 演算記号の外にある部分ごとにプラットフォームへ渡す。部分の中の
 * 空白は材料に数えない（軸語の区間と同じ扱い）。
 */
export function judgeMaterial(
    material: string, operatorSymbols: readonly string[]
): { operatorSpans: { start: number; end: number }[]; parts: MaterialPart[] } {
    const operatorSpans = findOperatorSpans(material, operatorSymbols);
    const parts: MaterialPart[] = [];
    for (const seg of segmentsOutside(material, operatorSpans)) {
        const text = seg.text.replace(/[ \t]/g, '');
        if (text === '') { continue; }
        const first = seg.text.search(/[^ \t]/);
        const last = seg.text.length - seg.text.match(/[ \t]*$/)![0].length;
        const j = judgeNumber(text);
        parts.push({
            text,
            start: seg.start + first,
            end: seg.start + last,
            stands: j.stands,
            value: j.value,
        });
    }
    return { operatorSpans, parts };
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

function bandNumberText(form: BandForm, n: number): string {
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

