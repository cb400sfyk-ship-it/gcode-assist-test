// hintProvider.ts
import * as vscode from 'vscode';

// 辞書まわりの供給は入口が起動時にまとめて登録する（読込の実体を import しない）。
// 未登録の間は「辞書なし」として振る舞う。
export interface HintDictionaryService {
    loadDictionary: (document: vscode.TextDocument, context: vscode.ExtensionContext) => any;
    isDictionaryLoadPending: () => boolean;
    getExtensionConfig: () => any;
    getManualDictionaryPath: (uri: string) => string | undefined;
    peekDictionaryTarget: (document: vscode.TextDocument, context: vscode.ExtensionContext) => { name: string, cached: boolean };
}
let dictionaryService: HintDictionaryService | undefined;
export function setDictionaryService(service: HintDictionaryService): void {
    dictionaryService = service;
}
function loadDictionary(document: vscode.TextDocument, context: vscode.ExtensionContext): any {
    return dictionaryService ? dictionaryService.loadDictionary(document, context) : {};
}
function isDictionaryLoadPending(): boolean {
    return dictionaryService ? dictionaryService.isDictionaryLoadPending() : false;
}
function getExtensionConfig(): any {
    return dictionaryService ? dictionaryService.getExtensionConfig() : {};
}
function getManualDictionaryPath(uri: string): string | undefined {
    return dictionaryService ? dictionaryService.getManualDictionaryPath(uri) : undefined;
}
function peekDictionaryTarget(document: vscode.TextDocument, context: vscode.ExtensionContext): { name: string, cached: boolean } {
    return dictionaryService ? dictionaryService.peekDictionaryTarget(document, context) : { name: '', cached: false };
}
import { buildUserVariableListEntries, findUsageNote, findUserVariableDefinition, findUserVariableHintInLine } from '../parts/userVariables';
import { parseCommentSpecs, findCommentRanges, commentOnlyKeys } from '../parts/commentSpec';
import { getLanguageEncoding, encodingDisplayName } from '../coreModule/environmentResolver';
import { resolveDictTypes, DICT_TYPE_PRIORITY, type DictType } from '../parts/dictTypes';
import { foldCaseChar, scanKeyTrie } from '../parts/keyTrie';
import type { VarsDictionary } from '../parts/varsDictionary';
import { findNamePatternsInLine, matchNamePatternToken } from '../parts/namePatterns';
import { exampleFormatWebviewScript, exampleStyleMap } from '../parts/exampleFormat';

import type { CommentSpec } from '../parts/commentSpec';

// 文字化け判定は文書実体と版で持つ。同じ版では正常・文字化けとも
// 全文を読み直さず、閉じて再開した文書や再利用URIへ判定を引き継がない。
let encodingCheckCache = new WeakMap<vscode.TextDocument, { version: number; garbled: boolean }>();

// 編集画面を開く依頼先は入口が起動時に登録する（編集画面の実体を import しない）
let editViewOpener: ((data: any, machineName: string) => void) | undefined;
export function setEditViewOpener(opener: (data: any, machineName: string) => void): void {
    editViewOpener = opener;
}

// 現在の診断を読む関数は入口が起動時に登録する（検査の実行監督を import しない）
let diagnosticsReader: ((uri: vscode.Uri) => readonly vscode.Diagnostic[]) | undefined;
export function setDiagnosticsReader(reader: (uri: vscode.Uri) => readonly vscode.Diagnostic[]): void {
    diagnosticsReader = reader;
}

// 再検査・再色付けは入口が登録したコールバックへ依頼する（検査と色付けを直接呼ばない）
let checkRefreshHandler: ((editor: vscode.TextEditor, ranges: readonly vscode.Range[] | undefined, forceFull: boolean) => void) | undefined;
export function setCheckRefreshHandler(handler: (editor: vscode.TextEditor, ranges: readonly vscode.Range[] | undefined, forceFull: boolean) => void): void {
    checkRefreshHandler = handler;
}

export function clearEncodingCheckCache() {
    encodingCheckCache = new WeakMap();
}

// 一覧の供給元。vars は二層形式の pattern 帯を含みうるため、一覧構築時に
// 全件の title/desc を生成しない。行チャンク要求時に必要な列だけ、
// クリック詳細時に1件だけ VarsDictionary から生成する。
// 他辞書は従来通り実体化済み配列を包むだけ。
interface HintListSource {
    readonly length: number;
    // 表示オプションで必要な列だけを持つ行を返す。
    getRow(index: number, options: any): any;
    // クリック詳細 (全フィールド + dictTypes)。無ければ null。
    getItem(code: string, kind?: string): any | null;
}

function pickRowColumns(code: string, value: any, options: any): any {
    const row: any = { code };
    if (value?.kind) { row.kind = value.kind; }
    if (options.title) { row.title = value?.title || ''; }
    if (options.desc) { row.desc = value?.desc || ''; }
    if (options.example) {
        row.example = value?.example || null;
        row.exampleStyle = value?.exampleStyle || null;
    }
    if (options.format) { row.format = value?.format || null; }
    if (options.checkSpace) { row.checkSpace = !!value?.checkSpace; }
    return row;
}

// 実体化済み配列の一覧供給元。同一配列には同一オブジェクトを返し、
// provider 側の「一覧が変わったか」の同一性判定を壊さない。
const arrayListSources = new WeakMap<any[], HintListSource>();
const EMPTY_LIST: any[] = [];
function arrayListSource(list: any[]): HintListSource {
    let source = arrayListSources.get(list);
    if (!source) {
        source = {
            length: list.length,
            getRow: (index, options) => pickRowColumns(list[index].code, list[index], options),
            getItem: (code, kind) => list.find((i: any) => i.code === code && (!kind || i.kind === kind)) || null
        };
        arrayListSources.set(list, source);
    }
    return source;
}

// vars 一覧の供給元。保持するのはキー列 (varsKeys) だけで、エントリ本体は
// 要求時に1件ずつ生成する。user_variables 由来はユーザ変数タブへ分離済みで、
// ここには混ぜない (システム変数タブは vars.json のみ)。
function buildVarsListSource(
    varsKeys: string[],
    varsDictionary: VarsDictionary,
    dictTypesFor: (code: string) => DictType[]
): HintListSource {
    // 名前形式は登録名ではないためキー列には入らない。存在を確認できるよう
    // 一覧の先頭に形式 (form) として出し、kind で個別登録と区別する。
    const namePatterns = varsDictionary.namePatterns.patterns;
    return {
        length: namePatterns.length + varsKeys.length,
        getRow: (index, options) => {
            if (index < namePatterns.length) {
                const pattern = namePatterns[index];
                return pickRowColumns(pattern.form, {
                    kind: 'namePattern', title: pattern.title, desc: pattern.desc,
                    example: pattern.example || null, format: pattern.form
                }, options);
            }
            const code = varsKeys[index - namePatterns.length];
            // コード列だけならエントリ生成自体をしない。
            const needsValue = options.title || options.desc || options.example || options.format || options.checkSpace;
            if (!needsValue) { return { code }; }
            return pickRowColumns(code, varsDictionary.get(code), options);
        },
        getItem: (code, kind) => {
            if (kind === 'namePattern') {
                const pattern = namePatterns.find(p => p.form === code);
                if (!pattern) { return null; }
                return {
                    code: pattern.form, kind: 'namePattern',
                    title: pattern.title, desc: pattern.desc,
                    format: pattern.form, conflicts: null, macroArgs: null,
                    example: pattern.example || null, exampleStyle: null,
                    checkSpace: false, dictTypes: ['vars']
                };
            }
            // varsKeys の集合と varsDictionary.has は等価 (帯範囲 ∪ entries)。
            if (!varsDictionary.has(code)) { return null; }
            const v: any = varsDictionary.get(code);
            if (!v) { return null; }
            return {
                code, title: v.title || '', desc: v.desc || '',
                format: v.format || null, conflicts: v.conflicts || null,
                macroArgs: v.macroArgs || null, example: v.example || null,
                exampleStyle: v.exampleStyle || null, checkSpace: !!v.checkSpace,
                // 登録辞書名はクリック時に1件分だけ各辞書の指定で照合する。
                dictTypes: dictTypesFor(code)
            };
        }
    };
}

// ユーザ変数タブ一覧。user_variables.json 由来の定義 (カテゴリ定義＋
// アドレス引数対応) だけを載せる。vars.json と同名 code でもこちらにも
// 載せ、登録辞書名表示で両方に属することが分かるようにする。
function buildUserVariablesList(
    userVariables: any,
    dictTypesFor: (code: string) => DictType[]
): any[] {
    if (!userVariables) { return []; }
    return buildUserVariableListEntries(userVariables).map(entry => {
        const entryDictTypes = dictTypesFor(entry.code);
        if (!entryDictTypes.includes('user_variables')) {
            entryDictTypes.push('user_variables');
            entryDictTypes.sort((a, b) => DICT_TYPE_PRIORITY.indexOf(a) - DICT_TYPE_PRIORITY.indexOf(b));
        }
        return { code: entry.code, title: entry.title, desc: entry.desc, kind: entry.kind, format: null, conflicts: null, macroArgs: null, example: null, exampleStyle: null, checkSpace: false, dictTypes: entryDictTypes };
    });
}

