// labelCheck.ts
// ラベル（シーケンス名）の形式チェック用ヘルパー（純粋関数のみ・vscode 非依存）
// ラベル自体の形式（接頭辞・文字種・桁数）は settings.json の labels（複数可）で、
// 飛び先キーワード（GOTO等）はヘルプ辞書エントリの既存項目 macroArgs の使い方で決まる。
// 専用項目は増やさない。required/optional に飛び先形式トークンを書くのが宣言:
//   ラベル接頭辞そのもの（例 "N"）= ラベル形式・接頭辞必須。先頭スペース付き（" N"）= スペース必須
//   "0" = 数字形式 / "#" = 変数形式 / "[]" = 式形式
// スペース要否・接頭辞要否・形式はキーワード依存なので辞書エントリ側の書き方で表す。
// 制御盤ごとの書式差（OSP: GOTO N**** / FANUC: GOTO 数字のみ）はこの2つの宣言で吸収する。
//
// charset（No.012で拡張）: 'alnum'（英数字）/ 'number'（数字のみ）の別名に加え、
// 文字集合を文字クラス記法で直接書ける。例: "A-Z"（英字のみ）/ "0-9A-Z_"（英数字と_）/
// "a-z"（小文字のみ）/ "ABC"（列挙）。範囲は X-Y 形式、先頭・末尾の '-' はリテラル。
// 別名は従来どおり大文字化して判定（小文字入力も可）。文字集合は書かれたとおり
// 大文字・小文字を区別して判定する。記法は自前でパース・検証し、正規表現を
// そのまま注入させない（空白・バックスラッシュ・角括弧・先頭 '^' は不正）。
// 不正な記法は要素除外となり、構成エラーとして表面化する（既定へ落とさない）。

export interface LabelSpec {
    prefix: string;    // ラベルの接頭辞（例: "N"）
    charset: string;   // 本体の文字種: 'alnum' / 'number' の別名、または文字集合記法（例: "0-9A-Z_"）
    maxLength: number; // 本体の最大桁数（接頭辞を除く、0=制限なし）
}

export interface ResolvedCharset {
    classBody: string; // 正規表現の文字クラス中身（検証・生成済み）
    alias: boolean;    // alnum/number 別名か（別名は大文字化して判定する従来挙動）
}

const escClassChar = (c: string) => c.replace(/[\\\]\^-]/g, '\\$&');

/** charset 宣言を検証して文字クラスへ解決する。不正な記法は null（構成エラー表面化） */
export function resolveCharset(charset: unknown): ResolvedCharset | null {
    if (charset === 'alnum') { return { classBody: '0-9A-Z', alias: true }; }
    if (charset === 'number') { return { classBody: '0-9', alias: true }; }
    if (typeof charset !== 'string' || charset.length === 0 || charset.length > 128) { return null; }
    if (/[\s\\\[\]]/.test(charset) || charset.startsWith('^')) { return null; }
    const parts: string[] = [];
    let i = 0;
    while (i < charset.length) {
        const c = charset[i];
        if (c === '-' && i > 0 && i < charset.length - 1) { return null; } // 範囲の '-' は下で消費する
        if (i + 2 < charset.length && charset[i + 1] === '-') {
            const lo = c.charCodeAt(0);
            const hi = charset[i + 2].charCodeAt(0);
            if (charset[i + 2] === '-' || hi < lo || hi - lo > 256) { return null; }
            parts.push(`${escClassChar(c)}-${escClassChar(charset[i + 2])}`);
            i += 3;
        } else {
            parts.push(escClassChar(c));
            i += 1;
        }
    }
    if (parts.length === 0) { return null; }
    return { classBody: parts.join(''), alias: false };
}

/** エラーメッセージ用の文字種表示 */
export function describeCharset(charset: string): string {
    if (charset === 'alnum') { return '英数字のみ'; }
    if (charset === 'number') { return '数字のみ'; }
    return `文字集合「${charset}」の文字のみ`;
}

/** 接頭辞の正規表現（英字は大文字・小文字どちらでも一致。従来の gi 相当） */
const prefixPattern = (prefix: string) => prefix.split('').map(c =>
    /[A-Za-z]/.test(c) ? `[${c.toUpperCase()}${c.toLowerCase()}]` : escRe(c)).join('');


