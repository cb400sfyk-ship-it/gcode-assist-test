// userVariables.ts
// user_variables.json（ローカル/コモン変数の定義データ）の解釈ヘルパー。
// 定義データの構造は制御盤ごとに異なるため、特定の制御盤に決め打ちせず、
// 「range / ranges / patterns / name / token を持つオブジェクト」を定義ノードとして
// 汎用的に収集し、ヒント表示のフォールバック照合と一覧表示への供給に使う。
// user_variables.json が無い環境では呼び出し側が null を渡し、従来動作と同一になる。

export interface UserVariableNode {
    label: string;
    note: string;
    range?: [number, number | null];
    ranges?: [number, number | null][];
    patterns: string[];
    exactName?: string;
}

export interface UserVariableListEntry {
    code: string;
    title: string;
    desc: string;
}

// 定義データとして扱わないトップレベルキー（メタ情報と予約語一覧）
const SKIP_KEYS = new Set(['meta', 'reservedWords']);

function isNumberPair(v: any): v is [number, number | null] {
    return Array.isArray(v) && v.length === 2 && typeof v[0] === 'number' && (typeof v[1] === 'number' || v[1] === null);
}

function toNode(obj: any): UserVariableNode | null {
    const patterns: string[] = Array.isArray(obj.patterns) ? obj.patterns.filter((p: any) => typeof p === 'string') : [];
    const range: [number, number | null] | undefined = isNumberPair(obj.range) ? obj.range : undefined;
    const ranges: [number, number | null][] | undefined = Array.isArray(obj.ranges) ? obj.ranges.filter(isNumberPair) : undefined;
    const exactName: string | undefined = typeof obj.name === 'string' ? obj.name : (typeof obj.token === 'string' ? obj.token : undefined);
    if (!range && (!ranges || ranges.length === 0) && patterns.length === 0 && !exactName) { return null; }
    const label = (typeof obj.name === 'string' && obj.name)
        || (typeof obj.id === 'string' && obj.id)
        || exactName
        || (range ? `#${range[0]}-#${range[1] ?? ''}` : '変数定義');
    return { label, note: typeof obj.note === 'string' ? obj.note : '', range, ranges, patterns, exactName };
}

// アドレス引数対応のグループ（entries を持ち、各要素が letter/address と variable/variables を持つ）
function isAddressGroup(obj: any): boolean {
    return Array.isArray(obj.entries) && obj.entries.length > 0
        && obj.entries.some((e: any) => e && typeof e === 'object'
            && (typeof e.letter === 'string' || typeof e.address === 'string')
            && (e.variable !== undefined || e.variables !== undefined));
}

function walk(value: any, nodes: UserVariableNode[], addressGroups: any[], isRoot: boolean) {
    if (Array.isArray(value)) {
        for (const item of value) { walk(item, nodes, addressGroups, false); }
        return;
    }
    if (value && typeof value === 'object') {
        if (isAddressGroup(value)) { addressGroups.push(value); }
        const node = toNode(value);
        if (node) { nodes.push(node); }
        for (const key of Object.keys(value)) {
            if (isRoot && SKIP_KEYS.has(key)) { continue; }
            walk(value[key], nodes, addressGroups, false);
        }
    }
}

export function collectUserVariableNodes(userVariables: any): UserVariableNode[] {
    const nodes: UserVariableNode[] = [];
    walk(userVariables, nodes, [], true);
    return nodes;
}

// 予約語の一覧を集める。置き場所（ルート直下・カテゴリ内・世代別など）は制御盤で
// 異なり得るため、構造のどこにあっても全て拾い、大文字化して集合にする。
export function collectReservedWords(userVariables: any): Set<string> {
    const words = new Set<string>();
    const visit = (value: any) => {
        if (Array.isArray(value)) {
            for (const item of value) { visit(item); }
            return;
        }
        if (value && typeof value === 'object') {
            for (const key of Object.keys(value)) {
                if (key === 'reservedWords' && Array.isArray(value[key])) {
                    for (const w of value[key]) {
                        if (typeof w === 'string') { words.add(w.toUpperCase()); }
                    }
                } else {
                    visit(value[key]);
                }
            }
        }
    };
    visit(userVariables);
    return words;
}

function describeNode(node: UserVariableNode): { title: string; desc: string } {
    const parts: string[] = [];
    if (node.range) {
        parts.push(`変数番号 #${node.range[0]}〜#${node.range[1] ?? ''}`);
    } else if (node.ranges && node.ranges.length > 0) {
        parts.push('変数番号 ' + node.ranges.map(r => `#${r[0]}〜#${r[1] ?? ''}`).join('、'));
    }
    if (node.note) { parts.push(node.note); }
    return { title: node.label, desc: parts.join(' ') };
}

