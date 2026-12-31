# gcode-assist

NC / G-code 向け VS Code 拡張機能の開発リポジトリ（プライベート）。

## プロジェクト

| フォルダ | 内容 | 状態 |
|---|---|---|
| `gcode-debug` | 本体。G-code の構文チェックと、辞書ベースのコード解説を行う汎用エディター拡張 | 公開済み v0.3.3（Marketplace、publisher: ykid）。開発中は 0.3.31 |
| `gcode-macro-engine` | gcode-debug のアドオン。辞書駆動の NC マクロ実行エンジン（旧 gcode-macro-simulator の後継） | 未公開（開発中） |
| `gcode-fingerprint-engine` | gcode-debug のアドオン。NC ファイルの指紋識別による制御盤・機種の推定 | 未公開（精度検証中） |
| `gcode-syntax-engine` | gcode-debug のアドオン。辞書駆動の構文チェック専用エンジン（検査のみ、段階1） | 未公開（開発中） |

## 設計方針（gcode-debug）

- 汎用エディターが目標。機種・制御盤ごとの知識はコードに埋め込まず、辞書として外部化する
- 辞書は制御盤・機械ごとのフォルダに JSON で配置し、利用者が編集・追加できる（編集機能と Excel インポートを内蔵）
- `.nc`（FANUC）と `.NC`（Brother）は大文字・小文字を区別して扱う

## 関連

- `gcode-dict-exporter`（辞書フォルダを Excel インポート形式へ書き出す開発用ツール）は別リポジトリで管理している