// 辞書一覧とキー集合のキャッシュ。loadDictionary の結果 (dictData と
// キー列等の実体) が同一の間は再構築しない (FANUC vars 約4万件の
// 一覧・Set構築をカーソル移動ごとに繰り返さない)。辞書編集で署名が
// 変われば新しい実体になるため、次回に作り直される。
// gcode.useMemoryCache ON のときは辞書ごとに最大4件保持し、切り替えて
// 戻ってきても再構築しない。OFF のときは従来通り直近1件だけ保持する。
interface DictListCacheEntry {
    gcodeKeys: string[], mcodeKeys: string[], varsKeys: string[],
    funcsKeys: string[], mnemonicsKeys: string[], userVariablesKeys: string[],
    userVariables: any, dictFiles: any, varsDictionary: VarsDictionary,
    dictTypesFor: (code: string) => DictType[],
    // ユーザ変数判定用の大文字化済み全キー。最初のミス時だけ作る。
    knownWords?: Set<string>,
    gcodeList: any[], mcodeList: any[], varsList: HintListSource, funcsList: any[], mnemonicsList: any[], userVariablesList: any[]
}
const MAX_CACHED_DICT_LISTS = 4;
const dictListCache = new Map<any, DictListCacheEntry>();


export function rangeContainsCursorOrSelection(
    range: { start: number; end: number },
    charIdx: number,
    lineLength: number,
    selectedRange?: { start: number; end: number }
): boolean {
    return selectedRange
        ? range.start < selectedRange.end && selectedRange.start < range.end
        : charIdx >= range.start
            && (charIdx < range.end
                || (charIdx === range.end && charIdx === lineLength));
}

export interface HintDetail {
    command: string;
    hint: any;
    dictTypes: string[];
}

interface HintLookupResult {
    detail: HintDetail;
    /** 本体辞書の完全一致だけ。エディタ側の編集画面連動用で、外部照合では使わない。 */
    exact?: { data: any; targetCommand: string };
}

// 外部から辞書を指定した照合は、エディタ分の一覧・キー集合キャッシュと分ける。
const externalDictListCache = new Map<any, DictListCacheEntry>();

function dictionaryHintCacheEntry(loaded: any, cache: Map<any, DictListCacheEntry>): DictListCacheEntry {
    const { dict: dictData, dictFiles, gcodeKeys, mcodeKeys, varsKeys, funcsKeys, mnemonicsKeys, userVariablesKeys, userVariables, varsDictionary, settings: loadedSettings } = loaded;
    // 一覧は各辞書のキー集合で振り分け、内容もそのファイル実体だけから
    // 読む（接頭辞での推測はしない）。統合 dict を読むと同名キーが
    // カーソルヒントの優先辞書に汚染され、別名では実在項目まで消える。
    // タイトル無しの項目もコードのみで載せる。
    // 裸の G/M 等も登録があればそのまま載せる (No.010: 除外の決め打ちはしない)。
    // 各項目には登録されている全辞書名 (優先順) を持たせ、一覧クリック表示でも出す。
    const buildDictList = (keys: string[], data: any, dictTypesFor: (code: string) => DictType[]) => {
        const seen = new Set<string>();
        const list: any[] = [];
        for (const k of keys) {
            if (seen.has(k)) { continue; }
            seen.add(k);
            const v: any = data?.[k];
            if (!v || v.isAlias) { continue; }
            list.push({ code: k, title: v.title || '', desc: v.desc || '', format: v.format || null, conflicts: v.conflicts || null, macroArgs: v.macroArgs || null, example: v.example || null, exampleStyle: v.exampleStyle || null, checkSpace: !!v.checkSpace, dictTypes: dictTypesFor(k) });
        }
        return list;
    };

    let cacheEntry = cache.get(dictData);
    if (cacheEntry
        && cacheEntry.gcodeKeys === gcodeKeys
        && cacheEntry.mcodeKeys === mcodeKeys
        && cacheEntry.varsKeys === varsKeys
        && cacheEntry.funcsKeys === funcsKeys
        && cacheEntry.mnemonicsKeys === mnemonicsKeys
        && cacheEntry.userVariablesKeys === userVariablesKeys
        && cacheEntry.userVariables === userVariables
        && cacheEntry.dictFiles === dictFiles
        && cacheEntry.varsDictionary === varsDictionary) {
        // LRU: 直近使用を末尾へ
        cache.delete(dictData);
        cache.set(dictData, cacheEntry);
    } else {
        // 登録辞書名の判定は各辞書の指定そのものによる (頭文字推測しない)。
        // 平らな辞書はキー集合で数える。一覧構築は大量キー (FANUC vars
        // 約4万件) を照合するため Set で持つ。辞書実体が変わったときだけ
        // ここへ来る。
        const dictKeySets: Record<string, Set<string>> = {
            gcode: new Set<string>(gcodeKeys), mcode: new Set<string>(mcodeKeys), vars: new Set<string>(varsKeys),
            funcs: new Set<string>(funcsKeys), mnemonics: new Set<string>(mnemonicsKeys)
        };
        // vars は帯を展開したキー集合に加えて名前形式の指定も登録として
        // 数える。user_variables はキー集合で選定せず、個別名・帯・パターン・
        // 用途注記の指定に当たるかで数える (findUserVariableDefinition に
        // knownWords を渡さない。knownWords の抑止はヒント解決の優先付け
        // であり、登録の有無とは別)。
        const dictTypesFor = (code: string): DictType[] => {
            const types = new Set<DictType>(resolveDictTypes(code, dictKeySets));
            if (!types.has('vars') && varsDictionary?.namePatterns
                && matchNamePatternToken(code, varsDictionary.namePatterns).kind === 'match') {
                types.add('vars');
            }
            if (findUserVariableDefinition(userVariables, code, undefined, loadedSettings?.caseSensitive !== false)) {
                types.add('user_variables');
            }
            return DICT_TYPE_PRIORITY.filter(t => types.has(t));
        };
        cacheEntry = {
            gcodeKeys, mcodeKeys, varsKeys, funcsKeys, mnemonicsKeys, userVariablesKeys,
            userVariables, dictFiles, varsDictionary, dictTypesFor,
            gcodeList: buildDictList(gcodeKeys, dictFiles.gcode, dictTypesFor),
            mcodeList: buildDictList(mcodeKeys, dictFiles.mcode, dictTypesFor),
            // vars は全件生成せず、キー列だけ持つ遅延供給元にする。
            varsList: buildVarsListSource(varsKeys, varsDictionary, dictTypesFor),
            funcsList: buildDictList(funcsKeys, dictFiles.funcs, dictTypesFor),
            mnemonicsList: buildDictList(mnemonicsKeys, dictFiles.mnemonics, dictTypesFor),
            userVariablesList: buildUserVariablesList(userVariables, dictTypesFor)
        };

        if (!getExtensionConfig().useMemoryCache) { cache.clear(); }
        cache.delete(dictData);
        cache.set(dictData, cacheEntry);
        while (cache.size > MAX_CACHED_DICT_LISTS) {
            cache.delete(cache.keys().next().value);
        }
    }
    return cacheEntry;
}

/**
 * ロード済み辞書1件と原文1行・桁だけからヒント詳細を引く共通照合。
 * エディタヒントと外部指定照合はこの関数だけを使い、カーソルを含む一致だけ、
 * 語境界、コメント、名前形式、フォールバック順序を分岐させない。
 * 診断・一覧表示・色付け・辞書割当・編集画面には触れない。
 */
