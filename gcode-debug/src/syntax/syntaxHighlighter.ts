//syntaxHighlighter.ts
import * as vscode from 'vscode';
import { loadDictionary } from '../services/memoryCache';
import { parseCommentSpecs, findCommentRanges, commentOnlyKeys } from '../coreModule/commentSpec';
import { readOperatorSymbols, buildOperatorRegex } from '../coreModule/operatorSpec';

import { KeyTrie, buildKeyTrie, mergeKeyTries, scanKeyTrie, foldCaseChar } from '../coreModule/keyTrie';
import { findNamePatternsInLine, individualKeyRanges } from '../services/namePatterns';
import { findUserVariableRangesInLine } from '../services/userVariables';

// 装飾型は実際の色 (render options) ごとに保持する。全域で1組だけ持って
// 設定が違うたびに破棄すると、画面分割で同時表示している他方のエディタの
// 色まで消える。同じ色の辞書はコメント形式等が違っても1組を共有する。
// 非表示の組は LRU で上限まで、可視エディタに適用中の組は破棄しない
// (可視の組数が上限を超える間だけ上限を上回る)。
type DecorationSet = { [key: string]: vscode.TextEditorDecorationType };
const MAX_CACHED_DECORATION_SETS = 8;
const decorationSets = new Map<string, DecorationSet>();
// 文書URI -> 最後に適用した組のキー。可視文書の分だけ残す。
const appliedDecorationSets = new Map<string, string>();

function trimDecorationSets(currentUri: string) {
    const visibleUris = new Set([currentUri]);
    for (const editor of vscode.window.visibleTextEditors ?? []) {
        if (editor.document.uri) { visibleUris.add(editor.document.uri.toString()); }
    }
    for (const uri of [...appliedDecorationSets.keys()]) {
        if (!visibleUris.has(uri)) { appliedDecorationSets.delete(uri); }
    }
    const inUse = new Set(appliedDecorationSets.values());
    while (decorationSets.size > MAX_CACHED_DECORATION_SETS) {
        const oldest = [...decorationSets.keys()].find(key => !inUse.has(key));
        if (oldest === undefined) { break; }
        Object.values(decorationSets.get(oldest)!).forEach(d => d.dispose());
        decorationSets.delete(oldest);
    }
}
// 辞書キーの照合は、ヒント側と共有する統合 trie (memoryCache の
// cmdTrie) の走査に一本化する。種別ごとの照合器は持たず、当たった
// キーの種別はキー集合から引く (辞書間のキー重なりが無いので一意)。
interface KeyClass { rangeKey: string }
const KEY_CLASS_BY_TYPE: { [type: string]: KeyClass } = {
    gcode: { rangeKey: 'gcode' },
    mcode: { rangeKey: 'mcode' },
    vars: { rangeKey: 'variable' },
    funcs: { rangeKey: 'function' },
    mnemonics: { rangeKey: 'mnemonics' }
};
// trie の大文字小文字折り畳み (foldCaseChar) で引ける形にしたキー分類。
// cmdTrie のオブジェクト同一性でキャッシュする (辞書が変われば別の
// trie が返るので、分類も作り直される)。
const keyClassByTrie = new WeakMap<KeyTrie, Map<string, KeyClass>>();

function foldKeyText(text: string): string {
    let out = '';
    for (let i = 0; i < text.length; i++) { out += foldCaseChar(text[i]); }
    return out;
}

function keyClassMap(trie: KeyTrie, lists: { type: string; keys: string[] }[]): Map<string, KeyClass> {
    let map = keyClassByTrie.get(trie);
    if (map) { return map; }
    map = new Map();
    for (const { type, keys } of lists) {
        const keyClass = KEY_CLASS_BY_TYPE[type];
        if (!keyClass) { continue; }
        for (const key of keys || []) {
            const folded = foldKeyText(key);
            if (!map.has(folded)) { map.set(folded, keyClass); }
        }
    }
    keyClassByTrie.set(trie, map);
    return map;
}

// ユーザ変数のパターン照合で使う既知語の集合。cmdTrie の同一性で保持する。
const knownWordsByTrie = new WeakMap<KeyTrie, Set<string>>();

function knownWordsFor(trie: KeyTrie, lists: string[][]): Set<string> {
    let words = knownWordsByTrie.get(trie);
    if (!words) {
        words = new Set();
        for (const keys of lists) { for (const key of keys || []) { words.add(key); } }
        knownWordsByTrie.set(trie, words);
    }
    return words;
}

