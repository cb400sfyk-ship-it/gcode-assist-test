// types.ts
import * as vscode from 'vscode';
import { KeyTrie } from '../parts/keyTrie';

/**
 * 統一スキーマ：辞書データの構造定義
 * すべてのモジュール（インポート、編集、バリデータ、ヒント表示）で共通して使用されるデータ型
 */
export interface DictionaryItem {
    code: string;           // コード名（例: G01, M03）
    title: string;          // タイトル
    desc: string;           // 説明文
    
    // 💡 追加：記入例と色指定
    example?: string;       // 記入例（フォーマット領域に表示される実データ）
    customColor?: string;   // 指定色（HEXコード。空の場合はエディタのテーマ色に準拠）
    checkSpace?: boolean;   // スペースチェック（format にスペース込みで書かれた形と合うかを比べ直す。不足だけを見る）

    // 【記入フォーマット制約】
    format?: {
        required?: string;     // コマンドの後（右側）に必須
        preRequired?: string;  // コマンドの前（左側）に必須
        preOptional?: string;  // コマンドの前（左側）に任意
        postRequired?: string; // コマンドより後方（右側）に必須位置指定
        optional?: string;     // 後方（右側）に任意
        suffix?: string;       // 行の最後尾
        requireOneOf?: string; // 最低1つ選択必須
    };

    // 【競合・記述位置の制約】
    conflicts?: {
        anywhere?: string[];      // 行内での同時記述禁止
        preForbidden?: string[];  // コマンドの前（左側）への記述禁止
        postForbidden?: string[]; // コマンドの後（右側）への記述禁止
        alone?: boolean;          // 単独行でのみ記述可能フラグ
    };

    // 【マクロプログラム引数制約】
    macroArgs?: {
        required?: string;        // 必須のマクロ引数 (例: "A,B")
        optional?: string;        // 任意のマクロ引数 (例: "I,J,K")
        allowedValues?: {         // 引数ごとの値制限 (例: { "A": ["1", "2"], "B": ["3"] })
            [arg: string]: string[];
        };
    };
}

/**
 * すべてのバリデータが共通して持つ基本インターフェース
 */
export interface IValidator {
    /** * バリデータの識別ID (例: "axisRuleCheck", "blockNestingCheck")
     * ※ VS Code設定やJSONファイルでのON/OFF切り替えに使用します
     */
    readonly id: string;

    /**
     * 検査開始前の準備処理
     * JSONから読み込まれた辞書(dict)や設定(settings)を受け取り、正規表現などを準備します。
     * cmdTrie は loadDictionary が作る本体共有の照合索引で、辞書判定を
     * 検査器ごとに作り直さないために渡す。
     */
    prepare(settings: any, dict: any, cmdTrie?: KeyTrie): void;
}


/**
 * 【ライン群】1行ずつ高速に処理するバリデータ
 */
export interface ILineValidator extends IValidator {
    /** * 渡された1行のテキストを検査し、エラーがあればDiagnostic配列を返します。 */
    validateLine(text: string, lineIndex: number): vscode.Diagnostic[];
}

/**
 * 【グローバル群】ファイル全体の状態を処理するバリデータ
 */
export interface IGlobalValidator extends IValidator {
    /** * ファイル全行の配列を受け取り、全体を検査してエラーを返します。
     */
    validateDocument(lines: string[], fileName?: string): vscode.Diagnostic[];
}