function lookupHintDetail(
    loaded: any,
    cacheEntry: DictListCacheEntry,
    currentLineText: string,
    charIdx: number,
    selectedRange?: { start: number; end: number }
): HintLookupResult {
    const { dict: dictData, settings, cmdTrie, gcodeKeys, mcodeKeys, varsKeys, funcsKeys, mnemonicsKeys, userVariables, varsDictionary } = loaded;
    const { dictTypesFor } = cacheEntry;
    const containsCursorOrSelection = (range: { start: number; end: number }): boolean =>
        rangeContainsCursorOrSelection(range, charIdx, currentLineText.length, selectedRange);

    // 💡 1. カーソルがコメントの内側にあるかを判定（形式は辞書宣言駆動）
    // 範囲の end は排他: 開始記号上はコメント、終了記号の直後は
    // 次のコード。行コメントだけは行末で打ち切った直後もコメント。
    // 範囲選択は active の向きで変えず、選択先頭の文字で判定する
    // (コメント全体の前方向選択や、直後コードの正確選択を壊さない)。
    const commentSpecs = parseCommentSpecs(dictData?.blocks);
    const commentRanges = findCommentRanges(currentLineText, commentSpecs);
    const isInsideComment = commentRanges
        .some(r => selectedRange
            ? selectedRange.start >= r.start && selectedRange.start < r.end
            : charIdx >= r.start
                && (charIdx < r.end
                    || (r.spec.end === '' && charIdx === r.end)));
    const cursorCommentSpec = commentRanges.find(r => charIdx >= r.start && charIdx <= r.end)?.spec;

    // コメント内特殊指令 (mnemonics の commentOnly 宣言)。ヒントは
    // コメント内側の固定部一致だけ、コメント外の通常照合からは外す。
    const commentDirectives = commentOnlyKeys(mnemonicsKeys, dictData);
    // コメント内指令は、コメント範囲の内側を共有 trie で照合して拾う
    // （専用の照合器は持たない）。内側であることがその登録の条件で、
    // 外では当たらない。後続数値・配置は判定しない。
    const caseSensitive = settings?.caseSensitive !== false;
    const directiveFold = (t: string): string => {
        if (caseSensitive) { return t; }
        let out = '';
        for (let i = 0; i < t.length; i++) { out += foldCaseChar(t[i]); }
        return out;
    };
    const directiveKeyByFold = new Map(commentDirectives.map(k => [directiveFold(k), k] as const));
    const directiveMatches: { key: string; start: number; end: number }[] = [];
    if (directiveKeyByFold.size > 0) {
        for (const r of commentRanges) {
            const innerStart = r.start + r.spec.start.length;
            const innerEnd = r.spec.end === '' ? r.end : r.end - r.spec.end.length;
            if (innerEnd <= innerStart) { continue; }
            const inner = currentLineText.slice(innerStart, innerEnd);
            scanKeyTrie(cmdTrie, inner,
                (s, e) => directiveKeyByFold.has(directiveFold(inner.slice(s, e))),
                m => {
                    const key = directiveKeyByFold.get(directiveFold(m.text));
                    if (key) { directiveMatches.push({ key, start: innerStart + m.start, end: innerStart + m.end }); }
                });
        }
    }

    // 💡 2. コメント内の場合は専用のヒントを表示して検索処理をスキップ
    if (isInsideComment) {
        // カーソルを含む固定部があればその定義、無ければ通常のコメント。
        // 後続数値・配置は判定しないため、数値上のカーソルはコメント扱い。
        const directive = directiveMatches.find(containsCursorOrSelection);
        if (directive && (dictData as any)[directive.key]) {
            return { detail: { command: directive.key, hint: (dictData as any)[directive.key], dictTypes: dictTypesFor(directive.key) } };
        }
        const dummyHint = {
            title: "ユーザーコメント",
            desc: "注釈。"
        };
        // コマンド名を "()" として専用ヒントを送信し、ここで関数を終了(return)する
        return { detail: { command: cursorCommentSpec ? cursorCommentSpec.start + cursorCommentSpec.end : "", hint: dummyHint, dictTypes: [] } };
    }

    // --- ここから下は既存のG/Mコード検索処理 ---
    // 行中の辞書キー一致を trie 走査で順に拾うが、採用するのは
    // カーソルを含む一致だけ (雄一決定 2026-12-13)。最近傍の一致で
    // 代用しない。カーソルを含む一致が無ければ下の user_variables
    // 照合へ進む (例: #100=1 でカーソルが #100 上なら = を拾わず、
    // user_variables の #100 定義が出る)。
    // 辞書キーとの最長一致だけで走査する (境界条件は持たない)。
    let targetCommand = "";

    const commentDirectiveSet = new Set(commentDirectives.map(k => directiveFold(k)));
    let cursorOnCommentOnly = false;
    const individualMatches: { start: number; end: number; text: string }[] = [];
    let cursorIndividual: { start: number; end: number; text: string } | undefined;
    scanKeyTrie(cmdTrie, currentLineText, undefined,
        match => {
            // commentOnly はコメント外では通常コードとして拾わない。
            // 一致範囲ごと読み飛ばし、カーソルが固定部上なら下の
            // フォールバックでも関係ないヘルプを出さない
            // (カーソルがコメント内なら上で処理済み)。
            if (commentDirectiveSet.has(directiveFold(match.text))) {
                if (containsCursorOrSelection(match)) { cursorOnCommentOnly = true; }
                return;
            }
            individualMatches.push(match);
            if (!cursorIndividual && containsCursorOrSelection(match)) {
                cursorIndividual = match;
                targetCommand = match.text.toUpperCase();
            }
        });

    let hintData = (targetCommand && dictData[targetCommand]) ? dictData[targetCommand] : null;

    // vars の名前形式 namePatterns。個別登録が形式全体を覆えば個別登録、
    // 次に固定部最長 (findNamePatternsInLine)。コメント・文字列内は拾わない。
    // 形式内部の短い部分一致よりは形式全体を出し、同順位複数では関係ない
    // ヘルプを出さない (構成エラー自体は診断側で表面化する)。
    let namePatternShown = false;
    let namePatternHint: any = null;
    let namePatternCommand = '';
    let cursorOnNamePatternError = false;
    if (!cursorOnCommentOnly && varsDictionary.namePatterns.patterns.length > 0) {
        const found = findNamePatternsInLine(currentLineText, varsDictionary.namePatterns,
            commentSpecs, individualMatches);
        const match = found.matches.find(containsCursorOrSelection);
        const error = found.errors.find(containsCursorOrSelection);
        const range = match ?? error;
        const individualInside = !cursorIndividual || !range
            || (cursorIndividual.start >= range.start && cursorIndividual.end <= range.end);
        if (range && individualInside) {
            hintData = null;
            if (match) {
                namePatternShown = true;
                namePatternCommand = match.text;
                namePatternHint = {
                    title: match.pattern.title,
                    desc: match.pattern.desc,
                    example: match.pattern.example || null,
                    format: match.pattern.form,
                };
            } else {
                cursorOnNamePatternError = true;
            }
        }
    }

    // 辞書の完全一致が無い場合のみ、user_variables.json の帯域定義へフォールバックする（完全一致が常に優先）。
    // フォールバック分は編集ビューへの送信対象にしない（本体辞書の定義ではないため）。
    // 優先順位は ① 本体辞書の完全一致（上記の hintData）→ ② user_variables の個別エントリ完全一致
    // → ③ 数値範囲 → ④ 名前パターン（最弱）。④は既知の語・予約語では発火させないため、
    // 読み込み済みの全辞書（gcode/mcode/vars/funcs/mnemonics）のキー集合を既知の語として渡す。
    let displayHintData = namePatternShown ? namePatternHint : hintData;
    let displayCommand = namePatternShown ? namePatternCommand : targetCommand;
    if (!displayHintData && !cursorOnCommentOnly && !cursorOnNamePatternError && userVariables) {
        if (!cacheEntry.knownWords) {
            const knownWords = new Set<string>();
            for (const keys of [gcodeKeys, mcodeKeys, varsKeys, funcsKeys, mnemonicsKeys]) {
                for (const k of keys) { knownWords.add(k.toUpperCase()); }
            }
            cacheEntry.knownWords = knownWords;
        }
        const fallback = findUserVariableHintInLine(currentLineText, charIdx, userVariables, cacheEntry.knownWords, selectedRange, settings?.caseSensitive !== false);
        if (fallback) {
            displayHintData = fallback.definition;
            displayCommand = fallback.token;
        }
    }

    // 本体辞書の完全一致で表示する場合も、使い方メモがあれば併記する
    // (メモは動作の定義ではなく、ユーザが決めた使い方の説明)。
    if (hintData && userVariables) {
        const note = findUsageNote(userVariables, hintData.isAlias ? hintData.originalCode : targetCommand);
        if (note) {
            displayHintData = {
                ...hintData,
                desc: [hintData.desc, '【使い方メモ】' + (note.title ? note.title + (note.desc ? '：' + note.desc : '') : note.desc)]
                    .filter(Boolean).join(' ')
            };
        }
    }

    const titleCommand = hintData?.isAlias ? hintData.originalCode : (displayCommand || "");

    // タイトルのすぐ上に出す登録辞書名 (優先順、複数登録は全部並べる)。
    // 判定は各辞書の指定そのものによる。user_variables フォールバック表示では
    // user_variables を必ず含める。辞書登録でない表示 (ヒント無し等) では空。
    let displayDictTypes: string[] = [];
    if (displayHintData) {
        displayDictTypes = namePatternShown ? ['vars'] : dictTypesFor(titleCommand);
        if (!hintData && !namePatternShown && !displayDictTypes.includes('user_variables')) {
            displayDictTypes.push('user_variables');
            displayDictTypes.sort((a, b) => DICT_TYPE_PRIORITY.indexOf(a as any) - DICT_TYPE_PRIORITY.indexOf(b as any));
        }
    }
    return {
        detail: { command: titleCommand, hint: displayHintData, dictTypes: displayDictTypes },
        ...(hintData ? { exact: { data: hintData, targetCommand } } : {})
    };
}

/** 外部指定辞書の照合。エディタ用キャッシュにも触れない。 */
export function lookupExternalHintDetail(
    loaded: any,
    lineText: string,
    character: number,
    selectedRange?: { start: number; end: number }
): HintDetail {
    return lookupHintDetail(
        loaded, dictionaryHintCacheEntry(loaded, externalDictListCache),
        lineText, character, selectedRange).detail;
}

