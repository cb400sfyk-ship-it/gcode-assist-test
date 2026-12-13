// userVariables.ts
// user_variables.json（ローカル/コモン変数の定義データ）の解釈ヘルパー。
// 定義データの構造は制御盤ごとに異なるため、特定の制御盤に決め打ちせず、
// 「range / ranges / patterns / name / token を持つオブジェクト」を定義ノードとして
// 汎用的に収集し、ヒント表示のフォールバック照合と一覧表示への供給に使う。
// user_variables.json が無い環境では呼び出し側が null を渡し、従来動作と同一になる。

export interface UserVariableNode {
    label: string;
    // 編集画面で付けた表示タイトル (title キー)。無ければ label 由来の既定表示。
    title?: string;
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
    // 'usageNote' はユーザが独自に決めた使い方の説明専用メモ。
    // ローカル/コモン変数の動作・範囲 (カテゴリ定義) とは別物。
    kind: 'definition' | 'usageNote';
}

// 定義データとして扱わないトップレベルキー（メタ情報と予約語一覧）
const SKIP_KEYS = new Set(['meta', 'reservedWords', 'usageNotes']);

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
    // desc キーは表示説明の上書き (note が無いのに condition / グループ note で
    // 表示されていた説明を空にした場合など)。あれば note より優先する。
    const note = typeof obj.desc === 'string' ? obj.desc : (typeof obj.note === 'string' ? obj.note : '');
    return { label, title: typeof obj.title === 'string' && obj.title ? obj.title : undefined, note, range, ranges, patterns, exactName };
}

// アドレス引数対応のグループ（entries を持ち、各要素が letter/address と variable/variables を持つ）
function isAddressGroup(obj: any): boolean {
    return Array.isArray(obj.entries) && obj.entries.length > 0
        && obj.entries.some((e: any) => e && typeof e === 'object'
            && (typeof e.letter === 'string' || typeof e.address === 'string')
            && (e.variable !== undefined || e.variables !== undefined));
}

interface WalkedNode { node: UserVariableNode; target: any; path: string; }
interface WalkedAddressGroup { group: any; path: string; }

function walkWithPath(value: any, nodes: WalkedNode[], addressGroups: WalkedAddressGroup[], isRoot: boolean, path: string) {
    if (Array.isArray(value)) {
        value.forEach((item, i) => walkWithPath(item, nodes, addressGroups, false, `${path}[${i}]`));
        return;
    }
    if (value && typeof value === 'object') {
        if (isAddressGroup(value)) { addressGroups.push({ group: value, path }); }
        const node = toNode(value);
        if (node) { nodes.push({ node, target: value, path: path || '(root)' }); }
        for (const key of Object.keys(value)) {
            if (isRoot && SKIP_KEYS.has(key)) { continue; }
            walkWithPath(value[key], nodes, addressGroups, false, path ? `${path}.${key}` : key);
        }
    }
}

function collectWalked(userVariables: any): { nodes: WalkedNode[]; addressGroups: WalkedAddressGroup[] } {
    const nodes: WalkedNode[] = [];
    const addressGroups: WalkedAddressGroup[] = [];
    walkWithPath(userVariables, nodes, addressGroups, true, '');
    return { nodes, addressGroups };
}

export function collectUserVariableNodes(userVariables: any): UserVariableNode[] {
    return collectWalked(userVariables).nodes.map(w => w.node);
}

// 使い方メモ (usageNotes)。user_variables.json トップレベルの説明専用キーで、
// [{ code, title, desc }] の配列。マクロエンジンはこのキーを読まない
// (compileUserVariables は既知の定義キーだけを読む) ため、実行意味論には
// 一切影響しない。形式が壊れている場合は保存経路で明示エラーにするため、
// ここでは検証付きで取り出す (表示経路では壊れた要素だけ読み飛ばす)。
export interface UserVariableUsageNote { code: string; title: string; desc: string; target: any; index: number; }

