// 記入例の保存形式。
// exampleStyle が無ければ example は本文そのもの（改行・|・\ を含む）。
// 色付きのときだけ | で部分を分け、本文の \ と | は \\ と \| に逃がす。
// 既存の色付き記入例は従来どおり | 区切りとして読める。

export interface ExamplePart {
    text: string;
    sid: string;
}

export function decodeExampleParts(
    example: string | null | undefined,
    exampleStyle: string | null | undefined
): ExamplePart[] {
    if (!example) { return []; }
    const normalized = example.replace(/\r\n?/g, '\n');
    if (!exampleStyle) { return [{ text: normalized, sid: '0' }]; }

    const texts = [''];
    for (let i = 0; i < normalized.length; i++) {
        const ch = normalized[i];
        const next = normalized[i + 1];
        if (ch === '\\' && (next === '|' || next === '\\')) {
            texts[texts.length - 1] += next;
            i++;
        } else if (ch === '|') {
            texts.push('');
        } else {
            texts[texts.length - 1] += ch;
        }
    }
    return texts.map((text, i) => ({ text, sid: exampleStyle[i] || '0' }));
}

export function encodeExampleParts(parts: ExamplePart[]): { example: string; exampleStyle: string } {
    const merged: ExamplePart[] = [];
    for (const part of parts) {
        const text = (part.text || '').replace(/\r\n?/g, '\n');
        if (!text) { continue; }
        const sid = part.sid || '0';
        const last = merged[merged.length - 1];
        if (last && last.sid === sid) { last.text += text; }
        else { merged.push({ text, sid }); }
    }
    if (merged.length === 0) { return { example: '', exampleStyle: '' }; }
    if (merged.every(part => part.sid === '0')) {
        return { example: merged.map(part => part.text).join(''), exampleStyle: '' };
    }
    return {
        example: merged.map(part => part.text.replace(/\\/g, '\\\\').replace(/\|/g, '\\|')).join('|'),
        exampleStyle: merged.map(part => part.sid).join('')
    };
}

export function examplePlainText(
    example: string | null | undefined,
    exampleStyle: string | null | undefined
): string {
    return decodeExampleParts(example, exampleStyle).map(part => part.text).join('');
}

// Webview でも同じ形式判定を使う。上の関数は外部変数を参照しない。
export const exampleFormatWebviewScript = [decodeExampleParts, encodeExampleParts, examplePlainText]
    .map(fn => fn.toString()).join('\n');

// 記入例のスタイル定義（色付け・ヒント・編集画面が共通で使う）
export const exampleStyleMap = {
    "0": {
        color: "auto",
        name: ""
    },
    "1": {
        color: "#ffffff",
        name: ""
    },
    "2": {
        color: "#b80000",
        name: ""
    },
    "3": {
        color: "#b86800",
        name: ""
    },
    "4": {
        color: "#b8b800",
        name: ""
    },
    "5": {
        color: "#06b800",
        name: ""
    },
    "6": {
        color: "#009cb8",
        name: ""
    },
    "7": {
        color: "#0025b8",
        name: ""
    },
    "8": {
        color: "#7500b8",
        name: ""
    },
    "9": {
        color: "#000000",
        name: ""
    },
    "A": {
        color: "#000000",
        name: ""

    }
};