export function updateHint(editor: vscode.TextEditor | undefined, provider: GCodeHintProvider, context: vscode.ExtensionContext, sendToEditView: boolean = true) {
    if (!editor) { return; }
    const doc = editor.document;

    // 辞書データを読み込む（ここで空になっていないかを後でチェック）
    const { dict: dictData, dictFiles, dbPath, settings, cmdTrie, gcodeKeys, mcodeKeys, varsKeys, funcsKeys, mnemonicsKeys, userVariablesKeys, userVariables, varsDictionary } = loadDictionary(doc, context);

    if (!dbPath) {
        provider.updateHint('', null, [], '',
            settings.theme || { backgroundColor: "#333333", textColor: "#ffffff" },
            [], [], getExtensionConfig().checkMode, 0, undefined, [], [], [], []);
        return;
    }

    // 同じ文書・同じ版の判定だけ再利用し、編集で版が変わったら全文を見る。
    let encodingCheck = encodingCheckCache.get(doc);
    if (!encodingCheck || encodingCheck.version !== doc.version) {
        let garbled = false;
        // 50行制限を撤廃し、全文をループ。見つかり次第 break で早期終了。
        for (let i = 0; i < doc.lineCount; i++) {
            if (doc.lineAt(i).text.includes('\uFFFD')) {
                garbled = true;
                break;
            }
        }
        encodingCheck = { version: doc.version, garbled };
        encodingCheckCache.set(doc, encodingCheck);
    }
    if (encodingCheck.garbled) {
        provider.showEncodingWarning(encodingDisplayName(getLanguageEncoding(doc.languageId)));
        return;
    }

    const line = editor.selection.active.line;
    const charIdx = editor.selection.active.character;
    const currentLineText = doc.lineAt(line).text;
    // VS Code の位置は文字間、一致範囲の end は排他。空カーソルでは
    // start <= 位置 < end だけをその一致とし、隣接トークンや空白上で
    // 左側を拾わない。行末で打ち切った直後だけは位置 == end も認める。
    // 範囲選択・ダブルクリックは active が終端へ来るため、現在行で
    // 選択範囲と重なる一致を採る。複数行選択で現在行の幅が0なら
    // 通常のカーソル位置として扱う。
    const selectionStart = editor.selection.start ?? editor.selection.active;
    const selectionEnd = editor.selection.end ?? editor.selection.active;
    let selectedRange: { start: number; end: number } | undefined;
    if (selectionStart.line <= line && line <= selectionEnd.line) {
        const start = selectionStart.line === line ? selectionStart.character : 0;
        const end = selectionEnd.line === line ? selectionEnd.character : currentLineText.length;
        if (start < end) { selectedRange = { start, end }; }
    }
    const theme = settings.theme || { backgroundColor: "#333333", textColor: "#ffffff" };
    const { checkMode } = getExtensionConfig();
    const loaded = { dict: dictData, dictFiles, dbPath, settings, cmdTrie, gcodeKeys, mcodeKeys, varsKeys, funcsKeys, mnemonicsKeys, userVariablesKeys, userVariables, varsDictionary };
    const cacheEntry = dictionaryHintCacheEntry(loaded, dictListCache);
    const { gcodeList, mcodeList, varsList, funcsList, mnemonicsList, userVariablesList } = cacheEntry;

    const diags = diagnosticsReader ? diagnosticsReader(doc.uri) : [];
    const lineDiags = diags.filter(d => d.range.start.line === line);
    const errorMessages = lineDiags.map(d => d.message);
    const result = lookupHintDetail(loaded, cacheEntry, currentLineText, charIdx, selectedRange);
    const hintData = result.exact?.data;
    const targetCommand = result.exact?.targetCommand ?? "";

    if (hintData && editViewOpener && sendToEditView) {
        // dictType: 辞書の実カテゴリを優先し、なければ表示と同じ数え方
        // (登録されている辞書を全て数える dictTypesFor) の先頭で決める。
        // どの辞書にも無ければ未確定のまま渡す。
        // 既定でgcodeに落とさず、編集画面で明示選択させる。
        let resolvedDictType = hintData.dictType;
        if (!resolvedDictType) {
            const cmd = (hintData.isAlias ? hintData.originalCode : targetCommand) || targetCommand;
            resolvedDictType = cacheEntry.dictTypesFor(cmd)[0];
        }
        const payload = {
            ...hintData,
            code: hintData.isAlias ? hintData.originalCode : targetCommand,
            dictType: resolvedDictType
        };
        // machineName: dbPath は '\n' 区切りの階層パスなので、最後のセグメントをフォルダ名として渡す
        const machineNameForEdit = dbPath.split('\n').filter((s: string) => s.length > 0).join('/');
        editViewOpener(payload, machineNameForEdit);
    }

    provider.updateHint(result.detail.command, result.detail.hint, errorMessages, dbPath, theme, gcodeList, mcodeList, checkMode, diags.length, varsList, funcsList, mnemonicsList, userVariablesList, result.detail.dictTypes);
}

// --- GCodeHintProvider クラス ---
export class GCodeHintProvider implements vscode.WebviewViewProvider {
    private _view?: vscode.WebviewView;
    // HTML設定直後はスクリプトがまだメッセージを受けられない。準備完了の
    // 通知までは送らず、表示は最新分だけ保持する (カーソル更新を溜めない)。
    private _viewReady = false;
    private _lastDisplayMessage: any;
    // ロード中表示の世代。連続切り替え時は最新分だけが実行・復帰を担う。
    private _loadingGeneration = 0;
    // 一覧本体は拡張側に保持し、Webviewへは件数メタと表示範囲の行だけ送る
    // (遅延送信)。40,210件・約11MBを切り替えのたびに送らないための対策。
    // listId は一覧が変わるたびに進み、古い要求・応答は双方で捨てる。
    private _currentLists: Record<string, HintListSource> | null = null;
    private _listId = 0;
    private _lastSentListId = -1;

    constructor(private readonly _context: vscode.ExtensionContext) { }

