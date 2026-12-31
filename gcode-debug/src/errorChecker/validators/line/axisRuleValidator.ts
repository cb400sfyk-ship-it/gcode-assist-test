import * as vscode from 'vscode';
import { ILineValidator, DictionaryItem} from '../../types';
import { readMacroArgs} from '../../spacingTemplate';
import { CommentSpec, parseCommentSpecs, findCommentRanges} from '../../../parts/commentSpec';
import { STANDARD_AXES, buildKeyByFolded, extractAxisWordMatches, foldName, judgeMaterial, segmentsOutside } from '../../../parts/wordShape';
import { readOperatorSymbols } from '../../../parts/operatorSpec';
import { KeyTrie, buildKeyTrie, mergeKeyTries, scanKeyTrie} from '../../../parts/keyTrie';
import { findUserVariableRangesInLine } from '../../../parts/userVariables';

/** 共有索引の形を満たす場合だけ KeyTrie として受ける（それ以外は呼び出し側の別データ） */
function asKeyTrie(value: any): KeyTrie | undefined {
return value && value.root && value.root.children instanceof Map
&& typeof value.maxKeyLength === 'number'? value as KeyTrie: undefined;
}

export class AxisRuleValidator implements ILineValidator {
public readonly id = 'axisRuleCheck';
private dict: { [key: string]: DictionaryItem} = {};
private settings: any;
private commentSpecs: CommentSpec[] = [];
private userVariableRangesInLine: (line: string) => { start: number; end: number}[] = () => [];
private cmdTrie: KeyTrie = buildKeyTrie([]);
/** 宣言名ごとの照合用 trie（共有 trie にその名前だけを足したもの）の使い回し */
private nameTrieCache: Map<string, KeyTrie> = new Map();
private caseSensitive = true;
private operatorSymbols: string[] = [];
/** 畳んだ名前 → 辞書の実キー（走査の一致を実キーへ引き直す） */
private keyByFolded: Map<string, string> = new Map();

public prepare(settings: any, dict: any, cmdTrie?: KeyTrie): void {
this.caseSensitive = settings?.caseSensitive !== false;
this.settings = settings;
this.dict = dict;
// 照合は本体共有の cmdTrie で行い、専用索引は持たない。
// 第3引数の席には macroRules を渡す呼び出し側が居るため、索引の
// 形を満たす場合だけ共有索引として受け、そうでなければ同じ
// 構築関数で辞書から作る。
this.cmdTrie = asKeyTrie(cmdTrie)?? buildKeyTrie(Object.keys(dict || {}), this.caseSensitive);
this.operatorSymbols = readOperatorSymbols(settings);
this.nameTrieCache = new Map();
this.keyByFolded = buildKeyByFolded(dict);
this.commentSpecs = parseCommentSpecs(dict?.blocks);
// 軸の語の切り出しから除く範囲は、コマンド検査の未知判定と同じ
// 切り分けを使う（ユーザー変数の範囲は軸の語ではない）。
const userVariables = dict?.user_variables ?? null;
const knownWords = new Set(Object.keys(dict || {}).map(k => k.toUpperCase()));
const caseSensitive = this.caseSensitive;
this.userVariableRangesInLine = (line: string) => findUserVariableRangesInLine(line, userVariables, knownWords, caseSensitive);
}

// 宣言名の問い: その名前が行の中で「それ自体として」合う範囲。
// 共有 trie に宣言名だけを足した trie で走査し、区切りが宣言名
// そのものになった一致だけを返す。文字の並びを辿る選別はしない。
private declaredNameSpans(line: string, name: string): { start: number; end: number}[] {
let trie = this.nameTrieCache.get(name);
if (!trie) {
trie = mergeKeyTries([this.cmdTrie, buildKeyTrie([name], this.cmdTrie.caseSensitive)])!;
this.nameTrieCache.set(name, trie);
}
const foldedName = foldName(name);
const spans: { start: number; end: number}[] = [];
scanKeyTrie(trie, line, undefined, (m) => {
const hit = trie!.caseSensitive? m.text === name: foldName(m.text) === foldedName;
if (hit) { spans.push({ start: m.start, end: m.end }); }
});
return spans;
}

public validateLine(text: string, lineIndex: number): vscode.Diagnostic[] {
const diagnostics: vscode.Diagnostic[] = [];
// 設定でチェックが無効になっていればスキップ
if (!this.settings || this.settings.axisRuleCheck === false) {return diagnostics;}

// 渡される行は管理側でマスク済み（文字数を維持した空白置換）。
// 位置は元の行のまま。ブロックコメントの範囲は区切り記号が
// 残るためここで求め直せる（内側は空白）。
const cleanText = text;
if (!cleanText) { return diagnostics;}
const blockRanges = findCommentRanges(cleanText, this.commentSpecs);

// 行内の辞書項目は共有 trie 走査で拾う（マクロ引数のスルー判定
// 用）。軸ワードの切り出しは、走査で一致した範囲を除いた残りに
// 対して行う（登録名の内側は切らない）。
const matchedSpans: { start: number; end: number}[] = [];
const infos: (DictionaryItem | undefined)[] = [];
scanKeyTrie(this.cmdTrie, cleanText,
undefined,
(m) => {
const folded = foldName(m.text);
const key = this.dict[m.text]!== undefined? m.text
: (this.keyByFolded.get(folded)
?? (this.dict[folded]!== undefined? folded: undefined));
const info = key === undefined? undefined: this.dict[key];
if (!info) { return; }
infos.push(info);
matchedSpans.push({ start: m.start, end: m.end});
});
const spans = [...matchedSpans,...blockRanges,...this.userVariableRangesInLine(cleanText)].sort((a, b) => a.start - b.start);
const segments = segmentsOutside(cleanText, spans);

// ---------------------------------------------------------
// 🚨 マクロ引数の小数点チェックスルー処理
// ---------------------------------------------------------
const macroBypassNames = new Set<string>();
// 行内をスキャンし、辞書に「マクロ引数」として登録されているコマンドを探す
infos.forEach(info => {
// 型違いのマクロ引数宣言はコマンド検査が構成エラーで表面化する。
// その宣言だけをスルー判定から外し、軸検査自体は止めない。
const decl = info? readMacroArgs(info.macroArgs): undefined;
if (decl) {
const req = decl.required;
const opt = decl.optional;
const allowed = Object.keys(decl.allowedValues);

// マクロ引数として定義されているアルファベットを「スルー対象」として登録
// （名前の比べ方はユニットのケース設定に従う。区別ユニットでは宣言
// どおり、不問ユニットでは foldName で畳む。CFV の台帳と同じ）
[...req,...opt,...allowed].forEach(name => macroBypassNames.add(this.caseSensitive? name: foldName(name)));
}
});

// ---------------------------------------------------------
// 💡 CORE-8: settings.axisRules から動的に軸情報を取得
// ---------------------------------------------------------
const axisRules: { [key: string]: any} = this.settings.axisRules || {};
const definedAxes = new Set<string>(Object.keys(axisRules).map(k => k.toUpperCase()));

// ① 標準軸リスト
const standardAxes = new Set(STANDARD_AXES);

// ② 使ってはいけない禁止軸リスト（標準軸のうち、axisOrder に無いもの。
// axisOrder の指定が無いユニットでは存在の判定はしない）
const axisOrder = Array.isArray(this.settings.axisOrder)? this.settings.axisOrder: [];
const orderedAxes = new Set<string>((axisOrder as unknown[]).map(k => String(k).toUpperCase()));
const forbiddenAxes = orderedAxes.size > 0
? new Set([...standardAxes].filter(axis =>!orderedAxes.has(axis)))
: new Set<string>();

// requireDecimal: true が設定されている軸のみ小数点チェック対象
const decimalRequiredAxes = new Set<string>();
for (const [axis, rule] of Object.entries(axisRules)) {
if (rule && (rule as any).requireDecimal === true) {
decimalRequiredAxes.add(axis.toUpperCase());
}
}

// ---------------------------------------------------------
// 既存の小数点チェック処理（スルー対象は除外する）
// ---------------------------------------------------------
// 軸検索の対象は定義済み軸＋標準軸13字（未定義軸検出用）だけ。全アルファベットは検索しない
const axisMatches = segments.flatMap(seg =>
extractAxisWordMatches(seg.text, new Set([...definedAxes,...standardAxes]), this.caseSensitive)
.map(a => ({ word: a.word, start: seg.start + a.start, end: seg.start + a.end })));

axisMatches.forEach(axisMatch => {
const axisStr = axisMatch.word;
const letter = axisStr.charAt(0).toUpperCase();
// スルー判定で比べる軸文字はユニットのケース設定に従う（台帳と同じ）
const bypassLetter = this.caseSensitive? axisStr.charAt(0): foldName(axisStr.charAt(0));
const idx = axisMatch.start;

// 💡 ここでマクロ引数のアルファベットなら、問答無用でチェックをスキップ！
// 宣言名が複数文字の場合も、その名前の値として書かれた軸語は
// 対象外にする。判定は宣言名との一致で問う: 宣言名の一致が
// 軸文字の位置を含んでいれば（名前が軸文字で終わる場合と、
// 数字を含む宣言名 DR2 のように名前が軸文字を含む場合）、
// その引数の値として書かれている。
if (macroBypassNames.has(bypassLetter)) {
return;
}
for (const name of macroBypassNames) {
if (name.length < 2) { continue; }
const spans = this.declaredNameSpans(cleanText, name);
if (spans.some(s => s.start <= idx && idx < s.end)) {
return;
}
}

// 💡 CORE-8修正: 禁止軸リストに含まれる場合は未定義エラー
if (forbiddenAxes.has(letter)) {
const range = new vscode.Range(lineIndex, idx, lineIndex, idx + axisStr.length);
diagnostics.push(new vscode.Diagnostic(
range,
`[未定義軸] ${letter}はaxisOrderにありません。`,
vscode.DiagnosticSeverity.Warning
));
return;
}

// 軸語の中身は材料として、演算記号の照合と数値の判定を並列に
// 行う（wordShape の judgeMaterial）。小数点と字形の判定は、その
// 結果を使う側である: 数字と点の並びで数値として成立しないものは
// 字形の誤り、小数点の有無は数値として処理されたものの中を見る。
// 未定義軸とマクロ引数スルーは上で返しているので重ならない。
const contentStart = axisMatch.start + 1;
const content = cleanText.substring(contentStart, axisMatch.end);
const { parts } = judgeMaterial(content, this.operatorSymbols);
const badPart = parts.find(p => /^[0-9.]+$/.test(p.text) && /[0-9]/.test(p.text) &&!p.stands);
if (badPart) {
const range = new vscode.Range(lineIndex, contentStart + badPart.start, lineIndex, contentStart + badPart.end);
diagnostics.push(new vscode.Diagnostic(
range,
`[軸字形] ${letter}の小数点が2個以上あります。`,
vscode.DiagnosticSeverity.Warning
));
return;
}

// 小数点が必須の軸で、数値として処理されたもののどれにも
// 小数点(.)が無い場合は警告
const processed = parts.filter(p => p.stands);
if (decimalRequiredAxes.has(letter) && processed.length > 0
&&!processed.some(p => p.text.includes('.'))) {
const range = new vscode.Range(lineIndex, idx, lineIndex, idx + axisStr.length);
diagnostics.push(new vscode.Diagnostic(
range,
`[小数点] ${letter}に小数点がありません。`,
vscode.DiagnosticSeverity.Warning
));
}
});

diagnostics.forEach(d => d.source = 'gcode-line');
return diagnostics;
}
}