/** settings.json の labels（配列・複数可）を読む。不正な要素は無視せず除外し、件数で表面化できるよう rawCount を返す */
export function parseSettingsLabels(settings: any): { specs: LabelSpec[]; rawCount: number } {
    const raw = settings?.labels;
    if (!Array.isArray(raw)) { return { specs: [], rawCount: 0 }; }
    const specs: LabelSpec[] = [];
    for (const e of raw) {
        if (!e || typeof e.prefix !== 'string' || !e.prefix) { continue; }
        if (!resolveCharset(e.charset)) { continue; } // 不正な文字集合記法は除外し構成エラーで表面化
        specs.push({
            prefix: e.prefix.toUpperCase(),
            charset: e.charset,
            maxLength: typeof e.maxLength === 'number' && e.maxLength > 0 ? e.maxLength : 0
        });
    }
    return { specs, rawCount: raw.length };
}

export type LabelBodyIssue = 'charset' | 'length';

/** ラベル本体（接頭辞を除いた部分）の文字種・桁数を判定する */
export function checkLabelBody(body: string, spec: LabelSpec): LabelBodyIssue | null {
    if (body.length === 0) { return 'charset'; }
    const resolved = resolveCharset(spec.charset);
    if (!resolved) { return 'charset'; }
    if (!new RegExp(`^[${resolved.classBody}]+$`).test(body)) { return 'charset'; }
    if (spec.maxLength > 0 && body.length > spec.maxLength) { return 'length'; }
    return null;
}

export interface LabelToken {
    token: string;  // ラベル全体（接頭辞＋本体）
    body: string;   // 本体（接頭辞を除いた部分、大文字化済み）
    index: number;  // 行内での開始位置
}

/** 行テキストから接頭辞で始まるラベル候補トークンを抽出する（直前が英数字・# の場合は単語の一部とみなして除外） */
export function findLabelTokens(text: string, spec: LabelSpec): LabelToken[] {
    if (!spec.prefix) { return []; }
    const resolved = resolveCharset(spec.charset);
    if (!resolved) { return []; }
    // 候補本体は英数字＋宣言文字集合で広く拾い、文字種違反も検出できるようにする
    const candidate = resolved.alias ? '0-9A-Za-z' : `0-9A-Za-z${resolved.classBody}`;
    const re = new RegExp(`(?<![A-Za-z0-9#])${prefixPattern(spec.prefix)}([${candidate}]+)`, 'g');
    const tokens: LabelToken[] = [];
    let m: RegExpExecArray | null;
    while ((m = re.exec(text)) !== null) {
        // 別名は従来どおり大文字化、文字集合は書かれたとおり（大小区別）
        tokens.push({ token: m[0], body: resolved.alias ? m[1].toUpperCase() : m[1], index: m.index });
    }
    return tokens;
}

// --- 飛び先キーワード（GOTO等）抽出・判定 ---
// キーワードは決め打ちしない。macroArgs に飛び先形式トークンを書いた
// エントリ名がそのままキーワードになる（複数登録可）。
export interface GotoArgSpec {
    keyword: string;              // 辞書エントリ名（例: GOTO / GOTOF）
    spaceRequired: boolean;       // キーワードと飛び先の間にスペースが必須か（キーワード依存）
    prefixRequired: boolean;      // 飛び先にもラベル接頭辞が必要か（OSP: true / FANUC: false）
    forms: string[];              // 許容する飛び先形式（macroArgsトークンから導出）: label / number / variable / expression
}

/**
 * 辞書（mergedDict）から、macroArgs の使い方で飛び先ラベル引数を宣言した
 * エントリを集める。required の全トークンが飛び先形式トークン
 * （ラベル接頭辞 / "0" / "#" / "[]"）のエントリだけが対象。
 * 先頭トークンの前のスペース（" N"）がスペース必須を表す。
 */