    public resolveWebviewView(webviewView: vscode.WebviewView) {
        this._view = webviewView;
        this._viewReady = false;
        this._lastSentListId = -1;
        webviewView.webview.options = { enableScripts: true };
        webviewView.onDidDispose(() => {
            // 古いビューの破棄通知で現ビューを消さない。
            if (this._view === webviewView) {
                this._view = undefined;
                this._viewReady = false;
                this._lastSentListId = -1;
            }
        });

        webviewView.webview.onDidReceiveMessage(message => {
            if (this._view !== webviewView) { return; }
            if (message.command === 'hintViewReady') {
                // 同じビューのままHTMLだけ再読込される場合も、通知のたびに
                // 新しいスクリプトとして一覧メタから送り直す。
                this._viewReady = true;
                this._lastSentListId = -1;
                if (this._lastDisplayMessage) {
                    this._sendDisplayMessage();
                } else if (this._currentLists && this._lastSentListId !== this._listId) {
                    this._view.webview.postMessage({ command: 'listMeta', listMeta: this._listMeta() });
                    this._lastSentListId = this._listId;
                }
                // 非表示中のファイル切替や、更新前に開かれた現在エディタも、
                // カーソル操作なしで表示へ合わせる。
                this._refreshActiveEditor();
            } else if (message.command === 'triggerCheckEco' || message.command === 'triggerCheckFull') {
                if (vscode.window.activeTextEditor) {
                    const editor = vscode.window.activeTextEditor;
                    const forceFull = (message.command === 'triggerCheckFull');
                    const ranges = forceFull ? undefined : editor.visibleRanges;

                    const work = () => {
                        checkRefreshHandler?.(editor, ranges, forceFull);
                    };
                    if (isDictionaryLoadPending()) {
                        const name = getManualDictionaryPath(editor.document.uri.toString()) ?? editor.document.languageId;
                        void this.runWithDictionaryLoading(name, work);
                    } else {
                        work();
                    }
                }
            } else if (message.command === 'openEncodingSettings') {
                vscode.commands.executeCommand('workbench.action.editor.changeEncoding');
            } else if (message.command === 'saveListDisplayOptions') {
                this._context.globalState.update('hintListDisplayOptions', message.options);
            } else if (message.command === 'requestListRows') {
                this._sendListRows(message);
            } else if (message.command === 'requestListItem') {
                this._sendListItem(message);
            }
        });

        const styleMapJson = JSON.stringify(exampleStyleMap);
        const savedListOptions = this._context.globalState.get<any>('hintListDisplayOptions', { title: true, desc: false, example: false, format: false, checkSpace: false });
        const listOptionsJson = JSON.stringify(savedListOptions);

        webviewView.webview.html = `
            <!DOCTYPE html>
            <html lang="ja">
            <head>
                <style>
                    html, body { height: 100%; margin: 0; padding: 0; display: flex; flex-direction: column; overflow: hidden; font-family: sans-serif; color: var(--vscode-foreground); background: var(--vscode-sideBar-background); }
                    
                    .btn-container { padding: 8px; border-bottom: 1px solid var(--vscode-panel-border); display: flex; gap: 8px; }
                    #loading-screen { display: none; position: fixed; inset: 0; z-index: 10; background: var(--vscode-sideBar-background); flex-direction: column; align-items: center; justify-content: center; gap: 12px; text-align: center; padding: 16px; box-sizing: border-box; }
                    .loading-spinner { width: 28px; height: 28px; border-radius: 50%; border: 3px solid var(--vscode-panel-border); border-top-color: var(--vscode-progressBar-background, #007acc); animation: loading-spin 0.8s linear infinite; }
                    @keyframes loading-spin { to { transform: rotate(360deg); } }
                    #loading-text { font-size: 1em; opacity: 0.85; word-break: break-all; }
                    .recheck-btn { flex: 1; padding: 6px; font-size: 0.85em; background-color: var(--vscode-button-background); color: var(--vscode-button-foreground); border: none; cursor: pointer; border-radius: 2px; transition: background-color 150ms ease, transform 150ms ease; }
                    .recheck-btn:hover { background-color: var(--vscode-button-hoverBackground); }
                    .recheck-btn:active, .recheck-btn.pressed { background-color: var(--vscode-button-secondaryBackground, #006c9c); transform: translateY(1px); }                    
                    
                    .main-content { flex: 1; display: flex; flex-direction: column; overflow: hidden; min-height: 0; }
                    
                    .header    { padding: 1px; border-bottom: 1px solid var(--vscode-panel-border); font-weight: bold; flex-shrink: 0; text-align: center; }
                    .header-path { font-size: 1.5em; display: block; white-space: pre-line; line-height: 1.3; word-break: break-all; }
                    
                    .content { padding: 10px; display: flex; flex-direction: column; flex: 1; overflow: hidden; gap: 10px; }
                    
                    #error-content { overflow-y: auto; max-height: 20%; flex-shrink: 0; }
                    #hint-content { overflow-y: auto; flex: 1; }
                    
                    .error-box { padding: 10px; border-left: 4px solid var(--vscode-editorError-foreground, #f48771); background: var(--vscode-inputValidation-errorBackground, rgba(229, 20, 0, 0.1)); border-radius: 2px; }
                    .error-box h3 { margin-top: 0; margin-bottom: 5px; font-size: 1.1em; color: #cb6c59; display: flex; align-items: center; }
                    .error-badge { background-color: #d32f2f; color: #ffffff; padding: 2px 7px; border-radius: 10px; font-size: 0.8em; margin-left: 8px; line-height: 1; }
                    .error-list { margin: 5px 0 0 0; padding-left: 20px; font-size: 0.95em; color: #f06f56; }
                    .error-list li { margin-bottom: 3px; }

                    .box { padding: 10px; border-left: 4px solid #007acc; background: var(--vscode-textBlockQuote-background); }
                    .dict-names { display: flex; flex-wrap: wrap; gap: 4px; margin-bottom: 3px; }
                    .dict-name { font-size: 0.72em; line-height: 1.4; padding: 0 5px; border: 1px solid var(--vscode-panel-border); border-radius: 3px; opacity: 0.8; }
                    h3 { margin-top: 0; margin-bottom: 5px; font-size: 1.1em; }
                    p { margin: 0; font-size: 0.95em; line-height: 1.4; color: var(--vscode-sideBar-foreground); white-space: pre-line; }
                    
                    .example-container { margin-top: 14px; padding-top: 10px; border-top: 1px dashed var(--vscode-panel-border); }
                    .example-title { font-size: 0.85em; opacity: 0.8; font-weight: bold; margin-bottom: 6px; letter-spacing: 0.3px; display: flex; align-items: center; }
                    .example-box { background: var(--vscode-editor-background); padding: 8px 10px; border-radius: 4px; font-family: monospace; font-size: 1em; line-height: 1.4; white-space: pre-wrap; word-break: break-all; border: 1px solid var(--vscode-panel-border); }

                    details.format-container, details.conflict-container, details.macro-container { margin-top: 10px; border: none; border-radius: 4px; overflow: hidden; }
                    @keyframes blink-bg-format { 0% { background-color: #123851; } 50% { background-color: #1A5276; } 100% { background-color: #123851; } }
                    summary.format-title { background-color: #123851; color: #D4E6F1; padding: 8px 10px; font-size: 0.85em; font-weight: bold; cursor: pointer; user-select: none; outline: none; animation: blink-bg-format 1.5s infinite ease-in-out; }
                    summary.format-title:hover { animation: none; background-color: #154360; }
                    .format-content { background-color: #0A1B28; padding: 10px; }
                    
                    .format-block { font-family: monospace; font-size: 0.95em; line-height: 1.4; white-space: pre-wrap; word-break: break-all; }
                    .fmt-pre-req { color: #e59866; font-weight: bold; text-decoration: underline; margin-right: 4px; }
                    .fmt-pre-opt { color: #85929e; font-style: italic; margin-right: 4px; }
                    .fmt-code { color: #5dade2; font-weight: bold; background: rgba(93,173,226,0.15); padding: 1px 4px; border-radius: 3px; }
                    .fmt-req { color: #ec7063; font-weight: bold; border-bottom: 2px solid #ec7063; margin-left: 4px; }
                    .fmt-opt { color: #abb2b9; margin-left: 4px; }
                    .fmt-suf { color: #52be80; margin-left: 8px; }

                    @keyframes blink-bg-conflict { 0% { background-color: #f32f2f79; } 50% { background-color: #f32f2f; } 100% { background-color: #f32f2f65; } }
                    summary.conflict-title { background-color: #4A1515; color: #e0e319db; padding: 8px 10px; font-size: 0.85em; font-weight: bold; cursor: pointer; user-select: none; outline: none; animation: blink-bg-conflict 1.5s infinite ease-in-out; }
                    summary.conflict-title:hover { animation: none; background-color: #5D1A1A; }
                    .conflict-content { background-color: #2D0D0D; padding: 10px; }
                    .conflict-list { margin: 0; padding-left: 20px; font-size: 0.9em; line-height: 1.4; color: #E0E0E0; }
                    .conflict-badge { font-weight: bold; background-color: #2D0D0D; color: #ffffff; padding: 1px 4px; border-radius: 3px; margin-right: 6px; font-size: 0.85em; }

                    @keyframes blink-bg-macro { 0% { background-color: #0E3B20; } 50% { background-color: #1A6B3A; } 100% { background-color: #0E3B20; } }
                    summary.macro-title { background-color: #0E3B20; color: #cae6d4; padding: 8px 10px; font-size: 0.85em; font-weight: bold; cursor: pointer; user-select: none; outline: none; animation: blink-bg-macro 1.5s infinite ease-in-out; }
                    summary.macro-title:hover { animation: none; background-color: #14522C; }
                    .macro-content { background-color: #082112; padding: 10px; }
                    .macro-list { margin: 0; padding-left: 20px; font-size: 0.9em; line-height: 1.4; color: #E0E0E0; }
                    .macro-code { color: #ffffff; font-weight: bold; background-color: #114B29; padding: 1px 4px; border-radius: 3px; }

                    .footer-list { height: 220px; flex-shrink: 0; border-top: 1px solid var(--vscode-panel-border); background: var(--vscode-sideBar-background); display: flex; flex-direction: column; min-height: 0; }
                    .tabs { display: flex; background: var(--vscode-sideBar-background); border-bottom: 1px solid var(--vscode-panel-border); }
                    .tab-btn { flex: 1; padding: 8px 2px; background: transparent; border: none; color: var(--vscode-foreground); opacity: 0.6; cursor: pointer; text-align: center; font-size: 0.85em; }
                    .list-options { display: flex; flex-wrap: wrap; gap: 2px 10px; padding: 6px 10px; font-size: 0.82em; border-bottom: 1px solid var(--vscode-panel-border); align-items: center; }
                    .list-options label { display: flex; align-items: center; gap: 3px; cursor: pointer; }
                    .usage-badge { font-size: 0.72em; border: 1px solid var(--vscode-panel-border); border-radius: 3px; padding: 0 4px; flex-shrink: 0; opacity: 0.85; }
                    .item-main { flex: 1; min-width: 0; display: flex; flex-direction: column; }
                    .item-sub { font-size: 0.85em; opacity: 0.75; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
                    .space-badge { font-size: 0.72em; border: 1px solid var(--vscode-panel-border); border-radius: 3px; padding: 0 4px; flex-shrink: 0; opacity: 0.85; }
                    .tab-btn.active { opacity: 1; font-weight: bold; border-bottom: 2px solid var(--vscode-panel-activeBorder); }
                    .list-scroll-area { flex: 1; overflow-y: auto; background: var(--vscode-editor-background); }
                    #list-spacer { position: relative; width: 100%; }
                    #list-window { position: absolute; top: 0; left: 0; right: 0; }
                    .list-item { padding: 8px 12px; cursor: pointer; border-bottom: 1px solid var(--vscode-panel-border); display: flex; gap: 14px; align-items: center; font-size: 0.95em; box-sizing: border-box; overflow: hidden; }
                    .list-item:hover { background: var(--vscode-list-hoverBackground); }
                    .item-code { font-weight: bold; color: #1A6B3A; min-width: 55px; flex-shrink: 0; }
                    .item-title { color: var(--vscode-foreground); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
                </style>
            </head>
            <body>
                <div id="loading-screen">
                    <div class="loading-spinner"></div>
                    <div id="loading-text">辞書ロード中…</div>
                </div>
                <div id="warning-screen" style="display: none; padding: 16px; text-align: center; height: 100%; box-sizing: border-box; flex-direction: column; justify-content: flex-start; overflow-y: auto;">
                   <div onclick="openSettings()" style="position: relative; display: flex; align-items: center; justify-content: center; align-self: center; width: 100px; height: 90px; margin-top: 20px; margin-bottom: 25px; cursor: pointer; transition: transform 0.2s;" onmouseover="this.style.transform='scale(1.05)'" onmouseout="this.style.transform='scale(1.0)'" title="文字コード設定">
                        <svg width="100%" height="100%" viewBox="0 0 100 90" style="position: absolute; top: 0; left: 0;">
                            <path d="M 50 10 L 90 80 L 10 80 Z" fill="#f1c40f" stroke="#c09b09" stroke-width="8" stroke-linejoin="round" />
                        </svg>
                        <div style="position: absolute; bottom: 15px; width: 200%; color: #db4242; text-align: center; font-size: 2em; font-weight: bold; padding: 4px 0; border-radius: 2px; box-shadow: 0 2px 4px rgba(0,0,0,0.3); z-index: 1;">
                            ここをクリック
                        </div>
                    </div>
                    <h2 style="color: #e51400; font-size: 1.3em; margin: 0 0 10px 0; font-weight: bold;">文字化け</h2>
                    <p style="margin: 0 0 20px 0; font-size: 1.0em; line-height: 1.5; color: #000000;">
                        日本語を読めていません。<br>
                        <span style="opacity: 0.8; font-size: 0.9em;">(<span id="encoding-name">宣言された文字コード</span>の可能性)</span>
                    </p>
                    <div style="background: #ffffff; border: 1px solid var(--vscode-panel-border); border-radius: 6px; padding: 15px; text-align: left; margin-bottom: 20px;">
                        <p style="font-weight: bold; margin-top: 0; margin-bottom: 10px; background-color: #007acc;color: #88e417; font-size: 1.5em;">手順</p>
                        <ol style="padding-left: 20px; line-height: 1.8; margin: 0; font-size: 1em; color: #000000;">
                            <li>上部の <b style="background-color: #007acc;color: #d7f20d">「▲」</b> をクリック</li>
                            <li>上のメニューから <b style="background-color: #007acc;color: #d7f20d">「エンコード付きで再度開く」</b> を選択</li>
                            <li><b style="background-color: #007acc;color:  #d7f20d">「<span id="encoding-name-2">宣言された文字コード</span>」</b> を選択</li>
                        </ol>
                    </div>
                    <p style="font-size: 1.5em; opacity: 0.6; margin: 0; padding-bottom: 20px;color: #0d46f2">直ると自動で消えます</p>
                </div>
                
                <div class="btn-container">
                    <button id="recheck-eco-btn" class="recheck-btn" title="表示範囲のみ">🔄 表示範囲</button>
                    <button id="recheck-full-btn" class="recheck-btn" title="ファイル全体">📄 全文</button>
                </div>      
                <div class="main-content">
                    <div class="header" id="sidebar-header">
                        <div class="header-path" id="db-path">-</div>
                    </div>
                    
                    <div class="content">
                        <div id="overflow-warning" style="display: none; background-color: rgba(255, 165, 0, 0.1); border: 1px solid orange; padding: 10px; border-radius: 4px; margin-bottom: 10px; font-size: 0.9em; color: var(--vscode-editorWarning-foreground);"></div>
                        <div id="error-content" style="display: none;"></div>
                        <div id="hint-content">コマンド未選択</div>
                    </div>
                </div>

                <div class="footer-list">
                    <div class="tabs">
                        <button class="tab-btn active" id="tab-g" onclick="switchTab('G')">Gコード</button>
                        <button class="tab-btn" id="tab-m" onclick="switchTab('M')">Mコード</button>
                        <button class="tab-btn" id="tab-vars" onclick="switchTab('V')">システム変数</button>
                        <button class="tab-btn" id="tab-funcs" onclick="switchTab('F')">関数</button>
                        <button class="tab-btn" id="tab-mnemonics" onclick="switchTab('N')">ニーモニック</button>
                        <button class="tab-btn" id="tab-uservars" onclick="switchTab('U')">ユーザ変数</button>
                    </div>
                    <div class="list-options">
                        <span>表示:</span>
                        <label><input type="checkbox" id="opt-title">タイトル</label>
                        <label><input type="checkbox" id="opt-desc">説明</label>
                        <label><input type="checkbox" id="opt-example">記入例</label>
                        <label><input type="checkbox" id="opt-format">形式</label>
                        <label><input type="checkbox" id="opt-checkspace">スペース印</label>
                    </div>
                    <div class="list-scroll-area" id="list-scroll-area"><div id="list-spacer"><div id="list-window"></div></div></div>
                </div>

                <script>
                    const vscode = acquireVsCodeApi();
                    const styleMap = ${styleMapJson};
                    ${exampleFormatWebviewScript}

                    function openSettings() {
                        vscode.postMessage({ command: 'openEncodingSettings' });
                    }


                    const recheckEcoBtn = document.getElementById('recheck-eco-btn');
                    if (recheckEcoBtn) {
                        recheckEcoBtn.addEventListener('click', () => {
                            recheckEcoBtn.classList.add('pressed');
                            setTimeout(() => recheckEcoBtn.classList.remove('pressed'), 200);
                            vscode.postMessage({ command: 'triggerCheckEco' });
                        });
                    }

                    const recheckFullBtn = document.getElementById('recheck-full-btn');
                    if (recheckFullBtn) {
                        recheckFullBtn.addEventListener('click', () => {
                            recheckFullBtn.classList.add('pressed');
                            setTimeout(() => recheckFullBtn.classList.remove('pressed'), 200);
                            vscode.postMessage({ command: 'triggerCheckFull' });
                        });
                    }

                    // 一覧は拡張側が保持し、ここには件数と表示範囲の行だけが来る。
                    let listId = 0;
                    let listCounts = { G: 0, M: 0, V: 0, F: 0, N: 0, U: 0 };
                    let rowCache = {};
                    let pendingChunks = {};
                    const ROW_CHUNK = 200;
                    let listOptions = ${listOptionsJson};
                    let activeTab = 'G';
                    const listArea = document.getElementById('list-scroll-area');
                    const listSpacer = document.getElementById('list-spacer');
                    const listWindow = document.getElementById('list-window');

                    const optIds = { title: 'opt-title', desc: 'opt-desc', example: 'opt-example', format: 'opt-format', checkSpace: 'opt-checkspace' };
                    Object.keys(optIds).forEach(key => {
                        const el = document.getElementById(optIds[key]);
                        if (el) {
                            el.checked = !!listOptions[key];
                            el.addEventListener('change', () => {
                                listOptions[key] = el.checked;
                                vscode.postMessage({ command: 'saveListDisplayOptions', options: listOptions });
                                // 送る列が変わるので行キャッシュを捨てて取り直す。
                                rowCache = {};
                                pendingChunks = {};
                                renderList();
                            });
                        }
                    });

                    listArea.addEventListener('click', function(event) {
                        const item = event.target.closest('.list-item');
                        if (item) {
                            const code = item.getAttribute('data-code');
                            if (code) {
                                // 詳細 (desc/format/example等) はクリック時に引く。
                                vscode.postMessage({ command: 'requestListItem', listId: listId, tab: activeTab, code: code, kind: item.getAttribute('data-kind') || undefined });
                            }
                        }
                    });

                    let scrollRenderQueued = false;
                    listArea.addEventListener('scroll', function() {
                        if (scrollRenderQueued) { return; }
                        scrollRenderQueued = true;
                        requestAnimationFrame(function() {
                            scrollRenderQueued = false;
                            renderList();
                        });
                    });

                    window.addEventListener('message', event => {
                        const msg = event.data;

                        if (msg.command === 'showDictionaryLoading') {
                            document.getElementById('loading-text').textContent =
                                '辞書ロード中…' + (msg.dictionaryName ? ' ' + msg.dictionaryName : '');
                            document.getElementById('loading-screen').style.display = 'flex';
                            return;
                        }
                        // ロード中表示は、通常表示・警告など他のメッセージで必ず消える。
                        document.getElementById('loading-screen').style.display = 'none';
                        if (msg.command === 'hideDictionaryLoading') { return; }
                        // 一覧の遅延送信メッセージは警告画面・ヒント表示を上書きしない。
                        const isListMessage = msg.command === 'listMeta' || msg.command === 'listRows' || msg.command === 'listItemDetail';

                        if (msg.command === 'showEncodingWarning') {
                            if (msg.encodingName) {
                                document.getElementById('encoding-name').textContent = msg.encodingName;
                                document.getElementById('encoding-name-2').textContent = msg.encodingName;
                            }
                            document.getElementById('warning-screen').style.display = 'flex';
                            document.querySelector('.main-content').style.display = 'none';
                            document.querySelector('.footer-list').style.display = 'none';
                            document.querySelector('.btn-container').style.display = 'none';
                            document.body.style.backgroundColor = 'rgb(0, 229, 8)';
                            return; 
                        } else if (!isListMessage) {
                            document.getElementById('warning-screen').style.display = 'none';
                            document.querySelector('.main-content').style.display = 'flex';
                            document.querySelector('.footer-list').style.display = 'flex';
                            document.body.style.backgroundColor = 'var(--vscode-sideBar-background)';
                            
                            const btnContainer = document.querySelector('.btn-container');
                            if (msg.checkMode !== undefined && btnContainer) {
                                btnContainer.style.display = (msg.checkMode === 'Manual') ? 'flex' : 'none';
                            }
                        }

                        if (msg.theme) {
                            const header = document.getElementById('sidebar-header');
                            header.style.backgroundColor = msg.theme.backgroundColor;
                            header.style.color = msg.theme.textColor;
                        }
                        
                        if (msg.dbPath !== undefined) { 
                            document.getElementById('db-path').innerText = msg.dbPath ? msg.dbPath.replace(/\\//g, '') : '-'; 
                        }
                        
                        if (msg.listMeta && msg.listMeta.listId !== listId) {
                            listId = msg.listMeta.listId;
                            listCounts = msg.listMeta.counts;
                            rowCache = {};
                            pendingChunks = {};
                            renderList();
                        }
                        if (msg.command === 'listRows') {
                            if (msg.listId === listId) {
                                delete pendingChunks[msg.tab + ':' + msg.start];
                                msg.rows.forEach(function(row, i) {
                                    rowCache[msg.tab + ':' + (msg.start + i)] = row;
                                });
                                if (msg.tab === activeTab) { renderList(); }
                            }
                            return;
                        }
                        if (msg.command === 'listItemDetail') {
                            if (msg.listId === listId && msg.item) { showSpecificHint(msg.item); }
                            return;
                        }
                        if (msg.command === 'listMeta') { return; }

                        const overflowDiv = document.getElementById('overflow-warning');
                        if (msg.totalErrors && msg.totalErrors > 950) {
                            overflowDiv.innerHTML = '<strong>⚠️ 警告</strong><br>エラーが多く全件表示できない可能性。スクロールで確認してください';
                            overflowDiv.style.display = 'block';
                        } else {
                            overflowDiv.style.display = 'none';
                        }

                        const errorDiv = document.getElementById('error-content');
                        if (msg.errorMessages && msg.errorMessages.length > 0) {
                            let errorHtml = '<div class="error-box"><h3>⚠️ エラー / 警告 <span class="error-badge">' + msg.errorMessages.length + '</span></h3><ul class="error-list">';
                            msg.errorMessages.forEach(err => {
                                errorHtml += '<li>' + escapeHtml(err) + '</li>';
                            });
                            errorHtml += '</ul></div>';
                            errorDiv.innerHTML = errorHtml;
                            errorDiv.style.display = 'block';
                        } else {
                            errorDiv.style.display = 'none';
                        }

                        const hintDiv = document.getElementById('hint-content');
                        if (msg.hint) {
                            let formatAndExampleHtml = '';
                            let conflictsHtml = '';
                            let macroArgsHtml = '';

                            if (msg.hint.format || msg.hint.example) { 
                                formatAndExampleHtml = createFormatAndExampleHtml(msg.command, msg.hint.format, msg.hint.example, msg.hint.exampleStyle); 
                            }
                            if (msg.hint.conflicts) { conflictsHtml = createConflictsHtml(msg.hint.conflicts); }
                            if (msg.hint.macroArgs) { macroArgsHtml = createMacroArgsHtml(msg.hint.macroArgs); }

                            const descHtml = msg.hint.desc ? '<p>' + escapeHtml(msg.hint.desc) + '</p>' : '';
                            hintDiv.innerHTML = '<div class="box">' + dictNamesHtml(msg.dictTypes) + '<h3>' + escapeHtml(msg.command) + ': ' + escapeHtml(msg.hint.title) + '</h3>' + descHtml + formatAndExampleHtml + conflictsHtml + macroArgsHtml + '</div>';
                        } else {
                            hintDiv.innerHTML = '<div>ヒントなし</div>';
                        }
                    });

                    function createFormatAndExampleHtml(code, format, example, exampleStyle) {
                        let html = '<div class="example-container">';
                        
                        if (example) {
                            html += '<div class="example-title">💡 記入例</div><div class="example-box">';
                            const exampleParts = decodeExampleParts(example, exampleStyle);
                            for (const part of exampleParts) {
                                const text = part.text;
                                const sid = part.sid;
                                const config = styleMap[sid];
                                
                                if (config && sid !== '0') {
                                    const color = config.color === 'auto' ? '' : config.color;
                                    html += '<span style="color: ' + color + ';">' + escapeHtml(text) + '</span>';
                                } else {
                                    html += escapeHtml(text);
                                }
                            }
                            // pre-wrap だけでは末尾改行の空行が出ない。
                            if (exampleParts.map(part => part.text).join('').endsWith('\\n')) { html += '<br>'; }
                            html += '</div>';
                        }

                        if (format) {
                            html += '<details class="format-container"><summary class="format-title">📋 形式</summary><div class="format-content"><div class="format-block">';
                            if (typeof format === 'string') {
                                html += '<span class="fmt-code">' + escapeHtml(format) + '</span>';
                            } else {
                                if (format.preRequired) { html += '<span class="fmt-pre-req" title="前に必須">' + escapeHtml(format.preRequired) + '</span>'; }
                                if (format.preOptional) { html += '<span class="fmt-pre-opt" title="前に任意">(' + escapeHtml(format.preOptional) + ')</span>'; }
                                if (code) { html += '<span class="fmt-code">' + escapeHtml(code) + '</span>'; }
                                if (format.postRequired) { html += '<span class="fmt-req" title="後ろに必須(位置指定)">' + escapeHtml(format.postRequired) + '</span>'; }
                                if (format.required) { html += '<span class="fmt-req" title="後ろに必須">' + escapeHtml(format.required) + '</span>'; }
                                if (format.optional) { html += '<span class="fmt-opt" title="後ろに任意">[' + escapeHtml(format.optional) + ']</span>'; }
                                if (format.suffix) { html += '<span class="fmt-suf" title="最後尾">' + escapeHtml(format.suffix) + '</span>'; }
                                if (format.requireOneOf) { html += '<br><span class="fmt-opt" style="margin-top:6px; display:inline-block;" title="最低1つ選択必須">※1つ必須: ' + escapeHtml(format.requireOneOf) + '</span>'; }
                            }
                            html += '</div></div></details>';
                        }
                        
                        html += '</div>';
                        return html;
                    }

                    function createConflictsHtml(conflicts) {
                        if (!conflicts) return '';

                        const hasAnywhere = conflicts.anywhere && conflicts.anywhere.length > 0;
                        const hasPre = conflicts.preForbidden && conflicts.preForbidden.length > 0;
                        const hasPost = conflicts.postForbidden && conflicts.postForbidden.length > 0;
                        const hasAlone = !!conflicts.alone;

                        if (!hasAnywhere && !hasPre && !hasPost && !hasAlone) {
                            return '';
                        }

                        let html = '<details class="conflict-container"><summary class="conflict-title">⚠️ 制約</summary><div class="conflict-content"><ul class="conflict-list">';
                        if (hasAnywhere) {
                            html += '<li><span class="conflict-badge">同時記述不可</span>' + escapeHtml(conflicts.anywhere.join(', ')) + '</li>';
                        }
                        if (hasPre) {
                            html += '<li><span class="conflict-badge">左側配置不可</span>' + escapeHtml(conflicts.preForbidden.join(', ')) + '</li>';
                        }
                        if (hasPost) {
                            html += '<li><span class="conflict-badge">右側配置不可</span>' + escapeHtml(conflicts.postForbidden.join(', ')) + '</li>';
                        }
                        if (hasAlone) {
                            html += '<li><span class="conflict-badge">単独行必須</span></li>';
                        }
                        html += '</ul></div></details>';
                        return html;
                    }

                    function createMacroArgsHtml(macroArgs) {
                        if (!macroArgs) return '';

                        const hasReq = !!macroArgs.required;
                        const hasOpt = !!macroArgs.optional;
                        const hasAllowed = macroArgs.allowedValues && Object.keys(macroArgs.allowedValues).length > 0;

                        if (!hasReq && !hasOpt && !hasAllowed) {
                            return '';
                        }

                        let html = '<details class="macro-container"><summary class="macro-title">🧩 マクロ引数</summary><div class="macro-content"><ul class="macro-list">';
                        if (hasReq) {
                            html += '<li><strong>必須:</strong> <span class="macro-code">' + escapeHtml(macroArgs.required) + '</span></li>';
                        }
                        if (hasOpt) {
                            html += '<li><strong>任意:</strong> <span class="macro-code">' + escapeHtml(macroArgs.optional) + '</span></li>';
                        }
                        if (hasAllowed) {
                            for (const [arg, values] of Object.entries(macroArgs.allowedValues)) {
                                html += '<li><strong>' + escapeHtml(arg) + ' の制限:</strong> ' + escapeHtml(values.join(' / ')) + '</li>';
                            }
                        }
                        html += '</ul></div></details>';
                        return html;
                    }

                    function rowHeight() {
                        // 仮想化のため行高は表示オプションで決まる固定値にする。
                        // 各行は省略表示 (nowrap+ellipsis) なので内容で高さは変わらない。
                        let h = 36;
                        if (listOptions.desc) { h += 18; }
                        if (listOptions.example) { h += 18; }
                        if (listOptions.format) { h += 18; }
                        return h;
                    }

                    function formatSummary(format) {
                        if (!format) { return ''; }
                        if (typeof format === 'string') { return format; }
                        const parts = [];
                        if (format.preRequired) { parts.push(format.preRequired); }
                        if (format.preOptional) { parts.push('(' + format.preOptional + ')'); }
                        if (format.required) { parts.push(format.required); }
                        if (format.postRequired) { parts.push(format.postRequired); }
                        if (format.optional) { parts.push('[' + format.optional + ']'); }
                        if (format.suffix) { parts.push(format.suffix); }
                        if (format.requireOneOf) { parts.push('※1つ必須: ' + format.requireOneOf); }
                        return parts.join(' ');
                    }

                    function requestRows(tab, start) {
                        const key = tab + ':' + start;
                        if (pendingChunks[key]) { return; }
                        pendingChunks[key] = true;
                        vscode.postMessage({ command: 'requestListRows', listId: listId, tab: tab, start: start, count: ROW_CHUNK, options: listOptions });
                    }

                    function renderList() {
                        const total = listCounts[activeTab] || 0;
                        const rh = rowHeight();
                        if (total === 0) {
                            listSpacer.style.height = 'auto';
                            listWindow.style.transform = '';
                            listWindow.innerHTML = '<div style="padding:12px;opacity:0.5;font-size:0.9em;">登録なし</div>';
                            return;
                        }
                        listSpacer.style.height = (total * rh) + 'px';
                        const viewH = listArea.clientHeight || 220;
                        let startIdx = Math.floor(listArea.scrollTop / rh) - 10;
                        if (startIdx < 0) { startIdx = 0; }
                        let endIdx = Math.ceil((listArea.scrollTop + viewH) / rh) + 10;
                        if (endIdx > total) { endIdx = total; }
                        if (startIdx > endIdx) { startIdx = endIdx; }
                        listWindow.style.transform = 'translateY(' + (startIdx * rh) + 'px)';
                        let html = '';
                        for (let idx = startIdx; idx < endIdx; idx++) {
                            const item = rowCache[activeTab + ':' + idx];
                            if (!item) {
                                requestRows(activeTab, Math.floor(idx / ROW_CHUNK) * ROW_CHUNK);
                                html += '<div class="list-item" style="height:' + rh + 'px;"><span class="item-code"></span><span class="item-main"><span class="item-title" style="opacity:0.4;">…</span></span></div>';
                                continue;
                            }
                            html += '<div class="list-item" data-code="' + escapeHtml(item.code) + '" data-kind="' + escapeHtml(item.kind || '') + '" style="height:' + rh + 'px;">' +
                                    '<span class="item-code">' + escapeHtml(item.code) + '</span>' +
                                    (item.kind === 'usageNote' ? '<span class="usage-badge">使い方メモ</span>' : item.kind === 'namePattern' ? '<span class="usage-badge">名前形式</span>' : '') +
                                    '<span class="item-main">';
                            if (listOptions.title && item.title) {
                                html += '<span class="item-title">' + escapeHtml(item.title) + '</span>';
                            }
                            if (listOptions.desc && item.desc) {
                                html += '<span class="item-sub">' + escapeHtml(item.desc) + '</span>';
                            }
                            if (listOptions.example && item.example) {
                                html += '<span class="item-sub">記入例: ' + escapeHtml(examplePlainText(item.example, item.exampleStyle)) + '</span>';
                            }
                            if (listOptions.format && item.format) {
                                html += '<span class="item-sub">形式: ' + escapeHtml(formatSummary(item.format)) + '</span>';
                            }
                            html += '</span>';
                            if (listOptions.checkSpace && item.checkSpace) {
                                html += '<span class="space-badge">スペース</span>';
                            }
                            html += '</div>';
                        }
                        listWindow.innerHTML = html;
                    }

                    function showSpecificHint(item) {
                        const div = document.getElementById('hint-content');
                        let formatAndExampleHtml = '';
                        let conflictsHtml = '';
                        let macroArgsHtml = '';

                        if (item.format || item.example) { formatAndExampleHtml = createFormatAndExampleHtml(item.code, item.format, item.example, item.exampleStyle); }
                        if (item.conflicts) { conflictsHtml = createConflictsHtml(item.conflicts); }
                        if (item.macroArgs) { macroArgsHtml = createMacroArgsHtml(item.macroArgs); }

                        const descHtml = item.desc ? '<p>' + escapeHtml(item.desc) + '</p>' : '';
                        const usageHtml = item.kind === 'usageNote'
                            ? '<div class="dict-names"><span class="dict-name">使い方メモ</span></div>'
                            : item.kind === 'namePattern'
                                ? '<div class="dict-names"><span class="dict-name">名前形式</span></div>' : '';
                        div.innerHTML = '<div class="box">' + dictNamesHtml(item.dictTypes) + usageHtml + '<h3>' + escapeHtml(item.code) + ': ' + escapeHtml(item.title) + '</h3>' + descHtml + formatAndExampleHtml + conflictsHtml + macroArgsHtml + '</div>';
                    }

                    function switchTab(tab) {
                        activeTab = tab;
                        document.getElementById('tab-g').classList.toggle('active', tab === 'G');
                        document.getElementById('tab-m').classList.toggle('active', tab === 'M');
                        document.getElementById('tab-vars').classList.toggle('active', tab === 'V');
                        document.getElementById('tab-funcs').classList.toggle('active', tab === 'F');
                        document.getElementById('tab-mnemonics').classList.toggle('active', tab === 'N');
                        document.getElementById('tab-uservars').classList.toggle('active', tab === 'U');
                        listArea.scrollTop = 0;
                        renderList();
                    }

                    // タイトルのすぐ上に小さく横並びで出す登録辞書名。
                    // 登録が無ければ何も出さない (コメント内ダミー等)。
                    function dictNamesHtml(dictTypes) {
                        if (!dictTypes || dictTypes.length === 0) { return ''; }
                        let html = '<div class="dict-names">';
                        dictTypes.forEach(name => {
                            html += '<span class="dict-name">' + escapeHtml(name) + '</span>';
                        });
                        return html + '</div>';
                    }

                    function escapeHtml(str) {
                        return str.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/\"/g, '&quot;').replace(/'/g, '&#039;');
                    }

                    vscode.postMessage({ command: 'hintViewReady' });
                </script>
            </body>
            </html>`;
    }

