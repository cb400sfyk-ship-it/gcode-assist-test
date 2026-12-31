// commentSpec.ts
// コメント形式の宣言駆動ヘルパー（純粋関数のみ・vscode 非依存）
//
// コメント形式は制御盤ごとに違う（FANUC/OSP/Brother/Haas は () ブロック、
// Siemens/HEIDENHAIN は ; 行コメント、LinuxCNC/FAGOR は両方等）ため、
// 本体コードに決め打ちせず、辞書の blocks.json のペア宣言に役割を付けて読む。
//   { "start": "(", "end": ")", "role": "comment" } … ブロックコメント
//   { "start": ";", "end": "\n", "role": "comment" } … 行コメント
//     （終了が "\n" または空文字 = 行末まで）
// コメントのペアは複数宣言できる。宣言が無い辞書ではコメント処理を
// 一切しない（決め打ちに戻さない）。
// FANUC の ; はコメントではなく EOB 表示記号であり、OSP では使えないため、
// 宣言に無い記号以降を捨てる処理は誤りになる。

export interface CommentSpec {
    start: string;  // コメント開始記号（例: "(" / ";"）
    end: string;    // コメント終了記号。空文字なら行コメント（行末まで）
}

/**
 * blocks.json のペア宣言から、役割がコメントのものを読む。
 * blocks 配列そのものでも、blocks.json の内容（{ blocks: [...] }）でも受ける。
 * 宣言が無ければ空配列。
 */
export function parseCommentSpecs(blocks: any): CommentSpec[] {
    const pairs = Array.isArray(blocks) ? blocks
        : (blocks && Array.isArray(blocks.blocks) ? blocks.blocks : []);
    const specs: CommentSpec[] = [];
    for (const pair of pairs) {
        if (!pair || pair.role !== 'comment') { continue; }
        const { start, end } = pair;
        if (typeof start !== 'string' || start.length === 0) { continue; }
        if (typeof end !== 'string') { continue; }
        specs.push({ start, end: end === '\n' ? '' : end });
    }
    return specs;
}

/** blocks.json のペア宣言を、役割を問わず全て読む（未知の残りから
 * 宣言された範囲を取り除くために使う）。形は parseCommentSpecs と同じ。
 */
/**
 * ペア宣言のうち、形が合わず読み手が黙って除いているものを列挙する。
 * 役割による選別 (コメント以外) は壊れではないので含めない。
 * 読み込み時に構成エラーとして知らせるために使う。
 */
export function blockPairErrors(blocks: any): string[] {
    const pairs = Array.isArray(blocks) ? blocks
        : (blocks && Array.isArray(blocks.blocks) ? blocks.blocks : []);
    const errors: string[] = [];
    pairs.forEach((pair: any, i: number) => {
        if (!pair || typeof pair !== 'object') {
            errors.push(`ペア${i + 1}がオブジェクトではないため除いて読む`);
            return;
        }
        if (typeof pair.start !== 'string' || pair.start.length === 0) {
            errors.push(`ペア${i + 1}は start が空でない文字列ではないため除いて読む`);
            return;
        }
        if (typeof pair.end !== 'string') {
            errors.push(`ペア${i + 1}は end が文字列ではないため除いて読む`);
        }
    });
    return errors;
}

export function parseBlockSpecs(blocks: any): CommentSpec[] {
    const pairs = Array.isArray(blocks) ? blocks
        : (blocks && Array.isArray(blocks.blocks) ? blocks.blocks : []);
    const specs: CommentSpec[] = [];
    for (const pair of pairs) {
        if (!pair) { continue; }
        const { start, end } = pair;
        if (typeof start !== 'string' || start.length === 0) { continue; }
        if (typeof end !== 'string') { continue; }
        specs.push({ start, end: end === '\n' ? '' : end });
    }
    return specs;
}

/** 行コメントの開始記号（複数あれば最初の宣言）。無ければ空文字 */
/**
 * blocks.json のペア宣言から、役割が式のもの（式括弧のペア）を全て読む。
 * blocks 配列そのものでも、blocks.json の内容（{ blocks: [...] }）でも受ける。
 * 宣言が無ければ空配列（式の形は読まない）。コメントのペアと同じく、
 * 式のペアも複数宣言でき、宣言されたものは全て読み手に渡る。
 */
export function parseExpressionPairs(blocks: any): { start: string; end: string }[] {
    const pairs = Array.isArray(blocks) ? blocks
        : (blocks && Array.isArray(blocks.blocks) ? blocks.blocks : []);
    const out: { start: string; end: string }[] = [];
    for (const pair of pairs) {
        if (!pair || pair.role !== 'expression') { continue; }
        const { start, end } = pair;
        if (typeof start !== 'string' || start.length === 0) { continue; }
        if (typeof end !== 'string' || end.length === 0) { continue; }
        out.push({ start, end });
    }
    return out;
}

