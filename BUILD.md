# ビルド手順

3プロジェクト（本体 `gcode-debug` / 指紋 `gcode-fingerprint-engine` / マクロ `gcode-macro-engine`）とも TypeScript を `tsc` で `out/` に出す構成。ビルドツールはそれだけ。

`gcode-syntax-engine` はこのルートの統合 launch / tasks の対象外で、単独で開いてビルド・テストする（`npm run compile` / `npm test` / `npm run verify`）。

## 前提

- Node.js（LTS版）と VS Code。`engines` が `^1.107.0` なので VS Code はそれ以降。
- 開くフォルダは各プロジェクトではなく、直下に `.vscode/` があるこのルート（統合テスト用の launch/tasks がここにある）。

## 初回だけ（clone直後・node_modulesが無いとき）

node_modules は GitHub に入っていないので、3つとも依存を入れる。lock準拠の `npm ci` が原則で、`npm install` は依存を追加・更新するときだけ（lockが書き換わる）。

```powershell
cd gcode-debug;              npm ci; cd ..
cd gcode-macro-engine;       npm ci; cd ..
cd gcode-fingerprint-engine; npm ci; cd ..
```

## 日常の開発

VS Code でこのルートを開いて、実行とデバッグから **「Run All Extensions」を選んで F5**。`preLaunchTask` で Compile All（3プロジェクトの `npm run compile`）が自動で走り、3拡張入りの Extension Development Host が別ウィンドウで起動する。個別に試すなら「Run gcode-debug」等の構成もある。

注意: 指紋とマクロは `extensionDependencies: ykid.gcode-debug` なので、単体構成で起動すると本体がインストール済みでないと有効化されない。統合確認は Run All が正解。

## 手動ビルド・watch

```powershell
cd gcode-debug
npm run compile   # 1回だけ tsc
npm run watch     # 保存のたびに再コンパイル
```

watch 中にコードを直したら、開発ホスト側で `Ctrl+R`（ウィンドウ再読み込み）しないと反映されない。F5起動の場合は preLaunchTask が毎回コンパイルするので watch は不要。

## 検証コマンド

- 本体・指紋: `npm run lint`
- マクロ: `npm test`（単体）と `npm run verify`（検証スイート）
- 指紋: `npm test` は vscode-test で、pretest で compile＋lint が先に走る

## VSIX化（配布・実機インストール用）

vsce は devDependency に入っていないので npx 経由。`vscode:prepublish` が自動で compile するので事前ビルドは不要。

```powershell
cd gcode-debug
npx @vscode/vsce package
```

repository フィールドが無いので警告が出たら `--allow-missing-repository` を付ける。出来た `.vsix` は VS Code の拡張機能ビュー「… → VSIXからインストール」で入る。バージョンを上げる場合は package.json の `version` と CHANGELOG を先に更新してから package する。