    private _sendDisplayMessage() {
        if (!this._view || !this._viewReady || !this._lastDisplayMessage) { return; }
        const msg = { ...this._lastDisplayMessage };
        if (msg.command !== 'showEncodingWarning'
            && this._currentLists && this._lastSentListId !== this._listId) {
            msg.listMeta = this._listMeta();
        }
        this._view.webview.postMessage(msg);
        if (msg.listMeta) { this._lastSentListId = this._listId; }
    }

    private _refreshActiveEditor() {
        const editor = vscode.window.activeTextEditor;
        if (!editor) { return; }
        const work = () => {
            if (vscode.window.activeTextEditor === editor) {
                updateHint(editor, this, this._context);
            }
        };
        const peek = peekDictionaryTarget(editor.document, this._context);
        if (peek.cached) {
            work();
        } else {
            void this.runWithDictionaryLoading(peek.name || undefined, work);
        }
    }

    public showEncodingWarning(encodingName?: string) {
        this._lastDisplayMessage = { command: 'showEncodingWarning', encodingName };
        this._sendDisplayMessage();
    }

    // 辞書ロード中表示。ビュー未解決時は出す先が無いのでキューにも積まない
    // (積むと解決時に一瞬表示されてしまう)。
    public showDictionaryLoading(dictionaryName?: string) {
        if (this._view && this._viewReady) {
            this._view.webview.postMessage({ command: 'showDictionaryLoading', dictionaryName });
        }
    }