// トークンに対する定義の照合。全体の優先順位は
// ① 本体辞書の完全一致（呼び出し側で先に判定する。ここでは knownWords として受け取り、
//   ④の発火抑止にのみ使う）→ ② 個別エントリ完全一致（name/token）→ ③ 数値範囲 → ④ 名前パターン（最弱）。
export function findUserVariableDefinition(userVariables: any, token: string, knownWords?: Set<string>): { title: string; desc: string } | null {
    if (!userVariables || !token) { return null; }
    const nodes = collectUserVariableNodes(userVariables);
    const t = token.toUpperCase();

    for (const node of nodes) {
        if (node.exactName && node.exactName.toUpperCase() === t) { return describeNode(node); }
    }

    const numMatch = t.match(/^#(\d+)$/);
    if (numMatch) {
        const n = parseInt(numMatch[1], 10);
        for (const node of nodes) {
            if (node.range && n >= node.range[0] && (node.range[1] === null || n <= node.range[1])) { return describeNode(node); }
            if (node.ranges) {
                for (const r of node.ranges) {
                    if (n >= r[0] && (r[1] === null || n <= r[1])) { return describeNode(node); }
                }
            }
        }
    }

    // ④ 名前パターン（最弱）。①の既知の語と、その制御盤の予約語はユーザ変数名では
    // あり得ないため、パターンでは発火させない（②③の照合には影響しない）。
    const blockedAsUserVariable = (knownWords !== undefined && knownWords.has(t))
        || collectReservedWords(userVariables).has(t);
    if (!blockedAsUserVariable) {
        for (const node of nodes) {
            for (const p of node.patterns) {
                try {
                    if (new RegExp(p, 'i').test(t)) { return describeNode(node); }
                } catch { /* 不正なパターンは無視する */ }
            }
        }
    }
    return null;
}

// 行内候補の抽出は辞書定義基準（No.015）。変数形式は user_variables.json の
// patterns / 個別エントリ名（name・token）/ 数値範囲（range・ranges = #番号）に
// 制御盤ごとに定義済みなので、そこから候補抽出用の正規表現を生成する。
// 本体決め打ちの字形や1文字除外は持たない。辞書に定義が無い形式は拾わない
// （既定字形へのフォールバックもしない）。
function escapeRegExp(s: string): string {
    return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function buildCandidateRegexes(nodes: UserVariableNode[]): RegExp[] {
    const sources = new Set<string>();
    let hasRange = false;
    for (const node of nodes) {
        if (node.exactName) { sources.add(escapeRegExp(node.exactName)); }
        if (node.range || (node.ranges && node.ranges.length > 0)) { hasRange = true; }
        for (const p of node.patterns) {
            // patterns はトークン全体への照合用に ^...$ で書かれている。
            // 行内抽出用に前後のアンカーだけ外す（中身は辞書の定義そのまま）。
            let body = p;
            if (body.startsWith('^')) { body = body.slice(1); }
            if (body.endsWith('$') && !body.endsWith('\\$')) { body = body.slice(0, -1); }
            if (body) {
                // 英数字で終わる形式には後続英数字の否定先読みを付け、VC1000 を
                // VC100 の部分一致で落とさず長い形式へバックトラックさせる。
                // > や \] のような区切り文字で終わる形式（#<name>、R[式]）には付けない。
                const endsWithWord = /[A-Za-z0-9_]$/.test(body) || /[^\\][\]})+*?]$/.test(body);
                sources.add(`(?:${body})${endsWithWord ? '(?![A-Za-z0-9_])' : ''}`);
            }
        }
    }
    // 数値範囲の定義は #番号 形式を意味する（照合側 findUserVariableDefinition と同じ前提）
    if (hasRange) { sources.add('#[0-9]+'); }
    const regexes: RegExp[] = [];
    for (const src of sources) {
        try {
            // 'y' で現在位置に固定して試し、'i' は照合側（patterns 照合）と同じ大文字小文字無視
            regexes.push(new RegExp(src, 'iy'));
        } catch { /* 不正なパターンは無視する（照合側と同じ扱い） */ }
    }
    return regexes;
}

const WORD_CHAR = /[A-Za-z0-9_]/;

// アドレス文字の集合も辞書定義から取る（addressArguments / addressAssignments 等の
// entries の letter・address）。単体のアドレス文字は変数名パターンに一致しても
// アドレスとして扱い、変数ヒントを発火させない。アドレス定義が無い制御盤
// （Siemens 等）では1文字変数がそのまま拾える。
function collectAddressLetters(userVariables: any): Set<string> {
    const groups: any[] = [];
    walk(userVariables, [], groups, true);
    const letters = new Set<string>();
    for (const group of groups) {
        for (const e of group.entries) {
            const letter = typeof e?.letter === 'string' ? e.letter : (typeof e?.address === 'string' ? e.address : '');
            if (letter.length === 1) { letters.add(letter.toUpperCase()); }
        }
    }
    return letters;
}

