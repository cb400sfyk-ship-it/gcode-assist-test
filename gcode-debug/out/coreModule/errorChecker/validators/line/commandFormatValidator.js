"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.CommandFormatValidator = void 0;
const vscode = require("vscode");
const spacingTemplate_1 = require("../../spacingTemplate");
const labelCheck_1 = require("../../labelCheck");
const commentSpec_1 = require("../../../commentSpec");
const wordShape_1 = require("../../wordShape");
class CommandFormatValidator {
    id = 'commandFormatCheck';
    dict = {};
    warnUnknown = false;
    labelSpecs = [];
    gotoArgSpecs = [];
    labelConfigIssue = null;
    commentSpec = null;
    sequenceSpecs = [];
    /** 正規表現の特殊文字をエスケープするヘルパー */
    escapeRegex(str) {
        return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    }
    prepare(settings, dict, macroRules) {
        this.dict = dict;
        this.commentSpec = (0, commentSpec_1.parseCommentSpec)(macroRules);
        const globalConfig = vscode.workspace.getConfiguration('gcode.validators');
        this.warnUnknown = globalConfig.get('warnUnknownCommands', false);
        // ラベル形式は settings.json の labels（複数可）、飛び先キーワードは
        // ヘルプ辞書エントリの macroArgs の使い方。
        const parsedLabels = (0, labelCheck_1.parseSettingsLabels)(settings);
        this.labelSpecs = parsedLabels.specs;
        this.gotoArgSpecs = (0, labelCheck_1.parseGotoArgSpecs)(dict, this.labelSpecs);
        this.labelConfigIssue = null;
        if (parsedLabels.rawCount > this.labelSpecs.length) {
            this.labelConfigIssue = '[ラベル設定エラー] labelsが不正（prefix・charset必須。positionCharsets／charsetSequenceは空でない配列・併用不可。minValueは0以上の整数、trailingSpaceOrTabRequiredは真偽値、reservedBodyPrefixesは空白なし文字列の配列）。';
        }
        this.sequenceSpecs = (0, labelCheck_1.parseSequenceSpecs)(macroRules, this.labelSpecs);
    }
    validateLine(text, lineIndex) {
        const diagnostics = [];
        // コメントブロックを除去して判定（誤検知防止）
        const cleanText = (0, commentSpec_1.stripComments)(text, this.commentSpec).trim();
        if (!cleanText) {
            return diagnostics;
        }
        // 行内のすべてのコマンドらしき単語を抽出
        const words = (0, wordShape_1.extractCommandWords)(cleanText);
        // 同一行内で使用許可されているすべてのマクロ引数を収集
        const lineAllowedArgs = new Set();
        words.forEach(w => {
            const info = this.dict[w.toUpperCase()];
            if (info && info.macroArgs) {
                const mac = info.macroArgs;
                const req = (0, spacingTemplate_1.splitCommaList)(mac.required);
                const opt = (0, spacingTemplate_1.splitCommaList)(mac.optional);
                [...req, ...opt, ...Object.keys(mac.allowedValues || {})].forEach(l => lineAllowedArgs.add(l.toUpperCase()));
            }
        });
        // 許可引数の照合。"A-Z" は文字列形式、"<>" は裸式形式。式の中身は判定しないため、未知コマンド警告では英字で始まるワードに当てる
        const isAllowedArgText = (textFromWord) => Array.from(lineAllowedArgs).some(allowed => allowed === 'A-Z' || allowed === labelCheck_1.BARE_EXPRESSION_TOKEN
            ? /^[A-Z][A-Z0-9]*/.test(textFromWord)
            : new RegExp('^' + this.escapeRegex(allowed)).test(textFromWord));
        // 💡 CORE-7: 同一コマンドが複数回出現する場合の位置追跡用マップ
        const usedPositions = {};
        const upperText = text.toUpperCase();
        words.forEach(word => {
            const cmd = word.toUpperCase();
            const info = this.dict[cmd];
            // コマンドの文字位置を取得（波線を引くためのRange計算）
            // 💡 fromIndex を使い、前回見つけた位置の次から検索
            const fromIndex = usedPositions[cmd] || 0;
            const wordStart = upperText.indexOf(cmd, fromIndex);
            if (wordStart === -1) {
                return;
            } // 見つからない場合はスキップ
            usedPositions[cmd] = wordStart + cmd.length; // 次回の検索開始位置を更新
            const wordEnd = wordStart + cmd.length;
            const range = new vscode.Range(lineIndex, wordStart, lineIndex, wordEnd);
            if (!info) {
                // 辞書に存在しない場合の未知コマンド警告
                if (this.warnUnknown) {
                    if ((0, labelCheck_1.isSequenceToken)(word, this.sequenceSpecs)) {
                        return;
                    } // 宣言されたシーケンス形式は除外（大小区別のため生トークンで判定）
                    const baseLetter = (0, wordShape_1.headLetters)(cmd);
                    if (baseLetter) {
                        // 軸指令は除外（標準軸13字の1文字ワード）
                        if (baseLetter.length === 1 && (0, wordShape_1.isStandardAxis)(baseLetter)) {
                            return;
                        }
                        // 同一行の他コマンドの引数になっている場合は除外
                        // cleanText上のワード位置から生テキストを取得し、辞書定義（記号含む）と正規表現で厳密照合
                        const wordPos = cleanText.toUpperCase().indexOf(cmd);
                        const textFromWord = cleanText.substring(wordPos).toUpperCase();
                        const isArg = isAllowedArgText(textFromWord);
                        if (isArg) {
                            return;
                        }
                    }
                    // 未知のコマンドとして警告
                    diagnostics.push(new vscode.Diagnostic(range, `[未知] ${cmd}は辞書にありません。`, vscode.DiagnosticSeverity.Warning));
                }
                return;
            }
            // ---------------------------------------------------------
            // ① フォーマット制約（必須・前後位置）の検査
            // ---------------------------------------------------------
            if (info.format) {
                const fmt = info.format;
                // スペースを無視して照合する（スペース自体の照合は④スペースチェックで行う）
                const isPresent = (haystack, item) => haystack.replace(/\s/g, '').includes(item.replace(/\s/g, ''));
                const preText = cleanText.substring(0, cleanText.indexOf(cmd));
                const postText = cleanText.substring(cleanText.indexOf(cmd) + cmd.length);
                (0, spacingTemplate_1.splitCommaList)(fmt.required).forEach(item => {
                    if (!isPresent(cleanText, item)) {
                        diagnostics.push(new vscode.Diagnostic(range, `[必須エラー] ${cmd} には ${item} が必要です。`, vscode.DiagnosticSeverity.Error));
                    }
                });
                (0, spacingTemplate_1.splitCommaList)(fmt.preRequired).forEach(item => {
                    if (!isPresent(preText, item)) {
                        diagnostics.push(new vscode.Diagnostic(range, `[順序] ${item}は${cmd}の前。`, vscode.DiagnosticSeverity.Error));
                    }
                });
                (0, spacingTemplate_1.splitCommaList)(fmt.postRequired).forEach(item => {
                    if (!isPresent(postText, item)) {
                        diagnostics.push(new vscode.Diagnostic(range, `[順序] ${item}は${cmd}の後。`, vscode.DiagnosticSeverity.Error));
                    }
                });
                if (fmt.requireOneOf) {
                    const options = (0, spacingTemplate_1.splitCommaList)(fmt.requireOneOf);
                    const hasOne = options.some(opt => isPresent(cleanText, opt));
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
                if (cnf.alone && words.length > 1) {
                    // シーケンス番号以外の別の文字が存在する場合は単独行違反とする
                    // ただし、同一行のいずれかのコマンドでマクロ引数として許可されているものは除外
                    const otherWords = words.filter(w => {
                        const wCmd = w.toUpperCase();
                        if (wCmd === cmd || (0, labelCheck_1.isSequenceToken)(w, this.sequenceSpecs)) {
                            return false;
                        }
                        // cleanText上のワード位置から生テキストを取得し、辞書定義（記号含む）と正規表現で厳密照合
                        const wPos = cleanText.toUpperCase().indexOf(wCmd);
                        if (wPos !== -1) {
                            const textFromW = cleanText.substring(wPos).toUpperCase();
                            const isAllowed = isAllowedArgText(textFromW);
                            if (isAllowed) {
                                return false;
                            }
                        }
                        return true;
                    });
                    if (otherWords.length > 0) {
                        diagnostics.push(new vscode.Diagnostic(range, `[単独行] ${cmd}は単独行のみ。`, vscode.DiagnosticSeverity.Error));
                    }
                }
                if (cnf.anywhere) {
                    cnf.anywhere.forEach(forbidden => {
                        if (cleanText.includes(forbidden)) {
                            diagnostics.push(new vscode.Diagnostic(range, `[競合] ${cmd}と${forbidden}は同行不可。`, vscode.DiagnosticSeverity.Error));
                        }
                    });
                }
                if (cnf.preForbidden) {
                    const preText = cleanText.substring(0, cleanText.indexOf(cmd));
                    cnf.preForbidden.forEach(forbidden => {
                        if (preText.includes(forbidden)) {
                            diagnostics.push(new vscode.Diagnostic(range, `[順序] ${forbidden}は${cmd}の前禁止。`, vscode.DiagnosticSeverity.Error));
                        }
                    });
                }
                if (cnf.postForbidden) {
                    const postText = cleanText.substring(cleanText.indexOf(cmd) + cmd.length);
                    cnf.postForbidden.forEach(forbidden => {
                        if (postText.includes(forbidden)) {
                            diagnostics.push(new vscode.Diagnostic(range, `[順序] ${forbidden}は${cmd}の後禁止。`, vscode.DiagnosticSeverity.Error));
                        }
                    });
                }
            }
            // ---------------------------------------------------------
            // ③ マクロ引数の検査（厳格モード ＆ Enum値チェック）
            // ---------------------------------------------------------
            if (info.macroArgs) {
                const mac = info.macroArgs;
                const reqArgs = (0, spacingTemplate_1.splitCommaList)(mac.required);
                const optArgs = (0, spacingTemplate_1.splitCommaList)(mac.optional);
                const allowedValues = mac.allowedValues || {};
                // コマンド以降にある引数（例: A1.0, B2, SB=500, HA:10）を抽出
                const postText = cleanText.substring(cleanText.indexOf(cmd) + cmd.length);
                // 辞書の絶対性を保つため、「アルファベット＋数値以外の記号」を引数名として抽出し、「数値」を値とする
                // 例: "SB=500" -> match[1]="SB=", match[2]="500" / "X-10.0" -> match[1]="X", match[2]="-10.0"
                const argRegex = (0, wordShape_1.macroArgRegex)();
                const foundArgs = new Set();
                let match;
                while ((match = argRegex.exec(postText)) !== null) {
                    const letter = match[1].toUpperCase();
                    const valueStr = match[2];
                    const argStr = match[0]; // 元の文字列（エラー波線を引く長さに使用）
                    foundArgs.add(letter);
                    // 該当文字の位置特定
                    const argIdx = text.toUpperCase().indexOf(argStr.toUpperCase(), wordEnd);
                    const argRange = argIdx !== -1
                        ? new vscode.Range(lineIndex, argIdx, lineIndex, argIdx + argStr.length)
                        : range;
                    // 【Enum値チェック】指定された値が選択肢の中にあるか
                    if (allowedValues[letter]) {
                        const validList = allowedValues[letter];
                        // 数値化による表記揺れの吸収を廃止し、辞書に登録された文字列と完全一致するか判定する
                        // ＋範囲指定（~）の対応を追加
                        const isValid = validList.some(v => {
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
                // 必須引数が書かれているかチェック（飛び先形式トークンは⑤で判定するので除く）
                const isGotoEntry = this.gotoArgSpecs.some(g => g.keyword === cmd);
                reqArgs.filter(req => !(isGotoEntry && (req === '0' || req === '#' || req === '[]' || req === labelCheck_1.BARE_EXPRESSION_TOKEN || req.toUpperCase() === 'A-Z' || this.labelSpecs.some(sp => sp.prefix === req)))).forEach(req => {
                    if (!foundArgs.has(req)) {
                        diagnostics.push(new vscode.Diagnostic(range, `[マクロ必須] ${cmd}には'${req}'が必要。`, vscode.DiagnosticSeverity.Error));
                    }
                });
            }
            // ---------------------------------------------------------
            // ④ スペースチェック（辞書に checkSpace がある場合のみ）
            // format の記述をテンプレートとして、スペースの有無・個数まで照合する
            // ---------------------------------------------------------
            if (info.checkSpace && info.format) {
                const fmt = info.format;
                const cPos = cleanText.toUpperCase().indexOf(cmd);
                if (cPos !== -1) {
                    const preRegion = cleanText.substring(0, cPos);
                    const postRegion = cleanText.substring(cPos + cmd.length);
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
                    [fmt.postRequired, fmt.required, fmt.optional].forEach(fstr => {
                        if (fstr) {
                            (0, spacingTemplate_1.checkPrecedingGaps)(postRegion, (0, spacingTemplate_1.parseTemplateFragment)(fstr)).forEach(issue => pushIssue(issue, 'post'));
                        }
                    });
                    [fmt.preRequired, fmt.preOptional].forEach(fstr => {
                        if (fstr) {
                            (0, spacingTemplate_1.checkFollowingGaps)(preRegion, (0, spacingTemplate_1.parseTemplateFragment)(fstr)).forEach(issue => pushIssue(issue, 'pre'));
                        }
                    });
                    if (fmt.requireOneOf) {
                        const stripped = cleanText.replace(/\s/g, '');
                        const presentItem = (0, spacingTemplate_1.splitCommaList)(fmt.requireOneOf).find(opt => stripped.includes(opt.replace(/\s/g, '')));
                        if (presentItem && presentItem.includes(' ') && !cleanText.includes(presentItem)) {
                            diagnostics.push(new vscode.Diagnostic(range, `[スペース不一致] ${cmd}の「${presentItem}」は辞書どおりに記述。`, vscode.DiagnosticSeverity.Error));
                        }
                    }
                }
            }
        });
        // ---------------------------------------------------------
        // ⑤ ラベル（シーケンス名）の形式チェック
        // ラベル形式=settings.json labels、飛び先キーワード=辞書 macroArgs の使い方。
        // どちらも宣言が無ければチェックしない。
        // ---------------------------------------------------------
        if (this.labelConfigIssue && lineIndex === 0) {
            diagnostics.push(new vscode.Diagnostic(new vscode.Range(lineIndex, 0, lineIndex, text.length), this.labelConfigIssue, vscode.DiagnosticSeverity.Warning));
        }
        if (this.labelSpecs.length > 0 || this.gotoArgSpecs.length > 0) {
            const searchFrom = {};
            const rangeOf = (token) => {
                const key = token.toUpperCase();
                const from = searchFrom[key] || 0;
                const idx = upperText.indexOf(key, from);
                if (idx === -1) {
                    return new vscode.Range(lineIndex, 0, lineIndex, text.length);
                }
                searchFrom[key] = idx + key.length;
                return new vscode.Range(lineIndex, idx, lineIndex, idx + key.length);
            };
            const charsetText = (spec) => (0, labelCheck_1.describeLabelSpec)(spec);
            const lineCommentStart = this.commentSpec?.end === '' ? this.commentSpec.start : '';
            const gotoSpans = [];
            const seenKeywordIndex = new Set(); // 長いキーワード優先（GOTOFをGOTOで二重判定しない）
            for (const arg of this.gotoArgSpecs) {
                for (const t of (0, labelCheck_1.findKeywordTargets)(cleanText, arg.keyword, lineCommentStart)) {
                    if (seenKeywordIndex.has(t.index)) {
                        continue;
                    }
                    seenKeywordIndex.add(t.index);
                    gotoSpans.push({ start: t.targetIndex, end: t.targetIndex + t.target.length });
                    // 複数ラベル定義時は全specで判定し、どれか1つでも合えば通す (No.103)。
                    // 接頭辞が重なる定義 (N と NA 等) や同接頭辞で文字種が違う定義でも
                    // 先頭specだけで落とさない。全部合わない場合は、接頭辞が一致した
                    // 中で最も長いもの (同点は先に宣言されたもの) の判定を出す。
                    const upperTarget = t.target.toUpperCase();
                    const matching = this.labelSpecs
                        .filter(sp => arg.labelPrefixes.includes(sp.prefix)
                        && upperTarget.startsWith(sp.prefix) && upperTarget.length > sp.prefix.length)
                        .sort((a, b) => b.prefix.length - a.prefix.length);
                    let spec = matching[0] || null;
                    let issues;
                    if (matching.length > 0) {
                        const judged = matching.map(sp => ({ sp, iss: (0, labelCheck_1.checkGotoTarget)(t, sp, arg) }));
                        const passing = judged.find(j => j.iss.length === 0);
                        if (passing) {
                            spec = passing.sp;
                            issues = [];
                        }
                        else {
                            // スペース不足だけの判定があればそれを優先 (本体は合っている)
                            const best = judged.reduce((a, b) => b.iss.length < a.iss.length ? b : a);
                            spec = best.sp;
                            issues = best.iss;
                        }
                    }
                    else {
                        issues = (0, labelCheck_1.checkGotoTarget)(t, null, arg);
                        // 接頭辞必須の形式でどのspecの接頭辞にも一致しない場合は明示する
                        if (arg.forms.includes('label') && !arg.forms.includes('string') && !arg.forms.includes('bareExpression') && !/^[0-9]+$/.test(t.target)
                            && !t.target.startsWith('#') && !t.target.startsWith('[')
                            && !issues.includes('missingPrefix') && !issues.includes('form')) {
                            issues.push('missingPrefix');
                        }
                    }
                    const r = rangeOf(t.target);
                    issues.forEach(kind => {
                        let msg;
                        if (kind === 'space') {
                            msg = `[ラベル] ${arg.keyword}と「${t.target}」の間にスペースが必要。`;
                        }
                        else if (kind === 'missingPrefix') {
                            msg = `[ラベル] 「${t.target}」は${arg.labelPrefixes.join('/')}で開始。`;
                        }
                        else if (kind === 'form') {
                            msg = `[ラベル] 「${t.target}」は宣言形式（${arg.forms.join('/')}）外。`;
                        }
                        else if (kind === 'length') {
                            msg = `[ラベル] 「${t.target}」は最大${spec?.maxLength}桁。`;
                        }
                        else if (kind === 'minValue') {
                            msg = `[ラベル] 「${t.target}」は${spec?.minValue}以上。`;
                        }
                        else {
                            msg = `[ラベル] 「${t.target}」は${spec ? charsetText(spec) : ''}。`;
                        }
                        diagnostics.push(new vscode.Diagnostic(r, msg, vscode.DiagnosticSeverity.Error));
                    });
                }
            }
            // ラベル本体も全specで判定する (No.103)。同じトークンが複数specに
            // 一致する場合は、どれか1つでも合えば通し、全部合わないときだけ
            // 接頭辞が最も長いspecの判定で1件だけ出す (重複診断にしない)。
            const tokenCandidates = new Map();
            this.labelSpecs.forEach(spec => {
                (0, labelCheck_1.findLabelTokens)(cleanText, spec).forEach(tok => {
                    if (gotoSpans.some(sp => tok.index >= sp.start && tok.index < sp.end)) {
                        return;
                    }
                    const key = `${tok.index}\0${tok.token.toUpperCase()}`;
                    const list = tokenCandidates.get(key) || [];
                    list.push({ tok, spec });
                    tokenCandidates.set(key, list);
                });
            });
            tokenCandidates.forEach(candidates => {
                const valid = candidates.filter(c => !(0, labelCheck_1.checkLabelBody)(c.tok.body, c.spec));
                if (valid.length > 0) {
                    // 同接頭辞の複数宣言はどれか1つに合えば通る。合う全宣言が
                    // 直後空白を求め、実際に別の文字が続く場合だけワード形式エラー。
                    if (valid.every(c => (0, labelCheck_1.missingRequiredTrailingSpaceOrTab)(cleanText, c.tok, c.spec))) {
                        const chosen = [...valid].sort((a, b) => b.spec.prefix.length - a.spec.prefix.length)[0];
                        diagnostics.push(new vscode.Diagnostic(rangeOf(chosen.tok.token), `[ラベル] 「${chosen.tok.token}」の次にスペース／タブが必要。`, vscode.DiagnosticSeverity.Error));
                    }
                    return;
                }
                const chosen = [...candidates].sort((a, b) => b.spec.prefix.length - a.spec.prefix.length)[0];
                const kind = (0, labelCheck_1.checkLabelBody)(chosen.tok.body, chosen.spec);
                if (!kind) {
                    return;
                }
                const msg = kind === 'length'
                    ? `[ラベル] 「${chosen.tok.token}」は最大${chosen.spec.maxLength}桁。`
                    : kind === 'minValue'
                        ? `[ラベル] 「${chosen.tok.token}」は${chosen.spec.minValue}以上。`
                        : `[ラベル] 「${chosen.tok.token}」は${charsetText(chosen.spec)}。`;
                diagnostics.push(new vscode.Diagnostic(rangeOf(chosen.tok.token), msg, vscode.DiagnosticSeverity.Error));
            });
        }
        diagnostics.forEach(d => d.source = 'gcode-line');
        return diagnostics;
    }
}
exports.CommandFormatValidator = CommandFormatValidator;
//# sourceMappingURL=commandFormatValidator.js.map