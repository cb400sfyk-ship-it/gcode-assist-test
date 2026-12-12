"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.exampleStyleMap = void 0;
exports.estimatePatternSourceLength = estimatePatternSourceLength;
exports.updateDecorations = updateDecorations;
exports.disposeDecorations = disposeDecorations;
//syntaxHighlighter.ts
const vscode = require("vscode");
const memoryCache_1 = require("../services/memoryCache");
const commentSpec_1 = require("../coreModule/commentSpec");
const operatorSpec_1 = require("../coreModule/operatorSpec");
const labelCheck_1 = require("../coreModule/errorChecker/labelCheck");
const dictTypes_1 = require("../services/dictTypes");
const keyTrie_1 = require("../coreModule/keyTrie");
let decorations = {};
let lastSettingsStr = "";
// スロットごとに署名->matcher を保持する。gcode.useMemoryCache ON のときは
// 辞書切り替えで戻ってきても再構築しないよう最大4件、OFF のときは従来通り1件。
const MAX_CACHED_MATCHERS_PER_SLOT = 4;
const regexCache = {};
// キー配列の同一性でも引けるようにする (結果キャッシュ命中時はキー配列も
// 同一オブジェクトなので、40,210キーの署名文字列生成を払わずに済む)。
// 配列をその場で書き換える使い方はしていない前提。
const matcherByKeys = new WeakMap();
function isMemoryCacheEnabled() {
    return vscode.workspace.getConfiguration('gcode').get('useMemoryCache', false);
}
const MAX_CACHED_DOCUMENTS = 8;
const decorationRangeCache = new Map();
function mergePartialRanges(cached, fresh, intervals) {
    // Both range lists are sorted by line, and the fresh ranges all lie
    // inside the target intervals, so the merge is a sequence of
    // contiguous slices: cached ranges before each interval, the fresh
    // ranges inside it, then the cached ranges after the last one.
    // Slice/concat keeps this linear without a per-range loop, which
    // matters when a large file holds hundreds of thousands of ranges.
    const firstLineAtLeast = (ranges, line, from) => {
        let lo = from;
        let hi = ranges.length;
        while (lo < hi) {
            const mid = (lo + hi) >> 1;
            if (ranges[mid].start.line < line) {
                lo = mid + 1;
            }
            else {
                hi = mid;
            }
        }
        return lo;
    };
    const merged = {};
    const keys = new Set([...Object.keys(cached), ...Object.keys(fresh)]);
    for (const key of keys) {
        const cachedRanges = cached[key] || [];
        const freshRanges = fresh[key] || [];
        const parts = [];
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
        merged[key] = [].concat(...parts);
    }
    return merged;
}
const MAX_REGEX_SOURCE_LENGTH = 131072;
const escapeRegex = (str) => str.replace(/[-\/\\^$*+?.()|[\]{}]/g, '\\$&');
function compilePatternChunk(slot, patterns) {
    try {
        const regex = new RegExp(`(${patterns.join('|')})`, 'gi');
        // V8 compiles lazily: force compilation now so an oversized pattern
        // fails here, where it can still be split, not during decoration.
        regex.exec('');
        regex.lastIndex = 0;
        return [regex];
    }
    catch (e) {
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
function buildTrieMatcher(keys, mode) {
    return { kind: 'trie', trie: (0, keyTrie_1.buildKeyTrie)(keys), mode };
}
// 境界条件の文字列。pattern 生成と長さ見積もりの両方がここを参照するので、
// 見積もりと実際の pattern 長が食い違うことはない。
function patternBoundaries(key, mode) {
    const first = key.charCodeAt(0);
    const last = key.charCodeAt(key.length - 1);
    const startsWord = (first >= 48 && first <= 57) || (first >= 65 && first <= 90)
        || (first >= 97 && first <= 122) || first === 95;
    const endsDigit = last >= 48 && last <= 57;
    const endsAlpha = (last >= 65 && last <= 90) || (last >= 97 && last <= 122) || last === 95;
    let left = '';
    let right = '';
    if (mode === 'word') {
        if (startsWord) {
            left = '(?<![A-Za-z0-9_])';
        }
        if (endsDigit || endsAlpha) {
            right = '(?![A-Za-z0-9_])';
        }
    }
    else {
        // Allow concatenated NC words/digits (e.g. G90G01, G01X10., VC1) while avoiding partial matches
        if (startsWord) {
            left = '(?<![A-Za-z_])';
        }
        if (endsDigit) {
            right = mode === 'code' ? '(?!(?:\\d|\\.\\d))' : '(?![A-Za-z0-9_])';
        }
        else if (endsAlpha) {
            right = '(?![A-Za-z_])';
        }
    }
    return [left, right];
}
// escapeRegex がバックスラッシュを足す文字集合 (同関数の文字クラスと同一)。
const ESCAPABLE_CHARS = new Set('-/\\^$*+?.()|[]{}');
// pattern 文字列を作らずに、結合正規表現の source 長
// (1 + Σ(pattern長+1)、重複キーは除く) と全キー ASCII かどうかを求める。
// pattern長 = 境界条件長 + キー長 + エスケープで増える分、で厳密に一致する。
// 上限超えの ASCII 大辞書では pattern 生成もソートもせず trie へ直行できる
// (FANUC vars では生成して捨てる分が毎回無駄になっていた)。
function estimatePatternSourceLength(keys, mode) {
    let sourceLength = 1;
    let allAscii = true;
    for (const key of new Set(keys)) {
        if (key.length === 0) {
            allAscii = false;
        }
        let escaped = 0;
        for (let i = 0; i < key.length; i++) {
            const code = key.charCodeAt(i);
            if (code < 0x20 || code > 0x7e) {
                allAscii = false;
            }
            if (ESCAPABLE_CHARS.has(key[i])) {
                escaped++;
            }
        }
        const [left, right] = patternBoundaries(key, mode);
        sourceLength += left.length + key.length + escaped + right.length + 1;
    }
    return { sourceLength, allAscii };
}
function buildCachedMatcher(slot, keys, mode) {
    const memoryCache = isMemoryCacheEnabled();
    if (memoryCache && keys) {
        const byMode = matcherByKeys.get(keys);
        if (byMode && byMode.has(slot + ':' + mode)) {
            return byMode.get(slot + ':' + mode) ?? null;
        }
    }
    const validKeys = (keys || []).filter(k => typeof k === 'string' && k.trim().length > 0);
    const sig = validKeys.length === 0 ? '' : `${mode}:${validKeys.join('\0')}`;
    const slotCache = regexCache[slot] ?? (regexCache[slot] = new Map());
    const remember = (matcher) => {
        if (!memoryCache) {
            slotCache.clear();
        }
        slotCache.delete(sig);
        slotCache.set(sig, matcher);
        while (slotCache.size > MAX_CACHED_MATCHERS_PER_SLOT) {
            slotCache.delete(slotCache.keys().next().value);
        }
        if (memoryCache && keys) {
            let byMode = matcherByKeys.get(keys);
            if (!byMode) {
                byMode = new Map();
                matcherByKeys.set(keys, byMode);
            }
            byMode.set(slot + ':' + mode, matcher);
        }
        return matcher;
    };
    if (slotCache.has(sig)) {
        const matcher = slotCache.get(sig) ?? null;
        // LRU: 直近使用を末尾へ (OFF時は1件しか無いので実質無操作)
        slotCache.delete(sig);
        slotCache.set(sig, matcher);
        if (memoryCache && keys) {
            let byMode = matcherByKeys.get(keys);
            if (!byMode) {
                byMode = new Map();
                matcherByKeys.set(keys, byMode);
            }
            byMode.set(slot + ':' + mode, matcher);
        }
        return matcher;
    }
    if (validKeys.length === 0) {
        return remember(null);
    }
    // 先に長さだけ見積もる。上限超えの ASCII 大辞書は pattern を作らず
    // trie へ直行する (見積もりは実際の source 長と厳密に一致するので、
    // 境界で経路が変わることはない)。
    const estimate = estimatePatternSourceLength(validKeys, mode);
    if (estimate.sourceLength > MAX_REGEX_SOURCE_LENGTH && estimate.allAscii) {
        // Large ASCII dictionary: trie scan (case folding is exact for ASCII).
        return remember(buildTrieMatcher(validKeys, mode));
    }
    const sorted = [...new Set(validKeys)].sort((a, b) => b.length - a.length);
    const patterns = sorted.map(k => {
        const [left, right] = patternBoundaries(k, mode);
        return `${left}${escapeRegex(k)}${right}`;
    });
    let matcher;
    if (estimate.sourceLength <= MAX_REGEX_SOURCE_LENGTH) {
        matcher = { kind: 'regex', regexes: compilePatternChunk(slot, patterns) };
    }
    else {
        // Large dictionary with non-ASCII keys: chunked regexes, merged in
        // the original alternation order by addRange.
        const regexes = [];
        let chunk = [];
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
    return remember(matcher);
}
function updateDecorations(editor, context, visibleRanges) {
    if (!editor) {
        return;
    } // 💡 波括弧を追加
    const document = editor.document;
    const { settings, gcodeKeys, mcodeKeys, varsKeys, funcsKeys, mnemonicsKeys, macroRules } = (0, memoryCache_1.loadDictionary)(document, context);
    const commentSpec = (0, commentSpec_1.parseCommentSpec)(macroRules);
    const commentRegex = (0, commentSpec_1.buildCommentRegex)(commentSpec);
    const sequenceSpecs = (0, labelCheck_1.parseSequenceSpecs)(macroRules, (0, labelCheck_1.parseSettingsLabels)(settings).specs);
    const sequenceRegex = (0, labelCheck_1.buildSequenceRegex)(sequenceSpecs);
    const operatorSymbols = (0, operatorSpec_1.parseOperatorSymbols)(macroRules, settings);
    const operatorRegex = (0, operatorSpec_1.buildOperatorRegex)(operatorSymbols);
    const highlightSettings = settings.syntaxHighlight || {};
    const pkgHighlight = vscode.workspace.getConfiguration('gcode.highlight');
    const customStringsConfig = {
        enabled: pkgHighlight.get('customStrings.enabled', true),
        colorMap: pkgHighlight.get('customStrings.colorMap', { X: '#f14c4c', Y: '#66bb6a', Z: '#4fc3f7' }) || {},
        words: pkgHighlight.get('customStrings.words', []),
        textColor: pkgHighlight.get('customStrings.textColor', '#9cdcfe'),
        backgroundColor: pkgHighlight.get('customStrings.backgroundColor', 'transparent')
    };
    // Memory saving mode: do not retain decoration ranges for the whole
    // document (roughly 130 bytes per range, tens of MB on huge files).
    // Scroll updates then colour only the visible window +/-50 lines,
    // and ranges outside it are dropped instead of merged back in.
    // Clearing here also drops ranges retained before the mode was
    // switched on, whichever document they belong to.
    const memorySavingMode = pkgHighlight.get('memorySavingMode', false);
    if (memorySavingMode) {
        decorationRangeCache.clear();
    }
    const customMapKeys = [];
    const upperKeyToSlot = new Map();
    const customSlotStyles = new Map();
    if (customStringsConfig.enabled && customStringsConfig.colorMap && typeof customStringsConfig.colorMap === 'object') {
        for (const [rawKey, rawVal] of Object.entries(customStringsConfig.colorMap)) {
            const k = rawKey.trim();
            if (!k) {
                continue;
            }
            let textColor = '';
            let backgroundColor = '';
            if (typeof rawVal === 'string') {
                textColor = rawVal.trim();
            }
            else if (rawVal && typeof rawVal === 'object') {
                textColor = typeof rawVal.textColor === 'string' ? rawVal.textColor.trim() : '';
                backgroundColor = typeof rawVal.backgroundColor === 'string' ? rawVal.backgroundColor.trim() : '';
            }
            const hasText = Boolean(textColor && textColor !== 'transparent');
            const hasBg = Boolean(backgroundColor && backgroundColor !== 'transparent');
            if (!hasText && !hasBg) {
                continue;
            }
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
            let config;
            if (key === 'mnemonics') {
                config = highlightSettings.mnemonics ?? highlightSettings.mnemonic ?? defaultMnemonicConfig;
            }
            else if (key === 'customStrings') {
                config = fallbackWords.length > 0 ? customStringsConfig : null;
            }
            else {
                config = highlightSettings[key];
            }
            if (config && config.enabled === true) {
                const renderOptions = {};
                const textColor = typeof config.textColor === 'string' ? config.textColor.trim() : '';
                const backgroundColor = typeof config.backgroundColor === 'string' ? config.backgroundColor.trim() : '';
                if (textColor && textColor !== 'transparent') {
                    renderOptions.color = textColor;
                }
                if (backgroundColor && backgroundColor !== 'transparent') {
                    renderOptions.backgroundColor = backgroundColor;
                }
                decorations[key] = vscode.window.createTextEditorDecorationType(renderOptions);
            }
        });
        for (const [slotKey, style] of customSlotStyles.entries()) {
            const renderOptions = {};
            if (style.textColor) {
                renderOptions.color = style.textColor;
            }
            if (style.backgroundColor) {
                renderOptions.backgroundColor = style.backgroundColor;
            }
            decorations[slotKey] = vscode.window.createTextEditorDecorationType(renderOptions);
        }
        lastSettingsStr = settingsStr;
    }
    const ranges = { gcode: [], mcode: [], variable: [], comment: [], operator: [], function: [], mnemonics: [], sequence: [], customStrings: [] };
    for (const slotKey of customSlotStyles.keys()) {
        ranges[slotKey] = [];
    }
    // 辞書分類の占有順は No.009 の辞書優先順 (DICT_TYPE_PRIORITY) に合わせる。
    // mode は分類ごとの境界条件 (code/var/word) で、表示側の都合のため
    // ここに残す。user_variables はハイライト対象のキー集合を持たない。
    const dictMatcherSpecs = {
        gcode: { keys: gcodeKeys, mode: 'code', rangeKey: 'gcode' },
        mcode: { keys: mcodeKeys, mode: 'code', rangeKey: 'mcode' },
        vars: { keys: varsKeys, mode: 'var', rangeKey: 'variable' },
        funcs: { keys: funcsKeys, mode: 'word', rangeKey: 'function' },
        mnemonics: { keys: mnemonicsKeys, mode: 'word', rangeKey: 'mnemonics' },
        user_variables: null
    };
    const dictMatchers = dictTypes_1.DICT_TYPE_PRIORITY
        .map(type => {
        const spec = dictMatcherSpecs[type];
        return spec ? { matcher: buildCachedMatcher(type, spec.keys, spec.mode), rangeKey: spec.rangeKey } : null;
    })
        .filter((entry) => entry !== null);
    const [gcodeMatcher, mcodeMatcher, varsMatcher, funcsMatcher, mnemonicsMatcher] = dictMatchers.map(entry => entry.matcher);
    const customMapMatcher = customMapKeys.length > 0
        ? buildCachedMatcher('customMap', customMapKeys, 'var')
        : null;
    const customStringsMatcher = fallbackWords.length > 0
        ? buildCachedMatcher('customStrings', fallbackWords, 'var')
        : null;
    const lineCount = document.lineCount;
    const matcherFingerprint = [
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
    let targetIntervals = null;
    if (visibleRanges && visibleRanges.length > 0) {
        targetIntervals = [];
        const windows = visibleRanges
            .map(r => [Math.max(0, r.start.line - 50), Math.min(lineCount - 1, r.end.line + 50)])
            .filter(([start, end]) => start <= end)
            .sort((a, b) => a[0] - b[0]);
        for (const [start, end] of windows) {
            const last = targetIntervals[targetIntervals.length - 1];
            if (last && start <= last[1] + 1) {
                last[1] = Math.max(last[1], end);
            }
            else {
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
    const lineIndices = [];
    if (targetIntervals && (canMerge || (memorySavingMode && targetIntervals.length > 0))) {
        for (const [start, end] of targetIntervals) {
            for (let i = start; i <= end; i++) {
                lineIndices.push(i);
            }
        }
    }
    else {
        for (let i = 0; i < lineCount; i++) {
            lineIndices.push(i);
        }
    }
    for (const index of lineIndices) {
        const line = document.lineAt(index).text;
        const occupied = new Array(line.length).fill(false);
        const addRange = (matcher, key, resolveKey) => {
            if (!matcher) {
                return;
            }
            const emit = (start, end, text) => {
                const targetKey = resolveKey ? resolveKey(text) : key;
                if (!targetKey) {
                    return;
                }
                let isOverlap = false;
                for (let i = start; i < end; i++) {
                    if (occupied[i]) {
                        isOverlap = true;
                        break;
                    }
                }
                if (!isOverlap) {
                    ranges[targetKey].push(new vscode.Range(index, start, index, end));
                    for (let i = start; i < end; i++) {
                        occupied[i] = true;
                    }
                }
            };
            if (!(matcher instanceof RegExp) && matcher.kind === 'trie') {
                const { trie, mode } = matcher;
                const boundaryPasses = (start, end) => {
                    if (/[A-Za-z0-9_]/.test(line[start]) && start > 0) {
                        const prevForbidden = mode === 'word' ? /[A-Za-z0-9_]/ : /[A-Za-z_]/;
                        if (prevForbidden.test(line[start - 1])) {
                            return false;
                        }
                    }
                    const last = line[end - 1];
                    const next = end < line.length ? line[end] : '';
                    if (!next) {
                        return true;
                    }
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
                (0, keyTrie_1.scanKeyTrie)(trie, line, boundaryPasses, match => {
                    emit(match.start, match.end, match.text);
                });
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
                let m = null;
                for (const chunkRegex of regexes) {
                    chunkRegex.lastIndex = pos;
                    const candidate = chunkRegex.exec(line);
                    if (candidate && (m === null || candidate.index < m.index)) {
                        m = candidate;
                    }
                }
                if (m === null) {
                    break;
                }
                if (m[0].length === 0) {
                    pos = m.index + 1;
                    continue;
                }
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
            if (oldest === undefined) {
                break;
            }
            decorationRangeCache.delete(oldest);
        }
    }
    Object.keys(decorations).forEach(key => {
        editor.setDecorations(decorations[key], finalRanges[key] || []);
    });
}
function disposeDecorations() {
    Object.values(decorations).forEach(d => d.dispose());
    decorations = {};
    lastSettingsStr = "";
    decorationRangeCache.clear();
}
exports.exampleStyleMap = {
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
//# sourceMappingURL=syntaxHighlighter.js.map