// 部分一致で拾わないための境界判定。英数字で始まる候補の直前が英数字なら
// より長い語の途中、英数字で終わる候補の直後が英数字なら語の途中なので除外する
// （例: OSP ローカル変数 ^[A-Z][A-Z0-9]{0,3}$ が ABCDE の ABCD だけを拾わない）。
// # で始まる候補は X#100 のような連結でも拾うため直前は問わない。
function hasTokenBoundary(lineText: string, start: number, token: string): boolean {
    if (WORD_CHAR.test(token[0]) && start > 0 && WORD_CHAR.test(lineText[start - 1])) { return false; }
    const end = start + token.length;
    if (WORD_CHAR.test(token[token.length - 1]) && end < lineText.length && WORD_CHAR.test(lineText[end])) { return false; }
    return true;
}

// 行内の変数候補（辞書定義に一致するもの）をカーソルに近い順に試し、
// 定義にヒットした最初のものを返す。
export function findUserVariableHintInLine(lineText: string, charIdx: number, userVariables: any, knownWords?: Set<string>): { token: string; definition: { title: string; desc: string } } | null {
    if (!userVariables) { return null; }
    const nodes = collectUserVariableNodes(userVariables);
    const regexes = buildCandidateRegexes(nodes);
    const addressLetters = collectAddressLetters(userVariables);
    const exactNames = new Set(nodes.filter(n => n.exactName).map(n => n.exactName!.toUpperCase()));
    if (regexes.length === 0) { return null; }
    const candidates: { token: string; distance: number }[] = [];
    let pos = 0;
    while (pos < lineText.length) {
        // 現在位置で全候補形式を試し、境界を満たす最長一致を採る
        // （例: VC1000 はローカル変数形の VC10 ではなく VC 形で拾う）
        let best: string | null = null;
        for (const re of regexes) {
            re.lastIndex = pos;
            const m = re.exec(lineText);
            if (m && m[0].length > 0 && hasTokenBoundary(lineText, pos, m[0])) {
                if (!best || m[0].length > best.length) { best = m[0]; }
            }
        }
        if (best && best.length === 1 && addressLetters.has(best.toUpperCase()) && !exactNames.has(best.toUpperCase())) {
            pos++;
        } else if (best) {
            const start = pos;
            const end = pos + best.length;
            const distance = (charIdx >= start && charIdx <= end) ? 0 : Math.min(Math.abs(charIdx - start), Math.abs(charIdx - end));
            candidates.push({ token: best, distance });
            pos = end;
        } else {
            pos++;
        }
    }
    candidates.sort((a, b) => a.distance - b.distance);
    for (const c of candidates) {
        const definition = findUserVariableDefinition(userVariables, c.token, knownWords);
        if (definition) { return { token: c.token.toUpperCase(), definition }; }
    }
    return null;
}

// 変数タブ一覧用のエントリ（カテゴリ定義＋アドレス引数対応の個別エントリ）を組み立てる。
export function buildUserVariableListEntries(userVariables: any): UserVariableListEntry[] {
    if (!userVariables) { return []; }
    const nodes: UserVariableNode[] = [];
    const addressGroups: any[] = [];
    walk(userVariables, nodes, addressGroups, true);

    const entries: UserVariableListEntry[] = [];
    const seen = new Set<string>();
    const push = (code: string, title: string, desc: string) => {
        if (!code || seen.has(code)) { return; }
        seen.add(code);
        entries.push({ code, title, desc });
    };

    for (const node of nodes) {
        let code: string;
        if (node.exactName) { code = node.exactName; }
        else if (node.range) { code = `#${node.range[0]}-#${node.range[1] ?? ''}`; }
        else { code = node.label; }
        push(code, node.label !== code ? node.label : '', node.note);
    }

    for (const group of addressGroups) {
        const groupNote = typeof group.note === 'string' ? group.note : '';
        for (const e of group.entries) {
            if (!e || typeof e !== 'object') { continue; }
            const letter = typeof e.letter === 'string' ? e.letter : (typeof e.address === 'string' ? e.address : '');
            if (!letter) { continue; }
            let code: string | null = null;
            if (typeof e.variable === 'number') { code = `#${e.variable}`; }
            else if (typeof e.variable === 'string') { code = e.variable; }
            else if (Array.isArray(e.variables) && e.variables.length > 0) { code = `#${e.variables[0]}-#${e.variables[e.variables.length - 1]}`; }
            if (!code) { continue; }
            const desc = (typeof e.note === 'string' && e.note) || (typeof e.condition === 'string' && e.condition) || groupNote;
            push(code, `アドレス ${letter}`, desc);
        }
    }
    return entries;
}
