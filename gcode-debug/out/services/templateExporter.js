"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.exportExcelTemplate = exportExcelTemplate;
//templateExporter.ts
const vscode = require("vscode");
const ExcelJS = require("exceljs");
const fs = require("fs");
async function exportExcelTemplate() {
    const uri = await vscode.window.showSaveDialog({
        title: 'インポート用Excel雛形の保存',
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
    sheet2.addRow(["項目名", "ルールの説明", "記述例・値の入れ方"]);
    const guideHeader = sheet2.getRow(1);
    guideHeader.height = 25;
    guideHeader.font = { bold: true, color: { argb: 'FFFFFFFF' }, name: 'Meiryo' };
    guideHeader.eachCell((cell) => {
        cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF595959' } };
        cell.alignment = { vertical: 'middle', horizontal: 'center' };
    });
    const rules = [
        ["辞書タイプ", "【gcode / mcode / vars / funcs / mnemonics / user_variables】のいずれかを小文字で入力（必須。空欄の項目があると保存が中止されます）。user_variables で保存できるのは説明だけです。ローカル/コモン変数の動作・範囲は制御盤で決まっており、登録では変わりません。他の欄は空欄にすること", "gcode"],
        ["ユーザ変数区分", "辞書タイプが user_variables の行だけに使う区分。【使い方メモ】は個別変数（例 #500）に対してユーザが独自に決めた使い方の説明で、新規追加できます。【カテゴリ定義】は既存のカテゴリ定義のタイトル/説明の書き戻しで、コード名はユーザ変数タブの表示コードにすること。空欄の場合は既存項目への対応付けを試し、対応が無ければ使い方メモとして新規追加します", "使い方メモ"],
        ["コード名", "検査対象となるNCコード。アルファベットは大文字小文字を問いません", "G65"],
        ["タイトル", "ポップアップに表示されるコードの簡易名称", "マクロ呼び出し"],
        ["説明", "ポップアップに表示されるコードの詳細な機能解説", "指定したカスタムマクロプログラムを引数を伴って呼び出します。"],
        ["記入例", "ヒント画面のフォーマット領域に色付きで表示される具体的なコードの記述例", "G65 P1000 A1.0 B2.0"], // 💡 新規追加
        ["必須引数", "コマンドの直後に必ず記述が必要な引数（複数指定はカンマ区切り）", "P"],
        ["前必須 / 後必須", "コードの「前」または「後」に必ず記述が必要な引数（複数指定はカンマ区切り）", "後必須に「X,Y,Z」と書くと、G01の後にXYZが必須になります"],
        ["前任意 / 後任意", "コードの「前」または「後」に記述してもよい任意の引数（複数指定はカンマ区切り）", "X,Y,Z"],
        ["最後尾", "ブロック（行）の最後に配置しなければならない引数", "K"],
        ["最低1つ選択必須", "指定した引数グループの中から、どれか1つ以上が必ず書かれていなければならない制約（カンマ区切り）", "X,Y,Z （この場合、X, Y, Zのいずれか1つ以上の記述が必須）"],
        ["行内禁止", "同じ行の中に同時に書いてはいけない禁止コード（複数指定はスペース区切り）", "M04 M05 （M03と同時に書けないコードなどを指定）"],
        ["前禁止 / 後禁止", "コードの直前、または直後に書いてはいけないコード（複数指定はスペース区切り）", "G01"],
        ["単独行のみ", "その行にコードを単独でしか記述できないように制限する場合「TRUE」にする（通常はFALSE）", "TRUE / FALSE"],
        ["マクロ必須", "マクロコマンド呼び出し時に、必須となるローカル引数アルファベット（カンマ区切り）", "A,B (AとBの引数記述を必須にする)"],
        ["マクロ任意", "マクロコマンド呼び出し時に、記述してもよい任意のアドレス。これ以外の未定義アドレスが書かれると厳格エラーになります", "I,J,K"],
        ["マクロ値制限", "特定の引数アドレスに対して、代入可能な数値を制限(Enum制限)します。1つのセルの中にカンマ区切りで複数アドレス指定可能です", "A(1, 2, 3), B(4, 5)"],
        ["スペースチェック", "「TRUE」にすると、必須引数などの記述をスペースの有無・個数まで辞書の記述通りか照合します。カンマ区切りの記述の中に書いたスペースが、そのまま正解のスペースになります", "TRUE / FALSE"],
        ["飛び先ラベル引数（マクロ必須欄の使い方）", "GOTO等の飛び先は専用項目ではなくマクロ必須／任意欄の書き方で表します。ラベル接頭辞そのもの（例 N）=ラベル形式・接頭辞必須、先頭スペース付き（例 半角スペース+N）=スペース必須、0=数字形式、#=変数形式、[]=式形式。ラベル自体の形式（接頭辞・文字種・桁数）は settings.json の labels に記述します（Excel列はありません）。桁位置別の文字種は labels 要素の positionCharsets（charset と同じ記法の配列、配列より長い桁は最後の要素を繰り返す）で表します", " N（OSP形式） / 0（FANUC形式、任意欄に # , []）"],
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
        vscode.window.showInformationMessage('インポート用Excel雛形をエクスポートしました。');
    }
    catch (error) {
        vscode.window.showErrorMessage('雛形の保存に失敗しました: ' + error.message);
    }
}
//# sourceMappingURL=templateExporter.js.map