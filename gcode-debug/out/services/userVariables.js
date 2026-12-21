"use strict";
// userVariables.ts
// user_variables.json（ローカル/コモン変数の定義データ）の解釈ヘルパー。
// 定義データの構造は制御盤ごとに異なるため、特定の制御盤に決め打ちせず、
// 「range / ranges / patterns / name / token を持つオブジェクト」を定義ノードとして
// 汎用的に収集し、ヒント表示のフォールバック照合と一覧表示への供給に使う。
// user_variables.json が無い環境では呼び出し側が null を渡し、従来動作と同一になる。
Object.defineProperty(exports, "__esModule", { value: true });
exports.collectUserVariableDeclarationErrors = collectUserVariableDeclarationErrors;
exports.collectUserVariableNodes = collectUserVariableNodes;
exports.collectUsageNotes = collectUsageNotes;
exports.findUsageNote = findUsageNote;
exports.assertUsageNotesShape = assertUsageNotesShape;
exports.findUserVariableDefinition = findUserVariableDefinition;
exports.findUserVariableRangesInLine = findUserVariableRangesInLine;
exports.findUserVariableHintInLine = findUserVariableHintInLine;
exports.collectUserVariableEditableEntries = collectUserVariableEditableEntries;
exports.buildUserVariableListEntries = buildUserVariableListEntries;
exports.applyUserVariableEdits = applyUserVariableEdits;
const wordShape_1 = require("../coreModule/errorChecker/wordShape");
// 定義データとして扱わないトップレベルキー（メタ情報と予約語一覧）
const SKIP_KEYS = new Set(['meta', 'reservedWords', 'usageNotes']);
// 帯の宣言1件 ([始まりのキー, 終わりのキー]。終わりは null で上限なし) を
// 読む。形が合わない宣言は読み飛ばす (このモジュールの従来の扱い)。
function parseBand(raw) {
    if (!Array.isArray(raw) || raw.length !== 2 || typeof raw[0] !== 'string') {
        return null;
    }
    if (raw[1] !== null && typeof raw[1] !== 'string') {
        return null;
    }
    const start = (0, wordShape_1.splitBandForm)(raw[0]);
    if (!start) {
        return null;
    }
    const from = Number(start.digits);
    if (!Number.isSafeInteger(from)) {
        return null;
    }
    let to = null;
    if (raw[1] !== null) {
        const end = (0, wordShape_1.splitBandForm)(raw[1]);
        if (!end || end.head !== start.head || end.tail !== start.tail) {
            return null;
        }
        to = Number(end.digits);
        if (!Number.isSafeInteger(to) || from > to) {
            return null;
        }
    }
    return {
        head: start.head.toUpperCase(), tail: start.tail.toUpperCase(),
        from, to, fromText: raw[0], toText: raw[1]
    };
}
function toNode(obj, errors, path) {
    const patterns = [];
    if (Array.isArray(obj.patterns)) {
        for (const p of obj.patterns) {
            if (typeof p !== 'string') {
                errors?.push(`${path} のパターン ${JSON.stringify(p)} は文字列ではないため除いて読む`);
                continue;
            }
            try {
                new RegExp(p);
            }
            catch {
                errors?.push(`${path} のパターン ${JSON.stringify(p)} は正規表現として不正なため無視する`);
                continue;
            }
            patterns.push(p);
        }
    }
    const bands = [];
    const single = parseBand(obj.range);
    // 帯の宣言は配列の形のものだけ。文字列など別用途の range 欄は対象外。
    if (Array.isArray(obj.range) && !single) {
        errors?.push(`${path} の帯 ${JSON.stringify(obj.range)} は形が合わないため読み飛ばす`);
    }
    if (single) {
        bands.push(single);
    }
    if (Array.isArray(obj.ranges)) {
        for (const raw of obj.ranges) {
            const band = parseBand(raw);
            if (band) {
                bands.push(band);
            }
            else {
                errors?.push(`${path} の帯 ${JSON.stringify(raw)} は形が合わないため読み飛ばす`);
            }
        }
    }
    const exactName = typeof obj.name === 'string' ? obj.name : (typeof obj.token === 'string' ? obj.token : undefined);
    if (bands.length === 0 && patterns.length === 0 && !exactName) {
        return null;
    }
    const label = (typeof obj.name === 'string' && obj.name)
        || (typeof obj.id === 'string' && obj.id)
        || exactName
        || (bands.length > 0 ? `${bands[0].fromText}-${bands[0].toText ?? ''}` : '変数定義');
    // desc キーは表示説明の上書き (note が無いのに condition / グループ note で
    // 表示されていた説明を空にした場合など)。あれば note より優先する。
    const note = typeof obj.desc === 'string' ? obj.desc : (typeof obj.note === 'string' ? obj.note : '');
    return { label, title: typeof obj.title === 'string' && obj.title ? obj.title : undefined, note, bands, rangeBand: single ?? undefined, patterns, exactName };
}
// トークン (大文字化済み) が帯の形に合うか。合えば数値、合わなければ null。
function bandValueOf(band, tokenUpper) {
    return (0, wordShape_1.bandLooseValue)({ head: band.head, tail: band.tail, pad: 0 }, tokenUpper);
}
// 帯の一致を設定の大小区別に従って見る。区別する場合は宣言に書かれた
// 形のまま（fromText から形を取り直す）、しない場合は大文字化して比べる
// (従来の bandContains)。
function bandContainsAs(band, token, caseSensitive) {
    if (!caseSensitive) {
        return bandContains(band, token.toUpperCase());
    }
    const n = writtenBandValue(band, token);
    return n !== null && n >= band.from && (band.to === null || n <= band.to);
}
// 帯の形に、宣言に書かれたままの形で合うか (大小区別ありの照合用)。
function writtenBandValue(band, token) {
    const start = (0, wordShape_1.splitBandForm)(band.fromText);
    if (!start) {
        return null;
    }
    return (0, wordShape_1.bandLooseValue)({ head: start.head, tail: start.tail, pad: 0 }, token);
}
// トークンが帯の中にあるか。
function bandContains(band, tokenUpper) {
    const n = bandValueOf(band, tokenUpper);
    return n !== null && n >= band.from && (band.to === null || n <= band.to);
}
// アドレス引数対応のグループ（entries を持ち、各要素が letter/address と variable/variables を持つ）
function isAddressGroup(obj) {
    return Array.isArray(obj.entries) && obj.entries.length > 0
        && obj.entries.some((e) => e && typeof e === 'object'
            && (typeof e.letter === 'string' || typeof e.address === 'string')
            && (e.variable !== undefined || e.variables !== undefined));
}
function walkWithPath(value, nodes, addressGroups, isRoot, path, errors) {
    if (Array.isArray(value)) {
        value.forEach((item, i) => walkWithPath(item, nodes, addressGroups, false, `${path}[${i}]`, errors));
        return;
    }
    if (value && typeof value === 'object') {
        if (isAddressGroup(value)) {
            addressGroups.push({ group: value, path });
        }
        const node = toNode(value, errors, path || '(root)');
        if (node) {
            nodes.push({ node, target: value, path: path || '(root)' });
        }
        for (const key of Object.keys(value)) {
            if (isRoot && SKIP_KEYS.has(key)) {
                continue;
            }
            walkWithPath(value[key], nodes, addressGroups, false, path ? `${path}.${key}` : key, errors);
        }
    }
}
function collectWalked(userVariables, errors) {
    const nodes = [];
    const addressGroups = [];
    walkWithPath(userVariables, nodes, addressGroups, true, '', errors);
    return { nodes, addressGroups };
}
// 帯の形が合わない宣言と、正規表現として不正な (または文字列でない)
// パターンを列挙する。読み込み時に構成エラーとして知らせるために使う。
function collectUserVariableDeclarationErrors(userVariables) {
    if (!userVariables || typeof userVariables !== 'object') {
        return [];
    }
    const errors = [];
    collectWalked(userVariables, errors);
    return errors;
}
function collectUserVariableNodes(userVariables) {
    return collectWalked(userVariables).nodes.map(w => w.node);
}
function collectUsageNotes(userVariables) {
    const raw = userVariables?.usageNotes;
    if (!Array.isArray(raw)) {
        return [];
    }
    const notes = [];
    raw.forEach((e, index) => {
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
function findUsageNote(userVariables, code) {
    if (!code) {
        return null;
    }
    const upper = code.toUpperCase();
    return collectUsageNotes(userVariables).find(n => n.code.toUpperCase() === upper) ?? null;
}
function assertUsageNotesShape(userVariables, caseSensitive = true) {
    const raw = userVariables?.usageNotes;
    if (raw === undefined) {
        return;
    }
    if (!Array.isArray(raw)) {
        throw new Error('usageNotesは配列必須。保存中止。');
    }
    const seen = new Set();
    for (const e of raw) {
        if (!e || typeof e !== 'object' || Array.isArray(e) || typeof e.code !== 'string' || e.code.trim() === ''
            || (e.title !== undefined && typeof e.title !== 'string')
            || (e.desc !== undefined && typeof e.desc !== 'string')) {
            throw new Error('usageNotes不正。保存中止（{ code, title, desc }）。');
        }
        const key = caseSensitive ? e.code : e.code.toUpperCase();
        if (seen.has(key)) {
            throw new Error(`usageNotesに${e.code}が重複。保存中止。`);
        }
        seen.add(key);
    }
}
function describeNode(node) {
    const parts = [];
    if (node.rangeBand) {
        parts.push(`変数番号 ${node.rangeBand.fromText}〜${node.rangeBand.toText ?? ''}`);
    }
    else if (node.bands.length > 0) {
        parts.push('変数番号 ' + node.bands.map(b => `${b.fromText}〜${b.toText ?? ''}`).join('、'));
    }
    if (node.note) {
        parts.push(node.note);
    }
    return { title: node.title || node.label, desc: parts.join(' ') };
}
// トークンに対する定義の照合。全体の優先順位は
// ① 本体辞書の完全一致（呼び出し側で先に判定する。ここでは knownWords として受け取り、
//   ③と④の発火抑止に使う）→ ② 個別エントリ完全一致（name/token）→ ③ 数値範囲 → ④ 名前パターン（最弱）。
function findUserVariableDefinition(userVariables, token, knownWords, caseSensitive = true) {
    if (!userVariables || !token) {
        return null;
    }
    const nodes = collectUserVariableNodes(userVariables);
    // 大小の扱いは他の照合と同じくユニットの設定 (caseSensitive) に従う。
    // 区別する場合は書かれた形のまま、しない場合は大文字化して比べる。
    const t = caseSensitive ? token : token.toUpperCase();
    let definition = null;
    for (const node of nodes) {
        if (node.exactName && (caseSensitive ? node.exactName === token : node.exactName.toUpperCase() === t)) {
            definition = describeNode(node);
            break;
        }
    }
    // ①の既知の語はユーザ変数名ではあり得ないため、帯でもパターンでも
    // 発火させない（②の照合には影響しない）。knownWords は呼び出し側が
    // 大文字化した辞書キーの集合で、この抑止は大小の設定によらない。
    const blockedAsUserVariable = (knownWords !== undefined && knownWords.has(token.toUpperCase()));
    if (!definition && !blockedAsUserVariable) {
        for (const node of nodes) {
            if (node.bands.some(b => bandContainsAs(b, token, caseSensitive))) {
                definition = describeNode(node);
                break;
            }
        }
    }
    // ④ 名前パターン（最弱）。
    if (!definition) {
        if (!blockedAsUserVariable) {
            for (const node of nodes) {
                for (const p of node.patterns) {
                    try {
                        if (new RegExp(p, caseSensitive ? '' : 'i').test(t)) {
                            definition = describeNode(node);
                            break;
                        }
                    }
                    catch { /* 不正なパターンは無視する */ }
                }
                if (definition) {
                    break;
                }
            }
        }
    }
    // 使い方メモがあれば、カテゴリ定義と併記する。メモはユーザが独自に
    // 決めた使い方の説明で、変数の動作・範囲そのものではないことが
    // 分かるよう【使い方メモ】を付ける。定義に当たらなくてもメモだけで出す。
    const note = caseSensitive
        ? collectUsageNotes(userVariables).find(n => n.code === token) ?? null
        : findUsageNote(userVariables, token);
    if (note) {
        const memoDesc = ['【使い方メモ】' + (note.desc || note.title), definition?.desc].filter(Boolean).join(' ');
        return { title: note.title || definition?.title || note.code, desc: memoDesc };
    }
    return definition;
}
// 行内候補の抽出は辞書定義基準（No.015）。変数形式は user_variables.json の
// patterns / 個別エントリ名（name・token）/ 帯（range・ranges）に
// 制御盤ごとに定義済みなので、そこから候補抽出用の正規表現を生成する。
// 本体決め打ちの字形や1文字除外は持たない。辞書に定義が無い形式は拾わない
// （既定字形へのフォールバックもしない）。
function escapeRegExp(s) {
    return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}
function buildCandidateRegexes(nodes, usageNotes = []) {
    const sources = new Set();
    const bandForms = new Set();
    // 使い方メモのコード自体も候補形式にする (カテゴリのパターンに
    // 当たらない名前でも、メモを登録した変数はヒントに出る)。
    for (const note of usageNotes) {
        sources.add(escapeRegExp(note.code));
    }
    for (const node of nodes) {
        if (node.exactName) {
            sources.add(escapeRegExp(node.exactName));
        }
        for (const band of node.bands) {
            bandForms.add(band.head + '\u0000' + band.tail);
        }
        for (const p of node.patterns) {
            // patterns はトークン全体への照合用に ^...$ で書かれている。
            // 行内抽出用に前後のアンカーだけ外す（中身は辞書の定義そのまま）。
            let body = p;
            if (body.startsWith('^')) {
                body = body.slice(1);
            }
            if (body.endsWith('$') && !body.endsWith('\\$')) {
                body = body.slice(0, -1);
            }
            if (body) {
                // 英数字で終わる形式には後続英数字の否定先読みを付け、VC1000 を
                // VC100 の部分一致で落とさず長い形式へバックトラックさせる。
                // > や \] のような区切り文字で終わる形式（#<name>、R[式]）には付けない。
                const endsWithWord = /[A-Za-z0-9_]$/.test(body) || /[^\\][\]})+*?]$/.test(body);
                sources.add(`(?:${body})${endsWithWord ? '(?![A-Za-z0-9_])' : ''}`);
            }
        }
    }
    // 帯の候補形式は、帯の固定部 (前後) と数値の並びで作る。
    for (const form of bandForms) {
        const [head, tail] = form.split('\u0000');
        sources.add(escapeRegExp(head) + '[0-9]+' + escapeRegExp(tail));
    }
    const regexes = [];
    for (const src of sources) {
        try {
            // 'y' で現在位置に固定して試し、'i' は照合側（patterns 照合）と同じ大文字小文字無視
            regexes.push(new RegExp(src, 'iy'));
        }
        catch { /* 不正なパターンは無視する（照合側と同じ扱い） */ }
    }
    return regexes;
}
const WORD_CHAR = /[A-Za-z0-9_]/;
// アドレス文字の集合も辞書定義から取る（addressArguments / addressAssignments 等の
// entries の letter・address）。単体のアドレス文字は変数名パターンに一致しても
// アドレスとして扱い、変数ヒントを発火させない。アドレス定義が無い制御盤
// （Siemens 等）では1文字変数がそのまま拾える。
function collectAddressLetters(userVariables) {
    const groups = collectWalked(userVariables).addressGroups.map(w => w.group);
    const letters = new Set();
    for (const group of groups) {
        for (const e of group.entries) {
            const letter = typeof e?.letter === 'string' ? e.letter : (typeof e?.address === 'string' ? e.address : '');
            if (letter.length === 1) {
                letters.add(letter.toUpperCase());
            }
        }
    }
    return letters;
}
// 部分一致で拾わないための境界判定。英数字で始まる候補の直前が英数字なら
// より長い語の途中、英数字で終わる候補の直後が英数字なら語の途中なので除外する
// （例: OSP ローカル変数 ^[A-Z][A-Z0-9]{0,3}$ が ABCDE の ABCD だけを拾わない）。
// # で始まる候補は X#100 のような連結でも拾うため直前は問わない。
function hasTokenBoundary(lineText, start, token) {
    if (WORD_CHAR.test(token[0]) && start > 0 && WORD_CHAR.test(lineText[start - 1])) {
        return false;
    }
    const end = start + token.length;
    if (WORD_CHAR.test(token[token.length - 1]) && end < lineText.length && WORD_CHAR.test(lineText[end])) {
        return false;
    }
    return true;
}
const candidateMachineryCache = new WeakMap();
function candidateMachinery(userVariables) {
    let machinery = candidateMachineryCache.get(userVariables);
    if (machinery) {
        return machinery;
    }
    const nodes = collectUserVariableNodes(userVariables);
    const usageNotes = collectUsageNotes(userVariables);
    machinery = {
        regexes: buildCandidateRegexes(nodes, usageNotes),
        addressLetters: collectAddressLetters(userVariables),
        exactNames: new Set([...nodes.filter(n => n.exactName).map(n => n.exactName.toUpperCase()),
            ...usageNotes.map(n => n.code.toUpperCase())])
    };
    candidateMachineryCache.set(userVariables, machinery);
    return machinery;
}
// 行内の変数候補を走査順に全て集める。候補の抽出規則はヒントと
// 色付けで共通（定義基準 No.015）。
function collectUserVariableCandidates(lineText, userVariables) {
    const { regexes, addressLetters, exactNames } = candidateMachinery(userVariables);
    if (regexes.length === 0) {
        return [];
    }
    const candidates = [];
    let pos = 0;
    while (pos < lineText.length) {
        // 現在位置で全候補形式を試し、境界を満たす最長一致を採る
        // （例: VC1000 はローカル変数形の VC10 ではなく VC 形で拾う）
        let best = null;
        for (const re of regexes) {
            re.lastIndex = pos;
            const m = re.exec(lineText);
            if (m && m[0].length > 0 && hasTokenBoundary(lineText, pos, m[0])) {
                if (!best || m[0].length > best.length) {
                    best = m[0];
                }
            }
        }
        if (best && best.length === 1 && addressLetters.has(best.toUpperCase()) && !exactNames.has(best.toUpperCase())) {
            pos++;
        }
        else if (best) {
            const start = pos;
            const end = pos + best.length;
            candidates.push({ token: best, start, end });
            pos = end;
        }
        else {
            pos++;
        }
    }
    return candidates;
}
// 行内のユーザ変数範囲（定義に当たる候補だけ）。色付け用で、判定は
// ヒントと同じ候補抽出＋定義照合を通す。
function findUserVariableRangesInLine(lineText, userVariables, knownWords, caseSensitive = true) {
    if (!userVariables) {
        return [];
    }
    const ranges = [];
    for (const c of collectUserVariableCandidates(lineText, userVariables)) {
        if (findUserVariableDefinition(userVariables, c.token, knownWords, caseSensitive)) {
            ranges.push({ start: c.start, end: c.end });
        }
    }
    return ranges;
}
// 行内の変数候補（辞書定義に一致するもの）のうち、カーソルまたは
// 現在行の選択範囲に実際にかかるものだけを走査順に試す。最近傍で代用しない。
// 空カーソルは排他終端で、行末で打ち切った直後だけ終端も認める。
function findUserVariableHintInLine(lineText, charIdx, userVariables, knownWords, selectedRange, caseSensitive = true) {
    if (!userVariables) {
        return null;
    }
    const candidates = collectUserVariableCandidates(lineText, userVariables);
    for (const c of candidates) {
        const atCursorOrSelection = selectedRange
            ? c.start < selectedRange.end && selectedRange.start < c.end
            : charIdx >= c.start
                && (charIdx < c.end
                    || (charIdx === c.end && charIdx === lineText.length));
        if (!atCursorOrSelection) {
            continue;
        }
        const definition = findUserVariableDefinition(userVariables, c.token, knownWords, caseSensitive);
        if (definition) {
            return { token: c.token.toUpperCase(), definition };
        }
    }
    return null;
}
function collectUserVariableEditableEntries(userVariables) {
    if (!userVariables) {
        return [];
    }
    const { nodes, addressGroups } = collectWalked(userVariables);
    const entries = [];
    for (const { node, target, path } of nodes) {
        let code;
        if (node.exactName) {
            code = node.exactName;
        }
        else if (node.rangeBand) {
            code = `${node.rangeBand.fromText}-${node.rangeBand.toText ?? ''}`;
        }
        else {
            code = node.label;
        }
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
        group.entries.forEach((e, i) => {
            if (!e || typeof e !== 'object') {
                return;
            }
            const letter = typeof e.letter === 'string' ? e.letter : (typeof e.address === 'string' ? e.address : '');
            if (!letter) {
                return;
            }
            let code = null;
            if (typeof e.variable === 'number') {
                code = `#${e.variable}`;
            }
            else if (typeof e.variable === 'string') {
                code = e.variable;
            }
            else if (Array.isArray(e.variables) && e.variables.length > 0) {
                code = `#${e.variables[0]}-#${e.variables[e.variables.length - 1]}`;
            }
            if (!code) {
                return;
            }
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
function buildUserVariableListEntries(userVariables) {
    const entries = [];
    const seen = new Set();
    for (const entry of collectUserVariableEditableEntries(userVariables)) {
        if (!entry.code) {
            continue;
        }
        // 同一 code の定義は先勝ちで1件。使い方メモは定義とは別件として載せる。
        const key = entry.code.toUpperCase() + '\0' + (entry.kind === 'usageNote' ? 'usageNote' : 'definition');
        if (seen.has(key)) {
            continue;
        }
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
function isUserVariableCode(userVariables, code, entries, caseSensitive = true) {
    const upper = code.toUpperCase();
    const sameCode = (value) => caseSensitive ? value === code : value.toUpperCase() === upper;
    if (entries.some(e => e.kind !== 'usageNote' && sameCode(e.code))) {
        return true;
    }
    const nodes = collectUserVariableNodes(userVariables);
    // 帯の形に合うコードは、帯の中にあるかどうかだけで決まる
    // (形に合って帯の外なら、名前パターンでは拾わない)。
    let formMatched = false;
    for (const node of nodes) {
        for (const band of node.bands) {
            if ((caseSensitive ? writtenBandValue(band, code) : bandValueOf(band, upper)) !== null) {
                formMatched = true;
                if (bandContainsAs(band, code, caseSensitive)) {
                    return true;
                }
            }
        }
    }
    if (formMatched) {
        return false;
    }
    for (const node of nodes) {
        for (const pattern of node.patterns) {
            try {
                if (new RegExp(pattern, caseSensitive ? '' : 'i').test(code)) {
                    return true;
                }
            }
            catch { /* 不正なパターンは無視する */ }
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
function applyUserVariableEdits(userVariables, items, caseSensitive = true) {
    if (!userVariables || typeof userVariables !== 'object') {
        throw new Error('user_variables.jsonがありません。新規作成しません。');
    }
    assertUsageNotesShape(userVariables, caseSensitive);
    const entries = collectUserVariableEditableEntries(userVariables);
    const extraFields = ['example', 'exampleStyle', 'checkSpace',
        'formatRequired', 'formatPreRequired', 'formatPreOptional', 'formatPostRequired',
        'formatOptional', 'formatSuffix', 'formatRequireOneOf',
        'conflictsAnywhere', 'conflictsPreForbidden', 'conflictsPostForbidden', 'conflictsAlone',
        'macroArgsRequired', 'macroArgsOptional', 'macroArgsAllowedValues', 'customColor'];
    const resolved = [];
    for (const item of items) {
        const code = typeof item?.code === 'string' ? item.code.trim() : '';
        if (!code) {
            throw new Error('コード名なし。保存中止。');
        }
        const filled = extraFields.filter(f => {
            const v = item[f];
            return v !== undefined && v !== null && v !== '' && v !== false;
        });
        if (filled.length > 0) {
            throw new Error(`${code}: 対応外の欄 (${filled.join(', ')})。保存中止（タイトル・説明のみ）。`);
        }
        const kind = item.userVariableKind;
        if (kind !== undefined && kind !== '' && kind !== 'usageNote' && kind !== 'definition') {
            throw new Error(`${code}の区分 (${kind}) が不正。保存中止。`);
        }
        const upper = code.toUpperCase();
        // コード名の照合はユニットの設定 (caseSensitive) に従う。
        const sameName = (value) => caseSensitive ? value === code : value.toUpperCase() === upper;
        if (kind === 'usageNote') {
            const existing = entries.find(e => e.kind === 'usageNote' && sameName(e.code));
            if (existing) {
                resolved.push({ item, entry: existing });
            }
            else if (isUserVariableCode(userVariables, code, entries, caseSensitive)) {
                resolved.push({ item, newUsageNoteCode: code });
            }
            else {
                throw new Error(`${code}はローカル／コモン変数にありません。保存中止。`);
            }
            continue;
        }
        let candidates = entries.filter(e => sameName(e.code)
            && (kind !== 'definition' || e.kind !== 'usageNote'));
        if (candidates.length === 0 && kind !== 'definition') {
            // label 一致はカテゴリ定義だけ (使い方メモの label は区分名)
            candidates = entries.filter(e => e.kind !== 'usageNote' && sameName(e.label));
        }
        else if (candidates.length === 0) {
            candidates = entries.filter(e => e.kind !== 'usageNote' && sameName(e.label));
        }
        if (candidates.length === 0) {
            if (kind !== 'definition' && isUserVariableCode(userVariables, code, entries, caseSensitive)) {
                // 個別変数への新規の使い方メモ
                resolved.push({ item, newUsageNoteCode: code });
                continue;
            }
            throw new Error(`${code}の定義がありません。保存中止（新規定義不可。使い方メモは可）。`);
        }
        if (candidates.length > 1) {
            const title = typeof item.title === 'string' ? item.title : '';
            const desc = typeof item.desc === 'string' ? item.desc : '';
            const narrowed = candidates.filter(e => (title !== '' && (title === e.title || title === e.defaultTitle || (caseSensitive ? title === e.code : title.toUpperCase() === e.code.toUpperCase())))
                || desc === e.desc);
            const hasUsageNote = candidates.some(e => e.kind === 'usageNote');
            if (narrowed.length === 1) {
                candidates = narrowed;
            }
            else if (!hasUsageNote && narrowed.includes(candidates[0])) {
                // タブに表示されている先頭定義への編集として扱う
                // (例: Brother spec1/spec2 で同じ #番号・同じアドレス文字)。
                candidates = [candidates[0]];
            }
            else {
                throw new Error(`${code}が複数一致 (${candidates.map(e => e.path).join(', ')})。保存中止（区分を指定）。`);
            }
        }
        resolved.push({ item, entry: candidates[0] });
    }
    // 同一対象への複数項目は先頭の項目を最終結果にする
    // (他の辞書タイプの保存と同じ扱い)。
    const applied = new Set();
    for (const { item, entry, newUsageNoteCode } of resolved) {
        const title = typeof item.title === 'string' ? item.title : '';
        const desc = typeof item.desc === 'string' ? item.desc : '';
        if (newUsageNoteCode !== undefined) {
            const key = 'usageNote:' + (caseSensitive ? newUsageNoteCode : newUsageNoteCode.toUpperCase());
            if (applied.has(key)) {
                continue;
            }
            applied.add(key);
            if (!Array.isArray(userVariables.usageNotes)) {
                userVariables.usageNotes = [];
            }
            userVariables.usageNotes.push({ code: newUsageNoteCode, title, desc });
            continue;
        }
        if (!entry || applied.has(entry.target)) {
            continue;
        }
        applied.add(entry.target);
        const target = entry.target;
        if (entry.kind === 'usageNote') {
            // 説明専用エントリ。未知キーは保持し、code の表記も変えない。
            target.title = title;
            target.desc = desc;
            continue;
        }
        if (title === '' || title === entry.defaultTitle || title === entry.label
            || (caseSensitive ? title === entry.code : title.toUpperCase() === entry.code.toUpperCase())) {
            delete target.title;
        }
        else {
            target.title = title;
        }
        if (desc !== entry.desc) {
            // 編集できるのは表示説明だけ。定義メモ (note) は定義の一部なので
            // 上書き・削除せず、desc の上書きで表示を変える。desc が無く
            // note / condition / グループ note を代わりに表示していた項目も
            // 同じで、空欄は desc='' としてその表示を空にする。
            target.desc = desc;
        }
    }
}
//# sourceMappingURL=userVariables.js.map