    public hideDictionaryLoading() {
        if (this._view && this._viewReady) {
            this._view.webview.postMessage({ command: 'hideDictionaryLoading' });
        }
    }

    // 「辞書ロード中…」を出して一度処理を譲り、Webviewに描画させてから
    // 同期ロードを含む work を実行し、完了・エラーどちらでも通常表示へ戻す。
    // ロードは同期処理で拡張ホストを止めるため、譲りなしでは表示が描画されない。
    // 連続呼び出し時は最新分だけが work と復帰を担い、古い分は実行しない。
    public async runWithDictionaryLoading(dictionaryName: string | undefined, work: () => void): Promise<void> {
        const generation = ++this._loadingGeneration;
        this.showDictionaryLoading(dictionaryName);
        await new Promise<void>(resolve => setTimeout(resolve, 0));
        if (generation !== this._loadingGeneration) { return; }
        try {
            work();
        } finally {
            this.hideDictionaryLoading();
        }
    }

    private _listMeta() {
        const lists = this._currentLists!;
        return {
            listId: this._listId,
            counts: { G: lists.G.length, M: lists.M.length, V: lists.V.length, F: lists.F.length, N: lists.N.length, U: lists.U.length }
        };
    }

    // 表示範囲の行だけ、表示オプションで必要な列だけ送る。
    // vars の pattern 帯エントリはこの要求分だけ生成される。
    private _sendListRows(message: any) {
        if (!this._view || !this._viewReady || !this._currentLists || message.listId !== this._listId) { return; }
        const list = this._currentLists[message.tab as string];
        if (!list) { return; }
        const options = message.options || {};
        // | 0 は 32bit 化で大きな開始位置を巻き戻す。有限数だけを
        // 整数化して一覧の実範囲へ収め、それ以外は先頭にする。
        const start = typeof message.start === 'number' && Number.isFinite(message.start)
            ? Math.min(list.length, Math.max(0, Math.floor(message.start)))
            : 0;
        const count = Math.min(1000, Math.max(0, message.count | 0));
        const end = Math.min(list.length, start + count);
        const rows: any[] = [];
        for (let i = start; i < end; i++) {
            rows.push(list.getRow(i, options));
        }
        this._view.webview.postMessage({ command: 'listRows', listId: this._listId, tab: message.tab, start, rows });
    }

