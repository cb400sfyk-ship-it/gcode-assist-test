//syntaxHighlighter.ts
import * as vscode from 'vscode';
import { loadDictionary } from '../services/memoryCache';
import { parseCommentSpec, buildCommentRegex } from '../coreModule/commentSpec';
import { parseOperatorSymbols, buildOperatorRegex } from '../coreModule/operatorSpec';
import { parseSequenceSpecs, buildSequenceRegex, parseSettingsLabels } from '../coreModule/errorChecker/labelCheck';
import { DICT_TYPE_PRIORITY, DictType } from '../services/dictTypes';

let decorations: { [key: string]: vscode.TextEditorDecorationType } = {};
let lastSettingsStr = "";
// A dictionary slot is matched either by one combined RegExp (the original
// behaviour, used while it fits) or, for very large dictionaries, by a trie
// scan. V8 rejects a combined RegExp above roughly 35k keys
// ("Regular expression too large"), and even below that limit the giant
// alternation is slow to scan. The trie reproduces the same observable
// semantics: earliest start position, then the longest key whose boundary
// conditions pass (keys of equal length matching at the same position yield
// the same matched text, and the boundary conditions depend only on the
// first/last character classes, so no other tie-break is observable).
interface TrieNode {
    children: Map<string, TrieNode>;
    terminal: boolean;
}
type Matcher =
    | { kind: 'regex'; regexes: RegExp[] }
    | { kind: 'trie'; root: TrieNode; maxKeyLength: number; mode: 'code' | 'var' | 'word' };
const regexCache: { [slot: string]: { sig: string; matcher: Matcher | null } } = {};

// Decoration ranges from the last full (or merged) computation, per
// document. A scroll update recomputes only the visible ranges +/-50
// lines and merges them into this cache, so colours outside that window
// are kept instead of being wiped by setDecorations. The cache is only
// trusted while the document version, line count, settings string and
// dictionary matchers are all unchanged; anything else falls back to a
// full-document computation. Matcher identity stands in for the
// dictionary contents: buildCachedMatcher returns the same object only
// for the same key set, so a dictionary change (including switching to
// a document with a different dictionary and back) yields a different
// object and forces a full pass, without hashing tens of thousands of
// keys on every scroll. Ranges per key are kept sorted by line, which
// is the order they are generated in, so merging is linear.
interface DecorationRangeCacheEntry {
    version: number;
    lineCount: number;
    settingsStr: string;
    matchers: (Matcher | null)[];
    ranges: { [key: string]: vscode.Range[] };
}
const MAX_CACHED_DOCUMENTS = 8;
const decorationRangeCache = new Map<string, DecorationRangeCacheEntry>();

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
    const firstLineAtLeast = (ranges: vscode.Range[], line: number, from: number): number => {
        let lo = from;
        let hi = ranges.length;
        while (lo < hi) {
            const mid = (lo + hi) >> 1;
            if (ranges[mid].start.line < line) { lo = mid + 1; } else { hi = mid; }
        }
        return lo;
    };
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
const MAX_REGEX_SOURCE_LENGTH = 131072;

const escapeRegex = (str: string) => str.replace(/[-\/\\^$*+?.()|[\]{}]/g, '\\$&');

function compilePatternChunk(slot: string, patterns: string[]): RegExp[] {
    try {
        const regex = new RegExp(`(${patterns.join('|')})`, 'gi');
        // V8 compiles lazily: force compilation now so an oversized pattern
        // fails here, where it can still be split, not during decoration.
        regex.exec('');
        regex.lastIndex = 0;
        return [regex];
    } catch (e) {
        if (patterns.length <= 1) {
            // A single pattern that still cannot compile (pathological key):
            // report where it came from and skip only that key, instead of
            // letting every decoration update throw or silently stop.
            console.error(`gcode-debug: highlight pattern for slot "${slot}" could not be compiled and was skipped:`, e);
            return [];
        }
        const mid = Math.floor(patterns.length / 2);
        return [
            ...compilePatternChunk(slot, patterns.slice(0, mid)),
            ...compilePatternChunk(slot, patterns.slice(mid))
        ];
    }
}

