"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.CommandFormatValidator = void 0;
const vscode = require("vscode");
const spacingTemplate_1 = require("../../spacingTemplate");
const labelCheck_1 = require("../../../parts/labelCheck");
const commentSpec_1 = require("../../../parts/commentSpec");
const wordShape_1 = require("../../../parts/wordShape");
const operatorSpec_1 = require("../../../parts/operatorSpec");
const keyTrie_1 = require("../../../parts/keyTrie");
const userVariables_1 = require("../../../parts/userVariables");
/** 共有索引の形を満たす場合だけ KeyTrie として受ける（それ以外は呼び出し側の別データ） */
function asKeyTrie(value) {
    return value && value.root && value.root.children instanceof Map
        && typeof value.maxKeyLength === 'number' ? value : undefined;
}
// 宣言された名前を行から探して範囲を作る、唯一の探し。引数の欄からも
// 書式の欄からもこれを使う。名前の形による条件は付けない: 宣言された
// 名前を書かれたまま探し、値が付けば (コロンでつないだ語や数値、
// 空白を挟んだ数値) 値の範囲と文字列も返す。前の文字が英字・_・.・
// -・:・#・$ の場合は別の名前の一部として拾わない。値が読めない
// 場合は、後ろの文字が名前の続きになるものも拾わない。
// 空白入り登録名の中の拾いもそのまま返す。使う側は位置で絞るため、
// 内側の当たりが判定に使われることはない。
function findDeclaredNameRanges(text, name, regionStart, regionEnd, fold = true) {
    if (!name) {
        return [];
    }
    const foldedText = fold ? (0, wordShape_1.foldName)(text) : text;
    const foldedName = fold ? (0, wordShape_1.foldName)(name) : name;
    const ranges = [];
    let from = regionStart;
    for (;;) {
        const start = foldedText.indexOf(foldedName, from);
        if (start === -1 || start + name.length > regionEnd) {
            return ranges;
        }
        from = start + 1;
        if (start > 0 && /[A-Za-z_.\-:#$]/.test(text[start - 1])) {
            continue;
        }
        const nameEnd = start + name.length;
        const rest = text.substring(nameEnd, regionEnd);
        let end = nameEnd;
        let valueStr = '';
        const colon = /^:([+-]?(?:\d+(?:\.\d*)?|\.\d+)|[A-Za-z]+[0-9]*)/.exec(rest);
        if (colon) {
            end = nameEnd + colon[0].length;
            valueStr = colon[1];
        }
        else {
            const num = /^[ \t]*([+-]?(?:\d+(?:\.\d*)?|\.\d+))/.exec(rest);
            if (num) {
                end = nameEnd + num[0].length;
                valueStr = num[1];
            }
        }
        if (valueStr === '') {
            const next = nameEnd < text.length ? text[nameEnd] : '';
            const last = name[name.length - 1];
            if (/[A-Za-z_]/.test(last) && /[A-Za-z_]/.test(next)) {
                continue;
            }
            if (/[0-9]/.test(last) && (/[0-9_]/.test(next)
                || (next === '.' && /[0-9]/.test(text[nameEnd + 1] || '')))) {
                continue;
            }
        }
        ranges.push({ start, end, nameEnd, letter: name.toUpperCase(), valueStr });
    }
}
/** 同じ場所に重なる宣言は長いものを採る */
function longestRanges(ranges) {
    const kept = [];
    for (const r of [...ranges].sort((a, b) => a.start - b.start || b.end - a.end)) {
        if (!kept.some(k => (0, wordShape_1.rangeOverlaps)(r, k))) {
            kept.push(r);
        }
    }
    return kept;
}
// 検査準備の使い回し。loadDictionary は署名（候補ファイル群の mtime+size、
// settings の祖先候補含む）が一致する間は同じ実体を返し、辞書の保存・
// 取込・復旧、settings の再読込、キャッシュ全消しでは新しい
// 実体になるため、実体の組の一致だけで古い準備を掴まない。辞書自体の
// キャッシュが署名で見逃す変化（mtime+size 同一）では辞書実体も同じ
// なので、準備だけが辞書より古くなることはない。WeakMap なので辞書
// 実体が捨てられれば準備も残らない。例外した準備は保持しない。
// VS Code 側の warnUnknownCommands はここに入れず、prepare のたびに読む。
const preparationCache = new WeakMap();
function buildPreparation(settings, dict) {
    const commentSpecs = (0, commentSpec_1.parseCommentSpecs)(dict?.blocks);
    const blockSpecs = (0, commentSpec_1.parseBlockSpecs)(dict?.blocks);
    const expressionPair = (0, commentSpec_1.parseExpressionPair)(dict?.blocks);
    // {USER} 指定の判定は、ヒント側と同じ userVariables の読みを使う
    // （変数名として登録されているもの全て。範囲・個別とも）。
    const userVariables = dict?.user_variables ?? null;
    const knownWords = new Set(Object.keys(dict || {}).map(k => k.toUpperCase()));
    const isUserVariable = (token) => (0, userVariables_1.findUserVariableDefinition)(userVariables, token, knownWords, settings?.caseSensitive !== false) !== null;
    const userVariableRangesInLine = (line) => (0, userVariables_1.findUserVariableRangesInLine)(line, userVariables, knownWords, settings?.caseSensitive !== false);
    // required／optional の型違いは、その項目のマクロ引数宣言だけを
    // 止めて構成エラーで表面化する。正常な欄だけを拾って別の意味に
    // したり、検査器全体を落としたりしない。
    const macroArgsConfigIssues = Object.entries(dict || {}).flatMap(([code, entry]) => {
        const fields = (0, spacingTemplate_1.brokenMacroArgsListFields)(entry?.macroArgs);
        return fields.length > 0
            ? [`[構成エラー] ${code} macroArgs.${fields.join('／')}は文字列が必要。このマクロ引数宣言だけ停止。`]
            : [];
    });
    return { commentSpecs, blockSpecs, expressionPair, macroArgsConfigIssues, isUserVariable, userVariableRangesInLine };
}
function preparationFor(settings, dict) {
    if (!dict || typeof dict !== 'object') {
        return buildPreparation(settings, dict);
    }
    const entries = preparationCache.get(dict) || [];
    const hit = entries.find(e => e.settings === settings);
    if (hit) {
        return hit.preparation;
    }
    const preparation = buildPreparation(settings, dict);
    entries.push({ settings, preparation });
    preparationCache.set(dict, entries);
    return preparation;
}
class CommandFormatValidator {
    id = 'commandFormatCheck';
    dict = {};
    warnUnknown = false;
    macroArgsConfigIssues = [];
    commentSpecs = [];
    blockSpecs = [];
    expressionPair = null;
    cmdTrie = (0, keyTrie_1.buildKeyTrie)([]);
    /** 畳んだ名前 → 辞書の実キー（走査の一致を実キーへ引き直す） */
    keyByFolded = new Map();
    caseSensitive = true;
    axisTargets = new Set(wordShape_1.STANDARD_AXES);
    operatorSymbols = [];
    isUserVariable = () => false;
    userVariableRangesInLine = () => [];
    prepare(settings, dict, cmdTrie) {
        this.dict = dict;
        this.caseSensitive = settings?.caseSensitive !== false;
        this.axisTargets = new Set([...Object.keys(settings?.axisRules || {}).map(k => k.toUpperCase()), ...wordShape_1.STANDARD_AXES]);
        this.operatorSymbols = (0, operatorSpec_1.readOperatorSymbols)(settings);
        // 照合は本体共有の cmdTrie で行い、専用索引は持たない。
        // 第3引数の席には macroRules を渡す呼び出し側が居るため、索引の
        // 形を満たす場合だけ共有索引として受け、そうでなければ同じ
        // 構築関数で辞書から作る。
        this.cmdTrie = asKeyTrie(cmdTrie) ?? (0, keyTrie_1.buildKeyTrie)(Object.keys(dict || {}), this.caseSensitive);
        this.keyByFolded = (0, wordShape_1.buildKeyByFolded)(dict);
        // 辞書全件列挙を含む準備は実体の組ごとに使い回す。失敗すれば
        // 例外のまま呼び出し側へ出て、この検査だけが止まる（従来どおり）。
        const preparation = preparationFor(settings, dict);
        this.commentSpecs = preparation.commentSpecs;
        this.blockSpecs = preparation.blockSpecs;
        this.expressionPair = preparation.expressionPair;
        this.macroArgsConfigIssues = preparation.macroArgsConfigIssues;
        this.isUserVariable = preparation.isUserVariable;
        this.userVariableRangesInLine = preparation.userVariableRangesInLine;
        const globalConfig = vscode.workspace.getConfiguration('gcode.validators');
        this.warnUnknown = globalConfig.get('warnUnknownCommands', false);
    }
    validateLine(text, lineIndex) {
        const diagnostics = [];
        if (lineIndex === 0) {
            diagnostics.push(...this.macroArgsConfigIssues.map(message => new vscode.Diagnostic(new vscode.Range(lineIndex, 0, lineIndex, text.length), message, vscode.DiagnosticSeverity.Warning)));
        }
        // 渡される行は管理側でマスク済み（文字数を維持した空白置換）。
        // 位置は元の行のままなので、除去や位置対応は持たない。ブロック
        // コメントの範囲は、区切り記号が残るためここで求め直せる（内側は
        // 空白）。行コメントは記号ごと空白化され、範囲は要らない。
        const cleanText = text;
        if (!cleanText) {
            diagnostics.forEach(d => d.source = 'gcode-line');
            return diagnostics;
        }
        const blockRanges = (0, commentSpec_1.findCommentRanges)(cleanText, this.commentSpecs);
        // 出現は共有 trie 走査の最長一致のうち、辞書の項目として
        // 解決できたものだけ。コメントは管理側でマスク済みの
        // ため、コメント内の一致はそもそも起きない。
        // commentOnly の区別は検査ではしない（必要なのはヒントだけ）。
        // 空白入り登録名も同じ走査で一つの出現になる。
        const occurrences = [];
        (0, keyTrie_1.scanKeyTrie)(this.cmdTrie, cleanText, undefined, (m) => {
            const folded = (0, wordShape_1.foldName)(m.text);
            const key = this.dict[m.text] !== undefined ? m.text
                : (this.keyByFolded.get(folded)
                    ?? (this.dict[folded] !== undefined ? folded : undefined));
            const info = key === undefined ? undefined : this.dict[key];
            if (!info) {
                return;
            }
            occurrences.push({ word: m.text, cmd: key, info, start: m.start, end: m.end });
        });
        occurrences.sort((a, b) => a.start - b.start);
        // 未知の判定は、辞書に一致した部分・blocks.json で宣言された
        // 記号（コメント・式のペアの開始と終了の文字列）・settings で
        // 指定された演算記号・ユーザー変数として判定される範囲・
        // 軸の語を取り除いた残りを見る。
        // ペアの範囲ごとは除かない（中身は残る）。
        // 残りは空白で分かれた塊のまま警告するが、数値として
        // 成立する塊は除く（様子見の形、2026-12-20）。
        if (this.warnUnknown) {
            const declaredStrings = [];
            for (const spec of this.blockSpecs) {
                if (spec.start) {
                    declaredStrings.push(spec.start);
                }
                if (spec.end) {
                    declaredStrings.push(spec.end);
                }
            }
            declaredStrings.push(...this.operatorSymbols);
            const stringSpans = [];
            for (const str of declaredStrings) {
                let pos = 0;
                for (;;) {
                    const idx = cleanText.indexOf(str, pos);
                    if (idx === -1) {
                        break;
                    }
                    stringSpans.push({ start: idx, end: idx + str.length });
                    pos = idx + str.length;
                }
            }
            const matchedSpans = [...occurrences.map(o => ({ start: o.start, end: o.end })), ...stringSpans, ...this.userVariableRangesInLine(cleanText)]
                .sort((a, b) => a.start - b.start);
            for (const seg of (0, wordShape_1.segmentsOutside)(cleanText, matchedSpans)) {
                const axisMatches = (0, wordShape_1.extractAxisWordMatches)(seg.text, this.axisTargets, this.caseSensitive);
                for (const part of (0, wordShape_1.segmentsOutside)(seg.text, axisMatches)) {
                    let i = 0;
                    while (i < part.text.length) {
                        if (/\s/.test(part.text[i])) {
                            i++;
                            continue;
                        }
                        let j = i;
                        while (j < part.text.length && !/\s/.test(part.text[j])) {
                            j++;
                        }
                        const chunk = part.text.substring(i, j);
                        if (Number.isFinite(Number(chunk))) {
                            i = j;
                            continue;
                        }
                        const start = seg.start + part.start + i;
                        diagnostics.push(new vscode.Diagnostic(new vscode.Range(lineIndex, start, lineIndex, start + chunk.length), `[未知] ${chunk}は辞書にありません。`, vscode.DiagnosticSeverity.Warning));
                        i = j;
                    }
                }
            }
        }
        const itemRanges = new Map();
        occurrences.forEach(o => {
            const info = o.info;
            if (!info) {
                return;
            }
            const collect = (names) => longestRanges([...names].flatMap(name => findDeclaredNameRanges(cleanText, name, 0, cleanText.length, !this.caseSensitive)))
                .filter(hit => (hit.start >= o.end || hit.nameEnd <= o.start));
            const entry = { macro: [], format: [], suffix: [] };
            const decl = (0, spacingTemplate_1.readMacroArgs)(info?.macroArgs);
            if (decl) {
                entry.macro = collect(new Set([...decl.required,
                    ...decl.optional, ...Object.keys(decl.allowedValues)]));
            }
            if (info.format) {
                const fmt = info.format;
                const main = new Set();
                for (const list of [fmt.required, fmt.preRequired, fmt.preOptional,
                    fmt.postRequired, fmt.optional, fmt.requireOneOf]) {
                    for (const item of (0, spacingTemplate_1.splitCommaList)(list)) {
                        main.add(item);
                    }
                }
                const suffixOnly = new Set((0, spacingTemplate_1.splitCommaList)(fmt.suffix).filter(item => !main.has(item)));
                entry.format = collect(main);
                entry.suffix = collect(suffixOnly);
            }
            itemRanges.set(o, entry);
        });
        // macroArgs の引数範囲は、未知警告と必須・値検査で共有する。
        // 引数は宣言コマンドの後ろ全体から照合し、区間では切らない。
        // 範囲（コードから最後に照合できた宣言引数まで）の中に引数として
        // 登録されていないものがあれば、引数未登録として警告する。
        const buildMacroArgContext = (occ) => {
            const decl = (0, spacingTemplate_1.readMacroArgs)(occ.info?.macroArgs);
            if (!decl) {
                return null;
            }
            const reqArgs = decl.required;
            const optArgs = decl.optional;
            const allowedValues = decl.allowedValues;
            // 範囲は出現ごとに作った共有の宣言項目の範囲 (macroArgs の分) を
            // そのまま使う。形式トークンは対象にしない。
            const forms = new Set(['0', '[]', labelCheck_1.BARE_EXPRESSION_TOKEN, 'A-Z', '{USER}']);
            const declaredNames = [...new Set([...reqArgs, ...optArgs, ...Object.keys(allowedValues)])]
                .filter(name => !forms.has(name.toUpperCase()));
            // 引数はコードの後ろ全体から探す（例: A1.0, B2, SB=500,
            // HA:10）。区間では切らない。範囲の終わり（spanEnd）は、宣言
            // 引数として照合できたもののうち最も後ろの終わりで、必須・
            // 値制限の判定と引数未登録の警告はこの範囲で見る。
            const regionEnd = cleanText.length;
            const ranges = (itemRanges.get(occ)?.macro || [])
                .filter(r => occ.end <= r.start && r.start < regionEnd);
            const declaredLetterSet = new Set(declaredNames.map(name => name.toUpperCase()));
            let spanEnd = occ.end;
            for (const r of ranges) {
                if (declaredLetterSet.has(r.letter)) {
                    spanEnd = Math.max(spanEnd, r.end);
                }
            }
            return { reqArgs, optArgs, allowedValues, declaredNames,
                regionEnd, spanEnd, ranges };
        };
        const macroArgContexts = new Map();
        occurrences.forEach(o => {
            const context = buildMacroArgContext(o);
            if (context) {
                macroArgContexts.set(o, context);
            }
        });
        const aloneReported = new Set();
        // 引数未登録の警告。範囲はコードから、そのコードの宣言引数として
        // 照合できた最後のものの終わりまで。その範囲から宣言引数の範囲と
        // コメントの範囲を除いた残りを、空白で区切った塊ごとに、その
        // コードの引数として登録されていないものとして警告する。辞書に
        // ある語かどうかは区別しない。同じコードの format の項目に一致
        // する塊は、そのコード自身の指定なので対象にしない。
        const argWarnedRanges = [];
        const sortedContexts = [...macroArgContexts].sort((a, b) => a[0].start - b[0].start);
        for (const [owner, context] of sortedContexts) {
            if (context.spanEnd <= owner.end) {
                continue;
            }
            const ownRanges = context.ranges;
            const fmt = owner.info?.format;
            const formatItems = new Set();
            if (fmt) {
                for (const list of [fmt.required, fmt.preRequired, fmt.postRequired, fmt.optional, fmt.requireOneOf, fmt.suffix]) {
                    for (const item of (0, spacingTemplate_1.splitCommaList)(list)) {
                        formatItems.add(this.caseSensitive ? item : (0, wordShape_1.foldName)(item));
                    }
                }
            }
            const spans = [...ownRanges, ...blockRanges].sort((a, b) => a.start - b.start);
            for (const seg of (0, wordShape_1.segmentsOutside)(cleanText, spans)) {
                const segStart = Math.max(seg.start, owner.end);
                const segEnd = Math.min(seg.start + seg.text.length, context.spanEnd);
                let i = segStart;
                while (i < segEnd) {
                    if (/\s/.test(cleanText[i])) {
                        i++;
                        continue;
                    }
                    let j = i;
                    while (j < segEnd && !/\s/.test(cleanText[j])) {
                        j++;
                    }
                    const chunk = cleanText.substring(i, j);
                    if (!formatItems.has(this.caseSensitive ? chunk : (0, wordShape_1.foldName)(chunk))
                        && !argWarnedRanges.some(r => (0, wordShape_1.rangeOverlaps)({ start: i, end: j }, r))) {
                        argWarnedRanges.push({ start: i, end: j });
                        diagnostics.push(new vscode.Diagnostic(new vscode.Range(lineIndex, i, lineIndex, j), `[引数未登録] '${chunk}'は${owner.cmd}の引数として登録されていません。`, vscode.DiagnosticSeverity.Warning));
                    }
                    i = j;
                }
            }
        }
        occurrences.forEach(occ => {
            const word = occ.word;
            const cmd = occ.cmd;
            const info = occ.info;
            // 出現ごとの位置（同一コマンドの複数出現もそれぞれの場所を指す）
            const range = new vscode.Range(lineIndex, occ.start, lineIndex, occ.end);
            if (!info) {
                return;
            }
            // format の必須項目は、宣言項目一つの
            // 書式の項目の有無は、宣言名の唯一の探しで見る (当たった範囲が
            // あるかどうか)。
            const isPresentIn = (from, to, item) => {
                if (!item) {
                    return false;
                }
                const letter = item.toUpperCase();
                return (itemRanges.get(occ)?.format || [])
                    .some(hit => hit.letter === letter && from <= hit.start && hit.nameEnd <= to);
            };
            // 除外するのはこの出現の範囲だけ。同じコードが別に再出現すれば、
            // 行全体の必須でもその出現を見る。
            const isPresent = (item) => isPresentIn(0, occ.start, item) || isPresentIn(occ.end, cleanText.length, item);
            // ---------------------------------------------------------
            // ① フォーマット制約（必須・前後位置）の検査
            // ---------------------------------------------------------
            if (info.format) {
                const fmt = info.format;
                (0, spacingTemplate_1.splitCommaList)(fmt.required).forEach(item => {
                    if (!isPresent(item)) {
                        diagnostics.push(new vscode.Diagnostic(range, `[必須エラー] ${cmd} には ${item} が必要です。`, vscode.DiagnosticSeverity.Error));
                    }
                });
                (0, spacingTemplate_1.splitCommaList)(fmt.preRequired).forEach(item => {
                    if (!isPresentIn(0, occ.start, item)) {
                        diagnostics.push(new vscode.Diagnostic(range, `[順序] ${item}は${cmd}の前。`, vscode.DiagnosticSeverity.Error));
                    }
                });
                (0, spacingTemplate_1.splitCommaList)(fmt.postRequired).forEach(item => {
                    if (!isPresentIn(occ.end, cleanText.length, item)) {
                        diagnostics.push(new vscode.Diagnostic(range, `[順序] ${item}は${cmd}の後。`, vscode.DiagnosticSeverity.Error));
                    }
                });
                if (fmt.requireOneOf) {
                    const options = (0, spacingTemplate_1.splitCommaList)(fmt.requireOneOf);
                    const hasOne = options.some(opt => isPresent(opt));
                    if (!hasOne) {
                        diagnostics.push(new vscode.Diagnostic(range, `[選択必須] ${cmd}には${fmt.requireOneOf}のいずれかが必要。`, vscode.DiagnosticSeverity.Error));
                    }
                }
            }
            // ---------------------------------------------------------
            // ② 競合制約（禁止・単独行）の検査
            // ---------------------------------------------------------
            if (info.conflicts) {
                const cnf = info.conflicts;
                if (cnf.alone && !aloneReported.has((0, wordShape_1.foldName)(cmd))) {
                    // ワード抽出ではなく残存で見る。検査中の出現、
                    // このコード自身の宣言引数・項目（直結値・
                    // コロン値を含む）、行末の宣言接尾、空白以外が残れば違反。
                    // コメントはマスク済みで、内側は空白、範囲は blockRanges。
                    // 位置・順序や値の正否は各検査の担当で、ここでは構文や
                    // 意味を判定しない。
                    const allowed = [occ, ...blockRanges];
                    // 宣言項目の範囲は、出現ごとに作った共有の範囲をそのまま使う
                    // (探し直さない)。形式トークンは引数の項目に数えない。行末の
                    // 接尾だけは末尾の位置で別に見る。
                    const itemRangeSet = itemRanges.get(occ);
                    if (itemRangeSet) {
                        const forms = new Set(['0', '[]', labelCheck_1.BARE_EXPRESSION_TOKEN, 'A-Z', '{USER}']);
                        for (const hit of itemRangeSet.macro) {
                            if (!forms.has(hit.letter)) {
                                allowed.push({ start: hit.start, end: hit.end });
                            }
                        }
                        for (const hit of itemRangeSet.format) {
                            allowed.push({ start: hit.start, end: hit.end });
                        }
                    }
                    const fmtForSuffix = info.format;
                    if (fmtForSuffix) {
                        // 行末の接尾は末尾の空白（マスクされた行コメント等）を
                        // 除いた位置で見る
                        const textEnd = cleanText.length - (cleanText.match(/\s*$/)?.[0].length ?? 0);
                        const suffix = (0, spacingTemplate_1.splitCommaList)(fmtForSuffix.suffix)
                            .filter(item => occ.end <= textEnd - item.length
                            && cleanText.substring(0, textEnd).endsWith(item))
                            .sort((a, b) => b.length - a.length)[0];
                        if (suffix) {
                            allowed.push({ start: textEnd - suffix.length, end: textEnd });
                        }
                    }
                    const residual = (0, wordShape_1.segmentsOutside)(cleanText, [...allowed].sort((a, b) => a.start - b.start))
                        .some(seg => /\S/.test(seg.text));
                    if (residual) {
                        aloneReported.add((0, wordShape_1.foldName)(cmd));
                        diagnostics.push(new vscode.Diagnostic(range, `[単独行] ${cmd}は単独行のみ。`, vscode.DiagnosticSeverity.Error));
                    }
                }
                if (cnf.anywhere || cnf.preForbidden || cnf.postForbidden) {
                    // 禁止相手は辞書の登録名そのもの。判定は行の出現（辞書照合の結果）
                    // に対して行い、宣言の文字列を行テキストから探し直さない。
                    // 宣言は名前の並びとして、書かれたとおりに読む（重複も
                    // 畳まない）。名前に当たらないものには意味を与えない
                    // （名前に変えず、エラーにもしない）。
                    const declaredNames = (list) => (Array.isArray(list) ? list : []).filter((x) => typeof x === 'string').map(x => (0, wordShape_1.foldName)(x));
                    const anywhere = declaredNames(cnf.anywhere);
                    const preForbidden = declaredNames(cnf.preForbidden);
                    const postForbidden = declaredNames(cnf.postForbidden);
                    for (const other of occurrences) {
                        if (other === occ) {
                            continue;
                        }
                        const key = (0, wordShape_1.foldName)(other.cmd);
                        for (const name of anywhere) {
                            if (name === key) {
                                diagnostics.push(new vscode.Diagnostic(range, `[競合] ${cmd}と${other.cmd}は同行不可。`, vscode.DiagnosticSeverity.Error));
                            }
                        }
                        if (other.end <= occ.start) {
                            for (const name of preForbidden) {
                                if (name === key) {
                                    diagnostics.push(new vscode.Diagnostic(range, `[順序] ${other.cmd}は${cmd}の前禁止。`, vscode.DiagnosticSeverity.Error));
                                }
                            }
                        }
                        if (other.start >= occ.end) {
                            for (const name of postForbidden) {
                                if (name === key) {
                                    diagnostics.push(new vscode.Diagnostic(range, `[順序] ${other.cmd}は${cmd}の後禁止。`, vscode.DiagnosticSeverity.Error));
                                }
                            }
                        }
                    }
                }
            }
            // ---------------------------------------------------------
            // ③ マクロ引数の検査（厳格モード ＆ Enum値チェック）
            // ---------------------------------------------------------
            if (macroArgContexts.has(occ)) {
                const { reqArgs, allowedValues, ranges } = macroArgContexts.get(occ);
                const foundArgs = new Set();
                for (const arg of ranges) {
                    const letter = arg.letter;
                    const valueStr = arg.valueStr;
                    foundArgs.add(letter);
                    const argRange = new vscode.Range(lineIndex, arg.start, lineIndex, arg.end);
                    // 指定された値が選択肢の中にあるか。値は書かれたトークンの
                    // まま照合する: 列挙は文字列の一致、範囲（~）は数値の大小、
                    // {USER} はユーザー変数辞書への登録。変数か式か数値かという
                    // 種別による免除は無い。
                    if (allowedValues[letter] && valueStr !== '') {
                        const validList = allowedValues[letter];
                        const isValid = validList.some(v => {
                            if (v === '{USER}') {
                                return this.isUserVariable(valueStr.replace(/^[+-]/, ''));
                            }
                            if (v === valueStr) {
                                return true;
                            }
                            if (v.includes('~')) {
                                const parts = v.split('~');
                                if (parts.length === 2) {
                                    const min = parseFloat(parts[0]);
                                    const max = parseFloat(parts[1]);
                                    const valNum = parseFloat(valueStr);
                                    if (!isNaN(min) && !isNaN(max) && !isNaN(valNum)) {
                                        return valNum >= min && valNum <= max;
                                    }
                                }
                            }
                            return false;
                        });
                        if (!isValid) {
                            diagnostics.push(new vscode.Diagnostic(argRange, `[マクロ値] '${letter}'は[ ${validList.join(', ')} ]のみ。`, vscode.DiagnosticSeverity.Error));
                        }
                    }
                }
                // 必須引数の有無はここで判定する。固定形式トークン
                // （0・[]・<>・A-Z）を含む required は、そのコードの
                // 引数が取り得る形式の並び（代替形式）として読む:
                // コードの後ろの範囲にある塊のどれかが、宣言された形式の
                // どれか、または宣言された名前の引数として書かれていれば
                // 満たす。他の引数と同じく、範囲全体を見る（直後だけでは
                // ない）。形式の中身や、飛び先・プログラム名かどうかは
                // 判定しない。
                const FORM_TOKENS = new Set(['0', '[]', labelCheck_1.BARE_EXPRESSION_TOKEN, 'A-Z', '{USER}']);
                if (reqArgs.some(r => FORM_TOKENS.has(r.toUpperCase()))) {
                    const chunks = cleanText.substring(occ.end, macroArgContexts.get(occ).regionEnd)
                        .split(/\s+/).filter(c => c.length > 0);
                    const satisfied = reqArgs.some(req => {
                        const t = req.toUpperCase();
                        if (foundArgs.has(req)) {
                            return true;
                        }
                        // 宣言された1文字の引数名で始まる直結形（OO10 等）も
                        // その引数が書かれた形として扱う。
                        if (/^[A-Za-z]$/.test(req)
                            && chunks.some(c => c.length > 1 && c.toUpperCase().startsWith(t))) {
                            return true;
                        }
                        if (t === '[]') {
                            // 式の形は宣言されたペアで判定する（文字どおりの
                            // [ ではない）。宣言が無ければ式の形は読まない。
                            const pair = this.expressionPair;
                            return pair ? chunks.some(c => c.startsWith(pair.start)) : false;
                        }
                        if (t === '{USER}') {
                            // {USER} は、語がユーザー変数辞書に変数名として登録されて
                            // いる場合にだけ満たす（範囲・個別とも。判定は共通の読み）
                            return chunks.some(c => this.isUserVariable(c));
                        }
                        if (t === '0') {
                            return chunks.some(c => /^[0-9]/.test(c));
                        }
                        if (t === 'A-Z') {
                            return chunks.some(c => /^[A-Za-z]/.test(c));
                        }
                        if (t === labelCheck_1.BARE_EXPRESSION_TOKEN) {
                            return chunks.length > 0;
                        }
                        return false;
                    });
                    if (!satisfied) {
                        const required = Array.from(new Set(reqArgs));
                        const what = required.length === 1
                            ? `'${required[0]}'`
                            : `'${required.join('/')}'のいずれか`;
                        diagnostics.push(new vscode.Diagnostic(range, `[マクロ必須] ${cmd}には${what}が必要。`, vscode.DiagnosticSeverity.Error));
                    }
                }
                else {
                    reqArgs.forEach(req => {
                        if (!foundArgs.has(req)) {
                            diagnostics.push(new vscode.Diagnostic(range, `[マクロ必須] ${cmd}には'${req}'が必要。`, vscode.DiagnosticSeverity.Error));
                        }
                    });
                }
            }
            // ---------------------------------------------------------
            // ④ スペースチェック（辞書に checkSpace がある場合のみ）
            // format の記述をテンプレートとして、スペースの有無・個数まで照合する
            // ---------------------------------------------------------
            if (info.checkSpace && info.format) {
                const fmt = info.format;
                const preRegion = cleanText.substring(0, occ.start);
                const postRegion = cleanText.substring(occ.end);
                const pushIssue = (issue, side) => {
                    const kind = issue.actual.length < issue.expected.length ? 'スペース不足' : 'スペース過剰';
                    let where;
                    if (issue.prevItem && issue.nextItem) {
                        where = `${issue.prevItem} と ${issue.nextItem} の間`;
                    }
                    else if (issue.nextItem) {
                        where = side === 'post' ? `コードの直後（${issue.nextItem} の前）` : `${issue.nextItem} の前`;
                    }
                    else {
                        where = side === 'pre' ? `コードの直前（${issue.prevItem} の後）` : `${issue.prevItem} の後`;
                    }
                    diagnostics.push(new vscode.Diagnostic(range, `[${kind}] ${cmd} ${where}: ${issue.expected.length}個（現在${issue.actual.length}個）。`, vscode.DiagnosticSeverity.Error));
                };
                // 項目の位置は、出現ごとに作った宣言項目の共有範囲 (format) から取る
                const formatRanges = itemRanges.get(occ)?.format ?? [];
                const locateItems = (frag, side) => (0, spacingTemplate_1.locateInOrder)(frag.items.map(item => {
                    const folded = (0, wordShape_1.foldName)(item);
                    return formatRanges
                        .filter(r => r.letter === folded && (side === 'post' ? r.start >= occ.end : r.nameEnd <= occ.start))
                        .map(r => side === 'post' ? { start: r.start - occ.end, end: r.end - occ.end } : { start: r.start, end: r.end });
                }));
                [fmt.postRequired, fmt.required, fmt.optional].forEach(fstr => {
                    if (fstr) {
                        const frag = (0, spacingTemplate_1.parseTemplateFragment)(fstr);
                        (0, spacingTemplate_1.checkPrecedingGaps)(postRegion, frag, locateItems(frag, 'post')).forEach(issue => pushIssue(issue, 'post'));
                    }
                });
                [fmt.preRequired, fmt.preOptional].forEach(fstr => {
                    if (fstr) {
                        const frag = (0, spacingTemplate_1.parseTemplateFragment)(fstr);
                        (0, spacingTemplate_1.checkFollowingGaps)(preRegion, frag, locateItems(frag, 'pre')).forEach(issue => pushIssue(issue, 'pre'));
                    }
                });
                if (fmt.requireOneOf) {
                    const stripped = cleanText.replace(/\s/g, '');
                    const presentItem = (0, spacingTemplate_1.splitCommaList)(fmt.requireOneOf).find(opt => stripped.includes(opt.replace(/\s/g, '')));
                    if (presentItem && presentItem.includes(' ') && !formatRanges.some(r => r.letter === (0, wordShape_1.foldName)(presentItem))) {
                        diagnostics.push(new vscode.Diagnostic(range, `[スペース不一致] ${cmd}の「${presentItem}」は辞書どおりに記述。`, vscode.DiagnosticSeverity.Error));
                    }
                }
            }
        });
        diagnostics.forEach(d => d.source = 'gcode-line');
        return diagnostics;
    }
}
exports.CommandFormatValidator = CommandFormatValidator;
//# sourceMappingURL=commandFormatValidator.js.map