/**
 * 式括弧のペアを1つだけ要る読み手向け: 宣言順の最初のもの。
 * 宣言が無ければ null。
 */
export function parseExpressionPair(blocks: any): { start: string; end: string } | null {
    return parseExpressionPairs(blocks)[0] ?? null;
}

export interface CommentRange {
    start: number;  // 開始位置（開始記号を含む）
    end: number;    // 終了位置（終了記号を含む。行コメントは行末）
    spec: CommentSpec;  // この範囲を作った宣言
}

/**
 * 行テキスト中のコメント範囲を列挙する。宣言なしは空配列。
 * 複数宣言がある場合は最も早く始まるものを取り、その範囲の内側は
 * 他の宣言で拾わない（; の内側の () や () の内側の ; はコメントの内側）。
 */

export function findCommentRanges(text: string, specs: CommentSpec[]): CommentRange[] {
    if (!specs || specs.length === 0) { return []; }
    const ranges: CommentRange[] = [];
    let pos = 0;
    while (pos < text.length) {
        let best: { spec: CommentSpec; startIdx: number } | null = null;
        for (const spec of specs) {
            const idx = text.indexOf(spec.start, pos);
            if (idx === -1) { continue; }
            if (!best || idx < best.startIdx) { best = { spec, startIdx: idx }; }
        }
        if (!best) { break; }
        const { spec, startIdx } = best;
        if (spec.end === '') {
            ranges.push({ start: startIdx, end: text.length, spec });
            break;
        }
        const endIdx = text.indexOf(spec.end, startIdx + spec.start.length);
        if (endIdx === -1) { break; }  // 閉じていないコメントは範囲にしない（従来の正規表現と同じ）
        ranges.push({ start: startIdx, end: endIdx + spec.end.length, spec });
        pos = endIdx + spec.end.length;
    }
    return ranges;
}

/** コメント部分を除去したテキストを返す。宣言なしはそのまま返す */
/**
 * コメント部分を空白でマスクする（文字数を維持し、波線位置をずらさない）。
 * ブロックコメントは開始・終了記号を残して内側だけ空白化する（従来動作）。
 * 行コメントは開始記号から行末まで空白化する。宣言なしはそのまま返す。
 */
export function maskComments(text: string, specs: CommentSpec[]): string {
    if (!specs || specs.length === 0) { return text; }
    const ranges = findCommentRanges(text, specs);
    if (ranges.length === 0) { return text; }
    const chars = text.split('');
    for (const r of ranges) {
        const innerStart = r.spec.end === '' ? r.start : r.start + r.spec.start.length;
        const innerEnd = r.spec.end === '' ? r.end : r.end - r.spec.end.length;
        for (let i = innerStart; i < innerEnd; i++) { chars[i] = ' '; }
    }
    return chars.join('');
}

/**
 * 行テキスト中の最初のコメントの中身を返す。宣言なし・コメントなしは null。
 * ブロックコメントは開始〜終了記号の内側、行コメントは開始記号以降行末まで。
 * 空のブロックコメント () は中身が無いので次のコメントを探す
 * （従来の /\(([^)]+)\)/ と同じ挙動）。
 */
export function extractCommentContent(text: string, specs: CommentSpec[]): string | null {
    if (!specs || specs.length === 0) { return null; }
    for (const r of findCommentRanges(text, specs)) {
        const innerStart = r.start + r.spec.start.length;
        const innerEnd = r.spec.end === '' ? r.end : r.end - r.spec.end.length;
        const inner = text.substring(innerStart, innerEnd);
        if (inner.length > 0) { return inner; }
    }
    return null;
}

/**
 * コメント内特殊指令のキー。辞書エントリの commentOnly: true 宣言だけで
 * 決める (制御盤名・指令文字列をコードに直書きしない)。宣言は
 * mnemonics.json のエントリに置く想定で、呼び出し側はそのキー集合を渡す。
 * ヒントと色付けがコメント内の指令として読み、検査器も同じ集合を
 * 読み、コメントの外で使われた一致に警告を出す。マクロでは
 * コメントのまま (コメント除去・マスクの経路は変えない)。
 */
export function commentOnlyKeys(keys: string[], dict: { [key: string]: any }): string[] {
    return (keys || []).filter(k => k && dict?.[k]?.commentOnly === true);
}