function buildTrieMatcher(keys: string[], mode: 'code' | 'var' | 'word'): Matcher {
    const root: TrieNode = { children: new Map(), terminal: false };
    let maxKeyLength = 0;
    for (const key of keys) {
        const lower = key.toLowerCase();
        maxKeyLength = Math.max(maxKeyLength, lower.length);
        let node = root;
        for (const ch of lower) {
            let next = node.children.get(ch);
            if (!next) {
                next = { children: new Map(), terminal: false };
                node.children.set(ch, next);
            }
            node = next;
        }
        node.terminal = true;
    }
    return { kind: 'trie', root, maxKeyLength, mode };
}

function buildCachedMatcher(slot: string, keys: string[], mode: 'code' | 'var' | 'word'): Matcher | null {
    const validKeys = (keys || []).filter(k => typeof k === 'string' && k.trim().length > 0);
    const sig = validKeys.length === 0 ? '' : `${mode}:${validKeys.join('\0')}`;
    const cached = regexCache[slot];
    if (cached && cached.sig === sig) {
        return cached.matcher;
    }

    if (validKeys.length === 0) {
        regexCache[slot] = { sig, matcher: null };
        return null;
    }

    const sorted = [...new Set(validKeys)].sort((a, b) => b.length - a.length);
    const patterns = sorted.map(k => {
        const esc = escapeRegex(k);
        const startsWord = /^[A-Za-z0-9_]/.test(k);
        const endsDigit = /\d$/.test(k);
        const endsAlpha = /[A-Za-z_]$/.test(k);

        let left = '';
        let right = '';
        if (mode === 'word') {
            if (startsWord) { left = '(?<![A-Za-z0-9_])'; }
            if (endsDigit || endsAlpha) { right = '(?![A-Za-z0-9_])'; }
        } else {
            // Allow concatenated NC words/digits (e.g. G90G01, G01X10., VC1) while avoiding partial matches
            if (startsWord) { left = '(?<![A-Za-z_])'; }
            if (endsDigit) {
                right = mode === 'code' ? '(?!(?:\\d|\\.\\d))' : '(?![A-Za-z0-9_])';
            } else if (endsAlpha) {
                right = '(?![A-Za-z_])';
            }
        }
        return `${left}${esc}${right}`;
    });

    const sourceLength = patterns.reduce((sum, pattern) => sum + pattern.length + 1, 1);
    let matcher: Matcher;
    if (sourceLength <= MAX_REGEX_SOURCE_LENGTH) {
        matcher = { kind: 'regex', regexes: compilePatternChunk(slot, patterns) };
    } else if (validKeys.every(k => /^[\x20-\x7e]+$/.test(k))) {
        // Large ASCII dictionary: trie scan (case folding is exact for ASCII).
        matcher = buildTrieMatcher(validKeys, mode);
    } else {
        // Large dictionary with non-ASCII keys: chunked regexes, merged in
        // the original alternation order by addRange.
        const regexes: RegExp[] = [];
        let chunk: string[] = [];
        let chunkLength = 2; // surrounding parentheses
        for (const pattern of patterns) {
            const added = pattern.length + (chunk.length > 0 ? 1 : 0); // '|' separator
            if (chunk.length > 0 && chunkLength + added > MAX_REGEX_SOURCE_LENGTH) {
                regexes.push(...compilePatternChunk(slot, chunk));
                chunk = [];
                chunkLength = 2;
            }
            chunk.push(pattern);
            chunkLength += pattern.length + (chunk.length > 1 ? 1 : 0);
        }
        if (chunk.length > 0) {
            regexes.push(...compilePatternChunk(slot, chunk));
        }
        matcher = { kind: 'regex', regexes };
    }
    regexCache[slot] = { sig, matcher };
    return matcher;
}

