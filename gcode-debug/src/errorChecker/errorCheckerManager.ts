//errorCheckerManager.ts
import * as vscode from 'vscode';

// 辞書の供給は入口が起動時に登録する（読込の実体を import しない）。
// 未登録の間は「辞書なし」として振る舞う。
let registeredDictionaryLoader: ((document: vscode.TextDocument, context: vscode.ExtensionContext) => any) | undefined;
let registeredDictionaryTargetPeeker: ((document: vscode.TextDocument, context: vscode.ExtensionContext) => { name: string, cached: boolean }) | undefined;
export function setDictionaryLoader(loader: (document: vscode.TextDocument, context: vscode.ExtensionContext) => any): void {
    registeredDictionaryLoader = loader;
}
export function setDictionaryTargetPeeker(peeker: (document: vscode.TextDocument, context: vscode.ExtensionContext) => { name: string, cached: boolean }): void {
    registeredDictionaryTargetPeeker = peeker;
}
function loadDictionary(document: vscode.TextDocument, context: vscode.ExtensionContext): any {
    return registeredDictionaryLoader ? registeredDictionaryLoader(document, context) : {};
}
function peekDictionaryTarget(document: vscode.TextDocument, context: vscode.ExtensionContext): { name: string, cached: boolean } {
    return registeredDictionaryTargetPeeker ? registeredDictionaryTargetPeeker(document, context) : { name: '', cached: false };
}
import { AxisRuleValidator } from './validators/line/axisRuleValidator';
import { CommandFormatValidator } from './validators/line/commandFormatValidator';
import { BlockNestingValidator } from './validators/global/blockNestingValidator';
import { FinalNewlineValidator } from './validators/global/finalNewlineValidator';
import { SyntaxRulesValidator } from './validators/global/syntaxRulesValidator';
import { ILineValidator, IGlobalValidator } from './types';

// 検査器の一覧は実行監督が持つ（旧 validatorRegistry を統合）
const lineValidators: ILineValidator[] = [
    new AxisRuleValidator(),
    new CommandFormatValidator()
];

const globalValidators: IGlobalValidator[] = [
    new BlockNestingValidator(),
    new FinalNewlineValidator(),
    new SyntaxRulesValidator()
];

function getLineValidators(): ILineValidator[] {
    return lineValidators;
}

function getGlobalValidators(): IGlobalValidator[] {
    return globalValidators;
}

// 診断の入れ物は検査の実行監督が作って所有する（入口は作らない）
let diagnosticCollection: vscode.DiagnosticCollection;

export function initDiagnosticCollection(): vscode.DiagnosticCollection {
    diagnosticCollection = vscode.languages.createDiagnosticCollection('gcode');
    return diagnosticCollection;
}

export function getDocumentDiagnostics(uri: vscode.Uri): readonly vscode.Diagnostic[] {
    return diagnosticCollection?.get(uri) ?? [];
}

export function disposeDiagnosticCollection(): void {
    diagnosticCollection?.dispose();
}
import { parseCommentSpecs, maskComments } from '../parts/commentSpec';

// 💡 デバウンス用タイマーと、初回スキャン完了フラグの管理
const debounceTimers = new Map<string, NodeJS.Timeout>();
const initialScanDone = new Set<string>();

// 💡 計算中を示すアンダーラインの装飾設定
const calculatingDecorationType = vscode.window.createTextEditorDecorationType({
    textDecoration: 'underline dotted #4CAF50'
});
let decorationClearTimer: NodeJS.Timeout | null = null;

/**
 * バリデータのON/OFFを判定するヘルパー関数
 * 機種別JSON (settings.json の validators.<id>) と VS Code全体設定
 * (gcode.validators.<id>) のどちらか一方がOFFなら止まる。
 * settings.json に項目が無い場合は VS Code全体設定だけで決まる。
 */
function isValidatorEnabled(validatorId: string, machineSettings: any): boolean {
    if (machineSettings?.validators && machineSettings.validators[validatorId] === false) {
        return false;
    }
    const globalConfig = vscode.workspace.getConfiguration('gcode.validators');
    return globalConfig.get<boolean>(validatorId, true);
}