// 設定由来の小さなキー集合 (customStrings 等) 用の trie。署名で保持し、
// 範囲キャッシュのフィンガープリントに同一性を使えるようにする。
const smallTrieCache = new Map<string, KeyTrie>();
function smallTrie(slot: string, keys: string[], caseSensitive = false): KeyTrie | null {
    const valid = (keys || []).filter(k => typeof k === 'string' && k.trim().length > 0);
    if (valid.length === 0) { return null; }
    const sig = slot + '\0' + (caseSensitive ? 'S' : 'I') + '\0' + valid.join('\0');
    let trie = smallTrieCache.get(sig);
    if (!trie) {
        trie = buildKeyTrie(valid, caseSensitive);
        smallTrieCache.set(sig, trie);
        while (smallTrieCache.size > 8) {
            smallTrieCache.delete(smallTrieCache.keys().next().value as string);
        }
    }
    return trie;
}

// 辞書 trie と設定由来の小さな trie を統合した走査用 trie。統合結果は
// 3つの trie の同一性で保持する (どれかが変われば作り直す)。設定の語が
// 無ければ辞書 trie そのものが返る。
const NULL_TRIE_KEY: KeyTrie = { root: { children: new Map(), terminal: false }, maxKeyLength: 0, caseSensitive: false };
const mergedTrieCache = new WeakMap<KeyTrie, WeakMap<KeyTrie, WeakMap<KeyTrie, KeyTrie>>>();
function mergedScanTrie(cmd: KeyTrie, custom: KeyTrie | null, customStrings: KeyTrie | null): KeyTrie {
    const a = custom ?? NULL_TRIE_KEY;
    const b = customStrings ?? NULL_TRIE_KEY;
    let byA = mergedTrieCache.get(cmd);
    if (!byA) { byA = new WeakMap(); mergedTrieCache.set(cmd, byA); }
    let byB = byA.get(a);
    if (!byB) { byB = new WeakMap(); byA.set(a, byB); }
    let merged = byB.get(b);
    if (!merged) {
        merged = mergeKeyTries([cmd, custom, customStrings]) ?? cmd;
        byB.set(b, merged);
    }
    return merged;
}

// Decoration ranges from the last full (or merged) computation, per
// document. A scroll or edit update recomputes only the visible ranges
// +/-50 lines and merges them into this cache, so colours outside that
// window are kept instead of being wiped by setDecorations. Edits are
// applied to the cache first (applyDecorationRangeEdits), which keeps
// the version in step; the cache is otherwise only trusted while the
// document version, line count, settings string and dictionary
// matchers all match, and anything else falls back to a full-document
// computation. Trie identity stands in for the
// dictionary contents: loadDictionary returns the same cmdTrie object
// only for the same key set, so a dictionary change (including switching to
// a document with a different dictionary and back) yields a different
// object and forces a full pass, without hashing tens of thousands of
// keys on every scroll. Ranges per key are kept sorted by line, which
// is the order they are generated in, so merging is linear.
interface DecorationRangeCacheEntry {
    version: number;
    lineCount: number;
    settingsStr: string;
    matchers: unknown[];
    ranges: { [key: string]: vscode.Range[] };
}
const MAX_CACHED_DOCUMENTS = 8;
const decorationRangeCache = new Map<string, DecorationRangeCacheEntry>();

function firstLineAtLeast(ranges: vscode.Range[], line: number, from: number): number {
    let lo = from;
    let hi = ranges.length;
    while (lo < hi) {
        const mid = (lo + hi) >> 1;
        if (ranges[mid].start.line < line) { lo = mid + 1; } else { hi = mid; }
    }
    return lo;
}

