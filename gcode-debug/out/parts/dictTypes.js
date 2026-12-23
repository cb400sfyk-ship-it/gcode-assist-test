"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.KNOWN_ENTRY_KEYS = exports.EDITABLE_DICT_TYPES = exports.DICT_TYPE_PRIORITY = void 0;
exports.resolveDictTypes = resolveDictTypes;
// dictTypes.ts
// 辞書タイプの優先順（先勝ち）の単一定義 (2026-12-12 No.009、雄一指定)。
// 同名キーが複数の辞書ファイルにある場合、この順で最初に当たった
// 辞書ファイルがそのキーの所属になる。mergedDict の重ね順も
// この順の先勝ちに揃える (memoryCache.ts)。
exports.DICT_TYPE_PRIORITY = [
    'gcode', 'mcode', 'vars', 'funcs', 'mnemonics', 'user_variables'
];
// 編集画面・保存経路で扱えるタイプ。user_variables は構造が異なるため、
// 平らな項目のまま上書きせず、表示項目 (title / desc) を元の定義ノードへ
// 書き戻す方式で保存する (userVariables.ts applyUserVariableEdits)。
// blocks / macro_rules / settings は dictType の対象外。
exports.EDITABLE_DICT_TYPES = [
    'gcode', 'mcode', 'vars', 'funcs', 'mnemonics', 'user_variables'
];
// 編集画面に項目があるエントリ直下の既知キー。labelはsettings側へ移行済みで、
// 旧labelキーは未知キーとして保持し、黙って消さない。
exports.KNOWN_ENTRY_KEYS = ['title', 'desc', 'example', 'exampleStyle', 'checkSpace', 'format', 'conflicts', 'macroArgs'];
// キー集合から登録されている全辞書タイプを優先順で解決する。
// どの辞書ファイルにも無ければ空配列 (既定に落とさない)。
// keySets は配列でも Set でもよい (一覧構築時の大量照合は Set で渡す)。
function resolveDictTypes(cmd, keySets) {
    if (!cmd) {
        return [];
    }
    const upper = cmd.toUpperCase();
    const result = [];
    for (const type of exports.DICT_TYPE_PRIORITY) {
        const keys = keySets[type];
        if (!keys) {
            continue;
        }
        const hit = keys instanceof Set
            ? (keys.has(cmd) || keys.has(upper))
            : (keys.includes(cmd) || keys.includes(upper));
        if (hit) {
            result.push(type);
        }
    }
    return result;
}
//# sourceMappingURL=dictTypes.js.map