export function updateDecorations(editor: vscode.TextEditor | undefined, context: vscode.ExtensionContext, visibleRanges?: readonly vscode.Range[]) {
    if (!editor) { return; } // 💡 波括弧を追加

    const document = editor.document;
    const { settings, gcodeKeys, mcodeKeys, varsKeys, funcsKeys, mnemonicsKeys, macroRules } = loadDictionary(document, context);
    const commentSpec = parseCommentSpec(macroRules);
    const commentRegex = buildCommentRegex(commentSpec);
    const sequenceSpecs = parseSequenceSpecs(macroRules, parseSettingsLabels(settings).specs);
    const sequenceRegex = buildSequenceRegex(sequenceSpecs);
    const operatorSymbols = parseOperatorSymbols(macroRules, settings);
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
    const memorySavingMode = pkgHighlight.get<boolean>('memorySavingMode', false);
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

    const settingsStr = JSON.stringify({ highlightSettings, customStringsConfig, commentSpec, sequenceSpecs, operatorSymbols });

    if (settingsStr !== lastSettingsStr) {
        Object.values(decorations).forEach(d => d.dispose());
        decorations = {};
        const keys = ['gcode', 'mcode', 'variable', 'comment', 'operator', 'function', 'mnemonics', 'sequence', 'customStrings'];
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
                decorations[key] = vscode.window.createTextEditorDecorationType(renderOptions);
            }
        });

        for (const [slotKey, style] of customSlotStyles.entries()) {
            const renderOptions: vscode.DecorationRenderOptions = {};
            if (style.textColor) { renderOptions.color = style.textColor; }
            if (style.backgroundColor) { renderOptions.backgroundColor = style.backgroundColor; }
            decorations[slotKey] = vscode.window.createTextEditorDecorationType(renderOptions);
        }
        lastSettingsStr = settingsStr;
    }

    const ranges: { [key: string]: vscode.Range[] } = { gcode: [], mcode: [], variable: [], comment: [], operator: [], function: [], mnemonics: [], sequence: [], customStrings: [] };
    for (const slotKey of customSlotStyles.keys()) {
        ranges[slotKey] = [];
    }

    // 辞書分類の占有順は No.009 の辞書優先順 (DICT_TYPE_PRIORITY) に合わせる。
    // mode は分類ごとの境界条件 (code/var/word) で、表示側の都合のため
    // ここに残す。user_variables はハイライト対象のキー集合を持たない。
    const dictMatcherSpecs: Record<DictType, { keys: string[]; mode: 'code' | 'var' | 'word'; rangeKey: string } | null> = {
        gcode: { keys: gcodeKeys, mode: 'code', rangeKey: 'gcode' },
        mcode: { keys: mcodeKeys, mode: 'code', rangeKey: 'mcode' },
        vars: { keys: varsKeys, mode: 'var', rangeKey: 'variable' },
        funcs: { keys: funcsKeys, mode: 'word', rangeKey: 'function' },
        mnemonics: { keys: mnemonicsKeys, mode: 'word', rangeKey: 'mnemonics' },
        user_variables: null
    };
    const dictMatchers = DICT_TYPE_PRIORITY
        .map(type => {
            const spec = dictMatcherSpecs[type];
            return spec ? { matcher: buildCachedMatcher(type, spec.keys, spec.mode), rangeKey: spec.rangeKey } : null;
        })
        .filter((entry): entry is { matcher: Matcher | null; rangeKey: string } => entry !== null);
    const [gcodeMatcher, mcodeMatcher, varsMatcher, funcsMatcher, mnemonicsMatcher] =
        dictMatchers.map(entry => entry.matcher);
    const customMapMatcher = customMapKeys.length > 0
        ? buildCachedMatcher('customMap', customMapKeys, 'var')
        : null;
    const customStringsMatcher = fallbackWords.length > 0
        ? buildCachedMatcher('customStrings', fallbackWords, 'var')
        : null;

    const lineCount = document.lineCount;
    const matcherFingerprint: (Matcher | null)[] = [
        gcodeMatcher, mcodeMatcher, varsMatcher, funcsMatcher,
        mnemonicsMatcher, customMapMatcher, customStringsMatcher
    ];
    const uriString = document.uri ? document.uri.toString() : '';
    const cachedEntry = decorationRangeCache.get(uriString);

    // Scroll updates pass visibleRanges: recompute the visible window
    // +/-50 lines and merge into the cached ranges. Without a cache
    // entry that still matches this document state (first call is a
    // scroll, edit changed the version, settings or dictionary
    // changed), fall back to computing the whole document so no line
    // is left uncoloured.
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
        const addRange = (matcher: RegExp | Matcher | null, key: string, resolveKey?: (matchedText: string) => string | undefined) => {
            if (!matcher) { return; }
            const emit = (start: number, end: number, text: string) => {
                const targetKey = resolveKey ? resolveKey(text) : key;
                if (!targetKey) { return; }
                let isOverlap = false;
                for (let i = start; i < end; i++) { if (occupied[i]) { isOverlap = true; break; } }
                if (!isOverlap) {
                    ranges[targetKey].push(new vscode.Range(index, start, index, end));
                    for (let i = start; i < end; i++) { occupied[i] = true; }
                }
            };

            if (!(matcher instanceof RegExp) && matcher.kind === 'trie') {
                const { root, maxKeyLength, mode } = matcher;
                const rightBoundaryPasses = (end: number): boolean => {
                    const last = line[end - 1];
                    const next = end < line.length ? line[end] : '';
                    if (!next) { return true; }
                    const endsDigit = /\d/.test(last);
                    const endsAlpha = /[A-Za-z_]/.test(last);
                    if (mode === 'word') {
                        return !((endsDigit || endsAlpha) && /[A-Za-z0-9_]/.test(next));
                    }
                    if (endsDigit) {
                        if (mode === 'code') {
                            return !(/\d/.test(next) || (next === '.' && end + 1 < line.length && /\d/.test(line[end + 1])));
                        }
                        return !/[A-Za-z0-9_]/.test(next);
                    }
                    if (endsAlpha) {
                        return !/[A-Za-z_]/.test(next);
                    }
                    return true;
                };
                let pos = 0;
                while (pos < line.length) {
                    let matchedEnd = -1;
                    for (let start = pos; start < line.length && matchedEnd < 0; start++) {
                        let node: TrieNode | undefined = root.children.get(line[start].toLowerCase());
                        if (!node) { continue; }
                        if (/[A-Za-z0-9_]/.test(line[start]) && start > 0) {
                            const prevForbidden = mode === 'word' ? /[A-Za-z0-9_]/ : /[A-Za-z_]/;
                            if (prevForbidden.test(line[start - 1])) { continue; }
                        }
                        let best = 0;
                        const limit = Math.min(line.length, start + maxKeyLength);
                        for (let end = start + 1; end <= limit; end++) {
                            if (end > start + 1) {
                                const nextNode: TrieNode | undefined = node.children.get(line[end - 1].toLowerCase());
                                if (!nextNode) { break; }
                                node = nextNode;
                            }
                            if (node.terminal && rightBoundaryPasses(end)) { best = end; }
                        }
                        if (best > 0) {
                            emit(start, best, line.slice(start, best));
                            matchedEnd = best;
                        }
                    }
                    if (matchedEnd < 0) { break; }
                    pos = matchedEnd;
                }
                return;
            }

            const regexes = matcher instanceof RegExp ? [matcher] : matcher.regexes;
            // Merge chunk matches in the order a single combined regex
            // would have produced them: earliest start first, ties broken
            // by chunk order (= original alternation order). After each
            // match the scan resumes at its end, exactly as exec() on the
            // combined regex did, whether or not the range was used.
            let pos = 0;
            while (pos <= line.length) {
                let m: RegExpExecArray | null = null;
                for (const chunkRegex of regexes) {
                    chunkRegex.lastIndex = pos;
                    const candidate = chunkRegex.exec(line);
                    if (candidate && (m === null || candidate.index < m.index)) {
                        m = candidate;
                    }
                }
                if (m === null) { break; }
                if (m[0].length === 0) { pos = m.index + 1; continue; }
                pos = m.index + m[0].length;
                const text = m[1] || m[0];
                const start = m.index + m[0].indexOf(text);
                emit(start, start + text.length, text);
            }
        };
        // comment / sequence は辞書分類ではないため先頭で占有する
        // (コメント内のコードを辞書色にしない、ラベルを変数等にしない)。
        addRange(commentRegex, 'comment');
        addRange(sequenceRegex, 'sequence');
        for (const entry of dictMatchers) {
            addRange(entry.matcher, entry.rangeKey);
        }
        addRange(operatorRegex, 'operator');

        // 辞書・既存ルールで未照合（occupied = false）の範囲のみを対象にする
        addRange(customMapMatcher, '', text => upperKeyToSlot.get(text.toUpperCase()));
        addRange(customStringsMatcher, 'customStrings');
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

    Object.keys(decorations).forEach(key => {
        editor.setDecorations(decorations[key], finalRanges[key] || []);
    });
}

export function disposeDecorations() {
    Object.values(decorations).forEach(d => d.dispose());
    decorations = {};
    lastSettingsStr = "";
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