// 編集を範囲キャッシュへ同期的に反映する (メモリ節約OFF用。ONは
// キャッシュ自体を持たないので何もしない)。塗り直しより先に、表示の
// 有無や辞書ロード待ちによらず毎編集で呼ぶこと。遅らせると、ロード中
// に重なった編集の古い分が捨てられてキャッシュだけ古い版に残る。
// 編集された行の色は落とし (古い色を残さない。表示範囲内は直後の
// 塗り直しで、表示外はスクロールで表示した時に塗る)、それ以外の行は
// 保持して、行の挿入削除では後ろの行をずれた先へ移す。変更は
// VS Code が渡す順に適用する (各範囲はその時点の座標)。行数が文書と
// 合わない等、追随できない時はキャッシュを捨て、既存の全体経路へ戻す。
export function applyDecorationRangeEdits(
    document: vscode.TextDocument,
    changes: readonly vscode.TextDocumentContentChangeEvent[]
): void {
    const uriString = document.uri ? document.uri.toString() : '';
    const entry = decorationRangeCache.get(uriString);
    if (!entry || entry.version === document.version) { return; }
    let lineCount = entry.lineCount;
    let ranges = entry.ranges;
    for (const change of changes) {
        const start = change.range.start.line;
        const end = change.range.end.line;
        if (start < 0 || end < start || end >= lineCount) {
            decorationRangeCache.delete(uriString);
            return;
        }
        const breaks = (change.text.match(/\r\n|\r|\n/g) || []).length;
        const delta = start + breaks - end;
        const next: { [key: string]: vscode.Range[] } = {};
        for (const [key, list] of Object.entries(ranges)) {
            const before = firstLineAtLeast(list, start, 0);
            const after = list.slice(firstLineAtLeast(list, end + 1, before));
            next[key] = list.slice(0, before).concat(delta === 0 ? after : after.map(r =>
                new vscode.Range(r.start.line + delta, r.start.character,
                    r.end.line + delta, r.end.character)));
        }
        ranges = next;
        lineCount += delta;
    }
    if (lineCount !== document.lineCount) {
        decorationRangeCache.delete(uriString);
        return;
    }
    entry.ranges = ranges;
    entry.lineCount = lineCount;
    entry.version = document.version;
}

