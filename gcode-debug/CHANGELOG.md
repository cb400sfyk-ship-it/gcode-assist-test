# Change Log

All notable changes to the "gcode-debug" extension will be documented in this file.

Check [Keep a Changelog](http://keepachangelog.com/) for recommendations on how to structure this file.

## [Unreleased]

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
