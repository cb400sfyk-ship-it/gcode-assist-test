"use strict";
// 記入例の保存形式。
// exampleStyle が無ければ example は本文そのもの（改行・|・\ を含む）。
// 色付きのときだけ | で部分を分け、本文の \ と | は \\ と \| に逃がす。
// 既存の色付き記入例は従来どおり | 区切りとして読める。
Object.defineProperty(exports, "__esModule", { value: true });
exports.exampleFormatWebviewScript = void 0;
exports.decodeExampleParts = decodeExampleParts;
exports.encodeExampleParts = encodeExampleParts;
exports.examplePlainText = examplePlainText;
function decodeExampleParts(example, exampleStyle) {
    if (!example) {
        return [];
    }
    const normalized = example.replace(/\r\n?/g, '\n');
    if (!exampleStyle) {
        return [{ text: normalized, sid: '0' }];
    }
    const texts = [''];
    for (let i = 0; i < normalized.length; i++) {
        const ch = normalized[i];
        const next = normalized[i + 1];
        if (ch === '\\' && (next === '|' || next === '\\')) {
            texts[texts.length - 1] += next;
            i++;
        }
        else if (ch === '|') {
            texts.push('');
        }
        else {
            texts[texts.length - 1] += ch;
        }
    }
    return texts.map((text, i) => ({ text, sid: exampleStyle[i] || '0' }));
}
function encodeExampleParts(parts) {
    const merged = [];
    for (const part of parts) {
        const text = (part.text || '').replace(/\r\n?/g, '\n');
        if (!text) {
            continue;
        }
        const sid = part.sid || '0';
        const last = merged[merged.length - 1];
        if (last && last.sid === sid) {
            last.text += text;
        }
        else {
            merged.push({ text, sid });
        }
    }
    if (merged.length === 0) {
        return { example: '', exampleStyle: '' };
    }
    if (merged.every(part => part.sid === '0')) {
        return { example: merged.map(part => part.text).join(''), exampleStyle: '' };
    }
    return {
        example: merged.map(part => part.text.replace(/\\/g, '\\\\').replace(/\|/g, '\\|')).join('|'),
        exampleStyle: merged.map(part => part.sid).join('')
    };
}
function examplePlainText(example, exampleStyle) {
    return decodeExampleParts(example, exampleStyle).map(part => part.text).join('');
}
// Webview でも同じ形式判定を使う。上の関数は外部変数を参照しない。
exports.exampleFormatWebviewScript = [decodeExampleParts, encodeExampleParts, examplePlainText]
    .map(fn => fn.toString()).join('\n');
//# sourceMappingURL=exampleFormat.js.map