    // クリックされた項目の詳細はその場で1件だけ引いて送る (desc/format/example等込み)。
    private _sendListItem(message: any) {
        if (!this._view || !this._viewReady || !this._currentLists || message.listId !== this._listId) { return; }
        const list = this._currentLists[message.tab as string];
        if (!list) { return; }
        const item = list.getItem(message.code, message.kind) || null;
        this._view.webview.postMessage({ command: 'listItemDetail', listId: this._listId, item });
    }

    /**
     * 外部照合の詳細だけを差し替える。一覧・辞書見出し・表示設定は現在の
     * エディタ分を保ち、エディタ行のエラー箱と総エラー警告は付けない。
     * 次のエディタカーソル更新で通常表示へ戻る。
     */
    public showExternalHintDetail(detail: HintDetail): void {
        const base = this._lastDisplayMessage?.command === 'showEncodingWarning'
            ? {} : (this._lastDisplayMessage ?? {});
        this._lastDisplayMessage = {
            ...base,
            command: detail.command,
            hint: detail.hint,
            dictTypes: detail.dictTypes,
            errorMessages: [],
            totalErrors: 0
        };
        this._sendDisplayMessage();
    }

    public updateHint(command: string, hintInfo: any, errorMessages: string[], dbPath: string, theme: any, gcodeList: any[], mcodeList: any[], checkMode: string, totalErrors?: number, varsList?: HintListSource, funcsList?: any[], mnemonicsList?: any[], userVariablesList?: any[], dictTypes?: string[]) {
        const lists: Record<string, HintListSource> = {
            G: arrayListSource(gcodeList), M: arrayListSource(mcodeList),
            V: varsList || arrayListSource(EMPTY_LIST),
            F: arrayListSource(funcsList || EMPTY_LIST), N: arrayListSource(mnemonicsList || EMPTY_LIST),
            U: arrayListSource(userVariablesList || EMPTY_LIST)
        };
        // 一覧オブジェクトが変わったときだけ listId を進め、件数メタを付ける。
        // 本体は送らない (Webviewが表示範囲の行を要求する)。
        const listsChanged = !this._currentLists
            || Object.keys(lists).some(tab => lists[tab] !== this._currentLists![tab]);
        if (listsChanged) {
            this._currentLists = lists;
            this._listId++;
        }
        this._lastDisplayMessage = { command, hint: hintInfo, dictTypes: dictTypes || [], errorMessages, dbPath, theme, checkMode, totalErrors };
        this._sendDisplayMessage();
    }
}
