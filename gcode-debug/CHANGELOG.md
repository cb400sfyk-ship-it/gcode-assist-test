# Change Log

All notable changes to the "gcode-debug" extension will be documented in this file.

Check [Keep a Changelog](http://keepachangelog.com/) for recommendations on how to structure this file.

## [Unreleased]

- 制御盤8件（OSP / FANUC / brother / HEIDENHAIN / Siemens / FAGOR / Haas / LinuxCNC）を言語登録し、制御盤ごとの有効・無効設定を追加。既定は OSP / FANUC / brother が有効、残り5件が無効。無効な制御盤は自動判別・手動言語一覧・辞書一覧から外れる。辞書の充実度は制御盤ごとに異なる
- FAGOR 辞書を 8055 / 8060 に分割。FANUC 配下に MAKINO v61 辞書を追加
- 辞書の自動バックアップを追加。編集・取込の保存時に辞書全体を拡張機能フォルダ外へ保存し、旧バージョンのバックアップがあれば起動時に復旧するか確認する
- ラベル形式の宣言を辞書エントリの `label` から `settings.json` の `labels` へ移行。桁位置別の文字種、文字群の順序、数値下限、直後のスペース／タブ必須、予約接頭辞を宣言できる。軸順は `settings.json` の `axisOrder` で別宣言
- 空白入りの登録名、変数名形式 `namePatterns`（編集画面・Excel・JSON 取込を含む）、コメント内特殊指令 `commentOnly` に対応
- ヒントの辞書一覧は6タブ（Gコード / Mコード / システム変数 / 関数 / ニーモニック / ユーザ変数）。Excel 雛形と取込は34列。旧25列・5タブの記述は現行では置き換わっている
- 辞書の手動切り替えは、選択後に「切り替え」ボタンで確定する形に変更。画面文言を簡潔化
- メモリキャッシュ（`gcode.useMemoryCache`）の既定を有効に変更
- ヒント・色分けの境界（空白なし連結、カーソル・コメント境界、融合形、ドット名、分割エディタ）、形式チェックの境界（必須・禁止・単独行・マクロ引数・軸・プログラム番号、10,000行境界、検査1件の失敗で他の診断を止めない）、辞書編集・取込の保存先・項目保持・型検証・失敗表示、辞書の文字コードとキャッシュの不具合を修正
- 辞書未登録トークン（unregistered）の色分けと設定は現行に無い。指定文字列（customStrings）の色分けだけが残る

## [0.3.31] - 2026-12-11

- 指定文字列（customStrings）と辞書未登録トークン（unregistered）の色分けを追加。検索順序は辞書照合 → 指定文字列 → 未登録の順で、色は設定で変更可能
- メモリー節約モード（`gcode.highlight.memorySavingMode`）を追加。有効時はスクロール時に表示範囲の前後50行だけを色分けし、巨大ファイルのメモリ使用量を抑える
- スクロール時に色分けが消えないよう色保持を改善
- 辞書を統合し、OSP 辞書を世代フォルダ（OSP/OSP300・OSP/OSP500）に再編。機械フォルダは世代をまたいで検索する
- マクロエンジンへの委譲コマンド `gcode.openMacroEngine` を追加（エンジン拡張機能が無い場合は警告を表示）
- ライセンス文面（LICENSE.txt）を追加し、package.json と README に明記

## [0.3.3] - 2026-12-06

- 言語IDをメーカー表記に統一（osp → OSP、fanuc → FANUC）。VS Code の言語別設定で `[osp]` / `[fanuc]` を使っている場合は `[OSP]` / `[FANUC]` への読み替えが必要です
- 公開API `updateLanguageId` に辞書フォルダの指定を追加（外部拡張機能からの連携用）
- Marketplace の説明文と拡張機能の説明を整備

- ラベル（シーケンス名）形式チェックを追加：辞書エントリの `label` 設定で接頭辞・文字種・最大桁数・GOTO飛び先の接頭辞とスペース必須を制御盤ごとに定義可能に。編集画面に「ラベル設定（特殊項目）」を追加し、Excel入出力は25列に拡張
- ヒントビューの辞書一覧を5タブ（Gコード / Mコード / 変数 / 関数 / ニーモニック）に拡張し、一覧の表示項目（タイトル / 説明 / 記入例 / 形式 / スペース印）を選択・保存可能に
- スペースチェックを追加：`checkSpace` を有効にしたコードでは、辞書リストの記述をテンプレートとしてスペースの有無・個数まで照合。あわせて辞書リストの区切りをスペースからカンマに変更
- 括弧チェック（blocks.json）に `allowNesting` / `highlightWholeLine` / `nestingErrorMessage` / `unmatchedEndMessage` オプションを追加
- 編集画面での保存時に、画面に無い未知のキーを保持するよう改善

## [0.3.2] - 2026-11-24

- Marketplace 公開