export function collectUsageNotes(userVariables: any): UserVariableUsageNote[] {
    const raw = userVariables?.usageNotes;
    if (!Array.isArray(raw)) { return []; }
    const notes: UserVariableUsageNote[] = [];
    raw.forEach((e: any, index: number) => {
        if (e && typeof e === 'object' && typeof e.code === 'string' && e.code.trim() !== '') {
            notes.push({
                code: e.code,
                title: typeof e.title === 'string' ? e.title : '',
                desc: typeof e.desc === 'string' ? e.desc : '',
                target: e,
                index
            });
        }
    });
    return notes;
}

export function findUsageNote(userVariables: any, code: string): UserVariableUsageNote | null {
    if (!code) { return null; }
    const upper = code.toUpperCase();
    return collectUsageNotes(userVariables).find(n => n.code.toUpperCase() === upper) ?? null;
}

function assertUsageNotesShape(userVariables: any): void {
    const raw = userVariables?.usageNotes;
    if (raw === undefined) { return; }
    if (!Array.isArray(raw)) {
        throw new Error('user_variables.json の usageNotes は配列でなければならないため保存を中止しました');
    }
    const seen = new Set<string>();
    for (const e of raw) {
        if (!e || typeof e !== 'object' || Array.isArray(e) || typeof e.code !== 'string' || e.code.trim() === ''
            || (e.title !== undefined && typeof e.title !== 'string')
            || (e.desc !== undefined && typeof e.desc !== 'string')) {
            throw new Error('user_variables.json の usageNotes に不正な要素があるため保存を中止しました (各要素は { code, title, desc } です)');
        }
        const upper = e.code.toUpperCase();
        if (seen.has(upper)) {
            throw new Error(`user_variables.json の usageNotes に ${e.code} が重複しているため保存を中止しました`);
        }
        seen.add(upper);
    }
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
    return { title: node.title || node.label, desc: parts.join(' ') };
}

