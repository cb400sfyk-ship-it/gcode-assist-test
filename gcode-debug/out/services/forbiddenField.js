"use strict";
// 禁止欄の登録名リスト。空白・カンマ入り名は二重引用符で囲む。
// 保留リストでも引用を保ち、保存時にだけ従来どおり文字列配列へ戻す。
Object.defineProperty(exports, "__esModule", { value: true });
exports.formatForbiddenNames = formatForbiddenNames;
exports.parseExcelForbiddenField = parseExcelForbiddenField;
exports.parseForbiddenList = parseForbiddenList;
function formatForbiddenNames(names, field) {
    return names.map(value => {
        const name = String(value);
        if (name.includes('"')) {
            throw new Error(`禁止欄が不正（${field}）: 二重引用符入り登録名「${name}」は禁止欄に入れられません。`);
        }
        return /[\s,]/.test(name) ? `"${name}"` : name;
    }).join(', ');
}
/** Excel欄。従来のスペース／カンマ区切りに、二重引用符の登録名を許す。 */
function parseExcelForbiddenField(raw, field) {
    const names = [];
    let i = 0;
    while (i < raw.length) {
        if (/[\s,]/.test(raw[i])) {
            i++;
            continue;
        }
        if (raw[i] === '"') {
            const close = raw.indexOf('"', i + 1);
            if (close === -1) {
                throw new Error(`禁止欄が不正（${field}）: 引用符が閉じていません。`);
            }
            const name = raw.substring(i + 1, close).trim();
            if (!name) {
                throw new Error(`禁止欄が不正（${field}）: 空の引用です。`);
            }
            if (close + 1 < raw.length && !/[\s,]/.test(raw[close + 1])) {
                throw new Error(`禁止欄が不正（${field}）: 引用の直後は区切りが必要です。`);
            }
            names.push(name);
            i = close + 1;
        }
        else {
            let end = i;
            while (end < raw.length && !/[\s,]/.test(raw[end])) {
                end++;
            }
            const name = raw.substring(i, end);
            if (name.includes('"')) {
                throw new Error(`禁止欄が不正（${field}）: 引用符の位置が不正です。`);
            }
            names.push(name);
            i = end;
        }
    }
    return formatForbiddenNames(names, field);
}
/**
 * 編集画面・保留リストの欄。引用外のカンマだけが区切りなので、
 * 従来の無引用の空白入り名もそのまま読める。
 */
function parseForbiddenList(raw, field) {
    const parts = [];
    let start = 0;
    let quoted = false;
    for (let i = 0; i < raw.length; i++) {
        if (raw[i] === '"') {
            quoted = !quoted;
        }
        else if (raw[i] === ',' && !quoted) {
            parts.push(raw.substring(start, i));
            start = i + 1;
        }
    }
    if (quoted) {
        throw new Error(`禁止欄が不正（${field}）: 引用符が閉じていません。`);
    }
    parts.push(raw.substring(start));
    const names = [];
    for (const part of parts) {
        const token = part.trim();
        if (!token) {
            continue;
        }
        if (token.startsWith('"') || token.endsWith('"')) {
            if (token.length < 2 || !token.startsWith('"') || !token.endsWith('"')
                || token.substring(1, token.length - 1).includes('"')) {
                throw new Error(`禁止欄が不正（${field}）: 引用符の位置が不正です。`);
            }
            const name = token.substring(1, token.length - 1).trim();
            if (!name) {
                throw new Error(`禁止欄が不正（${field}）: 空の引用です。`);
            }
            names.push(name);
        }
        else {
            if (token.includes('"')) {
                throw new Error(`禁止欄が不正（${field}）: 引用符の位置が不正です。`);
            }
            names.push(token);
        }
    }
    return names;
}
//# sourceMappingURL=forbiddenField.js.map