function mergePartialRanges(
    cached: { [key: string]: vscode.Range[] },
    fresh: { [key: string]: vscode.Range[] },
    intervals: [number, number][]
): { [key: string]: vscode.Range[] } {
    // Both range lists are sorted by line, and the fresh ranges all lie
    // inside the target intervals, so the merge is a sequence of
    // contiguous slices: cached ranges before each interval, the fresh
    // ranges inside it, then the cached ranges after the last one.
    // Slice/concat keeps this linear without a per-range loop, which
    // matters when a large file holds hundreds of thousands of ranges.
    const merged: { [key: string]: vscode.Range[] } = {};
    const keys = new Set([...Object.keys(cached), ...Object.keys(fresh)]);
    for (const key of keys) {
        const cachedRanges = cached[key] || [];
        const freshRanges = fresh[key] || [];
        const parts: vscode.Range[][] = [];
        let cachedFrom = 0;
        let freshFrom = 0;
        for (const [start, end] of intervals) {
            const cachedBefore = firstLineAtLeast(cachedRanges, start, cachedFrom);
            parts.push(cachedRanges.slice(cachedFrom, cachedBefore));
            const freshUntil = firstLineAtLeast(freshRanges, end + 1, freshFrom);
            parts.push(freshRanges.slice(freshFrom, freshUntil));
            freshFrom = freshUntil;
            cachedFrom = firstLineAtLeast(cachedRanges, end + 1, cachedBefore);
        }
        parts.push(cachedRanges.slice(cachedFrom));
        merged[key] = ([] as vscode.Range[]).concat(...parts);
    }
    return merged;
}
export function updateDecorations(editor: vscode.TextEditor | undefined, context: vscode.ExtensionContext, visibleRanges?: readonly vscode.Range[]) {
    if (!editor) { return; } // 💡 波括弧を追加

    const document = editor.document;
    const uriString = document.uri ? document.uri.toString() : '';
    const { dict, dbPath, settings, gcodeKeys, mcodeKeys, varsKeys, funcsKeys, mnemonicsKeys, varsDictionary, cmdTrie, userVariables } = loadDictionary(document, context);
    if (!dbPath) {
        // どの色の組で塗られていたかによらず、このエディタ分だけ消す。
        for (const set of decorationSets.values()) {
            Object.values(set).forEach(d => editor.setDecorations(d, []));
        }
        appliedDecorationSets.delete(uriString);
        decorationRangeCache.delete(uriString);
        return;
    }
    const commentSpecs = parseCommentSpecs(dict?.blocks);
    // コメント内特殊指令 (mnemonics の commentOnly 宣言)。通常の
    // ニーモニック照合からは外し、コメント内側の固定部だけ色付けする。
    const commentDirectives = commentOnlyKeys(mnemonicsKeys, dict);
    // commentOnly のキーは通常照合から外す (コメント内の指令として
    // 別経路で扱う)。統合 trie には含まれるため、走査の accept で落とす。
    const directiveKeyOf = (text: string): string => settings?.caseSensitive !== false ? text : foldKeyText(text);
    const commentDirectiveCmp = new Set(commentDirectives.map(directiveKeyOf));
    const operatorSymbols = readOperatorSymbols(settings);
    const operatorRegex = buildOperatorRegex(operatorSymbols);
    const highlightSettings = settings.syntaxHighlight || {};

    const pkgHighlight = vscode.workspace.getConfiguration('gcode.highlight');
    const customStringsConfig = {
        enabled: pkgHighlight.get<boolean>('customStrings.enabled', true),
        colorMap: pkgHighlight.get<{ [key: string]: any }>('customStrings.colorMap', { X: '#f14c4c', Y: '#66bb6a', Z: '#4fc3f7' }) || {},
        words: pkgHighlight.get<string[]>('customStrings.words', []),
        textColor: pkgHighlight.get<string>('customStrings.textColor', '#9cdcfe'),
        backgroundColor: pkgHighlight.get<string>('customStrings.backgroundColor', 'transparent')
    };
    // Memory saving mode: do not retain decoration ranges for the whole
    // document (roughly 130 bytes per range, tens of MB on huge files).
    // Scroll updates then colour only the visible window +/-50 lines,
    // and ranges outside it are dropped instead of merged back in.
    // Clearing here also drops ranges retained before the mode was
    // switched on, whichever document they belong to.
    const memorySavingMode = pkgHighlight.get<boolean>('memorySavingMode', true);
    if (memorySavingMode) {
        decorationRangeCache.clear();
    }

    const customMapKeys: string[] = [];
    const upperKeyToSlot = new Map<string, string>();
    const customSlotStyles = new Map<string, { textColor: string; backgroundColor: string }>();

    if (customStringsConfig.enabled && customStringsConfig.colorMap && typeof customStringsConfig.colorMap === 'object') {
        for (const [rawKey, rawVal] of Object.entries(customStringsConfig.colorMap)) {
            const k = rawKey.trim();
            if (!k) { continue; }
            let textColor = '';
            let backgroundColor = '';
            if (typeof rawVal === 'string') {
                textColor = rawVal.trim();
            } else if (rawVal && typeof rawVal === 'object') {
                textColor = typeof rawVal.textColor === 'string' ? rawVal.textColor.trim() : '';
                backgroundColor = typeof rawVal.backgroundColor === 'string' ? rawVal.backgroundColor.trim() : '';
            }
            const hasText = Boolean(textColor && textColor !== 'transparent');
            const hasBg = Boolean(backgroundColor && backgroundColor !== 'transparent');
            if (!hasText && !hasBg) { continue; }

            const slotKey = `customMap:${hasText ? textColor : ''}|${hasBg ? backgroundColor : ''}`;
            customMapKeys.push(k);
            upperKeyToSlot.set(k.toUpperCase(), slotKey);
            if (!customSlotStyles.has(slotKey)) {
                customSlotStyles.set(slotKey, {
                    textColor: hasText ? textColor : '',
                    backgroundColor: hasBg ? backgroundColor : ''
                });
            }
        }
    }

    const fallbackWords = customStringsConfig.enabled
        ? (customStringsConfig.words || []).filter(w => typeof w === 'string' && w.trim().length > 0 && !upperKeyToSlot.has(w.trim().toUpperCase()))
        : [];

    const settingsStr = JSON.stringify({ highlightSettings, customStringsConfig, commentSpecs, commentDirectives, operatorSymbols,
        namePatterns: varsDictionary.namePatterns.patterns.map((p: any) => [p.form, p.slots]) });

    // 実際に塗る色だけを先に求め、それをキーに装飾型の組を引く。
    // settingsStr (コメント形式等を含む) は範囲キャッシュ用で、
    // 装飾型の同一性には使わない。
    const decorationOptions: { [key: string]: vscode.DecorationRenderOptions } = {};
    {
        const keys = ['gcode', 'mcode', 'variable', 'comment', 'operator', 'function', 'mnemonics', 'sequence', 'customStrings', 'userVariable'];
        const hasPillStyle = typeof highlightSettings.gcode?.backgroundColor === 'string'
            && highlightSettings.gcode.backgroundColor.trim() !== ''
            && highlightSettings.gcode.backgroundColor.trim() !== 'transparent';
        const defaultMnemonicConfig = hasPillStyle
            ? { enabled: true, textColor: '#000000', backgroundColor: '#af7ac5' }
            : { enabled: true, textColor: '#c586c0', backgroundColor: 'transparent' };

        keys.forEach(key => {
            let config: any;
            if (key === 'mnemonics') {
                config = highlightSettings.mnemonics ?? highlightSettings.mnemonic ?? defaultMnemonicConfig;
            } else if (key === 'customStrings') {
                config = fallbackWords.length > 0 ? customStringsConfig : null;
            } else {
                config = highlightSettings[key];
            }
            if (config && config.enabled === true) {
                const renderOptions: vscode.DecorationRenderOptions = {};
                const textColor = typeof config.textColor === 'string' ? config.textColor.trim() : '';
                const backgroundColor = typeof config.backgroundColor === 'string' ? config.backgroundColor.trim() : '';
                if (textColor && textColor !== 'transparent') { renderOptions.color = textColor; }
                if (backgroundColor && backgroundColor !== 'transparent') { renderOptions.backgroundColor = backgroundColor; }
                // enabled でも文字色・背景とも空/transparent なら不可視。
                // 装飾型を作らないことが、そのまま「占有しない」判定になる。
                if (renderOptions.color || renderOptions.backgroundColor) {
                    decorationOptions[key] = renderOptions;
                }
            }
        });

        for (const [slotKey, style] of customSlotStyles.entries()) {
            const renderOptions: vscode.DecorationRenderOptions = {};
            if (style.textColor) { renderOptions.color = style.textColor; }
            if (style.backgroundColor) { renderOptions.backgroundColor = style.backgroundColor; }
            decorationOptions[slotKey] = renderOptions;
        }
    }
    const decorationKey = JSON.stringify(
        Object.entries(decorationOptions).sort(([a], [b]) => a.localeCompare(b)));
    let decorations = decorationSets.get(decorationKey);
    if (decorations) {
        // LRU: 直近使用を末尾へ
        decorationSets.delete(decorationKey);
        decorationSets.set(decorationKey, decorations);
    } else {
        decorations = {};
        for (const [key, options] of Object.entries(decorationOptions)) {
            decorations[key] = vscode.window.createTextEditorDecorationType(options);
        }
        decorationSets.set(decorationKey, decorations);
    }
    appliedDecorationSets.set(uriString, decorationKey);
    trimDecorationSets(uriString);

    const ranges: { [key: string]: vscode.Range[] } = { gcode: [], mcode: [], variable: [], comment: [], operator: [], function: [], mnemonics: [], sequence: [], customStrings: [], userVariable: [] };
    for (const slotKey of customSlotStyles.keys()) {
        ranges[slotKey] = [];
    }

    // 統合 trie のキー分類 (辞書優先順に構築。同名キーは辞書間に無い
    // ため一意に決まる)。commentOnly のニーモニックも分類上は
    // mnemonics で、色付けの可否はコメント占有側の処理が決める。
    const classMap = keyClassMap(cmdTrie, [
        { type: 'gcode', keys: gcodeKeys },
        { type: 'mcode', keys: mcodeKeys },
        { type: 'vars', keys: varsKeys },
        { type: 'funcs', keys: funcsKeys },
        { type: 'mnemonics', keys: mnemonicsKeys }
    ]);
    const dictCaseSensitive = settings?.caseSensitive !== false;
    const customTrie = smallTrie('customMap', customMapKeys, dictCaseSensitive);
    const customStringsTrie = smallTrie('customStrings', fallbackWords, dictCaseSensitive);
    const knownWords = knownWordsFor(cmdTrie, [gcodeKeys, mcodeKeys, varsKeys, funcsKeys, mnemonicsKeys]);
    // 設定の語も辞書キーと同じ土俵 (最長一致) で競わせるため、走査は
    // 統合した trie で1回だけ行う。
    const scanTrie = mergedScanTrie(cmdTrie, customTrie, customStringsTrie);
    const fallbackFolded = new Set(fallbackWords.map(foldKeyText));

    const lineCount = document.lineCount;
    const matcherFingerprint: unknown[] = [scanTrie];
    const cachedEntry = decorationRangeCache.get(uriString);

    // Scroll and edit updates pass visibleRanges: recompute the visible
    // window +/-50 lines and merge into the cached ranges (edits have
    // already been applied to the cache). Without a cache entry that
    // still matches this document state (no first paint yet, settings
    // or dictionary changed), fall back to computing the whole document
    // so no line is left uncoloured. Calls without visibleRanges are
    // the initial / whole paths and always compute the whole document.
    let targetIntervals: [number, number][] | null = null;
    if (visibleRanges && visibleRanges.length > 0) {
        targetIntervals = [];
        const windows = visibleRanges
            .map(r => [Math.max(0, r.start.line - 50), Math.min(lineCount - 1, r.end.line + 50)] as [number, number])
            .filter(([start, end]) => start <= end)
            .sort((a, b) => a[0] - b[0]);
        for (const [start, end] of windows) {
            const last = targetIntervals[targetIntervals.length - 1];
            if (last && start <= last[1] + 1) {
                last[1] = Math.max(last[1], end);
            } else {
                targetIntervals.push([start, end]);
            }
        }
    }
    const canMerge = !memorySavingMode
        && targetIntervals !== null
        && cachedEntry !== undefined
        && cachedEntry.version === document.version
        && cachedEntry.lineCount === lineCount
        && cachedEntry.settingsStr === settingsStr
        && cachedEntry.matchers.length === matcherFingerprint.length
        && cachedEntry.matchers.every((matcher, i) => matcher === matcherFingerprint[i]);

    const lineIndices: number[] = [];
    if (targetIntervals && (canMerge || (memorySavingMode && targetIntervals.length > 0))) {
        for (const [start, end] of targetIntervals) {
            for (let i = start; i <= end; i++) { lineIndices.push(i); }
        }
    } else {
        for (let i = 0; i < lineCount; i++) { lineIndices.push(i); }
    }

    for (const index of lineIndices) {
        const line = document.lineAt(index).text;
        const occupied = new Array(line.length).fill(false);
        // 登録変数名の範囲。変数色が無くても占有はせず (全体一致の後続色は
        // B-16 どおり通す)、名前の内側だけの部分色を止めるためだけに持つ。
        const variableRanges: [number, number][] = [];
        const addRange = (regex: RegExp | null, key: string,
            occupyWithoutDecoration = false,
            partialBlockers?: [number, number][]) => {
            if (!regex) { return; }
            // 通常スロットに実際の装飾が無ければ照合自体を飛ばし、範囲を
            // 占有して後続の見える色を遮らない。コメントだけは意図的な
            // 遮断として occupyWithoutDecoration で従来どおり占有する。
            if (!decorations[key] && !occupyWithoutDecoration) { return; }
            const emit = (start: number, end: number) => {
                if (partialBlockers?.some(([blockerStart, blockerEnd]) =>
                    start >= blockerStart && end <= blockerEnd
                    && (start > blockerStart || end < blockerEnd))) { return; }
                if (!decorations[key] && !occupyWithoutDecoration) { return; }
                let isOverlap = false;
                for (let i = start; i < end; i++) { if (occupied[i]) { isOverlap = true; break; } }
                if (!isOverlap) {
                    ranges[key].push(new vscode.Range(index, start, index, end));
                    for (let i = start; i < end; i++) { occupied[i] = true; }
                }
            };
            let pos = 0;
            while (pos <= line.length) {
                regex.lastIndex = pos;
                const m = regex.exec(line);
                if (m === null) { break; }
                if (m[0].length === 0) { pos = m.index + 1; continue; }
                pos = m.index + m[0].length;
                const text = m[1] || m[0];
                const start = m.index + m[0].indexOf(text);
                emit(start, start + text.length);
            }
        };
        // comment は辞書分類ではないため先頭に置く。コメントは
        // 色の有無によらず内部を遮断する。コメント範囲は宣言から
        // 1通りで求め、コメント内指令はその内側を共有 trie で照合して
        // 拾う（内側であることがその登録の条件）。指令の部分を
        // ニーモニック色、残りをコメント色にする。コメント外にある
        // 指令は当たらないため、色を付けず占有だけする。
        const commentRanges = findCommentRanges(line, commentSpecs);
        const emitOccupied = (key: string, start: number, end: number) => {
            if (end <= start) { return; }
            ranges[key].push(new vscode.Range(index, start, index, end));
            for (let i = start; i < end; i++) { occupied[i] = true; }
        };
        const directiveMatches: { start: number; end: number }[] = [];
        if (commentDirectives.length > 0) {
            for (const r of commentRanges) {
                const innerStart = r.start + r.spec.start.length;
                const innerEnd = r.spec.end === '' ? r.end : r.end - r.spec.end.length;
                if (innerEnd <= innerStart) { continue; }
                const inner = line.slice(innerStart, innerEnd);
                scanKeyTrie(cmdTrie, inner,
                    (s, e) => commentDirectiveCmp.has(directiveKeyOf(inner.slice(s, e))),
                    m => { directiveMatches.push({ start: innerStart + m.start, end: innerStart + m.end }); });
            }
        }
        for (const r of commentRanges) {
            let pos = r.start;
            for (const m of directiveMatches) {
                if (m.start < r.start || m.end > r.end) { continue; }
                emitOccupied('comment', pos, m.start);
                emitOccupied('mnemonics', m.start, m.end);
                pos = m.end;
            }
            emitOccupied('comment', pos, r.end);
        }
        if (commentDirectives.length > 0) {
            scanKeyTrie(cmdTrie, line,
                (s, e) => commentDirectiveCmp.has(directiveKeyOf(line.slice(s, e)))
                    && !commentRanges.some(r => s < r.end && r.start < e),
                m => { for (let i = m.start; i < m.end; i++) { occupied[i] = true; } });
        }
        // 名前形式は変数色。個別登録が全体を覆う形は個別登録側で
        // 色付けし、形式内部の短い部分一致には形式を優先するため
        // 統合 trie 走査より先に置く。コメント・文字列内は拾わず、
        // 同順位複数は無色で占有だけする (構成エラーは診断側)。
        if (varsDictionary.namePatterns.patterns.length > 0) {
            const found = findNamePatternsInLine(line, varsDictionary.namePatterns,
                commentSpecs, () => individualKeyRanges(line, cmdTrie, commentDirectives, varsDictionary.namePatterns.caseInsensitive !== false));
            for (const error of found.errors) {
                for (let i = error.start; i < error.end; i++) { occupied[i] = true; }
            }
            // 同順位構成エラー (上) は変数色の有無によらず遮断するが、
            // 通常一致は変数色が無ければ占有しない。内側の部分色だけは
            // 個別登録と同じく variableRanges で止める。
            variableRanges.push(...found.matches.map(match => [match.start, match.end] as [number, number]));
            for (const match of decorations.variable ? found.matches : []) {
                let isOverlap = false;
                for (let i = match.start; i < match.end; i++) {
                    if (occupied[i]) { isOverlap = true; break; }
                }
                if (!isOverlap) {
                    ranges.variable.push(new vscode.Range(index, match.start, index, match.end));
                    for (let i = match.start; i < match.end; i++) { occupied[i] = true; }
                }
            }
        }
        // 辞書キーと設定の語は、統合 trie を1回走査する。最も早い開始
        // 位置の最長一致が残るので、登録変数名の内側のコード状の部分も、
        // 短い先行コードが長い登録名を食う形も、順序ではなく一致の長さで
        // 決まる。変数の一致は色の有無によらず variableRanges へ集め、
        // 内側だけの部分色を止める (全体を覆う一致は通す)。装飾の無い
        // 種別 (変数を除く) は accept で落とし、走査を消費しない。
        const acceptKey = (start: number, end: number): boolean => {
            const text = line.slice(start, end);
            const folded = foldKeyText(text);
            if (commentDirectiveCmp.has(directiveKeyOf(text))) { return false; }
            const info = classMap.get(folded);
            if (info) {
                if (info.rangeKey !== 'variable' && !decorations[info.rangeKey]) { return false; }
                return true;
            }
            return upperKeyToSlot.has(text.toUpperCase()) || fallbackFolded.has(folded);
        };
        scanKeyTrie(scanTrie, line, acceptKey, match => {
            const info = classMap.get(foldKeyText(match.text));
            if (!info) {
                // 辞書キーでない一致は、設定の語としてそのスロットで塗る。
                const slot = upperKeyToSlot.get(match.text.toUpperCase())
                    ?? (fallbackFolded.has(foldKeyText(match.text)) ? 'customStrings' : undefined);
                if (!slot || !decorations[slot]) { return; }
                if (variableRanges.some(([blockerStart, blockerEnd]) =>
                    match.start >= blockerStart && match.end <= blockerEnd
                    && (match.start > blockerStart || match.end < blockerEnd))) {
                    return;
                }
                let isOverlap = false;
                for (let i = match.start; i < match.end; i++) { if (occupied[i]) { isOverlap = true; break; } }
                if (!isOverlap) {
                    ranges[slot].push(new vscode.Range(index, match.start, index, match.end));
                    for (let i = match.start; i < match.end; i++) { occupied[i] = true; }
                }
                return;
            }
            if (info.rangeKey === 'variable') {
                variableRanges.push([match.start, match.end]);
            } else if (variableRanges.some(([blockerStart, blockerEnd]) =>
                match.start >= blockerStart && match.end <= blockerEnd
                && (match.start > blockerStart || match.end < blockerEnd))) {
                return;
            }
            if (!decorations[info.rangeKey]) { return; }
            let isOverlap = false;
            for (let i = match.start; i < match.end; i++) { if (occupied[i]) { isOverlap = true; break; } }
            if (!isOverlap) {
                ranges[info.rangeKey].push(new vscode.Range(index, match.start, index, match.end));
                for (let i = match.start; i < match.end; i++) { occupied[i] = true; }
            }
        });
        // ユーザ変数はヒントと同じ判定 (userVariables.ts) で範囲を取り、
        // 専用スロットで色付けする。辞書の一致が占有した範囲には付けない
        // (辞書優先はヒントと同じ)。範囲は変数名と同じく内側の部分色を
        // 止める側にも入れる。
        if (decorations.userVariable && userVariables) {
            for (const r of findUserVariableRangesInLine(line, userVariables, knownWords, settings?.caseSensitive !== false)) {
                let isOverlap = false;
                for (let i = r.start; i < r.end; i++) { if (occupied[i]) { isOverlap = true; break; } }
                if (!isOverlap) {
                    ranges.userVariable.push(new vscode.Range(index, r.start, index, r.end));
                    for (let i = r.start; i < r.end; i++) { occupied[i] = true; }
                    variableRanges.push([r.start, r.end]);
                }
            }
        }
        addRange(operatorRegex, 'operator', false, variableRanges);

    }

    const finalRanges = canMerge && cachedEntry && targetIntervals
        ? mergePartialRanges(cachedEntry.ranges, ranges, targetIntervals)
        : ranges;

    // Remember for the next scroll update, evicting the least recently
    // used documents so closed files do not accumulate without bound.
    // In memory saving mode nothing is retained: a full-document call
    // still colours every line once, but the next scroll update drops
    // everything outside the visible window.
    if (!memorySavingMode) {
    decorationRangeCache.delete(uriString);
    decorationRangeCache.set(uriString, {
        version: document.version,
        lineCount,
        settingsStr,
        matchers: matcherFingerprint,
        ranges: finalRanges
    });
    while (decorationRangeCache.size > MAX_CACHED_DOCUMENTS) {
        const oldest = decorationRangeCache.keys().next().value;
        if (oldest === undefined) { break; }
        decorationRangeCache.delete(oldest);
    }
    }

    // 設定変更前の色がこのエディタに残らないよう、他の組はこのエディタ
    // 分だけ消す (組自体は破棄しないので他エディタの色は残る)。
    for (const set of decorationSets.values()) {
        if (set !== decorations) {
            Object.values(set).forEach(d => editor.setDecorations(d, []));
        }
    }
    Object.keys(decorations).forEach(key => {
        editor.setDecorations(decorations[key], finalRanges[key] || []);
    });
}

export function disposeDecorations() {
    for (const set of decorationSets.values()) {
        Object.values(set).forEach(d => d.dispose());
    }
    decorationSets.clear();
    appliedDecorationSets.clear();
    decorationRangeCache.clear();
}

export const exampleStyleMap = {
    "0": {
        color: "auto",
        name: ""
    },
    "1": {
        color: "#ffffff",
        name: ""
    },
    "2": {
        color: "#b80000",
        name: ""
    },
    "3": {
        color: "#b86800",
        name: ""
    },
    "4": {
        color: "#b8b800",
        name: ""
    },
    "5": {
        color: "#06b800",
        name: ""
    },
    "6": {
        color: "#009cb8",
        name: ""
    },
    "7": {
        color: "#0025b8",
        name: ""
    },
    "8": {
        color: "#7500b8",
        name: ""
    },
    "9": {
        color: "#000000",
        name: ""
    },
    "A": {
        color: "#000000",
        name: ""

    }
};
