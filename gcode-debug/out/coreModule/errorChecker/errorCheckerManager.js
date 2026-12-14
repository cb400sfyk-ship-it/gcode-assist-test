"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.updateDiagnostics = updateDiagnostics;
exports.clearInitialScanState = clearInitialScanState;
exports.clearAllInitialScanStates = clearAllInitialScanStates;
//errorCheckerManager.ts
const vscode = require("vscode");
const memoryCache_1 = require("../../services/memoryCache");
const extension_1 = require("../../extension");
const validatorRegistry_1 = require("./validators/validatorRegistry");
const commentSpec_1 = require("../commentSpec");
// 💡 デバウンス用タイマーと、初回スキャン完了フラグの管理
const debounceTimers = new Map();
const initialScanDone = new Set();
// 💡 計算中を示すアンダーラインの装飾設定
const calculatingDecorationType = vscode.window.createTextEditorDecorationType({
    textDecoration: 'underline dotted #4CAF50'
});
let decorationClearTimer = null;
/**
 * バリデータのON/OFFを判定するヘルパー関数
 * 機種別JSON (settings.json の validators.<id>) と VS Code全体設定
 * (gcode.validators.<id>) のどちらか一方がOFFなら止まる。
 * settings.json に項目が無い場合は VS Code全体設定だけで決まる。
 */
