//importParser.ts
import * as ExcelJS from 'exceljs';
import { TextDecoder } from 'util';
import { isTwoLayerVars, VarsDictionary } from '../parts/varsDictionary';
import { assertUsageNotesShape, buildUserVariableListEntries } from '../parts/userVariables';
import { parseNamePatterns } from '../parts/namePatterns';
import { formatForbiddenNames, parseExcelForbiddenField, parseForbiddenList } from './forbiddenField';
import { EDITABLE_DICT_TYPES, KNOWN_ENTRY_KEYS } from '../parts/dictTypes';
import { examplePlainText } from '../parts/exampleFormat';

// commentOnly / customColor は取込で扱う欄、vars は二層varsの生成宣言。
// exampleStyle を含む既知キーと合わせ、未知キー保持の対象から除く。
const JSON_HANDLED_ENTRY_KEYS = new Set([...KNOWN_ENTRY_KEYS, 'commentOnly', 'customColor', 'vars']);

function isPlainObject(value: any): boolean {
    return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function jsonImportError(place: string, reason: string): Error {
    return new Error(`JSON取込が不正（${place}）: ${reason}。取込中止。`);
}

function jsonString(value: any, place: string): string {
    if (value === undefined) { return ''; }
    if (typeof value !== 'string') { throw jsonImportError(place, '文字列必須'); }
    return value;
}

function jsonObject(value: any, place: string): any {
    if (value === undefined) { return {}; }
    if (!isPlainObject(value)) { throw jsonImportError(place, 'オブジェクト必須'); }
    return value;
}

/** JSONの禁止配列を保留リストへ。空白・カンマ入り名は引用を保つ */
function flattenForbidden(value: any, place: string, field: string): string {
    if (value === undefined) { return ''; }
    if (!Array.isArray(value) || value.some(name => typeof name !== 'string')) {
        throw jsonImportError(place, '文字列配列必須');
    }
    try {
        return formatForbiddenNames(value, field);
    } catch (e: any) {
        throw jsonImportError(place, String(e?.message ?? e));
    }
}

function jsonAllowedValues(value: any, place: string): string {
    if (value === undefined) { return ''; }
    if (!isPlainObject(value)) { throw jsonImportError(place, 'オブジェクト必須'); }
    return Object.entries(value).map(([key, values]: [string, any]) => {
        if (!Array.isArray(values)
            || values.some(v => typeof v !== 'string' && !(typeof v === 'number' && Number.isFinite(v)))) {
            throw jsonImportError(`${place}.${key}`, '文字列または数値の配列必須');
        }
        return `${key}(${values.join(', ')})`;
    }).join(', ');
}

/** JSONの真偽欄。文字列"false"等を真偽値へ潰さず、取込時に表面化する */
function jsonBoolean(value: any, place: string): boolean | undefined {
    if (value === undefined) { return undefined; }
    if (typeof value !== 'boolean') {
        throw jsonImportError(place, '真偽値必須');
    }
    return value;
}

export const STRUCTURED_JSON_IMPORT_TYPE = '__structuredJson__';
let structuredImportSequence = 0;

function buildJsonEntryItem(dictType: string, key: string, val: any, fileName: string, index: number): any {
    const place = `${fileName} ${key}`;
    if (key.trim() === '') {
        throw jsonImportError(`${fileName} ${JSON.stringify(key)}`, 'コード名が空');
    }
    if (!isPlainObject(val)) {
        throw jsonImportError(place, 'エントリはオブジェクト必須');
    }
    const format = jsonObject(val.format, `${place} format`);
    const conflicts = jsonObject(val.conflicts, `${place} conflicts`);
    const macroArgs = jsonObject(val.macroArgs, `${place} macroArgs`);
    const label = jsonObject(val.label, `${place} label`);
    const checkSpace = jsonBoolean(val.checkSpace, `${place} checkSpace`);
    const conflictsAlone = jsonBoolean(conflicts.alone, `${place} conflicts.alone`);
    const commentOnly = jsonBoolean(val.commentOnly, `${place} commentOnly`);
    // エントリ直下の未知キーは保留・再編集・保存まで運ぶ。
    // format等の内側の未知サブキーは、ここでは扱わない。
    const unknownEntryKeys = Object.fromEntries(Object.entries(val)
        .filter(([name]) => !JSON_HANDLED_ENTRY_KEYS.has(name)));
    const rawExample = jsonString(val.example, `${place} example`);
    const rawExampleStyle = jsonString(val.exampleStyle, `${place} exampleStyle`);
    // customColor は明示された文字列だけ運ぶ。欄の無い取込を空文字に
    // 潰すと、明示空文字と区別できず既存の色指定まで消してしまう。
    const customColor = Object.prototype.hasOwnProperty.call(val, 'customColor')
        ? jsonString(val.customColor, `${place} customColor`) : undefined;

    return {
        id: Date.now() + index,
        dictType,
        code: key,
        title: jsonString(val.title, `${place} title`),
        desc: jsonString(val.desc, `${place} desc`),
        // 記入例の色 (exampleStyle) は従来どおり取込で運ばない。色付き形式の区切りだけを本文へ戻し、
        // 改行と本文中の | を落とさない。色なしは前後も含めそのまま。
        example: rawExampleStyle ? examplePlainText(rawExample, rawExampleStyle) : rawExample,
        ...(customColor !== undefined ? { customColor } : {}),
        formatRequired: jsonString(format.required, `${place} format.required`),
        formatPreRequired: jsonString(format.preRequired, `${place} format.preRequired`),
        formatPreOptional: jsonString(format.preOptional, `${place} format.preOptional`),
        formatPostRequired: jsonString(format.postRequired, `${place} format.postRequired`),
        formatOptional: jsonString(format.optional, `${place} format.optional`),
        formatSuffix: jsonString(format.suffix, `${place} format.suffix`),
        formatRequireOneOf: jsonString(format.requireOneOf, `${place} format.requireOneOf`),
        conflictsAnywhere: flattenForbidden(conflicts.anywhere, `${place} conflicts.anywhere`, '行内禁止'),
        conflictsPreForbidden: flattenForbidden(conflicts.preForbidden, `${place} conflicts.preForbidden`, '前禁止'),
        conflictsPostForbidden: flattenForbidden(conflicts.postForbidden, `${place} conflicts.postForbidden`, '後禁止'),
        conflictsAlone: conflictsAlone ?? false,
        macroArgsRequired: jsonString(macroArgs.required, `${place} macroArgs.required`),
        macroArgsOptional: jsonString(macroArgs.optional, `${place} macroArgs.optional`),
        macroArgsAllowedValues: jsonAllowedValues(
            macroArgs.allowedValues, `${place} macroArgs.allowedValues`),
        checkSpace: checkSpace ?? false,
        // 明示された真偽値だけ運ぶ (無い項目で既存宣言を消さない)
        ...(commentOnly !== undefined ? { commentOnly } : {}),
        ...(Object.keys(unknownEntryKeys).length > 0 ? { unknownEntryKeys } : {}),
        // 旧ラベル設定（settings側へ移行済み）。残っていれば保存時に表面化させるため保持する
        labelPrefix: jsonString(label.prefix, `${place} label.prefix`),
    };
}

function buildUserVariableItems(jsonData: any): any[] {
    return buildUserVariableListEntries(jsonData).map((entry, i) => ({
        id: Date.now() + i,
        dictType: 'user_variables',
        userVariableKind: entry.kind,
        code: entry.code,
        title: entry.title,
        desc: entry.desc,
        example: '', customColor: '',
        formatRequired: '', formatPreRequired: '', formatPreOptional: '',
        formatPostRequired: '', formatOptional: '', formatSuffix: '', formatRequireOneOf: '',
        conflictsAnywhere: '', conflictsPreForbidden: '', conflictsPostForbidden: '',
        conflictsAlone: false,
        macroArgsRequired: '', macroArgsOptional: '', macroArgsAllowedValues: '',
        checkSpace: false,
        labelPrefix: '',
    }));
}

/**
 * ファイル単位で保留する構造を、取込時と保存直前の両方で検査する。
 * 返り値は旧ラベル設定を持つvarsコード。二層の帯自体は展開しない。
 */
export function validateStructuredJsonImport(dictType: string, jsonData: any, fileName: string): string[] {
    if (!isPlainObject(jsonData)) {
        throw jsonImportError(fileName, 'トップレベルはオブジェクト必須');
    }
    for (const key of ['blocks', 'settings']) {
        if (Object.prototype.hasOwnProperty.call(jsonData, key)) {
            throw jsonImportError(`${fileName} ${key}`, 'JSON取込の対応外キー');
        }
    }
    if (dictType === 'user_variables') {
        try {
            assertUsageNotesShape(jsonData);
        } catch (e: any) {
            throw jsonImportError(fileName, String(e?.message ?? e));
        }
        return [];
    }
    if (dictType !== 'vars') {
        throw jsonImportError(fileName, '構造保持取込の対応外辞書タイプ');
    }
    if (Object.prototype.hasOwnProperty.call(jsonData, 'namePatterns')) {
        try {
            parseNamePatterns(jsonData.namePatterns, `${fileName} namePatterns`);
        } catch (e: any) {
            throw jsonImportError(`${fileName} namePatterns`, String(e?.message ?? e));
        }
    }
    try {
        // 読込は不正項目だけ止めるが、取込は全体検証のまま。
        new VarsDictionary(jsonData, []).assertEntriesValid();
    } catch (e: any) {
        throw jsonImportError(fileName, String(e?.message ?? e));
    }
    if (!isTwoLayerVars(jsonData)) {
        throw jsonImportError(fileName, '二層vars（entries／patterns）必須');
    }
    const legacyLabelCodes: string[] = [];
    Object.keys(jsonData.entries).forEach((key, index) => {
        const item = buildJsonEntryItem('vars', key, jsonData.entries[key], fileName, index);
        if (item.labelPrefix) { legacyLabelCodes.push(key); }
    });
    return legacyLabelCodes;
}

function structuredJsonItem(dictType: string, jsonData: any, fileName: string): any {
    validateStructuredJsonImport(dictType, jsonData, fileName);
    const title = dictType === 'vars'
        ? `二層vars（entries ${Object.keys(jsonData.entries).length}件／patterns ${jsonData.patterns.length}件）`
        : `user_variables定義構造（表示 ${buildUserVariableListEntries(jsonData).length}件）`;
    return {
        id: `${STRUCTURED_JSON_IMPORT_TYPE}:${dictType}:${Date.now()}:${structuredImportSequence++}`,
        dictType: STRUCTURED_JSON_IMPORT_TYPE,
        structuredType: dictType,
        sourceFile: fileName,
        code: `(${dictType}.json)`,
        title,
        data: jsonData,
    };
}

/** 非空の既存辞書へだけ、従来の通常取込項目へ展開する。 */
export function expandStructuredJsonImport(item: any): any[] {
    const dictType = item.structuredType;
    const fileName = typeof item.sourceFile === 'string' && item.sourceFile
        ? item.sourceFile : `${dictType}.json`;
    validateStructuredJsonImport(dictType, item.data, fileName);
    if (dictType === 'user_variables') { return buildUserVariableItems(item.data); }

    const sourceData = { ...item.data };
    delete sourceData.namePatterns;
    const expanded = new VarsDictionary(sourceData, []).expandAll();
    const items = Object.keys(expanded).map((key, index) =>
        buildJsonEntryItem('vars', key, expanded[key], fileName, index));
    if (Object.prototype.hasOwnProperty.call(item.data, 'namePatterns')) {
        items.push({
            id: '__namePatterns__',
            dictType: '__namePatterns__',
            code: '(名前形式)',
            title: `vars.json namePatterns（${item.data.namePatterns.length}件）`,
            namePatterns: item.data.namePatterns,
        });
    }
    return items;
}

// Excelの名前形式 (namePatterns / namePatternSlot) は通常行と違い、
// 宣言全体を置き換える。取りこぼしや黙った変換で宣言を崩さないため、
// 名前形式行がある場合だけ重複ヘッダー・対象外欄・セルオブジェクト等を
// 行番号付きで中止する。通常行の現行挙動 (空タイトル行の落とし、
// 数式セル、先頭シート・先頭ヘッダー採用) は変えない。
type ExcelDataRow = { row: any; rowNumber: number };

function excelImportError(rowNumber: number, reason: string): Error {
    return new Error(`Excel取込が不正（${rowNumber}行目）: ${reason}。取込中止。`);
}

function isEmptyExcelCell(value: any): boolean {
    return value === null || value === undefined || value === '';
}

function excelRowCells(row: any): { column: number; value: any }[] {
    const cells: { column: number; value: any }[] = [];
    row.eachCell((cell: any, column: number) => {
        if (!isEmptyExcelCell(cell.value)) { cells.push({ column, value: cell.value }); }
    });
    return cells;
}

// 文字欄は前後空白・改行を保持する。数値セルだけは表記へ戻し (0を含む)、
// 真偽値・日付・数式・リッチテキスト等は黙って文字列化しない。
function excelTextCell(value: any, rowNumber: number, header: string): string | undefined {
    if (isEmptyExcelCell(value)) { return undefined; }
    if (typeof value === 'string') { return value; }
    if (typeof value === 'number' && Number.isFinite(value)) { return String(value); }
    throw excelImportError(rowNumber, `「${header}」は文字列必須（真偽値・日付・数式・リッチテキスト等は不可）`);
}

function excelIntegerCell(value: any, rowNumber: number, header: string): number | undefined {
    if (isEmptyExcelCell(value)) { return undefined; }
    const number = typeof value === 'number' ? value
        : typeof value === 'string' && /^[+-]?\d+$/.test(value.trim()) ? Number(value.trim())
        : NaN;
    if (!Number.isSafeInteger(number)) {
        throw excelImportError(rowNumber, `「${header}」は整数必須`);
    }
    return number === 0 ? 0 : number;
}

function excelBooleanCell(value: any, rowNumber: number, header: string): boolean | undefined {
    if (isEmptyExcelCell(value)) { return undefined; }
    if (typeof value === 'boolean') { return value; }
    if (typeof value === 'string') {
        const normalized = value.trim().toUpperCase();
        if (normalized === 'TRUE') { return true; }
        if (normalized === 'FALSE') { return false; }
    }
    throw excelImportError(rowNumber, `「${header}」はTRUE／FALSE／空欄のいずれか必須`);
}

function excelChoiceValuesCell(value: any, rowNumber: number, header = '選択肢'): string[] {
    let parsed: any;
    try {
        if (typeof value !== 'string') { throw new Error('文字列ではない'); }
        parsed = JSON.parse(value);
    } catch {
        throw excelImportError(rowNumber, `「${header}」はJSON文字列配列必須`);
    }
    if (!Array.isArray(parsed) || parsed.some((v: any) => typeof v !== 'string')) {
        throw excelImportError(rowNumber, `「${header}」はJSON文字列配列必須`);
    }
    return parsed;
}

function parseExcelNamePatterns(
    dataRows: ExcelDataRow[], headers: string[], headerRow: any
): { item: any; rowNumbers: Set<number> } | null {
    // 重複した辞書タイプ列の後ろに名前形式があっても見落とさない。
    // 重複自体は下で中止する。
    const typeColumns: number[] = [];
    headers.forEach((header, column) => {
        if (header === '辞書タイプ') { typeColumns.push(column); }
    });
    const nameRows: (ExcelDataRow & { type: string })[] = [];
    for (const dataRow of dataRows) {
        for (const column of typeColumns) {
            const value = dataRow.row.getCell(column).value;
            if (typeof value !== 'string') { continue; }
            const normalized = value.trim().toLowerCase();
            if (normalized === 'namepatterns' || normalized === 'namepatternslot') {
                nameRows.push({
                    ...dataRow,
                    type: normalized === 'namepatterns' ? 'namePatterns' : 'namePatternSlot',
                });
                break;
            }
        }
    }
    if (nameRows.length === 0) { return null; }

    headerRow.eachCell((cell: any, column: number) => {
        if (!isEmptyExcelCell(cell.value) && typeof cell.value === 'object') {
            throw excelImportError(1, `${column}列目のヘッダーは文字列必須（日付・数式・リッチテキスト等は不可）`);
        }
    });
    const columns = new Map<string, number>();
    headers.forEach((header, column) => {
        if (!header) { return; }
        if (columns.has(header)) {
            throw excelImportError(1, `ヘッダー「${header}」が重複しています`);
        }
        columns.set(header, column);
    });

    const valueByHeader = (row: any, header: string): any => {
        const column = columns.get(header);
        return column === undefined ? undefined : row.getCell(column).value;
    };
    const checkCells = (dataRow: ExcelDataRow, allowed: string[]): void => {
        for (const cell of excelRowCells(dataRow.row)) {
            const header = headers[cell.column] || '';
            const label = header ? `「${header}」` : `${cell.column}列目（ヘッダーなし）`;
            if (typeof cell.value === 'object') {
                throw excelImportError(dataRow.rowNumber,
                    `${label}のセルは値必須（日付・数式・リッチテキスト・ハイパーリンク等は不可）`);
            }
            if (!allowed.includes(header)) {
                throw excelImportError(dataRow.rowNumber, `対象外／未知の列${label}に値があります`);
            }
        }
    };
    const itemFor = (declarations: any[]): any => ({
        id: '__namePatterns__',
        dictType: '__namePatterns__',
        code: '(名前形式)',
        title: `Excel namePatterns（${declarations.length}件）`,
        namePatterns: declarations,
    });
    const rowNumbers = new Set(nameRows.map(r => r.rowNumber));

    // 他欄が全て空の namePatterns 1行だけが宣言削除。空行は数えず、
    // 値のある他行との混在は、削除か記入漏れか決められないため中止する。
    const emptyPatterns = nameRows.filter(r => r.type === 'namePatterns'
        && excelRowCells(r.row).every(cell => headers[cell.column] === '辞書タイプ'));
    if (emptyPatterns.length > 0) {
        if (dataRows.filter(r => excelRowCells(r.row).length > 0).length !== 1) {
            throw excelImportError(emptyPatterns[0].rowNumber,
                '他欄が空のnamePatterns行（宣言削除）は他行と混在できません');
        }
        return { item: itemFor([]), rowNumbers };
    }

    const declarations: any[] = [];
    const patternRowNumbers: number[] = [];
    const byForm = new Map<string, any>();
    for (const dataRow of nameRows.filter(r => r.type === 'namePatterns')) {
        checkCells(dataRow, ['辞書タイプ', 'コード名', 'タイトル', '説明', '記入例', '名前形式記入例宣言',
            '書込み可否', '書込み例外プログラム']);
        const form = excelTextCell(valueByHeader(dataRow.row, 'コード名'), dataRow.rowNumber, 'コード名');
        if (form === undefined) {
            throw excelImportError(dataRow.rowNumber, 'コード名（form）必須');
        }
        if (byForm.has(form)) {
            throw excelImportError(dataRow.rowNumber, `formが重複しています: ${form}`);
        }
        const example = excelTextCell(valueByHeader(dataRow.row, '記入例'), dataRow.rowNumber, '記入例') ?? '';
        const exampleDeclared = excelBooleanCell(
            valueByHeader(dataRow.row, '名前形式記入例宣言'), dataRow.rowNumber, '名前形式記入例宣言');
        if (exampleDeclared === false && example !== '') {
            throw excelImportError(dataRow.rowNumber, '名前形式記入例宣言がFALSEなのに記入例があります');
        }
        // form・タイトル・説明・記入例は大文字化もtrimもしない。
        // 記入例宣言の空欄は記入例の有無で決め、TRUEなら空文字も残す。
        const declaration: any = {
            form,
            slots: {},
            title: excelTextCell(valueByHeader(dataRow.row, 'タイトル'), dataRow.rowNumber, 'タイトル') ?? '',
            desc: excelTextCell(valueByHeader(dataRow.row, '説明'), dataRow.rowNumber, '説明') ?? '',
        };
        if (exampleDeclared ?? (example !== '')) { declaration.example = example; }
        // 書込み可否は全体置換で落とさないための保持欄。空欄=宣言なしで、
        // 値の意味判定は本体ではしない。例外プログラムはJSON文字列配列。
        const access = excelTextCell(
            valueByHeader(dataRow.row, '書込み可否'), dataRow.rowNumber, '書込み可否')?.trim();
        if (access) { declaration.access = access; }
        const writePrograms = valueByHeader(dataRow.row, '書込み例外プログラム');
        if (!isEmptyExcelCell(writePrograms)) {
            declaration.writePrograms = excelChoiceValuesCell(
                writePrograms, dataRow.rowNumber, '書込み例外プログラム');
        }
        declarations.push(declaration);
        patternRowNumbers.push(dataRow.rowNumber);
        byForm.set(form, declaration);
    }

    const slotColumns: { [kind: string]: string[] } = {
        number: ['最小', '最大', '最小桁数', '最大桁数'],
        name: ['先頭文字', '後続文字', '最小長', '最大長'],
        choice: ['選択肢'],
    };
    const slotRowNumbers = new Map<string, number>();
    for (const dataRow of nameRows.filter(r => r.type === 'namePatternSlot')) {
        const kind = excelTextCell(
            valueByHeader(dataRow.row, '置換部種類'), dataRow.rowNumber, '置換部種類')?.trim().toLowerCase();
        if (kind === undefined || !slotColumns[kind]) {
            throw excelImportError(dataRow.rowNumber,
                kind === undefined ? '置換部種類必須' : `置換部種類が不正です: ${kind}`);
        }
        checkCells(dataRow, ['辞書タイプ', 'コード名', '置換部名', '置換部種類', ...slotColumns[kind]]);
        const form = excelTextCell(valueByHeader(dataRow.row, 'コード名'), dataRow.rowNumber, 'コード名');
        if (form === undefined) {
            throw excelImportError(dataRow.rowNumber, 'コード名（対象form）必須');
        }
        const slotName = excelTextCell(
            valueByHeader(dataRow.row, '置換部名'), dataRow.rowNumber, '置換部名')?.trim();
        if (!slotName) {
            throw excelImportError(dataRow.rowNumber, '置換部名必須');
        }
        const declaration = byForm.get(form);
        if (!declaration) {
            throw excelImportError(dataRow.rowNumber, `対象formがありません: ${form}`);
        }
        if (Object.prototype.hasOwnProperty.call(declaration.slots, slotName)) {
            throw excelImportError(dataRow.rowNumber, `置換部が重複しています: ${form} / ${slotName}`);
        }
        const slot: any = { kind };
        const put = (field: string, value: any): void => {
            if (value !== undefined) { slot[field] = value; }
        };
        const integer = (header: string): number | undefined =>
            excelIntegerCell(valueByHeader(dataRow.row, header), dataRow.rowNumber, header);
        if (kind === 'number') {
            put('min', integer('最小'));
            put('max', integer('最大'));
            put('minDigits', integer('最小桁数'));
            put('maxDigits', integer('最大桁数'));
        } else if (kind === 'name') {
            // 文字種はtrimしない (空白自体も許容文字になりうる)。
            put('firstCharacters', excelTextCell(
                valueByHeader(dataRow.row, '先頭文字'), dataRow.rowNumber, '先頭文字'));
            put('characters', excelTextCell(
                valueByHeader(dataRow.row, '後続文字'), dataRow.rowNumber, '後続文字'));
            put('minLength', integer('最小長'));
            put('maxLength', integer('最大長'));
        } else {
            const values = valueByHeader(dataRow.row, '選択肢');
            if (isEmptyExcelCell(values)) {
                throw excelImportError(dataRow.rowNumber, '選択肢必須');
            }
            slot.values = excelChoiceValuesCell(values, dataRow.rowNumber);
        }
        // __proto__ という置換部名でも実キーとして残す。行順が宣言順。
        Object.defineProperty(declaration.slots, slotName,
            { value: slot, enumerable: true, writable: true, configurable: true });
        slotRowNumbers.set(`${form}\0${slotName}`, dataRow.rowNumber);
    }

    // 範囲・桁数・長さ・重複・重なり等の宣言検証は現行モジュールに任せ、
    // Excel取込エラーとして表面化する。宣言位置が分かれば行番号へ戻す。
    try {
        parseNamePatterns(declarations, 'namePatterns');
    } catch (e: any) {
        const message = String(e?.message ?? e);
        const match = /namePatterns\[(\d+)\](?:\.slots\.([A-Za-z_][A-Za-z0-9_]*))?/.exec(message);
        const index = match ? Number(match[1]) : -1;
        const rowNumber = declarations[index]
            ? (match?.[2]
                ? slotRowNumbers.get(`${declarations[index].form}\0${match[2]}`) ?? patternRowNumbers[index]
                : patternRowNumbers[index])
            : undefined;
        if (rowNumber !== undefined) { throw excelImportError(rowNumber, message); }
        throw new Error(`Excel取込が不正（名前形式）: ${message}。取込中止。`);
    }
    return { item: itemFor(declarations), rowNumbers };
}

// Excelの番号帯 (varsPattern) も名前形式と同じく宣言全体を置き換える。
// 帯は通常行の項目へ潰せないため、対象外欄・重複ヘッダー・不正な生成宣言は
// 行番号付きで中止する。帯で扱う欄は、帯の項目欄として生成項目へ渡るもの
// (タイトル・説明・記入例・形式・禁止・スペースチェック) と range / vars の
// 専用欄だけ。マクロ欄と書込み可否・例外プログラム (マクロ側の保護宣言) は
// 帯では扱わない。
function parseExcelVarsPatterns(
    dataRows: ExcelDataRow[], headers: string[], headerRow: any
): { item: any; rowNumbers: Set<number> } | null {
    const typeColumns: number[] = [];
    headers.forEach((header, column) => {
        if (header === '辞書タイプ') { typeColumns.push(column); }
    });
    const bandRows: ExcelDataRow[] = [];
    for (const dataRow of dataRows) {
        for (const column of typeColumns) {
            const value = dataRow.row.getCell(column).value;
            if (typeof value === 'string' && value.trim().toLowerCase() === 'varspattern') {
                bandRows.push(dataRow);
                break;
            }
        }
    }
    if (bandRows.length === 0) { return null; }

    headerRow.eachCell((cell: any, column: number) => {
        if (!isEmptyExcelCell(cell.value) && typeof cell.value === 'object') {
            throw excelImportError(1, `${column}列目のヘッダーは文字列必須（日付・数式・リッチテキスト等は不可）`);
        }
    });
    const columns = new Map<string, number>();
    headers.forEach((header, column) => {
        if (!header) { return; }
        if (columns.has(header)) {
            throw excelImportError(1, `ヘッダー「${header}」が重複しています`);
        }
        columns.set(header, column);
    });
    const valueByHeader = (row: any, header: string): any => {
        const column = columns.get(header);
        return column === undefined ? undefined : row.getCell(column).value;
    };
    const checkCells = (dataRow: ExcelDataRow, allowed: string[]): void => {
        for (const cell of excelRowCells(dataRow.row)) {
            const header = headers[cell.column] || '';
            const label = header ? `「${header}」` : `${cell.column}列目（ヘッダーなし）`;
            if (typeof cell.value === 'object') {
                throw excelImportError(dataRow.rowNumber,
                    `${label}のセルは値必須（日付・数式・リッチテキスト・ハイパーリンク等は不可）`);
            }
            if (!allowed.includes(header)) {
                throw excelImportError(dataRow.rowNumber, `対象外／未知の列${label}に値があります`);
            }
        }
    };
    const itemFor = (declarations: any[]): any => ({
        id: '__varsPatterns__',
        dictType: '__varsPatterns__',
        code: '(番号帯)',
        title: `Excel vars patterns（${declarations.length}件）`,
        varsPatterns: declarations,
    });
    const rowNumbers = new Set(bandRows.map(r => r.rowNumber));

    // 他欄が全て空の varsPattern 1行だけが帯の全削除。名前形式と同じ扱い。
    const emptyBands = bandRows.filter(r =>
        excelRowCells(r.row).every(cell => headers[cell.column] === '辞書タイプ'));
    if (emptyBands.length > 0) {
        if (dataRows.filter(r => excelRowCells(r.row).length > 0).length !== 1) {
            throw excelImportError(emptyBands[0].rowNumber,
                '他欄が空のvarsPattern行（帯の全削除）は他行と混在できません');
        }
        return { item: itemFor([]), rowNumbers };
    }

    const allowed = ['辞書タイプ', 'タイトル', '説明', '記入例',
        '必須引数', '前必須', '前任意', '後必須', '後任意', '最後尾', '最低1つ選択必須',
        '行内禁止', '前禁止', '後禁止', '単独行のみ', 'スペースチェック',
        '帯範囲開始', '帯範囲終了', '帯生成宣言'];
    const declarations: any[] = [];
    for (const dataRow of bandRows) {
        checkCells(dataRow, allowed);
        const text = (header: string): string | undefined =>
            excelTextCell(valueByHeader(dataRow.row, header), dataRow.rowNumber, header);
        const title = text('タイトル');
        if (title === undefined || title === '') {
            throw excelImportError(dataRow.rowNumber, 'タイトル必須');
        }
        const rangeStart = text('帯範囲開始')?.trim();
        const rangeEnd = text('帯範囲終了')?.trim();
        if (!rangeStart || !rangeEnd) {
            throw excelImportError(dataRow.rowNumber, '帯範囲開始／帯範囲終了必須');
        }
        const declaration: any = {
            range: [rangeStart, rangeEnd],
            title,
            desc: text('説明') ?? '',
        };
        // 生成宣言 vars はJSONオブジェクト。各値の検証は VarsDictionary に任せる。
        const varsCell = valueByHeader(dataRow.row, '帯生成宣言');
        if (!isEmptyExcelCell(varsCell)) {
            if (typeof varsCell !== 'string') {
                throw excelImportError(dataRow.rowNumber, '「帯生成宣言」はJSONオブジェクト文字列必須');
            }
            let parsedVars: any;
            try {
                parsedVars = JSON.parse(varsCell);
            } catch {
                throw excelImportError(dataRow.rowNumber, '「帯生成宣言」はJSONオブジェクト文字列必須');
            }
            if (!isPlainObject(parsedVars)) {
                throw excelImportError(dataRow.rowNumber, '「帯生成宣言」はJSONオブジェクト文字列必須');
            }
            declaration.vars = parsedVars;
        }
        const example = text('記入例');
        if (example) { declaration.example = example; }
        const format: any = {};
        const formatFields: [string, string][] = [
            ['必須引数', 'required'], ['前必須', 'preRequired'], ['前任意', 'preOptional'],
            ['後必須', 'postRequired'], ['後任意', 'optional'], ['最後尾', 'suffix'],
            ['最低1つ選択必須', 'requireOneOf'],
        ];
        for (const [header, field] of formatFields) {
            const value = text(header)?.trim();
            if (value) { format[field] = value; }
        }
        if (Object.keys(format).length > 0) { declaration.format = format; }
        const conflicts: any = {};
        const forbiddenFields: [string, string][] = [
            ['行内禁止', 'anywhere'], ['前禁止', 'preForbidden'], ['後禁止', 'postForbidden'],
        ];
        for (const [header, field] of forbiddenFields) {
            const raw = text(header)?.trim();
            if (raw) {
                let names: string[];
                try {
                    names = parseForbiddenList(parseExcelForbiddenField(raw, header), header);
                } catch (e: any) {
                    throw excelImportError(dataRow.rowNumber, String(e?.message ?? e));
                }
                if (names.length > 0) { conflicts[field] = names; }
            }
        }
        if (excelBooleanCell(valueByHeader(dataRow.row, '単独行のみ'), dataRow.rowNumber, '単独行のみ') === true) {
            conflicts.alone = true;
        }
        if (Object.keys(conflicts).length > 0) { declaration.conflicts = conflicts; }
        if (excelBooleanCell(valueByHeader(dataRow.row, 'スペースチェック'), dataRow.rowNumber, 'スペースチェック') === true) {
            declaration.checkSpace = true;
        }
        declarations.push(declaration);
    }

    // range・生成宣言・置換の検証は現行モジュールに任せ、Excel取込エラーとして出す。
    try {
        new VarsDictionary({ entries: {}, patterns: declarations }, []);
    } catch (e: any) {
        throw new Error(`Excel取込が不正（番号帯）: ${String(e?.message ?? e)}。取込中止。`);
    }
    return { item: itemFor(declarations), rowNumbers };
}

export async function parseExcel(base64Data: string, fileName?: string): Promise<any[]> {
    const items: any[] = [];
    
    // =========================================================================
    // 📁 JSONファイルのインポート処理
    // =========================================================================
    if (fileName && fileName.toLowerCase().endsWith('.json')) {
        try {
            // ファイル名だけで辞書タイプを決める。gcode (1).json 等を推測せず、
            // blocks/settings/macro_rules を含む対応外ファイルも取込時に止める。
            const baseName = fileName.split(/[\\/]/).pop() || fileName;
            const dictType = baseName.slice(0, -'.json'.length).toLowerCase();
            if (!EDITABLE_DICT_TYPES.includes(dictType)) {
                throw jsonImportError(fileName,
                    `辞書タイプを決められません（対応: ${EDITABLE_DICT_TYPES.map(t => `${t}.json`).join(', ')}）`);
            }

            let jsonText: string;
            try {
                // fatal指定でShift_JIS等を置換文字へ潰さない。UTF-8 BOMは通常どおり受ける。
                jsonText = new TextDecoder('utf-8', { fatal: true })
                    .decode(Buffer.from(base64Data, 'base64'));
            } catch {
                throw jsonImportError(fileName, 'UTF-8ではありません');
            }
            let jsonData: any;
            try {
                jsonData = JSON.parse(jsonText);
            } catch (e: any) {
                throw jsonImportError(fileName, `JSON parse失敗: ${e?.message ?? e}`);
            }
            if (!isPlainObject(jsonData)) {
                throw jsonImportError(fileName, 'トップレベルはオブジェクト必須');
            }
            for (const key of ['blocks', 'settings']) {
                if (Object.prototype.hasOwnProperty.call(jsonData, key)) {
                    throw jsonImportError(`${fileName} ${key}`, 'JSON取込の対応外キー');
                }
            }

            // 二層varsとuser_variablesは、巨大な帯や定義構造を保留画面で
            // 個別項目へ潰さず、ファイル単位の1件として運ぶ。保存先が
            // 非空の既存辞書の場合だけ、保存側で通常取込項目へ展開する。
            if (dictType === 'user_variables'
                || (dictType === 'vars'
                    && (isTwoLayerVars(jsonData) || 'entries' in jsonData || 'patterns' in jsonData))) {
                return [structuredJsonItem(dictType, jsonData, fileName)];
            }

            let sourceData = jsonData;
            // vars の名前形式は登録名ではない。専用保留項目として運び、
            // 不正宣言は黙って落とさず取込を中止する。
            let namePatternsItem: any = null;
            if (dictType === 'vars'
                && Object.prototype.hasOwnProperty.call(jsonData, 'namePatterns')) {
                try {
                    parseNamePatterns(jsonData.namePatterns, `${fileName} namePatterns`);
                } catch (e: any) {
                    throw jsonImportError(`${fileName} namePatterns`, String(e?.message ?? e));
                }
                namePatternsItem = {
                    id: '__namePatterns__',
                    dictType: '__namePatterns__',
                    code: '(名前形式)',
                    title: `vars.json namePatterns（${jsonData.namePatterns.length}件）`,
                    namePatterns: jsonData.namePatterns,
                };
                sourceData = { ...jsonData };
                delete sourceData.namePatterns;
            }

            Object.keys(sourceData).forEach((key, index) => {
                items.push(buildJsonEntryItem(dictType, key, sourceData[key], fileName, index));
            });
            if (namePatternsItem) { items.push(namePatternsItem); }
            return items;
        } catch (e: any) {
            if (e instanceof Error && e.message.startsWith('JSON取込が不正')) { throw e; }
            throw jsonImportError(fileName, String(e?.message ?? e));
        }
    }

    // =========================================================================
    // 📊 Excelファイルのインポート処理
    // =========================================================================
    const workbook = new ExcelJS.Workbook();
    const buffer = Buffer.from(base64Data, 'base64');
    await workbook.xlsx.load(buffer as any);
    
    const worksheet = workbook.worksheets[0];
    if (!worksheet) { return []; }

    const headers: string[] = [];
    worksheet.getRow(1).eachCell((cell, colNumber) => {
        headers[colNumber] = cell.value ? cell.value.toString().trim() : '';
    });

    const dataRows: ExcelDataRow[] = [];
    worksheet.eachRow((row, rowNum) => {
        if (rowNum !== 1) { dataRows.push({ row, rowNumber: rowNum }); }
    });
    // 名前形式行は先に全件検証し、不正なら通常行も含め取込全体を中止する。
    const namePatterns = parseExcelNamePatterns(dataRows, headers, worksheet.getRow(1));
    // 番号帯行も同様に先に全件検証する。
    const varsPatterns = parseExcelVarsPatterns(dataRows, headers, worksheet.getRow(1));

    let rowNumber = 2;
    for (const { row, rowNumber: rowNum } of dataRows) {
        if (namePatterns?.rowNumbers.has(rowNum) || varsPatterns?.rowNumbers.has(rowNum)) { rowNumber++; continue; }

        const getValueByHeader = (headerName: string): string => {
            const colIndex = headers.indexOf(headerName);
            if (colIndex === -1) { return ''; }
            const cell = row.getCell(colIndex);
            return cell.value ? cell.value.toString().trim() : '';
        };

        // 先頭スペースが意味を持つ欄（マクロ必須の " N" = スペース必須）用に未trim取得
        const getRawValueByHeader = (headerName: string): string => {
            const colIndex = headers.indexOf(headerName);
            if (colIndex === -1) { return ''; }
            const cell = row.getCell(colIndex);
            return cell.value ? cell.value.toString().trimEnd() : '';
        };

        // 記入例は先頭・末尾の空行も本文なので、他の欄と違って trim しない。
        const getUntrimmedValueByHeader = (headerName: string): string => {
            const colIndex = headers.indexOf(headerName);
            if (colIndex === -1) { return ''; }
            const value = row.getCell(colIndex).value;
            return value === null || value === undefined ? '' : value.toString();
        };

        const code = getValueByHeader('コード名').toUpperCase().trim();
        const dictType = getValueByHeader('辞書タイプ').toLowerCase().trim();
        // ユーザ変数のタイトルは空白も含めて名前として扱い、落とさない。
        const title = dictType === 'user_variables'
            ? getUntrimmedValueByHeader('タイトル')
            : getValueByHeader('タイトル');

        if (code && title) {
            const item: any = {
                dictType: dictType,
                // ユーザ変数の区分。使い方メモ / カテゴリ定義 (英語表記も可)。
                // 空欄は未指定 (保存側で既存対応付け→無ければ使い方メモ新規)。
                // 不正値はそのまま渡し、保存時に明示エラーにする。
                userVariableKind: (() => {
                    const raw = getValueByHeader('ユーザ変数区分').trim();
                    if (raw === '使い方メモ' || raw.toLowerCase() === 'usagenote') { return 'usageNote'; }
                    if (raw === 'カテゴリ定義' || raw.toLowerCase() === 'definition') { return 'definition'; }
                    return raw;
                })(),
                code: code,
                title: title,
                desc: getValueByHeader('説明').trim(),
                
                // 💡 新規追加：記入例の読み取り（Excelインポート時）
                example: getUntrimmedValueByHeader('記入例'),
                
                formatRequired: getValueByHeader('必須引数').trim(),
                formatPreRequired: getValueByHeader('前必須').trim(),
                formatPreOptional: getValueByHeader('前任意').trim(),
                formatPostRequired: getValueByHeader('後必須').trim(),
                formatOptional: getValueByHeader('後任意').trim(),
                formatSuffix: getValueByHeader('最後尾').trim(),
                formatRequireOneOf: getValueByHeader('最低1つ選択必須').trim(),

                // スペース区切りの禁止コードをカンマ区切りへ。空白入り名は二重引用符
                conflictsAnywhere: parseExcelForbiddenField(getValueByHeader('行内禁止'), '行内禁止'),
                conflictsPreForbidden: parseExcelForbiddenField(getValueByHeader('前禁止'), '前禁止'),
                conflictsPostForbidden: parseExcelForbiddenField(getValueByHeader('後禁止'), '後禁止'),
                conflictsAlone: getValueByHeader('単独行のみ').toUpperCase().trim() === 'TRUE',
                
                // マクロ引数
                macroArgsRequired: getRawValueByHeader('マクロ必須'), // 先頭スペース保持（飛び先スペース必須の表現）
                macroArgsOptional: getValueByHeader('マクロ任意').trim(),
                macroArgsAllowedValues: getValueByHeader('マクロ値制限').trim(),
                checkSpace: getValueByHeader('スペースチェック').toUpperCase().trim() === 'TRUE',
                // 空欄は未指定 (既存宣言を消さない)。TRUE/FALSE の明示だけ運ぶ
                ...(() => {
                    const raw = getValueByHeader('コメント内のみ').toUpperCase().trim();
                    return raw === 'TRUE' ? { commentOnly: true } : raw === 'FALSE' ? { commentOnly: false } : {};
                })(),

                // 旧ラベル形式列（settings側へ移行済み）。値があれば保存時に表面化させる
                labelPrefix: getValueByHeader('ラベル接頭辞').trim()
                    || ((getValueByHeader('ラベル飛び先接頭辞') || getValueByHeader('ラベルスペース必須')).toUpperCase().trim() === 'TRUE' ? '(旧形式)' : ''),

                id: Date.now() + rowNumber
            };

            // 辞書タイプはExcelの「辞書タイプ」欄の明示値のみ。空欄でも
            // コードの頭文字から補完しない（空のまま保留リストに残し、
            // 保存時に明示エラーとして表面化させる）。
            items.push(item);
        }
        rowNumber++;
    }

    if (namePatterns) { items.push(namePatterns.item); }
    if (varsPatterns) { items.push(varsPatterns.item); }
    return items;
}