export function parseGotoArgSpecs(dict: any, labelSpecs: LabelSpec[] = []): GotoArgSpec[] {
    const prefixes = labelSpecs.map(sp => sp.prefix);
    const classify = (item: string): string | null => {
        if (prefixes.includes(item.toUpperCase())) { return 'label'; }
        if (item === '0') { return 'number'; }
        if (item === '#') { return 'variable'; }
        if (item === '[]') { return 'expression'; }
        return null;
    };
    const parseList = (str?: string): { items: string[]; firstGap: string } => {
        if (!str) { return { items: [], firstGap: '' }; }
        const pieces = str.split(',');
        const items = pieces.map(x => x.trim()).filter(x => x.length > 0);
        const firstGap = pieces[0]?.match(/^ */)?.[0] ?? '';
        return { items, firstGap };
    };
    const specs: GotoArgSpec[] = [];
    for (const [code, entry] of Object.entries<any>(dict || {})) {
        const mac = entry?.macroArgs;
        if (!mac) { continue; }
        const req = parseList(mac.required);
        if (req.items.length === 0) { continue; }
        const reqForms = req.items.map(classify);
        if (reqForms.some(f => f === null)) { continue; } // 通常のマクロ引数宣言
        const optForms = parseList(mac.optional).items.map(classify).filter((f): f is string => f !== null);
        const forms = Array.from(new Set([...reqForms as string[], ...optForms]));
        specs.push({
            keyword: code.toUpperCase(),
            spaceRequired: req.firstGap.length > 0,
            prefixRequired: forms.includes('label') && !forms.includes('number'),
            forms
        });
    }
    // 長いキーワードを優先（GOTOF が GOTO に食われないように）
    return specs.sort((a, b) => b.keyword.length - a.keyword.length);
}

export interface GotoTarget {
    keyword: string;
    gap: string;
    target: string;
    index: number;
    targetIndex: number;
}

const escRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** 行テキストから宣言されたキーワードの飛び先を抽出する */
export function findKeywordTargets(text: string, keyword: string, lineCommentStart: string = ''): GotoTarget[] {
    // 飛び先トークンの終端は空白と、宣言された行コメント開始記号のみ。
    // ; を無条件に終端にしない（FANUC の ; は EOB 表示記号でコメントではない）。
    const term = lineCommentStart ? escRe(lineCommentStart) : '';
    // 直後に英字が続く形（GOTON1234）も拾う。長いキーワードとの重なりは呼び出し側で除く
    const re = new RegExp(`(?<![A-Z0-9])${escRe(keyword)}(\\s*)(\\[[^\\]]*\\]|#[0-9]+|[^\\s${term}]+)`, 'gi');
    const targets: GotoTarget[] = [];
    let m: RegExpExecArray | null;
    while ((m = re.exec(text)) !== null) {
        targets.push({
            keyword, gap: m[1] ?? '', target: m[2],
            index: m.index,
            targetIndex: m.index + m[0].length - m[2].length
        });
    }
    return targets;
}

export type GotoIssue = 'space' | 'missingPrefix' | 'form' | LabelBodyIssue;

/** 飛び先を判定する。形式の許容は辞書側 forms 宣言、ラベル本体は settings 側 spec で判定 */
export function checkGotoTarget(t: GotoTarget, spec: LabelSpec | null, arg: GotoArgSpec): GotoIssue[] {
    const target = t.target;
    const upper = target.toUpperCase();
    const issues: GotoIssue[] = [];
    if (arg.spaceRequired && t.gap.length === 0) { issues.push('space'); }
    if (target.startsWith('#')) {
        if (!arg.forms.includes('variable')) { issues.push('form'); }
        return issues;
    }
    if (target.startsWith('[')) {
        if (!arg.forms.includes('expression')) { issues.push('form'); }
        return issues;
    }
    if (/^[0-9]+$/.test(target)) {
        if (arg.prefixRequired) { issues.push('missingPrefix'); }
        else if (!arg.forms.includes('number') && !arg.forms.includes('label')) { issues.push('form'); }
        return issues;
    }
    if (!arg.forms.includes('label')) { issues.push('form'); return issues; }
    if (!spec) { return issues; } // settings側 labels 未宣言は構成エラーとして別途表面化
    if (upper.startsWith(spec.prefix) && upper.length > spec.prefix.length) {
        const rawBody = target.substring(spec.prefix.length);
        const resolved = resolveCharset(spec.charset);
        const bodyIssue = checkLabelBody(resolved?.alias ? rawBody.toUpperCase() : rawBody, spec);
        if (bodyIssue) { issues.push(bodyIssue); }
        return issues;
    }
    issues.push('missingPrefix');
    return issues;
}

