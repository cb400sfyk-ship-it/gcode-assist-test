"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.dictionaryJsonEncodings = dictionaryJsonEncodings;
exports.dictionaryLanguageId = dictionaryLanguageId;
exports.decodeProgramText = decodeProgramText;
exports.parseDictionaryJson = parseDictionaryJson;
exports.readDictionaryJsonObject = readDictionaryJsonObject;
// dictionaryJson.ts
// 既存辞書JSONの文字コード判定。読込 (memoryCache) と保存・編集画面で
// 同じ判定を使う。保存側だけ非厳密UTF-8で読むと、Shift_JISや不正バイト列の
// 既存辞書へ1件保存しただけで他項目まで置換文字へ化けて上書きされる。
const fs = require("fs");
const iconv = require("iconv-lite");
const util_1 = require("util");
const environmentResolver_1 = require("../coreModule/environmentResolver");
/** 候補は厳密UTF-8、次に言語の宣言文字コード (A-20の判定) */
function dictionaryJsonEncodings(languageId) {
    return ['utf8', (0, environmentResolver_1.getLanguageEncoding)(languageId)]
        .filter((value, index, self) => self.indexOf(value) === index);
}
/** data/ 相対フォルダの先頭が言語ID */
function dictionaryLanguageId(relativeDir) {
    return relativeDir.replace(/\\/g, '/').split('/').filter(s => s !== '' && s !== '.')[0] ?? '';
}
// 文字コード名から復号器を選ぶ所は辞書とプログラム本文で共有する。
// 辞書 (fatal) は不正バイト列を置換文字へ化けさせず例外にする。UTF系は
// fatal な TextDecoder で判定し、正しい符号化中の意図的U+FFFDはそのまま
// 受ける (UTF-8のBOMは TextDecoder が外す)。それ以外は iconv の置換文字を
// 不正の印とする (Shift_JISの途切れ・Windows-1252の未定義バイト等。
// これらの文字コードにU+FFFD自体の符号化は無い)。
// プログラム本文 (非fatal) は不正バイト列を置換文字のまま返す。
// 未知の文字コード名は iconv が例外にする (辞書側の文言も従来通り)。
function decodeBytes(bytes, encoding, fatal) {
    const normalized = encoding.toLowerCase().replace(/[-_]/g, '');
    if (normalized === 'utf8' || normalized === 'utf8bom') {
        return new util_1.TextDecoder('utf-8', { fatal }).decode(bytes);
    }
    if (normalized === 'utf16le' || normalized === 'utf16be') {
        return new util_1.TextDecoder(normalized === 'utf16le' ? 'utf-16le' : 'utf-16be', { fatal }).decode(bytes);
    }
    const text = iconv.decode(bytes, encoding);
    if (fatal && text.includes('\uFFFD')) {
        throw new Error('不正なバイト列');
    }
    return text;
}
function decodeStrict(buffer, encoding) {
    return decodeBytes(buffer, encoding, true);
}
/**
 * プログラム本文を、その言語の宣言文字コードで非fatalに復号する。
 * 候補を推測して切り替えず、不正バイト列は置換文字のまま返す。
 * 未知の文字コード名は例外。
 */
function decodeProgramText(languageId, bytes) {
    return decodeBytes(bytes, (0, environmentResolver_1.getLanguageEncoding)(languageId), false);
}
/** 候補の順に厳密デコード＋JSON parse。全候補で読めなければ原因を添えて例外 */
function parseDictionaryJson(buffer, encodings) {
    const causes = [];
    for (const enc of encodings) {
        try {
            return JSON.parse(decodeStrict(buffer, enc));
        }
        catch (e) {
            causes.push(`${enc}: ${e?.message ?? e}`);
        }
    }
    throw new Error(causes.join(' / '));
}
/**
 * 既存辞書JSONをオブジェクトとして読む。読めなければ場所と原因を添えて
 * 例外にし、呼び出し側は保存全体を中止する (化けた内容で上書きしない)。
 */
function readDictionaryJsonObject(filePath, languageId) {
    let parsed;
    try {
        parsed = parseDictionaryJson(fs.readFileSync(filePath), dictionaryJsonEncodings(languageId));
    }
    catch (e) {
        throw new Error(`${filePath}: ${e?.message ?? e}`);
    }
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
        throw new Error(`${filePath}: JSONのトップレベルがオブジェクトではありません`);
    }
    return parsed;
}
//# sourceMappingURL=dictionaryJson.js.map