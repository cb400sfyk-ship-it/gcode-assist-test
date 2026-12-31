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
/** 形式トークン（名前ではない、宣言された形） */
const FORM_TOKENS = new Set(['0', '[]', labelCheck_1.BARE_EXPRESSION_TOKEN, 'A-Z', '{USER}']);
// 名前の一致の直後にある値を読む（I-3 の位置規則そのまま）。コロンの
// 後の値（語または数値）、または空白・タブを挟んでもよい直結の数値
// だけを、その名前の値とする。探しはしない: 一致が決まった位置から
// 後ろを読むだけである。
function readValueAfter(text, nameEnd, regionEnd) {
    const rest = text.substring(nameEnd, regionEnd);
    const colon = /^:([+-]?(?:\d+(?:\.\d*)?|\.\d+)|[A-Za-z]+[0-9]*)/.exec(rest);
    if (colon) {
        return { end: nameEnd + colon[0].length, valueStr: colon[1] };
    }
    const num = /^[ \t]*([+-]?(?:\d+(?:\.\d*)?|\.\d+))/.exec(rest);
    if (num) {
        return { end: nameEnd + num[0].length, valueStr: num[1] };
    }
    return { end: nameEnd, valueStr: '' };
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
    const expressionPairs = (0, commentSpec_1.parseExpressionPairs)(dict?.blocks);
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
    // ラベル形式は settings.json の labels（複数可）。パーサは辞書編集側と
    // 共有の1つだけを使う。不正な要素はパーサが除外するので、件数の差で
    // 構成エラーとして表面化する（既定へ落とさない）。
    const parsedLabels = (0, labelCheck_1.parseSettingsLabels)(settings);
    const labelSpecs = parsedLabels.specs;
    const labelConfigIssue = parsedLabels.rawCount > parsedLabels.specs.length
        ? '[ラベル設定エラー] labelsが不正（prefix・charset必須。positionCharsets／charsetSequenceは空でない配列・併用不可。minValueは0以上の整数、trailingSpaceOrTabRequiredは真偽値）。'
        : null;
    // プログラム名の形式は settings.json の programName（namePattern）。
    // 正規表現として読めない宣言は、形式が無いものとして扱う。
    let programNamePattern = null;
    const pnPattern = settings?.programName?.namePattern;
    if (typeof pnPattern === 'string' && pnPattern) {
        try {
            programNamePattern = new RegExp(pnPattern);
        }
        catch {
            programNamePattern = null;
        }
    }
    return { commentSpecs, blockSpecs, expressionPairs, macroArgsConfigIssues, isUserVariable, userVariableRangesInLine, labelSpecs, labelConfigIssue, programNamePattern };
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
/** format の主項目（接尾だけの項目を除く全欄）の並び */
function formatMainItems(fmt) {
    const items = [];
    for (const list of [fmt.required, fmt.preRequired, fmt.preOptional,
        fmt.postRequired, fmt.optional, fmt.requireOneOf]) {
        for (const item of (0, spacingTemplate_1.splitCommaList)(list)) {
            items.push(item);
        }
    }
    return items;
}
class CommandFormatValidator {
    id = 'commandFormatCheck';
    dict = {};
    warnUnknown = false;
    macroArgsConfigIssues = [];
    commentSpecs = [];
    blockSpecs = [];
    expressionPairs = [];
    cmdTrie = (0, keyTrie_1.buildKeyTrie)([]);
    /** 畳んだ名前 → 辞書の実キー（走査の一致を実キーへ引き直す） */
    keyByFolded = new Map();
    caseSensitive = true;
    axisTargets = new Set(wordShape_1.STANDARD_AXES);
    operatorSymbols = [];
    isUserVariable = () => false;
    userVariableRangesInLine = () => [];
    labelSpecs = [];
    labelConfigIssue = null;
    programNamePattern = null;
    /** 宣言名ごとの照合用 trie（共有 trie にその名前だけを足したもの）の使い回し */
    nameTrieCache = new Map();
    /** スペース照合: スペース込みの形と、ツリー側のスペースを除いた形 */
    spaceTrie = null;
    spaceStrippedTrie = null;
    spaceFormByText = new Map();
    spaceFormByStripped = new Map();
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
        this.nameTrieCache = new Map();
        // 辞書全件列挙を含む準備は実体の組ごとに使い回す。失敗すれば
        // 例外のまま呼び出し側へ出て、この検査だけが止まる（従来どおり）。
        const preparation = preparationFor(settings, dict);
        this.commentSpecs = preparation.commentSpecs;
        this.blockSpecs = preparation.blockSpecs;
        this.expressionPairs = preparation.expressionPairs;
        this.macroArgsConfigIssues = preparation.macroArgsConfigIssues;
        this.isUserVariable = preparation.isUserVariable;
        this.userVariableRangesInLine = preparation.userVariableRangesInLine;
        this.labelSpecs = preparation.labelSpecs;
        this.labelConfigIssue = preparation.labelConfigIssue;
        this.programNamePattern = preparation.programNamePattern;
        this.buildSpaceForms(dict);
        const globalConfig = vscode.workspace.getConfiguration('gcode.validators');
        this.warnUnknown = globalConfig.get('warnUnknownCommands', false);
    }
    // スペースの問いの形を作る。checkSpace がオンの項目について、その
    // format にスペース込みで書かれた形（コード＋スペース＋項目、前の
    // 項目は項目＋スペース＋コード）を集める。比べ直しは validateLine 側。
    buildSpaceForms(dict) {
        const forms = [];
        for (const [key, item] of Object.entries(dict || {})) {
            if (!item || typeof item !== 'object' || !item.checkSpace || !item.format) {
                continue;
            }
            const fmt = item.format;
            for (const fstr of [fmt.required, fmt.postRequired, fmt.optional, fmt.requireOneOf]) {
                if (!fstr) {
                    continue;
                }
                const frag = (0, spacingTemplate_1.parseTemplateFragment)(fstr);
                frag.items.forEach((itemName, i) => {
                    const form = key + frag.gaps[i] + itemName;
                    if (form.includes(' ')) {
                        forms.push({ entry: key, form });
                    }
                });
            }
            for (const fstr of [fmt.preRequired, fmt.preOptional]) {
                if (!fstr) {
                    continue;
                }
                const frag = (0, spacingTemplate_1.parseTemplateFragment)(fstr);
                frag.items.forEach((itemName, i) => {
                    const form = itemName + frag.gaps[i + 1] + key;
                    if (form.includes(' ')) {
                        forms.push({ entry: key, form });
                    }
                });
            }
        }
        const cs = this.cmdTrie.caseSensitive;
        const foldKey = (s) => cs ? s : (0, wordShape_1.foldName)(s);
        this.spaceFormByText = new Map();
        this.spaceFormByStripped = new Map();
        for (const rec of forms) {
            if (!this.spaceFormByText.has(foldKey(rec.form))) {
                this.spaceFormByText.set(foldKey(rec.form), rec);
            }
            const strippedKey = foldKey(rec.form.replace(/ /g, ''));
            const list = this.spaceFormByStripped.get(strippedKey) || [];
            list.push(rec);
            this.spaceFormByStripped.set(strippedKey, list);
        }
        this.spaceTrie = forms.length > 0 ? (0, keyTrie_1.buildKeyTrie)(forms.map(f => f.form), cs) : null;
        this.spaceStrippedTrie = forms.length > 0 ? (0, keyTrie_1.buildKeyTrie)(forms.map(f => f.form.replace(/ /g, '')), cs) : null;
    }
    /** 宣言名1つの照合用 trie（共有 trie とその名前の trie の統合） */
    trieForName(name) {
        let trie = this.nameTrieCache.get(name);
        if (!trie) {
            trie = (0, keyTrie_1.mergeKeyTries)([this.cmdTrie, (0, keyTrie_1.buildKeyTrie)([name], this.cmdTrie.caseSensitive)]);
            this.nameTrieCache.set(name, trie);
        }
        return trie;
    }
    // 宣言名の問い: その名前が、指定範囲の中で「それ自体として」合うか。
    // 共有 trie に宣言名だけを足した trie で範囲を走査し、区切りが宣言名
    // そのものになった一致だけを数える。辞書キーが最長一致で消費した
    // 内側の文字は、区切りにならないので数えない。文字種による選別は
    // しない。一致したら、その直後の値を位置規則で読む。
    matchDeclaredName(text, name, regionStart, regionEnd) {
        if (!name || regionStart >= regionEnd) {
            return [];
        }
        const trie = this.trieForName(name);
        const region = text.substring(regionStart, regionEnd);
        const foldedName = (0, wordShape_1.foldName)(name);
        const out = [];
        (0, keyTrie_1.scanKeyTrie)(trie, region, undefined, (m) => {
            const hit = trie.caseSensitive ? m.text === name : (0, wordShape_1.foldName)(m.text) === foldedName;
            if (!hit) {
                return;
            }
            const start = regionStart + m.start;
            const nameEnd = regionStart + m.end;
            const v = readValueAfter(text, nameEnd, regionEnd);
            out.push({ start, end: v.end, nameEnd, letter: name.toUpperCase(), valueStr: v.valueStr });
        });
        return out;
    }
    // 形式トークンの読み: 書かれた単位1つについて、その形式が取る本文と
    // 値を返す。合わなければ null。
    // 0 は先頭の数値、[] は宣言された対の中身、それ以外（<>・A-Z・
    // {USER}）は単位そのもの。
    readFormToken(token, unitText, unitStart) {
        const unitEnd = unitStart + unitText.length;
        if (token === '[]') {
            // 式のペアは宣言されたもの全てが候補（宣言順に試し、単位の
            // 開始記号に合ったペアで読む）。1つだけに決めない。
            for (const pair of this.expressionPairs) {
                if (!unitText.startsWith(pair.start)) {
                    continue;
                }
                const inner = unitText.substring(pair.start.length);
                const close = inner.indexOf(pair.end);
                const value = close === -1 ? inner : inner.substring(0, close);
                const end = close === -1 ? unitEnd : unitStart + pair.start.length + close + pair.end.length;
                return { token, value, start: unitStart, end, unitStart, unitEnd, overlapsName: false };
            }
            return null;
        }
        if (token === '{USER}') {
            return this.isUserVariable(unitText)
                ? { token, value: unitText, start: unitStart, end: unitEnd, unitStart, unitEnd, overlapsName: false }
                : null;
        }
        if (token === '0') {
            if (!/^[0-9]/.test(unitText)) {
                return null;
            }
            const value = /^\d+(?:\.\d*)?/.exec(unitText)?.[0] ?? '';
            return { token, value, start: unitStart, end: unitStart + value.length, unitStart, unitEnd, overlapsName: false };
        }
        if (token === 'A-Z') {
            return /^[A-Za-z]/.test(unitText)
                ? { token, value: unitText, start: unitStart, end: unitEnd, unitStart, unitEnd, overlapsName: false }
                : null;
        }
        if (token === labelCheck_1.BARE_EXPRESSION_TOKEN) {
            return { token, value: unitText, start: unitStart, end: unitEnd, unitStart, unitEnd, overlapsName: false };
        }
        return null;
    }
    // 出現1件のマクロ引数の問い: 宣言名の一致と、形式トークンの一致を、
    // その出現の後ろの本文について得る。一致は問いごとに得るもので、
    // 他の検査と共有しない（未知の問いも自分のために改めて問う）。
    askMacroArgs(text, occ, decl) {
        const declared = [...new Set([...decl.required, ...decl.optional, ...Object.keys(decl.allowedValues)])];
        const nameMatches = [];
        for (const name of declared) {
            if (FORM_TOKENS.has(name.toUpperCase())) {
                continue;
            }
            nameMatches.push(...this.matchDeclaredName(text, name, occ.end, text.length));
        }
        nameMatches.sort((a, b) => a.start - b.start);
        // 同じ名前をケース違いで二重に宣言した場合、台帳名（大文字化した
        // 宣言名）が同じ一致が重なる。台帳の上では同じ引数なので、
        // 位置と台帳名が同じ一致は1つに畳む（値の照合が二重に出ない）。
        for (let i = nameMatches.length - 1; i > 0; i--) {
            const m = nameMatches[i];
            const dup = nameMatches.slice(0, i).some(o => o.start === m.start && o.end === m.end && o.letter === m.letter);
            if (dup) {
                nameMatches.splice(i, 1);
            }
        }
        const tokens = [...new Set(declared.map(s => s.toUpperCase()))]
            .filter(t => FORM_TOKENS.has(t));
        const formMatches = [];
        if (tokens.length > 0) {
            const regionText = text.substring(occ.end);
            for (const m of regionText.matchAll(/\S+/g)) {
                const unitStart = occ.end + (m.index ?? 0);
                const unitText = m[0];
                const unitEnd = unitStart + unitText.length;
                for (const t of tokens) {
                    const fm = this.readFormToken(t, unitText, unitStart);
                    if (fm) {
                        fm.overlapsName = nameMatches.some(nm => unitStart < nm.end && nm.start < unitEnd);
                        formMatches.push(fm);
                    }
                }
            }
        }
        return { nameMatches, formMatches };
    }
    // 値と選択肢の照合。名前キーでも形式トークンでも同じ比較を使う:
    // 列挙は文字列の一致、範囲（~）は数値の大小、{USER} はユーザー
    // 変数辞書への登録。範囲の片端が空なら、その側は制限なし。
    matchesAllowedValue(valueStr, validList) {
        return validList.some(v => {
            if (v === '{USER}') {
                return this.isUserVariable(valueStr.replace(/^[+-]/, ''));
            }
            if (v === valueStr) {
                return true;
            }
            if (v.includes('~')) {
                const parts = v.split('~');
                if (parts.length === 2) {
                    const valNum = parseFloat(valueStr);
                    if (isNaN(valNum)) {
                        return false;
                    }
                    const minText = parts[0].trim();
                    const maxText = parts[1].trim();
                    const min = minText === '' ? NaN : parseFloat(minText);
                    const max = maxText === '' ? NaN : parseFloat(maxText);
                    if (minText !== '' && isNaN(min)) {
                        return false;
                    }
                    if (maxText !== '' && isNaN(max)) {
                        return false;
                    }
                    if (!isNaN(min) && valNum < min) {
                        return false;
                    }
                    if (!isNaN(max) && valNum > max) {
                        return false;
                    }
                    return true;
                }
            }
            return false;
        });
    }
    validateLine(text, lineIndex) {
        const diagnostics = [];
        if (lineIndex === 0) {
            diagnostics.push(...this.macroArgsConfigIssues.map(message => new vscode.Diagnostic(new vscode.Range(lineIndex, 0, lineIndex, text.length), message, vscode.DiagnosticSeverity.Warning)));
        }
        if (lineIndex === 0 && this.labelConfigIssue) {
            diagnostics.push(new vscode.Diagnostic(new vscode.Range(lineIndex, 0, lineIndex, text.length), this.labelConfigIssue, vscode.DiagnosticSeverity.Warning));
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
        // ラベル（シーケンス番号・プログラム名）の形式の問い。対象は行頭
        // （先行する空白・タブを除いた先頭位置）に立つ、宣言接頭辞で始まる
        // トークンだけであり、行の途中の引数や飛び先は見ない。宣言が無ければ
        // 問わない。形式に合うトークンは宣言された本文として消費し、合わない
        // トークンは [ラベル] を出して消費する（[未知] にはしない）。診断は
        // ⑤で出す。引数としての利用や飛び先の判定はしない。
        const labelSpans = [];
        const labelDiags = [];
        if (this.labelSpecs.length > 0) {
            const head = /^[ \t]*/.exec(cleanText)?.[0].length ?? 0;
            if (head < cleanText.length) {
                const candidates = [];
                for (const spec of this.labelSpecs) {
                    for (const tok of (0, labelCheck_1.findLabelTokens)(cleanText, spec)) {
                        if (tok.index === head) {
                            candidates.push({ tok, spec });
                        }
                    }
                }
                // 行頭のトークン全体が辞書の出現として解決できている場合は、その
                // 項目の話であり、ラベルとして読み直さない。
                const covered = candidates.length > 0
                    && occurrences.some(o => o.start === head && o.end >= Math.max(...candidates.map(c => c.tok.index + c.tok.token.length)));
                if (candidates.length > 0 && !covered) {
                    // 候補は英数字連続を広く拾うため、宣言本体の文字種に合う部分の
                    // 直後で、本体に入らない文字から登録コードが始まる場合だけその
                    // 境界で切る（N10G01）。全体が本体文字種に入る融合形は役割を
                    // 推測して分けず、未登録の続きや本体途中の不正文字も切らない。
                    // 桁数・下限・直後空白は切った本体で判定する。
                    const registeredStarts = occurrences.map(o => o.start);
                    const cut = (c) => {
                        const bodyStart = c.tok.index + c.tok.token.length - c.tok.body.length;
                        const end = c.tok.index + c.tok.token.length;
                        for (const boundary of registeredStarts) {
                            if (boundary <= bodyStart || boundary >= end) {
                                continue;
                            }
                            const body = c.tok.body.substring(0, boundary - bodyStart);
                            if ((0, labelCheck_1.checkLabelBody)(body, c.spec) !== 'charset'
                                && (0, labelCheck_1.checkLabelBody)(body + cleanText[boundary], c.spec) === 'charset') {
                                return { tok: { token: c.tok.token.substring(0, boundary - c.tok.index), body, index: c.tok.index }, spec: c.spec };
                            }
                        }
                        return c;
                    };
                    const judged = candidates.map(cut);
                    // 同じトークンが複数specに一致する場合は、どれか1つでも合えば
                    // 通す。全部合わないときだけ、接頭辞が最も長いspec（同点は先に
                    // 宣言されたもの）の判定で1件だけ出す（重複診断にしない）。
                    const byPrefixDesc = (a, b) => b.spec.prefix.length - a.spec.prefix.length;
                    const passing = judged.filter(c => (0, labelCheck_1.checkLabelBody)(c.tok.body, c.spec) === null);
                    if (passing.length > 0) {
                        const chosen = [...passing].sort(byPrefixDesc)[0];
                        labelSpans.push({ start: head, end: Math.max(...passing.map(c => c.tok.index + c.tok.token.length)) });
                        if (passing.every(c => (0, labelCheck_1.missingRequiredTrailingSpaceOrTab)(cleanText, c.tok, c.spec))) {
                            // 合う全宣言が直後空白を求め、実際に別の文字が続く場合だけ
                            // ワード形式エラー。
                            labelDiags.push(new vscode.Diagnostic(new vscode.Range(lineIndex, chosen.tok.index, lineIndex, chosen.tok.index + chosen.tok.token.length), `[ラベル] 「${chosen.tok.token}」の次にスペース／タブが必要。`, vscode.DiagnosticSeverity.Error));
                        }
                    }
                    else {
                        const chosen = [...judged].sort(byPrefixDesc)[0];
                        const kind = (0, labelCheck_1.checkLabelBody)(chosen.tok.body, chosen.spec);
                        labelSpans.push({ start: head, end: chosen.tok.index + chosen.tok.token.length });
                        if (kind) {
                            const msg = kind === 'length'
                                ? `[ラベル] 「${chosen.tok.token}」は最大${chosen.spec.maxLength}桁。`
                                : kind === 'minValue'
                                    ? `[ラベル] 「${chosen.tok.token}」は${chosen.spec.minValue}以上。`
                                    : `[ラベル] 「${chosen.tok.token}」は${(0, labelCheck_1.describeLabelSpec)(chosen.spec)}。`;
                            labelDiags.push(new vscode.Diagnostic(new vscode.Range(lineIndex, chosen.tok.index, lineIndex, chosen.tok.index + chosen.tok.token.length), msg, vscode.DiagnosticSeverity.Error));
                        }
                    }
                }
            }
        }
        // 残りの塊は、辞書の何とも合わなかった部分から作る。一致には、
        // 出現（辞書キー）・blocks.json で宣言された記号（コメント・式の
        // ペアの開始と終了の文字列）・settings で指定された演算記号・
        // ユーザー変数として判定される範囲・各出現の宣言項目の一致
        // （宣言名と形式、その出現の問いで得たもの）・行頭のラベル
        // トークン（settings の labels で宣言された形式の問い）・軸の語が入る。
        // ペアの範囲ごとは除かない（中身は残る）。
        // 残りは空白で分かれた塊にする。この塊の集合は [未登録] の判定が
        // スイッチにかかわらず要るため、warnUnknown のオンオフにかかわ
        // らず作る（塊の作り方自体は従来どおり）。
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
        const matchedSpans = [...occurrences.map(o => ({ start: o.start, end: o.end })), ...stringSpans, ...this.userVariableRangesInLine(cleanText), ...labelSpans];
        for (const occ of occurrences) {
            if (!occ.info) {
                continue;
            }
            const decl = (0, spacingTemplate_1.readMacroArgs)(occ.info.macroArgs);
            if (decl) {
                const ask = this.askMacroArgs(cleanText, occ, decl);
                for (const m of ask.nameMatches) {
                    matchedSpans.push({ start: m.start, end: m.end });
                }
                for (const fm of ask.formMatches) {
                    matchedSpans.push({ start: fm.start, end: fm.end });
                }
            }
            if (occ.info.format) {
                for (const item of formatMainItems(occ.info.format)) {
                    for (const hit of this.matchDeclaredName(cleanText, item, 0, cleanText.length)) {
                        if (hit.start >= occ.end || hit.nameEnd <= occ.start) {
                            matchedSpans.push({ start: hit.start, end: hit.end });
                        }
                    }
                }
            }
        }
        matchedSpans.sort((a, b) => a.start - b.start);
        const chunks = [];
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
                    const start = seg.start + part.start + i;
                    chunks.push({ text: part.text.substring(i, j), start, end: start + (j - i) });
                    i = j;
                }
            }
        }
        // 未登録の判定は、未知より先に行う（スイッチにかかわらず出す）。
        // 対象は macroArgs 宣言を持つ出現だけ。終端は、その出現について
        // この問いが得る一致（宣言名・形式トークン・format の主項目の
        // 一致）の終わりの最大値であり、範囲は先に決めない。範囲内に
        // 収まる塊は [未登録] として出し、消費済みとする。
        const consumedChunks = new Set();
        for (const occ of occurrences) {
            if (!occ.info) {
                continue;
            }
            const decl = (0, spacingTemplate_1.readMacroArgs)(occ.info.macroArgs);
            if (!decl) {
                continue;
            }
            const ask = this.askMacroArgs(cleanText, occ, decl);
            let lastEnd = -1;
            for (const m of ask.nameMatches) {
                lastEnd = Math.max(lastEnd, m.end);
            }
            for (const fm of ask.formMatches) {
                lastEnd = Math.max(lastEnd, fm.end);
            }
            if (occ.info.format) {
                for (const item of formatMainItems(occ.info.format)) {
                    for (const hit of this.matchDeclaredName(cleanText, item, occ.end, cleanText.length)) {
                        lastEnd = Math.max(lastEnd, hit.end);
                    }
                }
            }
            if (lastEnd < 0) {
                continue;
            }
            chunks.forEach((chunk, ci) => {
                if (chunk.start >= occ.end && chunk.end <= lastEnd) {
                    consumedChunks.add(ci);
                    diagnostics.push(new vscode.Diagnostic(new vscode.Range(lineIndex, chunk.start, lineIndex, chunk.end), `[未登録] ${chunk.text}は${occ.cmd}の引数として宣言されていません。`, vscode.DiagnosticSeverity.Warning));
                }
            });
        }
        // プログラム名の形式（settings の programName）: 行頭に立つ語の塊が
        // 宣言された形式に合えば、プログラム名として宣言された本文であり、
        // 未知とはしない。形式に合わない語はプログラム名として指定されて
        // いないので、従来どおり未知のままにする（役割を推測して形式違反
        // にはしない）。
        if (this.programNamePattern) {
            const head = /^[ \t]*/.exec(cleanText)?.[0].length ?? 0;
            chunks.forEach((chunk, ci) => {
                if (consumedChunks.has(ci)) {
                    return;
                }
                if (chunk.start !== head) {
                    return;
                }
                if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(chunk.text)) {
                    return;
                }
                if (this.programNamePattern.test(chunk.text)) {
                    consumedChunks.add(ci);
                }
            });
        }
        // 未知の判定は、未登録の後に残った塊について行う。
        if (this.warnUnknown) {
            chunks.forEach((chunk, ci) => {
                if (consumedChunks.has(ci)) {
                    return;
                }
                diagnostics.push(new vscode.Diagnostic(new vscode.Range(lineIndex, chunk.start, lineIndex, chunk.end), `[未知] ${chunk.text}は辞書にありません。`, vscode.DiagnosticSeverity.Warning));
            });
        }
        const aloneReported = new Set();
        occurrences.forEach(occ => {
            const word = occ.word;
            const cmd = occ.cmd;
            const info = occ.info;
            // 出現ごとの位置（同一コマンドの複数出現もそれぞれの場所を指す）
            const range = new vscode.Range(lineIndex, occ.start, lineIndex, occ.end);
            if (!info) {
                return;
            }
            // format の必須項目の有無は、その項目の名前の問いで見る（一致が
            // あるかどうか）。除外するのはこの出現の範囲だけ。同じコードが
            // 別に再出現すれば、行全体の必須でもその出現を見る。
            const isPresentIn = (from, to, item) => this.matchDeclaredName(cleanText, item, from, to).length > 0;
            const isPresent = (item) => this.matchDeclaredName(cleanText, item, 0, cleanText.length)
                .some(hit => hit.start >= occ.end || hit.nameEnd <= occ.start);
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
                    // このコード自身の宣言項目の一致（直結値・
                    // コロン値を含む）、行末の宣言接尾、空白以外が残れば違反。
                    // 宣言項目の一致は、この出現の問いとして行全体から得る。
                    // コメントはマスク済みで、内側は空白、範囲は blockRanges。
                    // 位置・順序や値の正否は各検査の担当で、ここでは構文や
                    // 意味を判定しない。
                    const allowed = [occ, ...blockRanges];
                    const pushItemMatches = (name) => {
                        for (const hit of this.matchDeclaredName(cleanText, name, 0, cleanText.length)) {
                            if (hit.start >= occ.end || hit.nameEnd <= occ.start) {
                                allowed.push({ start: hit.start, end: hit.end });
                            }
                        }
                    };
                    const declForAlone = (0, spacingTemplate_1.readMacroArgs)(info.macroArgs);
                    if (declForAlone) {
                        for (const name of [...declForAlone.required, ...declForAlone.optional, ...Object.keys(declForAlone.allowedValues)]) {
                            if (!FORM_TOKENS.has(name.toUpperCase())) {
                                pushItemMatches(name);
                            }
                        }
                    }
                    if (info.format) {
                        for (const item of formatMainItems(info.format)) {
                            pushItemMatches(item);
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
                    // 畳まない）。並びは配列でもカンマ区切りの文字列でも同じに読む
                    // （macroArgs の欄と同じ）。名前の比べ方はユニットのケース
                    // 設定に従う: ケースを区別するユニットでは書かれたとおり、
                    // 区別しないユニットでは畳んで比べる（名前照合と同じ）。
                    // 名前に当たらないものには意味を与えない
                    // （名前に変えず、エラーにもしない）。
                    const fold = this.caseSensitive ? (s) => s : wordShape_1.foldName;
                    const declaredNames = (list) => (Array.isArray(list) ? list : (typeof list === 'string' ? (0, spacingTemplate_1.splitCommaList)(list) : []))
                        .filter((x) => typeof x === 'string').map(x => fold(x));
                    const anywhere = declaredNames(cnf.anywhere);
                    const preForbidden = declaredNames(cnf.preForbidden);
                    const postForbidden = declaredNames(cnf.postForbidden);
                    for (const other of occurrences) {
                        if (other === occ) {
                            continue;
                        }
                        const key = fold(other.cmd);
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
            // ③ マクロ引数の検査（必須・値の照合）
            // ---------------------------------------------------------
            const decl = (0, spacingTemplate_1.readMacroArgs)(info.macroArgs);
            if (decl) {
                const reqArgs = decl.required;
                const allowedValues = decl.allowedValues;
                const ask = this.askMacroArgs(cleanText, occ, decl);
                const { nameMatches, formMatches } = ask;
                const foundArgs = new Set();
                for (const arg of nameMatches) {
                    foundArgs.add(arg.letter);
                    const argRange = new vscode.Range(lineIndex, arg.start, lineIndex, arg.end);
                    // 指定された値が選択肢の中にあるか。値は書かれたトークンの
                    // まま照合する: 列挙は文字列の一致、範囲（~）は数値の大小、
                    // {USER} はユーザー変数辞書への登録。変数か式か数値かという
                    // 種別による免除は無い。選択肢のキーは、一致した名前の台帳名
                    // （大文字化した宣言名）で引く。宣言のケースが名前と違うキーも、
                    // 台帳名へ畳んで引く（名前の側が大文字・キーの側が小文字でも、
                    // その逆でも、同じ選択肢に届く）。
                    const validList = allowedValues[arg.letter]
                        ?? Object.entries(allowedValues).find(([k]) => k.toUpperCase() === arg.letter)?.[1];
                    if (validList && arg.valueStr !== '') {
                        const isValid = this.matchesAllowedValue(arg.valueStr, validList);
                        if (!isValid) {
                            diagnostics.push(new vscode.Diagnostic(argRange, `[マクロ値] '${arg.letter}'は[ ${validList.join(', ')} ]のみ。`, vscode.DiagnosticSeverity.Error));
                        }
                    }
                }
                // 必須引数の有無はここで判定する。固定形式トークン
                // （0・[]・<>・A-Z）を含む required は、そのコードの
                // 引数が取り得る形式の並び（代替形式）として読む:
                // コードの後ろの本文に、宣言された形式のどれか、または
                // 宣言された名前の引数が合えば満たす。形式の中身や、
                // 飛び先・プログラム名かどうかは判定しない。
                if (reqArgs.some(r => FORM_TOKENS.has(r.toUpperCase()))) {
                    const satisfied = reqArgs.some(req => {
                        if (foundArgs.has(req.toUpperCase())) {
                            return true;
                        }
                        const t = req.toUpperCase();
                        if (!FORM_TOKENS.has(t)) {
                            return false;
                        }
                        return formMatches.some(fm => fm.token === t);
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
                    // foundArgs の台帳名は大文字化した宣言名（matchDeclaredName の
                    // letter）。必須の有無も同じ台帳名で比べる: 宣言が小文字で
                    // 書かれていても、書かれたとおりに合った引数は「ある」。
                    reqArgs.forEach(req => {
                        if (!foundArgs.has(req.toUpperCase())) {
                            diagnostics.push(new vscode.Diagnostic(range, `[マクロ必須] ${cmd}には'${req}'が必要。`, vscode.DiagnosticSeverity.Error));
                        }
                    });
                }
                // 形式トークンをキーとする allowedValues がある場合、形式を
                // 満たした本文の値を、名前キーの値照合と同じ比較で照合する。
                // 照合の条件は、名前キーと同じく、その形式が本文に書かれて
                // いること（形式の一致があること）と、そのキーに allowedValues
                // があることだけである。required／optional／allowedValues のみ
                // のいずれの置き方でも同じに読み、必須の有無の判定（上の
                // [マクロ必須]）とは独立に行う。宣言された名前の引数の一致と
                // 重なる単位は、その名前の値照合の担当なので除く。
                const tokenChecks = [];
                const seenToken = new Set();
                const addTokenCheck = (raw) => {
                    const t = raw.toUpperCase();
                    if (!FORM_TOKENS.has(t) || seenToken.has(t)) {
                        return;
                    }
                    const validList = allowedValues[raw] ?? allowedValues[t];
                    if (!validList) {
                        return;
                    }
                    seenToken.add(t);
                    tokenChecks.push({ label: raw, token: t, validList });
                };
                for (const raw of [...reqArgs, ...decl.optional]) {
                    addTokenCheck(raw);
                }
                for (const key of Object.keys(allowedValues)) {
                    addTokenCheck(key);
                }
                for (const check of tokenChecks) {
                    for (const fm of formMatches) {
                        if (fm.token !== check.token || fm.overlapsName) {
                            continue;
                        }
                        if (fm.value === '') {
                            continue;
                        }
                        if (!this.matchesAllowedValue(fm.value, check.validList)) {
                            diagnostics.push(new vscode.Diagnostic(new vscode.Range(lineIndex, fm.unitStart, lineIndex, fm.unitEnd), `[マクロ値] '${check.label}'は[ ${check.validList.join(', ')} ]のみ。`, vscode.DiagnosticSeverity.Error));
                        }
                    }
                }
            }
        });
        // ---------------------------------------------------------
        // ④ スペースチェック（辞書に checkSpace がある場合のみ）
        // 間隔は測らない。辞書にスペース込みで書かれた形と通常の走査で
        // 比べ、スイッチがオンの項目だけから作ったツリー（ツリー側の
        // スペースを除いたもの）で比べ直し、2回目だけに合ったものを
        // スペース不足とする。過剰は問わない。
        // ---------------------------------------------------------
        if (this.spaceTrie && this.spaceStrippedTrie) {
            const foldKey = (s) => this.spaceTrie.caseSensitive ? s : (0, wordShape_1.foldName)(s);
            const passed = new Set();
            (0, keyTrie_1.scanKeyTrie)(this.spaceTrie, cleanText, undefined, (m) => {
                const rec = this.spaceFormByText.get(foldKey(m.text));
                if (rec) {
                    passed.add(rec.entry + '@' + m.start);
                }
            });
            (0, keyTrie_1.scanKeyTrie)(this.spaceStrippedTrie, cleanText, undefined, (m) => {
                const recs = this.spaceFormByStripped.get(foldKey(m.text));
                if (!recs) {
                    return;
                }
                for (const rec of recs) {
                    if (!passed.has(rec.entry + '@' + m.start)) {
                        diagnostics.push(new vscode.Diagnostic(new vscode.Range(lineIndex, m.start, lineIndex, m.end), `[スペース不足] ${rec.entry}の「${rec.form}」は辞書どおりに記述。`, vscode.DiagnosticSeverity.Error));
                    }
                }
            });
        }
        // ---------------------------------------------------------
        // ⑤ ラベル（シーケンス番号・プログラム名）の形式チェック
        // 判定は未知の塊を作る前に行い、結果だけをここで出す。
        // ---------------------------------------------------------
        diagnostics.push(...labelDiags);
        diagnostics.forEach(d => d.source = 'gcode-line');
        return diagnostics;
    }
}
exports.CommandFormatValidator = CommandFormatValidator;
//# sourceMappingURL=commandFormatValidator.js.map