// トークンに対する定義の照合。全体の優先順位は
// ① 本体辞書の完全一致（呼び出し側で先に判定する。ここでは knownWords として受け取り、
//   ④の発火抑止にのみ使う）→ ② 個別エントリ完全一致（name/token）→ ③ 数値範囲 → ④ 名前パターン（最弱）。
export function findUserVariableDefinition(userVariables: any, token: string, knownWords?: Set<string>): { title: string; desc: string } | null {
    if (!userVariables || !token) { return null; }
    const nodes = collectUserVariableNodes(userVariables);
    const t = token.toUpperCase();

    let definition: { title: string; desc: string } | null = null;
    for (const node of nodes) {
        if (node.exactName && node.exactName.toUpperCase() === t) { definition = describeNode(node); break; }
    }

    const numMatch = t.match(/^#(\d+)$/);
    if (!definition && numMatch) {
        const n = parseInt(numMatch[1], 10);
        for (const node of nodes) {
            if (node.range && n >= node.range[0] && (node.range[1] === null || n <= node.range[1])) { definition = describeNode(node); break; }
            if (node.ranges) {
                for (const r of node.ranges) {
                    if (n >= r[0] && (r[1] === null || n <= r[1])) { definition = describeNode(node); break; }
                }
                if (definition) { break; }
            }
        }
    }

    // ④ 名前パターン（最弱）。①の既知の語と、その制御盤の予約語はユーザ変数名では
    // あり得ないため、パターンでは発火させない（②③の照合には影響しない）。
    if (!definition) {
        const blockedAsUserVariable = (knownWords !== undefined && knownWords.has(t))
            || collectReservedWords(userVariables).has(t);
        if (!blockedAsUserVariable) {
            for (const node of nodes) {
                for (const p of node.patterns) {
                    try {
                        if (new RegExp(p, 'i').test(t)) { definition = describeNode(node); break; }
                    } catch { /* 不正なパターンは無視する */ }
                }
                if (definition) { break; }
            }
        }
    }

    // 使い方メモがあれば、カテゴリ定義と併記する。メモはユーザが独自に
    // 決めた使い方の説明で、変数の動作・範囲そのものではないことが
    // 分かるよう【使い方メモ】を付ける。定義に当たらなくてもメモだけで出す。
    const note = findUsageNote(userVariables, token);
    if (note) {
        const memoDesc = ['【使い方メモ】' + (note.desc || note.title), definition?.desc].filter(Boolean).join(' ');
        return { title: note.title || definition?.title || note.code, desc: memoDesc };
    }
    return definition;
}

// 行内候補の抽出は辞書定義基準（No.015）。変数形式は user_variables.json の
// patterns / 個別エントリ名（name・token）/ 数値範囲（range・ranges = #番号）に
// 制御盤ごとに定義済みなので、そこから候補抽出用の正規表現を生成する。
// 本体決め打ちの字形や1文字除外は持たない。辞書に定義が無い形式は拾わない
// （既定字形へのフォールバックもしない）。
function escapeRegExp(s: string): string {
    return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function buildCandidateRegexes(nodes: UserVariableNode[], usageNotes: UserVariableUsageNote[] = []): RegExp[] {
    const sources = new Set<string>();
    let hasRange = false;
    // 使い方メモのコード自体も候補形式にする (カテゴリのパターンに
    // 当たらない名前でも、メモを登録した変数はヒントに出る)。
    for (const note of usageNotes) { sources.add(escapeRegExp(note.code)); }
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
    const groups = collectWalked(userVariables).addressGroups.map(w => w.group);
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
    const usageNotes = collectUsageNotes(userVariables);
    const regexes = buildCandidateRegexes(nodes, usageNotes);
    const addressLetters = collectAddressLetters(userVariables);
    const exactNames = new Set([...nodes.filter(n => n.exactName).map(n => n.exactName!.toUpperCase()),
        ...usageNotes.map(n => n.code.toUpperCase())]);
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

// ユーザ変数タブ一覧・編集保存で共通に使うエントリ。
// code / title / desc は表示項目で、target が書き戻し先の定義ノード
// (カテゴリ定義オブジェクト、またはアドレス対応 entries の要素) そのもの。
// 構造 (range / patterns / scope 等) と未知キーは target に触れない限り保持される。
export interface UserVariableEditableEntry {
    code: string;
    title: string;
    desc: string;
    // title キーが無いときの既定表示。保存時にこの値 (または code / label) と
    // 同じタイトルなら title キーを書かず、既存の上書きがあれば消して既定に戻す。
    defaultTitle: string;
    label: string;
    path: string;
    target: any;
    kind: 'node' | 'address' | 'usageNote';
}

export function collectUserVariableEditableEntries(userVariables: any): UserVariableEditableEntry[] {
    if (!userVariables) { return []; }
    const { nodes, addressGroups } = collectWalked(userVariables);
    const entries: UserVariableEditableEntry[] = [];

    for (const { node, target, path } of nodes) {
        let code: string;
        if (node.exactName) { code = node.exactName; }
        else if (node.range) { code = `#${node.range[0]}-#${node.range[1] ?? ''}`; }
        else { code = node.label; }
        const defaultTitle = node.label !== code ? node.label : '';
        entries.push({
            code,
            title: node.title || defaultTitle,
            desc: node.note,
            defaultTitle,
            label: node.label,
            path,
            target,
            kind: 'node'
        });
    }

    for (const { group, path } of addressGroups) {
        const groupNote = typeof group.note === 'string' ? group.note : '';
        group.entries.forEach((e: any, i: number) => {
            if (!e || typeof e !== 'object') { return; }
            const letter = typeof e.letter === 'string' ? e.letter : (typeof e.address === 'string' ? e.address : '');
            if (!letter) { return; }
            let code: string | null = null;
            if (typeof e.variable === 'number') { code = `#${e.variable}`; }
            else if (typeof e.variable === 'string') { code = e.variable; }
            else if (Array.isArray(e.variables) && e.variables.length > 0) { code = `#${e.variables[0]}-#${e.variables[e.variables.length - 1]}`; }
            if (!code) { return; }
            const defaultTitle = `アドレス ${letter}`;
            const desc = typeof e.desc === 'string' ? e.desc
                : ((typeof e.note === 'string' && e.note) || (typeof e.condition === 'string' && e.condition) || groupNote);
            entries.push({
                code,
                title: (typeof e.title === 'string' && e.title) || defaultTitle,
                desc,
                defaultTitle,
                label: defaultTitle,
                path: `${path}.entries[${i}]`,
                target: e,
                kind: 'address'
            });
        });
    }

    // 使い方メモは定義の後に並べる。同一 code の定義エントリとは別件として
    // 両方載せ、kind で区別する (表示側で【使い方メモ】バッジを付ける)。
    for (const note of collectUsageNotes(userVariables)) {
        entries.push({
            code: note.code,
            title: note.title,
            desc: note.desc,
            defaultTitle: '',
            label: '使い方メモ',
            path: `usageNotes[${note.index}]`,
            target: note.target,
            kind: 'usageNote'
        });
    }
    return entries;
}

// ユーザ変数タブ一覧用のエントリ (カテゴリ定義＋アドレス引数対応の個別エントリ)。
// 同一 code が複数定義にある場合は先勝ちで1件だけ載せる (従来の表示と同じ)。
export function buildUserVariableListEntries(userVariables: any): UserVariableListEntry[] {
    const entries: UserVariableListEntry[] = [];
    const seen = new Set<string>();
    for (const entry of collectUserVariableEditableEntries(userVariables)) {
        if (!entry.code) { continue; }
        // 同一 code の定義は先勝ちで1件。使い方メモは定義とは別件として載せる。
        const key = entry.code.toUpperCase() + '\0' + (entry.kind === 'usageNote' ? 'usageNote' : 'definition');
        if (seen.has(key)) { continue; }
        seen.add(key);
        entries.push({
            code: entry.code, title: entry.title, desc: entry.desc,
            kind: entry.kind === 'usageNote' ? 'usageNote' : 'definition'
        });
    }
    return entries;
}

// コードがその制御盤のローカル/コモン変数として定義されているか。
// 使い方メモは実在するユーザ変数に対してだけ付けられる (G01 等の
// 別種コードや範囲外番号へのメモは、説明の付け先として誤りなので弾く)。
function isUserVariableCode(userVariables: any, code: string, entries: UserVariableEditableEntry[]): boolean {
    const upper = code.toUpperCase();
    if (collectReservedWords(userVariables).has(upper)) { return false; }
    if (entries.some(e => e.kind !== 'usageNote' && e.code.toUpperCase() === upper)) { return true; }
    const nodes = collectUserVariableNodes(userVariables);
    const numMatch = upper.match(/^#(\d+)$/);
    if (numMatch) {
        const n = parseInt(numMatch[1], 10);
        for (const node of nodes) {
            if (node.range && n >= node.range[0] && (node.range[1] === null || n <= node.range[1])) { return true; }
            if (node.ranges?.some(r => n >= r[0] && (r[1] === null || n <= r[1]))) { return true; }
        }
        return false;
    }
    for (const node of nodes) {
        for (const pattern of node.patterns) {
            try {
                if (new RegExp(pattern, 'i').test(code)) { return true; }
            } catch { /* 不正なパターンは無視する */ }
        }
    }
    return false;
}

// 編集画面・取込の平らな項目 (code / title / desc) を書き戻す。
// ローカル/コモン変数の動作・範囲は制御盤で決まっており、この保存で
// 変わることはない。保存できるのは説明だけ:
// - カテゴリ定義 (kind='definition'): 既存定義ノードの title / desc 書き戻し。
//   対応付けは表示 code の完全一致 (大文字小文字無視)。カテゴリ label でも引ける。
//   同一 code が複数あれば title / desc の一致で絞る。タブ一覧は同一 code
//   先勝ち表示なので、表示されている先頭定義に title / desc のどちらかが
//   一致すればそれを対象にする。どちらにも一致せず絞れなければ明示エラー
//   (表示されていない後続定義はこの保存経路では編集できない)。
//   対応する定義が無い新規追加は明示エラー (定義構造は平らな項目からは
//   作れないため、構造の追加は user_variables.json 直接編集かマクロ側の辞書編集)。
// - 使い方メモ (kind='usageNote'): 個別変数 (#500 等) に対してユーザが
//   独自に決めた使い方を usageNotes へ説明専用エントリとして保存する。
//   対象はその制御盤のユーザ変数として定義されているコードだけ。
//   既存メモがあれば更新、無ければ新規追加する。定義構造には触れない。
// - kind 未指定 (区分欄の無い旧Excel等): 既存エントリ (定義・メモ) への
//   対応付けを先に試し、対応が無くユーザ変数コードなら使い方メモとして
//   新規追加する。定義とメモの両方に一致して絞れない場合は明示エラー
//   (区分を明示すれば保存できる)。
// - example / format / conflicts / macroArgs 等、対応項目が無い欄に値が
//   ある項目は明示エラー (黙って落とさない)。
// 検証・対応付けは全項目分を先に済ませ、エラー時は1件も書き換えない。
export function applyUserVariableEdits(userVariables: any, items: any[]): void {
    if (!userVariables || typeof userVariables !== 'object') {
        throw new Error('user_variables.json が無いためユーザ変数の説明を保存できません (新規作成はこの保存経路では行いません)');
    }
    assertUsageNotesShape(userVariables);
    const entries = collectUserVariableEditableEntries(userVariables);
    const extraFields = ['example', 'exampleStyle', 'checkSpace',
        'formatRequired', 'formatPreRequired', 'formatPreOptional', 'formatPostRequired',
        'formatOptional', 'formatSuffix', 'formatRequireOneOf',
        'conflictsAnywhere', 'conflictsPreForbidden', 'conflictsPostForbidden', 'conflictsAlone',
        'macroArgsRequired', 'macroArgsOptional', 'macroArgsAllowedValues', 'customColor'];

    type Resolved = { item: any; entry?: UserVariableEditableEntry; newUsageNoteCode?: string };
    const resolved: Resolved[] = [];
    for (const item of items) {
        const code = typeof item?.code === 'string' ? item.code.trim() : '';
        if (!code) {
            throw new Error('コード名が無いユーザ変数項目があるため保存を中止しました');
        }
        const filled = extraFields.filter(f => {
            const v = item[f];
            return v !== undefined && v !== null && v !== '' && v !== false;
        });
        if (filled.length > 0) {
            throw new Error(`ユーザ変数 ${code} には対応項目が無い欄 (${filled.join(', ')}) に値があるため保存を中止しました (保存できるのはタイトルと説明だけです)`);
        }
        const kind = item.userVariableKind;
        if (kind !== undefined && kind !== '' && kind !== 'usageNote' && kind !== 'definition') {
            throw new Error(`ユーザ変数 ${code} の区分 (${kind}) が不正なため保存を中止しました (使い方メモ / カテゴリ定義のいずれかを明示してください)`);
        }
        const upper = code.toUpperCase();

        if (kind === 'usageNote') {
            const existing = entries.find(e => e.kind === 'usageNote' && e.code.toUpperCase() === upper);
            if (existing) {
                resolved.push({ item, entry: existing });
            } else if (isUserVariableCode(userVariables, code, entries)) {
                resolved.push({ item, newUsageNoteCode: code });
            } else {
                throw new Error(`使い方メモの対象 ${code} はこの制御盤のローカル/コモン変数として定義されていないため保存を中止しました`);
            }
            continue;
        }

        let candidates = entries.filter(e => e.code.toUpperCase() === upper
            && (kind !== 'definition' || e.kind !== 'usageNote'));
        if (candidates.length === 0 && kind !== 'definition') {
            // label 一致はカテゴリ定義だけ (使い方メモの label は区分名)
            candidates = entries.filter(e => e.kind !== 'usageNote' && e.label.toUpperCase() === upper);
        } else if (candidates.length === 0) {
            candidates = entries.filter(e => e.kind !== 'usageNote' && e.label.toUpperCase() === upper);
        }
        if (candidates.length === 0) {
            if (kind !== 'definition' && isUserVariableCode(userVariables, code, entries)) {
                // 個別変数への新規の使い方メモ
                resolved.push({ item, newUsageNoteCode: code });
                continue;
            }
            throw new Error(`ユーザ変数 ${code} に対応する定義が user_variables.json に無いため保存を中止しました (定義の新規追加はこの保存経路では行いません。個別変数の使い方は使い方メモとして保存できます)`);
        }
        if (candidates.length > 1) {
            const title = typeof item.title === 'string' ? item.title.trim() : '';
            const desc = typeof item.desc === 'string' ? item.desc : '';
            const narrowed = candidates.filter(e =>
                (title !== '' && (title === e.title || title === e.defaultTitle || title.toUpperCase() === e.code.toUpperCase()))
                || desc === e.desc);
            const hasUsageNote = candidates.some(e => e.kind === 'usageNote');
            if (narrowed.length === 1) {
                candidates = narrowed;
            } else if (!hasUsageNote && narrowed.includes(candidates[0])) {
                // タブに表示されている先頭定義への編集として扱う
                // (例: Brother spec1/spec2 で同じ #番号・同じアドレス文字)。
                candidates = [candidates[0]];
            } else {
                throw new Error(`ユーザ変数 ${code} は複数の項目 (${candidates.map(e => e.path).join(', ')}) に一致し、タイトル/説明でも絞れないため保存を中止しました (区分欄で使い方メモ / カテゴリ定義を明示してください)`);
            }
        }
        resolved.push({ item, entry: candidates[0] });
    }

    // 同一対象への複数項目は先頭の項目を最終結果にする
    // (他の辞書タイプの保存と同じ扱い)。
    const applied = new Set<any>();
    for (const { item, entry, newUsageNoteCode } of resolved) {
        const title = typeof item.title === 'string' ? item.title.trim() : '';
        const desc = typeof item.desc === 'string' ? item.desc : '';

        if (newUsageNoteCode !== undefined) {
            const key = 'usageNote:' + newUsageNoteCode.toUpperCase();
            if (applied.has(key)) { continue; }
            applied.add(key);
            if (!Array.isArray(userVariables.usageNotes)) { userVariables.usageNotes = []; }
            userVariables.usageNotes.push({ code: newUsageNoteCode, title, desc });
            continue;
        }
        if (!entry || applied.has(entry.target)) { continue; }
        applied.add(entry.target);
        const target = entry.target;

        if (entry.kind === 'usageNote') {
            // 説明専用エントリ。未知キーは保持し、code の表記も変えない。
            target.title = title;
            target.desc = desc;
            continue;
        }
        if (title === '' || title === entry.defaultTitle || title === entry.label
            || title.toUpperCase() === entry.code.toUpperCase()) {
            delete target.title;
        } else {
            target.title = title;
        }
        if (desc !== entry.desc) {
            const fallback = entry.kind === 'address'
                && ((typeof target.condition === 'string' && target.condition !== '')
                    || entry.desc !== (typeof target.note === 'string' ? target.note : ''));
            if (desc === '' && fallback) {
                // condition / グループ note 由来の表示を空にする上書き。
                // note 自体は定義の一部なので消さない。
                target.desc = '';
            } else if (desc === '') {
                delete target.note;
                delete target.desc;
            } else {
                target.note = desc;
                delete target.desc;
            }
        }
    }
}