// 💡 forceFullScan 引数を追加 (手動ボタンからの強制実行用)
export function updateDiagnostics(document: vscode.TextDocument, context: vscode.ExtensionContext, visibleRanges?: readonly vscode.Range[], forceFullScan: boolean = false) {
    const uriStr = document.uri.toString();

    // 💡 既存のタイマーをキャンセル（連続打鍵時の負荷軽減: デバウンス処理）
    if (debounceTimers.has(uriStr)) {
        clearTimeout(debounceTimers.get(uriStr)!);
    }
    if (decorationClearTimer) {
        clearTimeout(decorationClearTimer);
        decorationClearTimer = null;
    }

    // 有効な制御盤・手動辞書のどちらも無ければNC検査をしない。
    // 起動完了時起動でも通常ファイルへ最終改行等の診断を出さないため。
    if (!peekDictionaryTarget(document, context).name) {
        diagnosticCollection?.set(document.uri, []);
        initialScanDone.delete(uriStr);
        return;
    }

    const lines = document.getText().split('\n');
    const isFullScan = forceFullScan || !initialScanDone.has(uriStr) || !visibleRanges || visibleRanges.length === 0;

    // --- 計算中アンダーラインの即時表示 ---
    const activeEditor = vscode.window.activeTextEditor;
    let targetRanges: vscode.Range[] = [];
    if (!isFullScan && visibleRanges && visibleRanges.length > 0 && activeEditor && activeEditor.document.uri.toString() === uriStr) {
        for (const r of visibleRanges) {
            const start = Math.max(0, r.start.line - 5);
            const end = Math.min(lines.length - 1, r.end.line + 5);
            targetRanges.push(new vscode.Range(start, 0, end, lines[end].length));
        }
        activeEditor.setDecorations(calculatingDecorationType, targetRanges);
    }

    debounceTimers.set(uriStr, setTimeout(() => {
        const { dict, settings, parseErrorFiles, configErrors, cmdTrie } = loadDictionary(document, context);
        const commentSpecs = parseCommentSpecs(dict?.blocks);
        const newDiagnostics: vscode.Diagnostic[] = [];

        if (isFullScan) {
            initialScanDone.add(uriStr); // 初回スキャン完了を記録
        }

        // --- 検査対象行の算出 (エコモード時のみ) ---
        const targetLines = new Set<number>();
        if (!isFullScan && visibleRanges && visibleRanges.length > 0) {
            for (const r of visibleRanges) {
                const start = Math.max(0, r.start.line - 5);
                const end = Math.min(lines.length - 1, r.end.line + 5);
                for (let i = start; i <= end; i++) { targetLines.add(i); }
            }
        }

        // --- グローバル検査の実行可否 ---
        // グローバル検査は文書全体の文脈が必要なため、エコモードでは通常スキップする。
        // ただし括弧の入れ子検査は全行走査でも軽量なので、行数が上限以下のファイルでは
        // 編集中も実行し、括弧エラーが保存するまで表示・解消されない問題を防ぐ。
        // 上限を超える巨大ファイルでは従来通りフルスキャン時のみ実行する（フリーズ防止）。
        // 上限判定では末尾改行で生じる最後の空行1つだけを除く（途中の空行や
        // 複数末尾空行の実在分、空白だけの最終行は行数に入れる）。
        const GLOBAL_ECO_SCAN_MAX_LINES = 10000;
        const effectiveLineCount = lines.length > 1 && lines[lines.length - 1] === ''
            ? lines.length - 1 : lines.length;
        const runGlobalValidators = isFullScan || effectiveLineCount <= GLOBAL_ECO_SCAN_MAX_LINES;

        // --- 既存エラーの退避 (エコモード時のみ) ---
        let existingDiagnostics: vscode.Diagnostic[] = [];
        if (!isFullScan && visibleRanges && visibleRanges.length > 0) {
            const oldDiags = diagnosticCollection.get(document.uri) || [];
            existingDiagnostics = oldDiags.filter((d: vscode.Diagnostic) => {
                // 辞書parse失敗の構成エラーは毎回再生成されるので引き継がない（重複防止）
                if (d.source === 'gcode-dictionary') { return false; }
                // 古いグローバルエラーは引き継がない。再実行時は再生成され、
                // 上限超過で実行しない時は解消済みの波線を残さないため消す
                // （正しい全体診断もフルスキャンまでいったん消える）。
                if (d.source === 'gcode-global') { return false; }
                return !targetLines.has(d.range.start.line);
            });
        }

        // --- 1. バリデータの取得・ON/OFFフィルタリング・初期化 ---
        // 手書き辞書の型違い等で1検査が落ちても、その検査だけを止めて
        // 構成エラーにし、ほかの診断は残す。対象はバリデータの
        // prepare / validateDocument / validateLine だけで、辞書読込や
        // コメントマスク、名前形式照合までは捕捉しない。
        // 構成エラーは辞書構成エラーと同じ source で毎回再生成され、
        // エコモードでも古い分と重ならない。1回の走査で検査ごとに1件。
        const failedValidators = new Set<any>();
        const reportValidatorFailure = (v: any, e: any) => {
            if (failedValidators.has(v)) { return; }
            failedValidators.add(v);
            const cause = e instanceof Error && e.message ? e.message : String(e);
            const d = new vscode.Diagnostic(
                new vscode.Range(0, 0, 0, lines[0].length),
                `[構成エラー] ${v.id}を実行できません（${cause}）。この検査だけ停止。`,
                vscode.DiagnosticSeverity.Warning);
            d.source = 'gcode-dictionary';
            newDiagnostics.push(d);
        };
        const prepareValidators = (validators: any[]) => validators.filter((v: any) => {
            try {
                v.prepare(settings, dict, cmdTrie);
                return true;
            } catch (e) {
                reportValidatorFailure(v, e);
                return false;
            }
        });
        const activeLineValidators = prepareValidators(
            getLineValidators().filter((v: any) => isValidatorEnabled(v.id, settings)));
        const activeGlobalValidators = prepareValidators(
            getGlobalValidators().filter((v: any) => isValidatorEnabled(v.id, settings)));

        // --- 辞書parse失敗の構成エラー (No.102) ---
        // 空辞書として黙って進めず、1行目に表面化する。
        if (Array.isArray(parseErrorFiles) && parseErrorFiles.length > 0 && lines.length > 0) {
            for (const p of parseErrorFiles) {
                const d = new vscode.Diagnostic(
                    new vscode.Range(0, 0, 0, lines[0].length),
                    `[構成エラー] ${p.file}を読めません（${p.error}）。空辞書扱い。`,
                    vscode.DiagnosticSeverity.Warning);
                d.source = 'gcode-dictionary';
                newDiagnostics.push(d);
            }
        }

        if (Array.isArray(configErrors) && configErrors.length > 0 && lines.length > 0) {
            for (const error of configErrors) {
                const d = new vscode.Diagnostic(
                    new vscode.Range(0, 0, 0, lines[0].length),
                    `[構成エラー] ${error}。`,
                    vscode.DiagnosticSeverity.Warning);
                d.source = 'gcode-dictionary';
                newDiagnostics.push(d);
            }
        }

        // --- 2. グローバル群（全体検査）の実行 ---
        // 💡 巨大ファイルによるフリーズ防止のため、行数上限を超える場合はフルスキャン時のみ実行
        if (runGlobalValidators) {
            activeGlobalValidators.forEach((v: any) => {
                try {
                    newDiagnostics.push(...v.validateDocument(lines, document.fileName.split(/[\\/]/).pop()));
                } catch (e) {
                    reportValidatorFailure(v, e);
                }
            });
        }

        // --- 3. ライン群（1行ごとの高速検査）の実行 ---
        lines.forEach((lineText, index) => {
            // エコモード(visibleRanges)が指定されている場合、対象外の行はスキップ
            if (!isFullScan && visibleRanges && !targetLines.has(index)) { return; }

            // 💡 コメント内のマスク処理（文字数を維持したまま空白置換）
            // コメント形式は辞書宣言 (macro_rules expressions.brackets.comment) 駆動。
            // 宣言が無い辞書ではマスクしない（()や;の決め打ちに戻さない）。
            const maskedLineText = maskComments(lineText, commentSpecs);

            activeLineValidators.forEach((v: any) => {
                // 落ちた行検査はその検査だけ後続行を止める。落ちる前に
                // 出た診断と他検査の同じ行・後続行の診断はそのまま残る。
                if (failedValidators.has(v)) { return; }
                try {
                    // 生の lineText ではなく、マスク済みの maskedLineText をバリデータに渡す
                    newDiagnostics.push(...v.validateLine(maskedLineText, index));
                } catch (e) {
                    reportValidatorFailure(v, e);
                }
            });

        });
        // --- 4. 結果の統合と画面への反映 ---
        // 💡 VS Codeの1ファイルあたりのエラー表示上限（通常1000個）による「波線の消失」を防ぐため、
        // 優先順位をつけて配列を結合します。
        // 優先度: 1. 新規検知エラー(現在画面に映っているもの) > 2. グローバルエラー > 3. 古い画面外のエラー
        const globalDiags = existingDiagnostics.filter(d => d.source === 'gcode-global');
        const oldLineDiags = existingDiagnostics.filter(d => d.source !== 'gcode-global');

        diagnosticCollection.set(document.uri, [...newDiagnostics, ...globalDiags, ...oldLineDiags]);

        // --- 5. 計算完了後にアンダーラインを消去するタイマーをセット ---
        if (targetRanges.length > 0 && activeEditor && activeEditor.document.uri.toString() === uriStr) {
            decorationClearTimer = setTimeout(() => {
                activeEditor.setDecorations(calculatingDecorationType, []);
                decorationClearTimer = null;
            }, 500);
        }

    }, 300)); // 💡 300msの遅延後に実行
}

// 💡 以下を errorCheckerManager.ts の一番最後に追加（または既存のものと差し替え）
export function clearAllInitialScanStates() {
    initialScanDone.clear();
}

// 文書が実際に閉じられたときの後片付け。その文書のデバウンスタイマー、
// 初回スキャン記録、診断を消す。再び開けば初回スキャンからやり直す。
export function forgetDocumentDiagnostics(uri: vscode.Uri) {
    const uriString = uri.toString();
    const timer = debounceTimers.get(uriString);
    if (timer) {
        clearTimeout(timer);
        debounceTimers.delete(uriString);
    }
    initialScanDone.delete(uriString);
    diagnosticCollection?.delete(uri);
}