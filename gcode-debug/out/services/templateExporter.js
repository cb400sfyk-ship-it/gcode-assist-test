"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.exportExcelTemplate = exportExcelTemplate;
//templateExporter.ts
const vscode = require("vscode");
const ExcelJS = require("exceljs");
const fs = require("fs");
async function exportExcelTemplate() {
    const uri = await vscode.window.showSaveDialog({
        title: 'Excel雛形を保存',
        defaultUri: vscode.Uri.file('dictionary_template.xlsx'),
        filters: { 'Excel files': ['xlsx'] }
    });
    if (!uri) {
        return;
    } // キャンセル時
    const workbook = new ExcelJS.Workbook();
    // =========================================================================
    // 📊 第1シート：辞書データ入力
    // =========================================================================
    const sheet1 = workbook.addWorksheet('辞書データ入力');
    const headers = [
        "辞書タイプ", "コード名", "タイトル", "説明", "記入例", "必須引数",
        "前必須", "前任意", "後必須", "後任意", "最後尾",
        "最低1つ選択必須", "行内禁止", "前禁止", "後禁止", "単独行のみ",
        "マクロ必須", "マクロ任意", "マクロ値制限", "スペースチェック", "ユーザ変数区分",
    ];
    sheet1.addRow(headers);
    // ヘッダー行の装飾（スタイリッシュなネイビーブルーの背景に白文字、中央揃え）
    const headerRow = sheet1.getRow(1);
    headerRow.height = 25;
    headerRow.font = { bold: true, color: { argb: 'FFFFFFFF' }, name: 'Meiryo' };
    headerRow.eachCell((cell) => {
        cell.fill = {
            type: 'pattern',
            pattern: 'solid',
            fgColor: { argb: 'FF1F4E78' }
        };
        cell.alignment = { vertical: 'middle', horizontal: 'center' };
    });
    // データの入力枠を広く見せるための幅設定
    sheet1.columns = headers.map(() => ({ width: 18 }));
    // =========================================================================
    // 📖 第2シート：記述ルール説明（マニュアル）
    // =========================================================================
    const sheet2 = workbook.addWorksheet('記述ルール説明');
    // ガイド用ヘッダー
    sheet2.addRow(["項目", "説明", "例"]);
    const guideHeader = sheet2.getRow(1);
    guideHeader.height = 25;
    guideHeader.font = { bold: true, color: { argb: 'FFFFFFFF' }, name: 'Meiryo' };
    guideHeader.eachCell((cell) => {
        cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF595959' } };
        cell.alignment = { vertical: 'middle', horizontal: 'center' };
    });
    const rules = [
        ["辞書タイプ", "gcode／mcode／vars／funcs／mnemonics／user_variables（必須）。user_variablesは説明のみ、他欄は空欄", "gcode"],
        ["ユーザ変数区分", "user_variablesのみ。使い方メモ=個別変数（新規可）。カテゴリ定義=既存定義の書戻し。空欄=既存照合、無ければ使い方メモ", "使い方メモ"],
        ["コード名", "NCコード", "G65"],
        ["タイトル", "名称", "マクロ呼び出し"],
        ["説明", "説明", "カスタムマクロ呼出し"],
        ["記入例", "記述例", "G65 P1000 A1.0 B2.0"], // 💡 新規追加
        ["必須引数", "直後の必須引数（カンマ区切り）", "P"],
        ["前必須 / 後必須", "前／後の必須引数（カンマ区切り）", "X,Y,Z"],
        ["前任意 / 後任意", "前／後の任意引数（カンマ区切り）", "X,Y,Z"],
        ["最後尾", "行末の引数", "K"],
        ["最低1つ選択必須", "いずれか1つ以上（カンマ区切り）", "X,Y,Z"],
        ["行内禁止", "同行禁止（スペース区切り）", "M04 M05"],
        ["前禁止 / 後禁止", "直前／直後禁止（スペース区切り）", "G01"],
        ["単独行のみ", "単独行のみならTRUE", "TRUE / FALSE"],
        ["マクロ必須", "必須引数（カンマ区切り）", "A,B"],
        ["マクロ任意", "任意引数。これ以外の未定義アドレスはエラー", "I,J,K"],
        ["マクロ値制限", "引数ごとの値制限", "A(1, 2, 3), B(4, 5)"],
        ["スペースチェック", "TRUEでスペースの有無・個数も照合", "TRUE / FALSE"],
        ["飛び先（マクロ必須欄）", "接頭辞（N等）=ラベル、先頭スペース=スペース必須、0=数字、#=変数、[]=式、<>=裸式、A-Z=文字列。ラベル形式はsettings.json labels（positionCharsets／charsetSequence併用不可、minValue、trailingSpaceOrTabRequired、reservedBodyPrefixes）", " N（OSP形式） / 0（FANUC形式、任意欄に # , []）"],
    ];
    rules.forEach(r => sheet2.addRow(r));
    sheet2.columns = [
        { width: 20 },
        { width: 70 },
        { width: 45 }
    ];
    // 格子状に罫線を設定
    [sheet1, sheet2].forEach(sheet => {
        sheet.eachRow((row, rowNum) => {
            row.eachCell((cell) => {
                cell.border = {
                    top: { style: 'thin', color: { argb: 'FFD9D9D9' } },
                    left: { style: 'thin', color: { argb: 'FFD9D9D9' } },
                    bottom: { style: 'thin', color: { argb: 'FFD9D9D9' } },
                    right: { style: 'thin', color: { argb: 'FFD9D9D9' } }
                };
                if (rowNum > 1) {
                    cell.font = { name: 'Meiryo', size: 10 };
                }
            });
        });
    });
    try {
        const buffer = await workbook.xlsx.writeBuffer();
        fs.writeFileSync(uri.fsPath, Buffer.from(buffer));
        vscode.window.showInformationMessage('Excel雛形を保存済み。');
    }
    catch (error) {
        vscode.window.showErrorMessage('雛形保存失敗: ' + error.message);
    }
}
//# sourceMappingURL=templateExporter.js.map