"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.resolveLanguageId = void 0;
exports.buildDictPath = buildDictPath;
const path = require("path");
// 💡 CORE-4: resolveLanguageId を environmentResolver.ts に統一
// memoryCache.ts 等の既存インポートを壊さないよう、ここから re-export する
var environmentResolver_1 = require("../coreModule/environmentResolver");
Object.defineProperty(exports, "resolveLanguageId", { enumerable: true, get: function () { return environmentResolver_1.resolveLanguageId; } });
// 💡 辞書解決用パス生成（langIdベース）
function buildDictPath(langId, baseDir, machineDir) {
    // 💡 修正箇所1：無意味なディレクトリ名取得を廃止し、常に langId (osp等) をルートとする
    const topFolder = langId;
    if (!machineDir) {
        return topFolder;
    }
    const relativePath = path.relative(baseDir, machineDir);
    const segments = relativePath.split(path.sep).filter((segment) => segment.length > 0);
    const resolvedPath = [topFolder, ...segments].join('\n');
    // 💡 【追跡用ログ】デバッグコンソールに出力
    console.log('🔍 [辞書追跡] 閲覧側が読み込もうとしているパス:', resolvedPath);
    return resolvedPath;
}
//# sourceMappingURL=dictionaryResolver.js.map