"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.parseExcel = parseExcel;
//importParser.ts
const ExcelJS = require("exceljs");
const varsDictionary_1 = require("./varsDictionary");
const userVariables_1 = require("./userVariables");
async function parseExcel(base64Data, fileName) {
    const items = [];
    // =========================================================================
    // 📁 JSONファイルのインポート処理
    // =========================================================================
    if (fileName && fileName.toLowerCase().endsWith('.json')) {
        try {
            const buffer = Buffer.from(base64Data, 'base64');
            const jsonText = buffer.toString('utf8');
            const jsonData = JSON.parse(jsonText);
            // ファイル名から拡張子を除いた文字列を絶対的な型（dictType）とする (例: "gcode.json" -> "gcode")
            const dictType = fileName.replace(/\.[^/.]+$/, "").toLowerCase();
            // varsの二層形式は entries/patterns 自体を項目にせず、軸文字なし
            // （axisLetters=[]）で全展開してから項目化する。保存側で雛形一致行が
            // 個別例外化されないよう、展開文は軸文字なし生成文に揃える。
            let sourceData = jsonData;
            // entries/patterns の片方だけ・型違いも二層形式の書き損じとして
            // 明示エラーにする（entries/patterns を項目として取り込まない）。
            if (dictType === 'vars' && jsonData && typeof jsonData === 'object'
                && ((0, varsDictionary_1.isTwoLayerVars)(jsonData) || 'entries' in jsonData || 'patterns' in jsonData)) {
                try {
                    sourceData = new varsDictionary_1.VarsDictionary(jsonData, []).expandAll();
                }
                catch (e) {
                    throw new Error(`vars二層形式が不正なため取込を中止しました: ${e?.message ?? e}`);
                }
            }
            // user_variables.json は平らな辞書ではない。トップレベルキー
            // (categories 等) を項目にせず、ユーザ変数タブと同じ表示エントリ
            // (code / title / desc) に展開する。区分 (カテゴリ定義 / 使い方メモ)
            // も引き継ぎ、保存時はそれぞれ元の定義ノード / usageNotes へ書き戻す。
            if (dictType === 'user_variables') {
                return (0, userVariables_1.buildUserVariableListEntries)(jsonData).map((entry, i) => ({
                    id: Date.now() + i,
                    dictType: dictType,
                    userVariableKind: entry.kind,
                    code: entry.code,
                    title: entry.title,
                    desc: entry.desc,
                    example: '', customColor: '',
                    formatRequired: '', formatPreRequired: '', formatPreOptional: '',
                    formatPostRequired: '', formatOptional: '', formatSuffix: '', formatRequireOneOf: '',
                    conflictsAnywhere: '', conflictsPreForbidden: '', conflictsPostForbidden: '',
                    conflictsAlone: false,
                    macroArgsRequired: '', macroArgsOptional: '', macroArgsAllowedValues: '',
                    checkSpace: false,
                    labelPrefix: '',
                }));
            }
            let index = 0;
            for (const key in sourceData) {
                // システム固有の設定用キーは除外
                if (key === 'blocks' || key === 'settings') {
                    continue;
                }
                const val = sourceData[key];
                items.push({
                    id: Date.now() + index++,
                    dictType: dictType, // 推測せず、ファイル名から抽出した文字を全件に確定付与
                    code: key,
                    title: val.title || '',
                    desc: val.desc || '',
                    // 💡 新規追加：記入例と色指定の読み取り（JSONインポート時）
                    example: val.example || '',
                    customColor: val.customColor || '',
                    // 各種階層フォーマットを保留リスト用のフラットな項目に一時変換
                    formatRequired: val.format?.required || '',
                    formatPreRequired: val.format?.preRequired || '',
                    formatPreOptional: val.format?.preOptional || '',
                    formatPostRequired: val.format?.postRequired || '',
                    formatOptional: val.format?.optional || '',
                    formatSuffix: val.format?.suffix || '',
                    formatRequireOneOf: val.format?.requireOneOf || '',
                    // カンマ区切りの文字列に戻す
                    conflictsAnywhere: Array.isArray(val.conflicts?.anywhere) ? val.conflicts.anywhere.join(', ') : (val.conflicts?.anywhere || ''),
                    conflictsPreForbidden: Array.isArray(val.conflicts?.preForbidden) ? val.conflicts.preForbidden.join(', ') : (val.conflicts?.preForbidden || ''),
                    conflictsPostForbidden: Array.isArray(val.conflicts?.postForbidden) ? val.conflicts.postForbidden.join(', ') : (val.conflicts?.postForbidden || ''),
                    conflictsAlone: !!val.conflicts?.alone,
                    // マクロ引数
                    macroArgsRequired: val.macroArgs?.required || '',
                    macroArgsOptional: val.macroArgs?.optional || '',
                    macroArgsAllowedValues: (() => {
                        if (!val.macroArgs?.allowedValues) {
                            return '';
                        }
                        // JSONの連想配列を "A(1, 2), B(3, 4)" 形式の文字列に戻してUIへ渡す
                        return Object.entries(val.macroArgs.allowedValues)
                            .map(([k, v]) => `${k}(${v.join(', ')})`)
                            .join(', ');
                    })(),
                    checkSpace: !!val.checkSpace,
                    // 旧ラベル設定（settings側へ移行済み）。残っていれば保存時に表面化させるため保持する
                    labelPrefix: val.label?.prefix || '',
                });
            }
            return items;
        }
        catch (e) {
            // 二層形式の不正は原因が分かるよう、そのまま表面化する
            if (e instanceof Error && e.message.startsWith('vars二層形式が不正')) {
                throw e;
            }
            throw new Error('JSONファイルのパースに失敗しました。');
        }
    }
    // =========================================================================
    // 📊 Excelファイルのインポート処理
    // =========================================================================
    const workbook = new ExcelJS.Workbook();
    const buffer = Buffer.from(base64Data, 'base64');
    await workbook.xlsx.load(buffer);
    const worksheet = workbook.worksheets[0];
    if (!worksheet) {
        return [];
    }
    const headers = [];
    worksheet.getRow(1).eachCell((cell, colNumber) => {
        headers[colNumber] = cell.value ? cell.value.toString().trim() : '';
    });
    let rowNumber = 2;
    worksheet.eachRow((row, rowNum) => {
        if (rowNum === 1) {
            return;
        }
        const getValueByHeader = (headerName) => {
            const colIndex = headers.indexOf(headerName);
            if (colIndex === -1) {
                return '';
            }
            const cell = row.getCell(colIndex);
            return cell.value ? cell.value.toString().trim() : '';
        };
        // 先頭スペースが意味を持つ欄（マクロ必須の " N" = スペース必須）用に未trim取得
        const getRawValueByHeader = (headerName) => {
            const colIndex = headers.indexOf(headerName);
            if (colIndex === -1) {
                return '';
            }
            const cell = row.getCell(colIndex);
            return cell.value ? cell.value.toString().trimEnd() : '';
        };
        const code = getValueByHeader('コード名').toUpperCase().trim();
        const title = getValueByHeader('タイトル').trim();
        if (code && title) {
            const item = {
                dictType: getValueByHeader('辞書タイプ').toLowerCase().trim(),
                // ユーザ変数の区分。使い方メモ / カテゴリ定義 (英語表記も可)。
                // 空欄は未指定 (保存側で既存対応付け→無ければ使い方メモ新規)。
                // 不正値はそのまま渡し、保存時に明示エラーにする。
                userVariableKind: (() => {
                    const raw = getValueByHeader('ユーザ変数区分').trim();
                    if (raw === '使い方メモ' || raw.toLowerCase() === 'usagenote') {
                        return 'usageNote';
                    }
                    if (raw === 'カテゴリ定義' || raw.toLowerCase() === 'definition') {
                        return 'definition';
                    }
                    return raw;
                })(),
                code: code,
                title: title,
                desc: getValueByHeader('説明').trim(),
                // 💡 新規追加：記入例の読み取り（Excelインポート時）
                example: getValueByHeader('記入例').trim(),
                formatRequired: getValueByHeader('必須引数').trim(),
                formatPreRequired: getValueByHeader('前必須').trim(),
                formatPreOptional: getValueByHeader('前任意').trim(),
                formatPostRequired: getValueByHeader('後必須').trim(),
                formatOptional: getValueByHeader('後任意').trim(),
                formatSuffix: getValueByHeader('最後尾').trim(),
                formatRequireOneOf: getValueByHeader('最低1つ選択必須').trim(),
                // Excel上でスペース区切りで入力された禁止コードを、カンマ区切りに自動置換
                conflictsAnywhere: getValueByHeader('行内禁止').replace(/\s+/g, ', ').trim(),
                conflictsPreForbidden: getValueByHeader('前禁止').replace(/\s+/g, ', ').trim(),
                conflictsPostForbidden: getValueByHeader('後禁止').replace(/\s+/g, ', ').trim(),
                conflictsAlone: getValueByHeader('単独行のみ').toUpperCase().trim() === 'TRUE',
                // マクロ引数
                macroArgsRequired: getRawValueByHeader('マクロ必須'), // 先頭スペース保持（飛び先スペース必須の表現）
                macroArgsOptional: getValueByHeader('マクロ任意').trim(),
                macroArgsAllowedValues: getValueByHeader('マクロ値制限').trim(),
                checkSpace: getValueByHeader('スペースチェック').toUpperCase().trim() === 'TRUE',
                // 旧ラベル形式列（settings側へ移行済み）。値があれば保存時に表面化させる
                labelPrefix: getValueByHeader('ラベル接頭辞').trim()
                    || ((getValueByHeader('ラベル飛び先接頭辞') || getValueByHeader('ラベルスペース必須')).toUpperCase().trim() === 'TRUE' ? '(旧形式)' : ''),
                id: Date.now() + rowNumber
            };
            // 辞書タイプはExcelの「辞書タイプ」欄の明示値のみ。空欄でも
            // コードの頭文字から補完しない（空のまま保留リストに残し、
            // 保存時に明示エラーとして表面化させる）。
            items.push(item);
        }
        rowNumber++;
    });
    return items;
}
//# sourceMappingURL=importParser.js.map