//keyTrie.ts
// 辞書キー集合の照合用 trie。色付け (syntaxHighlighter) とカーソル行の
// キー照合 (hintProvider 経由で memoryCache が構築) で共通に使う。
// 巨大な選択正規表現 (40,260キー) は初回コンパイルに 227〜289ms かかる
// ため、キー集合の照合は trie 走査に寄せる。構築は 11〜13ms 程度。
//
// 走査の意味論は「長さ降順の選択正規表現を exec で回す」形と等価:
// 最も早い開始位置で、accept を通る最長キーに一致し、一致の末尾から
// 走査を再開する (一致が採用されなくても再開位置は同じ)。

export interface TrieNode {
    children: Map<string, TrieNode>;
    terminal: boolean;
}

export interface KeyTrie {
    root: TrieNode;
    maxKeyLength: number;
}

// RegExp の 'i' フラグ (u フラグなし) の大文字小文字同一視に合わせる。
// 単純な toLowerCase だと K→k のように正規表現では一致しない組まで
// 一致してしまうため、ECMAScript の Canonicalize と同じ規則を使う:
// 大文字化が1文字でない場合と、非ASCII文字の大文字化がASCIIになる
// 場合は元の文字のままにする。
export function foldCaseChar(ch: string): string {
    const upper = ch.toUpperCase();
    if (upper.length !== 1) { return ch; }
    if (ch.charCodeAt(0) >= 128 && upper.charCodeAt(0) < 128) { return ch; }
    return upper;
}

export function buildKeyTrie(keys: string[]): KeyTrie {
    const root: TrieNode = { children: new Map(), terminal: false };
    let maxKeyLength = 0;
    for (const key of keys) {
        if (!key) { continue; }
        maxKeyLength = Math.max(maxKeyLength, key.length);
        let node = root;
        for (let i = 0; i < key.length; i++) {
            const folded = foldCaseChar(key[i]);
            let next = node.children.get(folded);
            if (!next) {
                next = { children: new Map(), terminal: false };
                node.children.set(folded, next);
            }
            node = next;
        }
        node.terminal = true;
    }
    return { root, maxKeyLength };
}

export interface TrieMatch {
    start: number;
    end: number;
    text: string;
}

// 語の途中にある部分一致を止める境界条件 (ヒント照合用)。
// 色付け側の mode 別境界 (code/var) と同じ考え方で、辞書を混ぜた
// trie でも使える形にしたもの:
// - 英字・_ で始まるキーは、直前が英字・_ なら語の途中 (例 MYVAR 内の Y)。
//   直前の数字は許す (G01X10 の X のように値へ続くアドレス文字がある)。
// - 英字・_ で終わるキーは、直後が英字・_ なら語の途中 (例 TOTAL 内の TO)。
//   直後の数字は許す (VC1 の VC、GOTO100 の GOTO、X10 の X)。
// - 数字で終わるキーは、直後が英数字・_ なら途中 (例 #10000 内の #1000)。
// - . で終わるキー (名前の区切りで終わる形) は、直後が英数字・_ なら途中。
// 演算子などの記号キーは境界を問わない (=、[、$ 等)。
export function hasKeyBoundary(line: string, start: number, end: number): boolean {
    const first = line[start];
    if (/[A-Za-z_]/.test(first) && start > 0 && /[A-Za-z_]/.test(line[start - 1])) {
        return false;
    }
    if (end >= line.length) { return true; }
    const last = line[end - 1];
    const next = line[end];
    if (/[A-Za-z_]/.test(last)) { return !/[A-Za-z_]/.test(next); }
    if (/\d/.test(last)) { return !/[A-Za-z0-9_]/.test(next); }
    if (last === '.') { return !/[A-Za-z0-9_]/.test(next); }
    return true;
}

// line 中の一致を順に onMatch へ渡す。onMatch が false を返したら止める
// (カーソルを含む一致で打ち切るヒント側用)。accept が渡された場合は、
// 開始位置・終了位置の境界条件を通る一致だけを候補にする
// (色付けの mode 別境界用)。空の trie (maxKeyLength 0) では何にも一致しない。
export function scanKeyTrie(
    trie: KeyTrie,
    line: string,
    accept: ((start: number, end: number) => boolean) | undefined,
    onMatch: (match: TrieMatch) => boolean | void
): void {
    const { root, maxKeyLength } = trie;
    let pos = 0;
    while (pos < line.length) {
        let matchedEnd = -1;
        let matchedStart = -1;
        for (let start = pos; start < line.length && matchedEnd < 0; start++) {
            let node: TrieNode | undefined = root.children.get(foldCaseChar(line[start]));
            if (!node) { continue; }
            let best = 0;
            const limit = Math.min(line.length, start + maxKeyLength);
            for (let end = start + 1; end <= limit; end++) {
                if (end > start + 1) {
                    const nextNode: TrieNode | undefined = node.children.get(foldCaseChar(line[end - 1]));
                    if (!nextNode) { break; }
                    node = nextNode;
                }
                if (node.terminal && (!accept || accept(start, end))) { best = end; }
            }
            if (best > 0) {
                matchedStart = start;
                matchedEnd = best;
            }
        }
        if (matchedEnd < 0) { break; }
        if (onMatch({ start: matchedStart, end: matchedEnd, text: line.slice(matchedStart, matchedEnd) }) === false) {
            break;
        }
        pos = matchedEnd;
    }
}