function isValidatorEnabled(validatorId, machineSettings) {
    if (machineSettings?.validators && machineSettings.validators[validatorId] === false) {
        return false;
    }
    const globalConfig = vscode.workspace.getConfiguration('gcode.validators');
    return globalConfig.get(validatorId, true);
}
// 💡 forceFullScan 引数を追加 (手動ボタンからの強制実行用)
function updateDiagnostics(document, context, visibleRanges, forceFullScan = false) {
    const uriStr = document.uri.toString();
    // 💡 既存のタイマーをキャンセル（連続打鍵時の負荷軽減: デバウンス処理）
    if (debounceTimers.has(uriStr)) {
        clearTimeout(debounceTimers.get(uriStr));
    }
    if (decorationClearTimer) {
        clearTimeout(decorationClearTimer);
        decorationClearTimer = null;
    }
    const lines = document.getText().split('\n');
    const isFullScan = forceFullScan || !initialScanDone.has(uriStr) || !visibleRanges || visibleRanges.length === 0;
    // --- 計算中アンダーラインの即時表示 ---
    const activeEditor = vscode.window.activeTextEditor;
    let targetRanges = [];
    if (!isFullScan && visibleRanges && visibleRanges.length > 0 && activeEditor && activeEditor.document.uri.toString() === uriStr) {
        for (const r of visibleRanges) {
            const start = Math.max(0, r.start.line - 5);
            const end = Math.min(lines.length - 1, r.end.line + 5);
            targetRanges.push(new vscode.Range(start, 0, end, lines[end].length));
        }
        activeEditor.setDecorations(calculatingDecorationType, targetRanges);
    }
    debounceTimers.set(uriStr, setTimeout(() => {
        const { dict, settings, macroRules, parseErrorFiles, configErrors } = (0, memoryCache_1.loadDictionary)(document, context);
        const commentSpec = (0, commentSpec_1.parseCommentSpec)(macroRules);
        const newDiagnostics = [];
        if (isFullScan) {
            initialScanDone.add(uriStr); // 初回スキャン完了を記録
        }
        // --- 検査対象行の算出 (エコモード時のみ) ---
        const targetLines = new Set();
        if (!isFullScan && visibleRanges && visibleRanges.length > 0) {
            for (const r of visibleRanges) {
                const start = Math.max(0, r.start.line - 5);
                const end = Math.min(lines.length - 1, r.end.line + 5);
                for (let i = start; i <= end; i++) {
                    targetLines.add(i);
                }
            }
        }
        // --- グローバル検査の実行可否 ---
        // グローバル検査は文書全体の文脈が必要なため、エコモードでは通常スキップする。
        // ただし括弧の入れ子検査は全行走査でも軽量なので、行数が上限以下のファイルでは
        // 編集中も実行し、括弧エラーが保存するまで表示・解消されない問題を防ぐ。
        // 上限を超える巨大ファイルでは従来通りフルスキャン時のみ実行する（フリーズ防止）。
        const GLOBAL_ECO_SCAN_MAX_LINES = 10000;
        const runGlobalValidators = isFullScan || lines.length <= GLOBAL_ECO_SCAN_MAX_LINES;
        // --- 既存エラーの退避 (エコモード時のみ) ---
        let existingDiagnostics = [];
        if (!isFullScan && visibleRanges && visibleRanges.length > 0) {
            const oldDiags = extension_1.diagnosticCollection.get(document.uri) || [];
            existingDiagnostics = oldDiags.filter((d) => {
                // 辞書parse失敗の構成エラーは毎回再生成されるので引き継がない（重複防止）
                if (d.source === 'gcode-dictionary') {
                    return false;
                }
                // グローバル検査を再実行する場合は、古いグローバルエラーを引き継がない（再生成されるため）
                if (d.source === 'gcode-global') {
                    return !runGlobalValidators;
                }
                return !targetLines.has(d.range.start.line);
            });
        }
        // --- 1. バリデータの取得・ON/OFFフィルタリング・初期化 ---
        const activeLineValidators = (0, validatorRegistry_1.getLineValidators)().filter((v) => isValidatorEnabled(v.id, settings));
        const activeGlobalValidators = (0, validatorRegistry_1.getGlobalValidators)().filter((v) => isValidatorEnabled(v.id, settings));
        activeLineValidators.forEach((v) => v.prepare(settings, dict, macroRules));
        activeGlobalValidators.forEach((v) => v.prepare(settings, dict, macroRules));
        // --- 辞書parse失敗の構成エラー (No.102) ---
        // 空辞書として黙って進めず、1行目に表面化する。
        if (Array.isArray(parseErrorFiles) && parseErrorFiles.length > 0 && lines.length > 0) {
            for (const p of parseErrorFiles) {
                const d = new vscode.Diagnostic(new vscode.Range(0, 0, 0, lines[0].length), `[構成エラー] ${p.file}を読めません（${p.error}）。空辞書扱い。`, vscode.DiagnosticSeverity.Warning);
                d.source = 'gcode-dictionary';
                newDiagnostics.push(d);
            }
        }
        if (Array.isArray(configErrors) && configErrors.length > 0 && lines.length > 0) {
            for (const error of configErrors) {
                const d = new vscode.Diagnostic(new vscode.Range(0, 0, 0, lines[0].length), `[構成エラー] ${error}。`, vscode.DiagnosticSeverity.Warning);
                d.source = 'gcode-dictionary';
                newDiagnostics.push(d);
            }
        }
        // --- 2. グローバル群（全体検査）の実行 ---
        // 💡 巨大ファイルによるフリーズ防止のため、行数上限を超える場合はフルスキャン時のみ実行
        if (runGlobalValidators) {
            activeGlobalValidators.forEach((v) => {
                newDiagnostics.push(...v.validateDocument(lines, document.fileName.split(/[\\/]/).pop()));
            });
        }
        // --- 3. ライン群（1行ごとの高速検査）の実行 ---
        lines.forEach((lineText, index) => {
            // エコモード(visibleRanges)が指定されている場合、対象外の行はスキップ
            if (!isFullScan && visibleRanges && !targetLines.has(index)) {
                return;
            }
            // 💡 コメント内のマスク処理（文字数を維持したまま空白置換）
            // コメント形式は辞書宣言 (macro_rules expressions.brackets.comment) 駆動。
            // 宣言が無い辞書ではマスクしない（()や;の決め打ちに戻さない）。
            const maskedLineText = (0, commentSpec_1.maskComments)(lineText, commentSpec);
            activeLineValidators.forEach((v) => {
                // 生の lineText ではなく、マスク済みの maskedLineText をバリデータに渡す
                newDiagnostics.push(...v.validateLine(maskedLineText, index));
            });
        });
        // --- 4. 結果の統合と画面への反映 ---
        // 💡 VS Codeの1ファイルあたりのエラー表示上限（通常1000個）による「波線の消失」を防ぐため、
        // 優先順位をつけて配列を結合します。
        // 優先度: 1. 新規検知エラー(現在画面に映っているもの) > 2. グローバルエラー > 3. 古い画面外のエラー
        const globalDiags = existingDiagnostics.filter(d => d.source === 'gcode-global');
        const oldLineDiags = existingDiagnostics.filter(d => d.source !== 'gcode-global');
        extension_1.diagnosticCollection.set(document.uri, [...newDiagnostics, ...globalDiags, ...oldLineDiags]);
        // --- 5. 計算完了後にアンダーラインを消去するタイマーをセット ---
        if (targetRanges.length > 0 && activeEditor && activeEditor.document.uri.toString() === uriStr) {
            decorationClearTimer = setTimeout(() => {
                activeEditor.setDecorations(calculatingDecorationType, []);
                decorationClearTimer = null;
            }, 500);
        }
    }, 300)); // 💡 300msの遅延後に実行
}
// （オプション）ファイルが閉じられた時などにキャッシュをクリアする関数
function clearInitialScanState(document) {
    initialScanDone.delete(document.uri.toString());
}
// 💡 以下を errorCheckerManager.ts の一番最後に追加（または既存のものと差し替え）
function clearAllInitialScanStates() {
    initialScanDone.clear();
}
//# sourceMappingURL=errorCheckerManager.js.map