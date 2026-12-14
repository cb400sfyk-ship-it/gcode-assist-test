"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.isDictionaryLoadPending = isDictionaryLoadPending;
exports.getManualDictionaryPath = getManualDictionaryPath;
exports.setManualDictionaryPath = setManualDictionaryPath;
exports.getExtensionConfig = getExtensionConfig;
exports.peekDictionaryTarget = peekDictionaryTarget;
exports.loadDictionary = loadDictionary;
exports.clearDictionaryCache = clearDictionaryCache;
exports.getDictionaryLocation = getDictionaryLocation;
exports.getDictionaryHierarchy = getDictionaryHierarchy;
//memoryCache.ts
const vscode = require("vscode");
const path = require("path");
const fs = require("fs");
const iconv = require("iconv-lite");
const dictionaryResolver_1 = require("./dictionaryResolver");
const environmentResolver_1 = require("../coreModule/environmentResolver");
const commentSpec_1 = require("../coreModule/commentSpec");
const userVariables_1 = require("./userVariables");
const keyTrie_1 = require("../coreModule/keyTrie");
const varsDictionary_1 = require("./varsDictionary");
// gcode.useMemoryCache が ON のとき、辞書切り替え (clearDictionaryCache) で
// キャッシュを消さず辞書ごとに保持する。無効化は mtime+size 署名で行うため、
// 外部編集・辞書編集保存は次回ロードで反映される。OFF のときは従来通り
// 切り替えのたびに全消しする (メモリ節約の選択肢)。
// 保持数の歯止め: FANUC級辞書は結果+一覧で約18MBあるため、結果は4辞書まで
// (最大でも約72MB)。パース済みJSONは1辞書あたり9ファイル+祖先settings等の
// 宣言読み取り分を見て64件まで。どちらも LRU で古いものから捨てる。
const MAX_CACHED_DICTIONARIES = 4;
const MAX_PARSED_JSON_ENTRIES = 64;
function isMemoryCacheEnabled() {
    return getExtensionConfig().useMemoryCache;
}
function touchLru(map, key, value, maxEntries) {
    map.delete(key);
    map.set(key, value);
    while (map.size > maxEntries) {
        const oldest = map.keys().next().value;
        map.delete(oldest);
    }
}
// パース済みJSONのキャッシュ。mtime+size が一致する間だけ再利用するので、
// 外部で辞書ファイルを編集すれば次回読み込みで反映される。
// FANUC vars.json (12.8MB / 40,210キー) のような巨大辞書を
// loadDictionary のたびに再パースしないための対策。
const parsedJsonCache = new Map();
// loadDictionary 結果のキャッシュ。候補ファイル群の mtime+size 署名が
// 一致する間だけ再利用する (cmdTrie 構築・キー列生成の繰り返し回避)。
const dictionaryResultCache = new Map();
// カーソル行キー照合用 trie のキャッシュ。辞書パスごとに保持し、
// キー集合の署名が同一なら再構築しない。以前は全キーの選択正規表現で、
// 初回コンパイルに 227〜289ms かかっていた (2026-12-12 trie 化)。
const cmdTrieCache = new Map();
// 機種フォルダ検索のキャッシュ (制御盤+機種名 -> フォルダ)。
const folderSearchCache = new Map();
let manualSelectedDictPaths = {};
// 次の loadDictionary がキャッシュミスで重いロードになるか。
// 初回と clearDictionaryCache の直後が true。ヒント画面の
// 「辞書ロード中…」表示を出すかどうかの判定に使う。
let dictionaryLoadPending = true;
function isDictionaryLoadPending() {
    return dictionaryLoadPending;
}
function getManualDictionaryPath(uri) {
    return manualSelectedDictPaths[uri];
}
function setManualDictionaryPath(uri, dictPath) {
    if (dictPath) {
        manualSelectedDictPaths[uri] = dictPath;
    }
    else {
        delete manualSelectedDictPaths[uri];
    }
    clearDictionaryCache();
}
function getExtensionConfig() {
    const config = vscode.workspace.getConfiguration('gcode');
    return {
        checkMode: config.get('checkMode', 'Realtime'),
        useMemoryCache: config.get('useMemoryCache', false)
    };
}
function findFolderRecursive(currentPath, targetFolderName) {
    if (!fs.existsSync(currentPath)) {
        return null;
    }
    // 各階層で名前順に並べ、深さ優先で辿る。同名機種が複数ある場合は
    // この順序で最初に見つかったフォルダが決定的に選ばれる。
    const items = fs.readdirSync(currentPath).sort();
    for (const item of items) {
        const itemPath = path.join(currentPath, item);
        if (fs.statSync(itemPath).isDirectory()) {
            if (item === targetFolderName) {
                return itemPath;
            }
            const foundBelow = findFolderRecursive(itemPath, targetFolderName);
            if (foundBelow) {
                return foundBelow;
            }
        }
    }
    return null;
}
// ファイル不存在・空ファイル・parse失敗は別物として区別する
// (2026-12-12 No.007 / No.102)。空{}は「コード無し」という意図的な状態、
// 不在は辞書の欠落、parse失敗は辞書の破損。parse失敗を空辞書として
// 黙って進めないよう parseError に理由を残し、警告ログにも出す
// (キャッシュにより同一ファイル版では1回だけ)。
// exists=false / parseError ありのとき parsed は {} (呼び出し側の従来挙動は維持)。
function readJsonParsedState(filePath, jsonEncodings) {
    let stat;
    try {
        stat = fs.statSync(filePath);
    }
    catch {
        return { exists: false, parsed: {} };
    }
    const encodingsKey = jsonEncodings.join('\0');
    const cached = parsedJsonCache.get(filePath);
    if (cached && cached.mtimeMs === stat.mtimeMs && cached.size === stat.size && cached.encodings === encodingsKey) {
        touchLru(parsedJsonCache, filePath, cached, MAX_PARSED_JSON_ENTRIES);
        return { exists: true, parsed: cached.parsed, parseError: cached.parseError };
    }
    let parsed = {};
    let parseError;
    try {
        const buffer = fs.readFileSync(filePath);
        let lastError = null;
        let ok = false;
        for (const enc of jsonEncodings) {
            try {
                parsed = JSON.parse(iconv.decode(buffer, enc));
                ok = true;
                break;
            }
            catch (e) {
                lastError = e;
                continue;
            }
        }
        if (!ok) {
            parseError = `JSON parse失敗: ${lastError?.message ?? lastError}`;
            parsed = {};
        }
        else if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
            parseError = 'JSONのトップレベルがオブジェクトではありません';
            parsed = {};
        }
    }
    catch (e) {
        parseError = `読み取り失敗: ${e?.message ?? e}`;
        parsed = {};
    }
    if (parseError) {
        console.warn(`[GCode] 辞書ファイルを読めません: ${filePath} (${parseError})`);
    }
    touchLru(parsedJsonCache, filePath, { mtimeMs: stat.mtimeMs, size: stat.size, encodings: encodingsKey, parsed, parseError }, MAX_PARSED_JSON_ENTRIES);
    return { exists: true, parsed, parseError };
}
function readJsonParsed(filePath, jsonEncodings) {
    return readJsonParsedState(filePath, jsonEncodings).parsed;
}
// 機種フォルダ検索。制御盤フォルダ配下全体 (世代フォルダ OSP300 / OSP500 を含む)
// を名前順の深さ優先で探す。同名機種が複数ある場合は、名前順で先に
// 見つかったフォルダを決定的に選ぶ (世代を区別したい場合は機種名で区別する)。
function findMachineFolder(baseDir, machineModel) {
    return findFolderRecursive(baseDir, machineModel);
}
// ドキュメントに適用される辞書フォルダを解決する。
// 優先順位: 手動割当 > 機種名コメント検索 > 制御盤汎用 (segments は [langId] のみ)。
function resolveTarget(document, context) {
    const langId = (0, dictionaryResolver_1.resolveLanguageId)(document);
    const encoding = (0, environmentResolver_1.getLanguageEncoding)(langId);
    const jsonEncodings = ['utf8', encoding].filter((value, index, self) => self.indexOf(value) === index);
    const dataDir = path.join(context.extensionPath, 'data');
    const baseDir = path.join(dataDir, langId);
    // 手動割当は実在するフォルダパスのみ有効。旧形式パス等の読み替えはしない
    // (2026-12-12 No.020: data のディレクトリ構造そのものが辞書階層)。
    const manualPath = manualSelectedDictPaths[document.uri.toString()];
    if (manualPath) {
        const fullPath = path.join(dataDir, manualPath);
        if (fs.existsSync(fullPath)) {
            const segments = manualPath.split(/[\\/]/).filter(s => s.length > 0);
            return {
                langId,
                segments,
                dbPath: segments.join('\n'),
                jsonEncodings,
                dataDir
            };
        }
        console.warn(`[NC Dictionary Core] 手動割当の辞書パスが実在しません: ${manualPath}`);
    }
    // 制御盤フォルダ配下で宣言ファイル (settings.json / macro_rules.json) を探す。
    // 機種フォルダが決まる前でも制御盤 (langId) は決まっているため、
    // 配下の宣言は機種名コメント抽出の前に読める。
    // 探索順: default → 制御盤直下 → 配下を浅い順・名前順 (BFS)。
    // ディレクトリ階層の深さ上限は既定10 (settings項目は設けない)。
    // 世代フォルダ構造 (OSP/OSP300/...) では既定世代が先に見つかる。
    const searchDepth = 10;
    const findDeclarationUnderBase = (fileName, read) => {
        let found = read(path.join(baseDir, 'default', fileName))
            ?? read(path.join(baseDir, fileName));
        if (found !== undefined || !fs.existsSync(baseDir)) {
            return found;
        }
        try {
            const queue = [{ dir: baseDir, depth: 0 }];
            while (queue.length > 0 && found === undefined) {
                const { dir, depth } = queue.shift();
                if (depth > 0) {
                    found = read(path.join(dir, fileName));
                    if (found !== undefined) {
                        break;
                    }
                }
                if (depth >= searchDepth) {
                    continue;
                }
                for (const item of fs.readdirSync(dir).sort()) {
                    const itemPath = path.join(dir, item);
                    try {
                        if (fs.statSync(itemPath).isDirectory()) {
                            queue.push({ dir: itemPath, depth: depth + 1 });
                        }
                    }
                    catch (e) { }
                }
            }
        }
        catch (e) { }
        return found;
    };
    let targetLine = 1;
    const settingLine = findDeclarationUnderBase('settings.json', (filePath) => {
        const s = readJsonParsed(filePath, jsonEncodings);
        return s && s.machineNameTargetLine !== undefined ? s.machineNameTargetLine : undefined;
    });
    if (settingLine !== undefined) {
        targetLine = settingLine;
    }
    // 機種名コメントの形式も辞書宣言 (macro_rules の
    // expressions.brackets.comment) で決める。宣言が無ければ抽出しない
    // (決め打ちに戻さない)。
    const commentSpec = findDeclarationUnderBase('macro_rules.json', (filePath) => (0, commentSpec_1.parseCommentSpec)(readJsonParsed(filePath, jsonEncodings)) ?? undefined) ?? null;
    let machineModel = "";
    const linesToScan = Array.isArray(targetLine) ? targetLine : [targetLine, targetLine];
    const startLine = Math.max(0, linesToScan[0] - 1);
    const endLine = Math.min(document.lineCount, linesToScan[1]);
    for (let i = startLine; i < endLine; i++) {
        const content = (0, commentSpec_1.extractCommentContent)(document.lineAt(i).text, commentSpec);
        if (content) {
            machineModel = content.trim();
            break;
        }
    }
    if (machineModel && fs.existsSync(baseDir)) {
        const cacheKey = baseDir + '\0' + machineModel;
        let foundDir = folderSearchCache.get(cacheKey);
        if (foundDir && !fs.existsSync(foundDir)) {
            foundDir = undefined;
        }
        if (foundDir === undefined) {
            foundDir = findMachineFolder(baseDir, machineModel);
            folderSearchCache.set(cacheKey, foundDir);
        }
        if (foundDir) {
            const rel = path.relative(dataDir, foundDir);
            const segments = rel.split(path.sep).filter(s => s.length > 0);
            return {
                langId,
                segments,
                dbPath: (0, dictionaryResolver_1.buildDictPath)(langId, baseDir, foundDir),
                jsonEncodings,
                dataDir
            };
        }
    }
    // 制御盤汎用: <langId>/default が独立辞書として実在すればそれを解決先にする。
    // 実在しない制御盤 (OSP: ライン未特定) は [langId] のまま = 辞書空で明示停止。
    // dbPath は従来通り langId のみ (表示・指紋連携の互換)。
    if (fs.existsSync(path.join(baseDir, 'default'))) {
        return { langId, segments: [langId, 'default'], dbPath: langId, jsonEncodings, dataDir };
    }
    return { langId, segments: [langId], dbPath: langId, jsonEncodings, dataDir };
}
// 独立辞書構成 (2026-12-11): 各解決先フォルダが全辞書ファイルを自前で持つ。
// 辞書ファイルは祖先フォールバックも差分マージもしない。読むのは解決先フォルダ1件だけ。
// 例外は settings.json のみ: 無ければ親フォルダを遡り、最初に見つかったものを
// そのまま使う (キー単位のマージはしない)。
// 結果キャッシュの署名: 候補ファイル群の mtime+size。
function dictionarySignature(segments, dataDir, jsonEncodings) {
    const dictDir = path.join(dataDir, ...segments);
    const fileNames = ['gcode', 'mcode', 'vars', 'funcs', 'mnemonics', 'blocks', 'macro_rules', 'user_variables', 'settings'];
    const signatureParts = [`encodings:${jsonEncodings.join(',')}`];
    for (const fileName of fileNames) {
        const filePath = path.join(dictDir, `${fileName}.json`);
        try {
            const stat = fs.statSync(filePath);
            signatureParts.push(`${filePath}:${stat.mtimeMs}:${stat.size}`);
        }
        catch {
            signatureParts.push(`${filePath}:-`);
        }
    }
    // settings.json は遡り対象なので祖先候補も署名に含める
    for (let i = segments.length - 1; i >= 0; i--) {
        const filePath = path.join(dataDir, ...segments.slice(0, i), 'settings.json');
        try {
            const stat = fs.statSync(filePath);
            signatureParts.push(`${filePath}:${stat.mtimeMs}:${stat.size}`);
        }
        catch {
            signatureParts.push(`${filePath}:-`);
        }
    }
    return signatureParts.join('\n');
}
// ロードせずに、解決先の辞書名と「結果キャッシュに当たるか」だけを見る。
// キャッシュミスなら次の loadDictionary が重くなるので、呼び出し側は
// 先に「辞書ロード中…」を表示して処理を譲ってからロードできる。
function peekDictionaryTarget(document, context) {
    const target = resolveTarget(document, context);
    const signature = dictionarySignature(target.segments, target.dataDir, target.jsonEncodings);
    const cachedResult = dictionaryResultCache.get(target.segments.join('/'));
    return {
        name: target.segments.join('/'),
        cached: !!cachedResult && cachedResult.signature === signature
    };
}
function loadDictionary(document, context) {
    const target = resolveTarget(document, context);
    const { segments, dbPath, jsonEncodings, dataDir } = target;
    const dictDir = path.join(dataDir, ...segments);
    const signature = dictionarySignature(segments, dataDir, jsonEncodings);
    const resultCacheKey = segments.join('/');
    const cachedResult = dictionaryResultCache.get(resultCacheKey);
    if (cachedResult && cachedResult.signature === signature) {
        touchLru(dictionaryResultCache, resultCacheKey, cachedResult, MAX_CACHED_DICTIONARIES);
        dictionaryLoadPending = false;
        const hasActiveDict = cachedResult.result.gcodeKeys.length > 0 || cachedResult.result.mcodeKeys.length > 0;
        vscode.commands.executeCommand('setContext', 'gcode.hasActiveDictionary', hasActiveDict);
        return cachedResult.result;
    }
    // 解決先フォルダのファイルだけを読む (祖先フォールバックなし)。
    // 不在ファイルは欠落として missingFiles に記録する。空{}は正常な空で、
    // 欠落扱いにしない (2026-12-12 No.007)。settings.json は遡り対象なので対象外。
    const missingFiles = [];
    // parse失敗は欠落とも空{}とも区別して記録する (No.102)。
    const parseErrorFiles = [];
    const configErrors = [];
    const loadJsonFile = (fileName) => {
        const { exists, parsed, parseError } = readJsonParsedState(path.join(dictDir, `${fileName}.json`), jsonEncodings);
        if (!exists) {
            missingFiles.push(`${fileName}.json`);
        }
        if (parseError) {
            parseErrorFiles.push({ file: `${fileName}.json`, error: parseError });
        }
        return Object.keys(parsed).length > 0 ? { ...parsed } : {};
    };
    // settings.json は解決先フォルダに無ければ親を遡り、最初に見つかったものを
    // そのまま既定値の上に重ねる (フォルダ間のキー単位マージはしない)。
    let settings = { theme: { backgroundColor: "#333333", textColor: "#ffffff" }, axisRules: {}, syntaxRules: {}, syntaxHighlight: {} };
    const sectionKeys = ['theme', 'axisRules', 'syntaxRules', 'syntaxHighlight'];
    {
        let parsed = {};
        for (let i = segments.length; i >= 0; i--) {
            const state = readJsonParsedState(path.join(dataDir, ...segments.slice(0, i), 'settings.json'), jsonEncodings);
            if (state.parseError) {
                // 壊れた settings.json を祖先のもので黙って代替しない。
                parseErrorFiles.push({ file: 'settings.json', error: state.parseError });
                break;
            }
            if (Object.keys(state.parsed).length > 0) {
                parsed = state.parsed;
                break;
            }
        }
        if (Object.keys(parsed).length > 0) {
            const flatSettings = {};
            for (const key of Object.keys(parsed)) {
                if (!sectionKeys.includes(key)) {
                    flatSettings[key] = parsed[key];
                }
            }
            settings = { ...settings, ...flatSettings };
            for (const section of sectionKeys) {
                if (parsed[section]) {
                    settings[section] = { ...settings[section], ...parsed[section] };
                }
            }
        }
    }
    const mergedBlocks = loadJsonFile('blocks').blocks || [];
    const addAliases = (data) => {
        const newData = { ...data };
        for (const key of Object.keys(data)) {
            if (key.match(/^[GM]\d+$/)) {
                const letter = key[0];
                const num = parseInt(key.substring(1), 10);
                const norm1 = `${letter}${num}`;
                const norm2 = `${letter}${num.toString().padStart(2, '0')}`;
                if (!newData[norm1]) {
                    newData[norm1] = { ...data[key], isAlias: true, originalCode: key };
                }
                if (!newData[norm2]) {
                    newData[norm2] = { ...data[key], isAlias: true, originalCode: key };
                }
            }
        }
        return newData;
    };
    const gcodeData = addAliases(loadJsonFile('gcode'));
    const mcodeData = addAliases(loadJsonFile('mcode'));
    const varsRaw = loadJsonFile('vars');
    const funcsData = loadJsonFile('funcs');
    const mnemonicsData = loadJsonFile('mnemonics');
    // vars は旧形式 (平ら) / 二層形式 (entries + patterns) の両対応。
    // {axisName} の軸文字は settings.json axisOrder だけで決まるため、
    // settings 読み込み後に構築する。宣言なしは文字なし、不正宣言は
    // 構成エラーとして表面化して文字なしにする（axisRules順へ戻さない）。
    // 二層形式の検証失敗は parse 失敗と同様に parseErrorFiles へ
    // vars.json として記録し、vars は空扱いにする
    // (黙って空にしない。欠落・parse失敗の記録は loadJsonFile 側で済んでいる)。
    let axisLetters = [];
    try {
        axisLetters = (0, varsDictionary_1.parseAxisOrder)(settings);
    }
    catch (e) {
        configErrors.push(`settings.json の ${e?.message ?? e}`);
    }
    let varsDictionary;
    let varsLoadFailed = false;
    try {
        varsDictionary = new varsDictionary_1.VarsDictionary(varsRaw, axisLetters);
    }
    catch (e) {
        varsLoadFailed = true;
        const error = `vars二層形式の検証失敗: ${e?.message ?? e}`;
        parseErrorFiles.push({ file: 'vars.json', error });
        console.warn(`[GCode] vars.json の二層形式が不正です (${segments.join('/')}): ${error}`);
        varsDictionary = new varsDictionary_1.VarsDictionary({}, axisLetters);
    }
    // macro_rules / user_variables も解決先フォルダのフル定義をそのまま返す
    // (独立辞書構成。差分合成はしない)。
    const macroRules = loadJsonFile('macro_rules');
    const userVariablesRaw = loadJsonFile('user_variables');
    const userVariables = Object.keys(userVariablesRaw).length > 0 ? userVariablesRaw : null;
    // 同名キーは辞書タイプ優先順 (dictTypes.ts) の先勝ち:
    // gcode > mcode > vars > funcs > mnemonics。
    // vars の pattern 帯は全展開しない。実体化するのは entries 分だけ
    // (テンプレートエントリは生成済みの形。旧形式では全エントリ) で、
    // 帯のキーは dict[key] の直接参照時に VarsDictionary が遅延生成する。
    // Object.entries(dict) 等の列挙は実体化エントリ分だけになる。
    // 列挙側の代表は labelCheck.parseGotoArgSpecs で、macroArgs を宣言した
    // エントリを探すが、pattern 生成エントリは title/desc のみで
    // macroArgs を持たないため、帯を列挙しても拾うものは無い。
    // 帯を実体化すると二層化で消したはずの数万件生成が戻ってしまう。
    const varsMaterialized = {};
    if (!varsLoadFailed) {
        const sourceEntries = varsDictionary.twoLayer ? varsRaw.entries : varsRaw;
        for (const key of Object.keys(sourceEntries)) {
            varsMaterialized[key] = varsDictionary.get(key);
        }
    }
    const highPriorityData = { ...mcodeData, ...gcodeData };
    const materializedDict = {
        ...mnemonicsData, ...funcsData, ...varsMaterialized, ...highPriorityData,
        blocks: [...mergedBlocks]
    };
    const mergedDict = new Proxy(materializedDict, {
        get(target, prop, receiver) {
            if (typeof prop !== 'string') {
                return Reflect.get(target, prop, receiver);
            }
            // blocks は従来通り最優先 (スプレッドで最後に重ねていた)。
            if (prop === 'blocks') {
                return target.blocks;
            }
            if (Object.prototype.hasOwnProperty.call(highPriorityData, prop)) {
                return highPriorityData[prop];
            }
            // vars (entries 優先、無ければ pattern 遅延生成) は
            // funcs / mnemonics より優先する。
            if (varsDictionary.has(prop)) {
                return varsDictionary.get(prop);
            }
            return Reflect.get(target, prop, receiver);
        },
        has(target, prop) {
            if (typeof prop === 'string' && varsDictionary.has(prop)) {
                return true;
            }
            return Reflect.has(target, prop);
        },
        // 列挙は実体化エントリ分だけ (理由は上のコメント)。
        ownKeys(target) {
            return Reflect.ownKeys(target);
        },
        getOwnPropertyDescriptor(target, prop) {
            const descriptor = Reflect.getOwnPropertyDescriptor(target, prop);
            if (descriptor) {
                return descriptor;
            }
            if (typeof prop === 'string' && varsDictionary.has(prop)) {
                // pattern 帯のキー: 存在は示すが列挙には出さない。
                return {
                    value: varsDictionary.get(prop),
                    writable: true, enumerable: false, configurable: true
                };
            }
            return undefined;
        }
    });
    const hasActiveDict = Object.keys(gcodeData).length > 0 || Object.keys(mcodeData).length > 0;
    vscode.commands.executeCommand('setContext', 'gcode.hasActiveDictionary', hasActiveDict);
    const gcodeKeys = Object.keys(gcodeData);
    const mcodeKeys = Object.keys(mcodeData);
    const varsKeys = varsDictionary.keys();
    const funcsKeys = Object.keys(funcsData);
    const mnemonicsKeys = Object.keys(mnemonicsData);
    // user_variables は帯域・パターン定義が主で、個別キーとして抽出できるのは
    // name/token の完全一致エントリと予約語のみ。範囲・パターンはキーにしない。
    const userVariablesKeys = [];
    if (userVariables) {
        for (const node of (0, userVariables_1.collectUserVariableNodes)(userVariables)) {
            if (node.exactName) {
                userVariablesKeys.push(node.exactName);
            }
        }
        for (const w of (0, userVariables_1.collectReservedWords)(userVariables)) {
            userVariablesKeys.push(w);
        }
        // 使い方メモのコードも user_variables 所属として扱う (説明専用)
        for (const note of (0, userVariables_1.collectUsageNotes)(userVariables)) {
            userVariablesKeys.push(note.code);
        }
    }
    const allKeys = [...gcodeKeys, ...mcodeKeys, ...varsKeys, ...funcsKeys, ...mnemonicsKeys]
        .filter(k => k && k !== 'blocks');
    // 辞書キーが無ければ何にも一致しない。コードの文字 (G/M/V) で
    // 判断するフォールバックは置かない (2026-12-12 No.007)。
    // 空辞書は空のまま、欠落は missingFiles で表面化させる。
    // 照合は trie 走査 (keyTrie.ts)。長さ降順の選択正規表現と等価で、
    // 最も早い開始位置の最長一致を順に返す。
    let cmdTrie = { root: { children: new Map(), terminal: false }, maxKeyLength: 0 };
    if (allKeys.length > 0) {
        const trieSignature = allKeys.join('\0');
        const cachedTrie = cmdTrieCache.get(resultCacheKey);
        if (cachedTrie && cachedTrie.signature === trieSignature) {
            cmdTrie = cachedTrie.trie;
            touchLru(cmdTrieCache, resultCacheKey, cachedTrie, MAX_CACHED_DICTIONARIES);
        }
        else {
            cmdTrie = (0, keyTrie_1.buildKeyTrie)(allKeys);
            touchLru(cmdTrieCache, resultCacheKey, { signature: trieSignature, trie: cmdTrie }, MAX_CACHED_DICTIONARIES);
        }
    }
    if (missingFiles.length > 0) {
        console.warn(`[GCode] 辞書ファイルが欠落しています (${segments.join('/')}): ${missingFiles.join(', ')}`);
    }
    if (parseErrorFiles.length > 0) {
        console.warn(`[GCode] 辞書ファイルのparseに失敗しています (${segments.join('/')}): ${parseErrorFiles.map(p => `${p.file} (${p.error})`).join(', ')}`);
    }
    const result = { dict: mergedDict, dbPath, settings, cmdTrie, gcodeKeys, mcodeKeys, varsKeys, funcsKeys, mnemonicsKeys, userVariablesKeys, macroRules, userVariables, missingFiles, parseErrorFiles, configErrors, varsDictionary };
    touchLru(dictionaryResultCache, resultCacheKey, { signature, result }, MAX_CACHED_DICTIONARIES);
    dictionaryLoadPending = false;
    return result;
}
function clearDictionaryCache() {
    // 設定ONでは保持する。辞書ファイルが変わっていれば署名不一致で
    // 次回ロード時に再構築されるため、ここで消す必要はない。
    // ロード中表示の要否は peekDictionaryTarget の署名判定が決める。
    if (isMemoryCacheEnabled()) {
        return;
    }
    parsedJsonCache.clear();
    dictionaryResultCache.clear();
    cmdTrieCache.clear();
    folderSearchCache.clear();
    dictionaryLoadPending = true;
}
// ==========================================================================
// getDictionaryHierarchy（マクロエンジン連携用に追加した公開APIの実体）
// 独立辞書構成 (2026-12-11) のため、返すのは解決先フォルダ1件だけ。
// API名と戻り値の形 (配列) は互換のため維持するが、階層・差分合成は無い。
// 戻り値: [{ path: "OSP/OSP300/MACHINING/MU-6300V-L" のような data ルートからの
//            相対パス('/'区切り), macroRules: object|null, userVariables: object|null }]
// ==========================================================================
// ==========================================================================
// getDictionaryLocation（マクロ辞書編集アドオン連携用の最小API）
// 解決先の独立辞書フォルダ1件について、dataルート相対パスとdataルート
// 絶対パスだけを返す。編集・検証・保存のロジックはアドオン側に置く。
// 独立辞書として成立しない解決先 (制御盤汎用の空解決、macro_rules.json の
// 無い中間フォルダ等) では null を返し、編集対象にさせない。
// ==========================================================================
function getDictionaryLocation(document, context) {
    const target = resolveTarget(document, context);
    const { segments, dataDir } = target;
    if (segments.length < 2 || segments.includes('..')) {
        return null;
    }
    const dir = path.resolve(dataDir, ...segments);
    const rel = path.relative(path.resolve(dataDir), dir);
    if (rel.startsWith('..') || path.isAbsolute(rel)) {
        return null;
    }
    if (!fs.existsSync(dir) || !fs.statSync(dir).isDirectory()) {
        return null;
    }
    if (!fs.existsSync(path.join(dir, 'macro_rules.json'))) {
        return null;
    }
    return { relativePath: segments.join('/'), dataRoot: dataDir };
}
function getDictionaryHierarchy(document, context) {
    const target = resolveTarget(document, context);
    if (!target.langId && target.segments.length === 0) {
        return [];
    }
    const { segments, jsonEncodings, dataDir } = target;
    const dir = path.join(dataDir, ...segments);
    if (!fs.existsSync(dir) || !fs.statSync(dir).isDirectory()) {
        return [];
    }
    const readJsonOrNull = (filePath) => {
        const parsed = readJsonParsed(filePath, jsonEncodings);
        return Object.keys(parsed).length > 0 ? parsed : null;
    };
    return [{
            path: segments.join('/'),
            macroRules: readJsonOrNull(path.join(dir, 'macro_rules.json')),
            userVariables: readJsonOrNull(path.join(dir, 'user_variables.json'))
        }];
}
//# sourceMappingURL=memoryCache.js.map