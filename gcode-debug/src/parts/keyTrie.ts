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
    /** true なら大小を区別して照合する（辞書の settings 宣言で決まる） */
    caseSensitive: boolean;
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

export function buildKeyTrie(keys: string[], caseSensitive = false): KeyTrie {
    const fold = caseSensitive ? (ch: string) => ch : foldCaseChar;
    const root: TrieNode = { children: new Map(), terminal: false };
    let maxKeyLength = 0;
    for (const key of keys) {
        if (!key) { continue; }
        maxKeyLength = Math.max(maxKeyLength, key.length);
        let node = root;
        for (let i = 0; i < key.length; i++) {
            const folded = fold(key[i]);
            let next = node.children.get(folded);
            if (!next) {
                next = { children: new Map(), terminal: false };
                node.children.set(folded, next);
            }
            node = next;
        }
        node.terminal = true;
    }
    return { root, maxKeyLength, caseSensitive };
}

export interface TrieMatch {
    start: number;
    end: number;
    text: string;
}

// 複数の trie を1つに統合する (辞書キーと利用者設定の語を、最長一致の
// 同じ土俵で競わせるため)。元の trie は変更しない: 片側にしか無い
// 部分木はそのまま共有し、重なる部分だけ新しいノードを作る。
// 非 null が1つだけなら、その trie をそのまま返す。
export function mergeKeyTries(tries: (KeyTrie | null)[]): KeyTrie | null {
    const present = tries.filter((t): t is KeyTrie => t !== null);
    if (present.length === 0) { return null; }
    if (present.length === 1) { return present[0]; }
    const mergeNodes = (a: TrieNode, b: TrieNode): TrieNode => {
        const children = new Map<string, TrieNode>();
        for (const [ch, childA] of a.children) {
            const childB = b.children.get(ch);
            children.set(ch, childB ? mergeNodes(childA, childB) : childA);
        }
        for (const [ch, childB] of b.children) {
            if (!a.children.has(ch)) { children.set(ch, childB); }
        }
        return { children, terminal: a.terminal || b.terminal };
    };
    let root = present[0].root;
    let maxKeyLength = present[0].maxKeyLength;
    const caseSensitive = present[0].caseSensitive;
    for (let i = 1; i < present.length; i++) {
        root = mergeNodes(root, present[i].root);
        maxKeyLength = Math.max(maxKeyLength, present[i].maxKeyLength);
    }
    return { root, maxKeyLength, caseSensitive };
}

// [試行B] line の start 位置から始まる最長キー一致の終了位置を返す。
// scanKeyTrie の1開始位置分の意味論 (accept を通る最長) と同じ。
// 一致が無ければ -1。名前形式との統合走査から使う。
export function matchKeyTrieAt(
    trie: KeyTrie,
    line: string,
    start: number,
    accept?: (start: number, end: number) => boolean
): number {
    const { root, maxKeyLength } = trie;
    const fold = trie.caseSensitive ? (ch: string) => ch : foldCaseChar;
    let node: TrieNode | undefined = root.children.get(fold(line[start]));
    if (!node) { return -1; }
    let best = -1;
    const limit = Math.min(line.length, start + maxKeyLength);
    for (let end = start + 1; end <= limit; end++) {
        if (end > start + 1) {
            const nextNode: TrieNode | undefined = node.children.get(fold(line[end - 1]));
            if (!nextNode) { break; }
            node = nextNode;
        }
        if (node.terminal && (!accept || accept(start, end))) { best = end; }
    }
    return best;
}

// line 中の一致を順に onMatch へ渡す。onMatch が false を返したら止める
// (カーソルを含む一致で打ち切るヒント側用)。accept が渡された場合は、
// それを通る一致だけを候補にする (コメント内専用指令の除外等)。
// 空の trie (maxKeyLength 0) では何にも一致しない。
export function scanKeyTrie(
    trie: KeyTrie,
    line: string,
    accept: ((start: number, end: number) => boolean) | undefined,
    onMatch: (match: TrieMatch) => boolean | void
): void {
    const { root, maxKeyLength } = trie;
    const fold = trie.caseSensitive ? (ch: string) => ch : foldCaseChar;
    let pos = 0;
    while (pos < line.length) {
        let matchedEnd = -1;
        let matchedStart = -1;
        for (let start = pos; start < line.length && matchedEnd < 0; start++) {
            let node: TrieNode | undefined = root.children.get(fold(line[start]));
            if (!node) { continue; }
            let best = 0;
            const limit = Math.min(line.length, start + maxKeyLength);
            for (let end = start + 1; end <= limit; end++) {
                if (end > start + 1) {
                    const nextNode: TrieNode | undefined = node.children.get(fold(line[end - 1]));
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
