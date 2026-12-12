//fingerprintWorker.ts
import { parentPort } from 'worker_threads';

// ==========================================
// 指紋抽出（汎用トークン方式）
// ==========================================
// 固定の特徴抽出表は持たない（2026-12-12 雄一「まずは削除、制御盤により
// パターンが変わること自体が指紋」）。変数形式・制御キーワード・括弧式・
// コメント記法・主コード文字を事前に決めず、行を汎用にトークン化して拾う。
// どのトークン／行骨格が現れるか自体が制御盤の個性であり、共通するものは
// 学習で育つ global_blacklist と IDF が落としていく。
//
// 骨格化の規則（制御盤知識なしの一般規則のみ）:
// - 英字語（IF, WHILE, CYCL, DEF, コメント内単語など）はそのまま
// - 数字の並びは '#' に潰す（VC1→VC#, #100→##, R10→R#）
// - ただし文書内で繰り返し現れる「1文字＋整数」は数値を保持する
//   （G01, M30 のようなコードは繰り返すが、座標値 X10.5 や一度きりの
//    数値は骨格化される）。ゼロ埋めは2桁に統一（G1→G01）
// - 文字列リテラルは中身を捨てて ["*"] の形だけ
// - 行全体のトークン骨格列も1つの指紋にする（[N# G01 X# Y#] の形）
// コメントの除去もしない。コメント記号も通常トークンとして拾い、
// コメント内単語も通常の英字語として指紋化される。

// 処理を強制終了する指紋の収集上限（Early Exit）は、設定値から動的に受け取ります。

const TOKEN_REGEX = /"[^"]*"|#<[^>]*>|[#$%@][A-Z0-9_]*|[A-Z][A-Z0-9_]*(?:\.\d+)?|\d+(?:\.\d*)?|\.\d+|==|<=|>=|<>|<<|>>|:=|\+=|-=|\*=|\/=|!=|&&|\|\||[^\sA-Z0-9]/g;
const SINGLE_LETTER_INT_REGEX = /^([A-Z])(\d+)$/;

/** トークン1個を骨格化する。exactCodes は数値を保持するトークンの集合 */
function skeletonize(token: string, exactCodes: Set<string>): string {
    if (token.startsWith('"')) { return '"*"'; }
    if (token.startsWith('#<')) { return '#<*>'; }
    const single = token.match(SINGLE_LETTER_INT_REGEX);
    if (single && exactCodes.has(token)) {
        // ゼロ埋め統一: G1 と G01 を同じ指紋にする
        return `${single[1]}${single[2].padStart(2, '0')}`;
    }
    // 数字の並び（小数部含む）を '#' に潰す
    return token.replace(/\d+(?:\.\d+)?/g, '#').slice(0, 32);
}

// メインスレッドからのメッセージ受信リスナー
parentPort?.on('message', (message: { text: string; maxFingerprints: number; globalBlacklist?: string[] }) => {
    const lines = message.text.split('\n');
    const fingerprints = new Set<string>();
    const transitionCounts: { [sequence: string]: number } = {};

    // 学習で育つ動的ブラックリスト（指紋タグレベル）
    const blacklistFingerprints = new Set<string>(message.globalBlacklist || []);

    const REQUIRED_FINGERPRINTS = message.maxFingerprints;

    // Bigram（遷移パターン）追跡用: 直前に検出した指紋を保持する
    let previousFingerprint: string | null = null;

    const addFingerprint = (fp: string): void => {
        if (blacklistFingerprints.has(fp)) { return; }

        fingerprints.add(fp);
        if (previousFingerprint !== null && previousFingerprint !== fp) {
            const transitionKey = `${previousFingerprint}→${fp}`;
            transitionCounts[transitionKey] = (transitionCounts[transitionKey] || 0) + 1;
        }
        previousFingerprint = fp;
    };

    // 1パス目: 全行をトークン化し、「1文字＋整数」の出現回数を数える。
    // 繰り返すものだけ数値を保持し、一度きりの数値は骨格化する。
    const tokenizedLines: string[][] = lines.map(line =>
        line.toUpperCase().match(TOKEN_REGEX) || []);
    const singleLetterIntCounts = new Map<string, number>();
    for (const tokens of tokenizedLines) {
        for (const token of tokens) {
            if (SINGLE_LETTER_INT_REGEX.test(token)) {
                singleLetterIntCounts.set(token, (singleLetterIntCounts.get(token) || 0) + 1);
            }
        }
    }
    const exactCodes = new Set<string>(
        [...singleLetterIntCounts.entries()].filter(([, count]) => count >= 2).map(([token]) => token));

    // 2パス目: トークン指紋と行骨格指紋を登録する
    for (const tokens of tokenizedLines) {
        if (tokens.length === 0) { continue; }
        const skeletons = tokens.map(token => skeletonize(token, exactCodes));

        for (const skeleton of skeletons) {
            // 純粋な数値 '#' と単独の記号は個別指紋にしない（行骨格には残る）
            if (/^[A-Z#$%@]/.test(skeleton) && skeleton !== '#') {
                addFingerprint(`[${skeleton}]`);
            }
        }
        // 行全体の骨格列（トークンの並び自体がパターン）
        addFingerprint(`[${skeletons.join(' ')}]`);

        // 早期打ち切り（Early Exit）
        if (fingerprints.size >= REQUIRED_FINGERPRINTS) {
            break;
        }
    }

    // メインスレッド（VS Code側）へ抽出結果を送信してスレッドの役目終了
    parentPort?.postMessage({
        type: 'result',
        fingerprints: Array.from(fingerprints),
        transitions: transitionCounts
    });
});
