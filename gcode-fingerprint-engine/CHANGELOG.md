# Change Log

All notable changes to the "gcode-fingerprint-engine" extension will be documented in this file.

## [0.0.2] - 2026-12-11

- NCファイルの指紋（TF-IDFコサイン類似度）による制御盤・機種の判別。本体 gcode-debug の公開API経由で辞書を固定する
- 階層判別: 辞書フォルダ階層をレベルごとに辿り、確定できないレベルでは候補をQuickPickで提案する
- 世代フォルダ化（OSP/OSP300・OSP500）に伴う学習済みパスプロファイルの自動移行
- ライセンス文面（LICENSE.txt）を追加