// --- シーケンス（ラベル）トークン判定: No.005 ---
// 宣言は macro_rules.json の controlFlow.label（prefix / forms / maxLength）と
// settings.json の labels（prefix / charset / maxLength）の両方を読む。
// forms から文字種を導く: numericSequence / blockNumber = 数字のみ、
// sequenceName = 英数字。宣言が無い辞書ではシーケンスとして扱わない。

export interface SequenceSpec {
    prefix: string;
    charset: string; // 'alnum' / 'number' の別名、または文字集合記法
    maxLength: number; // 0 = 宣言なし（桁数制限なし）
}

export function parseSequenceSpecs(macroRules: any, settingsLabelSpecs: LabelSpec[] = []): SequenceSpec[] {
    const specs: SequenceSpec[] = [];
    const lab = macroRules?.controlFlow?.label;
    if (lab && typeof lab.prefix === 'string' && lab.prefix.length > 0) {
        const forms: string[] = Array.isArray(lab.forms) ? lab.forms : [];
        let charset: string | null = null;
        if (forms.includes('sequenceName')) { charset = 'alnum'; }
        else if (forms.includes('numericSequence') || forms.includes('blockNumber')) { charset = 'number'; }
        if (charset) {
            specs.push({
                prefix: lab.prefix.toUpperCase(),
                charset,
                maxLength: typeof lab.maxLength === 'number' && lab.maxLength > 0 ? lab.maxLength : 0
            });
        }
    }
    // settings側に宣言がある接頭辞はsettings側を優先し、macro_rules側の
    // 同接頭辞specは落とす。settings側が同接頭辞で複数ある場合は全部残し、
    // isSequenceToken の「どれか1つでも一致」で判定する (No.103)。
    const settingsPrefixes = new Set(settingsLabelSpecs.filter(s => s?.prefix).map(s => s.prefix.toUpperCase()));
    const macroByPrefix = new Map(specs.map(x => [x.prefix, x]));
    const kept = specs.filter(x => !settingsPrefixes.has(x.prefix));
    for (const s of settingsLabelSpecs) {
        if (!s || !s.prefix) { continue; }
        const prefix = s.prefix.toUpperCase();
        // settings側に桁数宣言が無ければmacro_rules側の桁数を引き継ぐ (従来挙動)
        const maxLength = s.maxLength > 0 ? s.maxLength : (macroByPrefix.get(prefix)?.maxLength ?? 0);
        kept.push({ prefix, charset: s.charset, maxLength });
    }
    return kept;
}

/** トークン全体が宣言されたシーケンス形式に一致するか */
export function isSequenceToken(token: string, specs: SequenceSpec[]): boolean {
    const upper = token.toUpperCase();
    return specs.some(spec => {
        if (!upper.startsWith(spec.prefix)) { return false; }
        const rawBody = token.substring(spec.prefix.length);
        if (rawBody.length === 0) { return false; }
        if (spec.maxLength > 0 && rawBody.length > spec.maxLength) { return false; }
        const resolved = resolveCharset(spec.charset);
        if (!resolved) { return false; }
        const body = resolved.alias ? rawBody.toUpperCase() : rawBody;
        return new RegExp(`^[${resolved.classBody}]+$`).test(body);
    });
}

/** 色分け用正規表現を宣言から生成する。宣言が無ければ null */
export function buildSequenceRegex(specs: SequenceSpec[]): RegExp | null {
    const valid = specs.filter(spec => resolveCharset(spec.charset));
    if (valid.length === 0) { return null; }
    const parts: string[] = [];
    const tailClasses: string[] = ['0-9A-Za-z'];
    for (const spec of valid) {
        const resolved = resolveCharset(spec.charset)!;
        // 別名は従来の gi 相当（小文字も色分け）、文字集合は書かれたとおり
        const bodyClass = spec.charset === 'alnum' ? '[0-9A-Za-z]'
            : spec.charset === 'number' ? '[0-9]'
            : `[${resolved.classBody}]`;
        if (!resolved.alias) { tailClasses.push(resolved.classBody); }
        const quant = spec.maxLength > 0 ? `{1,${spec.maxLength}}` : '+';
        parts.push(`${prefixPattern(spec.prefix)}${bodyClass}${quant}`);
    }
    // 末尾に候補文字が続く形（部分一致）は色分けしない
    return new RegExp(`(?<![A-Za-z0-9#])(?:${parts.join('|')})(?![${tailClasses.join('')}])`, 'g');
}
