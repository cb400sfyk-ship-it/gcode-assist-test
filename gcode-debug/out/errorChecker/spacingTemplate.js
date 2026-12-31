"use strict";
// spacingTemplate.ts
// 辞書の format 記述と macroArgs 宣言を読むための純粋関数群。
// カンマが項目の区切り、スペースは文字そのもの（書かれたスペース）
// として解釈する。VS Code API に依存しないので、単体テストが可能。
// 間隔の測定はしない（スペースの問いは、スペース込みの形との
// 比べ直しで答える。commandFormatValidator のスペース照合）。
Object.defineProperty(exports, "__esModule", { value: true });
exports.splitCommaList = splitCommaList;
exports.brokenMacroArgsListFields = brokenMacroArgsListFields;
exports.readMacroArgs = readMacroArgs;
exports.parseTemplateFragment = parseTemplateFragment;
/** カンマ区切りのリスト文字列を項目配列にする（各項目の前後スペースは除去、項目内のスペースは保持） */
function splitCommaList(str) {
    if (!str) {
        return [];
    }
    return str.split(',').map(s => s.trim()).filter(s => s.length > 0);
}
/**
 * macroArgs のカンマ区切り欄で、宣言があるのに文字列でないものを返す。
 * 対象は required／optional だけ。macroArgs 自体や allowedValues 等の
 * 別の破損はここでは正常・異常とも決めず、従来の読み取りに残す。
 */
function brokenMacroArgsListFields(macroArgs) {
    if (!macroArgs || typeof macroArgs !== 'object') {
        return [];
    }
    const mac = macroArgs;
    return ['required', 'optional'].filter(field => field in mac && mac[field] !== undefined && typeof mac[field] !== 'string');
}
/**
 * macroArgs 宣言の共有の読み。宣言が無い、または欄が壊れている
 * 宣言は使えないものとして undefined を返す。壊れていることの
 * 通知自体は brokenMacroArgsListFields を使う側の仕事。
 */
function readMacroArgs(macroArgs) {
    if (!macroArgs || typeof macroArgs !== 'object') {
        return undefined;
    }
    if (brokenMacroArgsListFields(macroArgs).length > 0) {
        return undefined;
    }
    const mac = macroArgs;
    return {
        required: splitCommaList(mac.required),
        optional: splitCommaList(mac.optional),
        allowedValues: mac.allowedValues || {}
    };
}
/** テンプレート文字列を項目とスペース列に分解する */
function parseTemplateFragment(str) {
    const items = [];
    const gaps = [];
    let buf = '';
    for (const piece of str.split(',')) {
        const lead = piece.match(/^ */)?.[0] ?? '';
        const trail = piece.match(/ *$/)?.[0] ?? '';
        const core = piece.trim();
        buf += lead;
        if (core) {
            items.push(core);
            gaps.push(buf);
            buf = trail;
        }
        else {
            buf += trail;
        }
    }
    gaps.push(buf);
    return { items, gaps };
}
//# sourceMappingURL=spacingTemplate.js.map