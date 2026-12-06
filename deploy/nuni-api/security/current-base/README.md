# nuni-api 依賴安全修補：疊在現行正式來源上的候選

上一層 `security/source.json` 的候選（tree `e21d11bf…`）是疊在 10 月的正式 tree `b0a10ac…` 上，migration 只到 279，也沒有通知防護與背景讀取的程式。現行正式 nuni-api 已是 `sha256:a0b2bd6c…`（revision `6d4a8981…`，含 280–285），所以那個候選不能上線。本目錄把同一批依賴修補改疊到現行正式來源。

## 綁定

| 項目 | 值 |
|---|---|
| 基底 tree | `6d4a898131e24530c7dac9eb70fb36243e825b14`（現行正式映像 a0b2bd6c 的 revision） |
| 套用 patch | `0001-runtime-deps-security.patch` → `2c8f38e4…`、`0003-api-dependency-security-370.patch` → `9190e27f…`、`0004-runtime-node-24.23.0.patch` → `ce60150a…` |
| 候選 tree | `ce60150ace32def36e1565952e4b63313fb05794` |
| 候選映像 | `registry.fly.io/nuni-api:security-awareness-ce60150a` = `sha256:8e615c8eb44e9d9d4ec0fe97bc707eddaff65aed7cd5fecbdc9bd0af22823ba7` |
| 回滾映像 | `registry.fly.io/nuni-api@sha256:a0b2bd6c5e28919438c4e8d954b671ecbe5585228333351d33314299af172b9a` |
| 服務機器 | `857656ef1e7798`、`d897e35f345428`（兩台都在跑，換映像與回滾都要兩台一起） |
| 不可碰 | `8303d0c7191918` |

不納入：`0000`（只用來重建 b0a10ac）與 `0002`（JSON 解析錯誤回 400 屬應用程式行為修正，另案處理）。

`0004` 的原因：`0001` 把 Node 固定在 24.22.1，但現行正式映像已是 24.23.0（11/30 的安全版）。為避免降版，改固定到與正式映像相同的 `node:24.23.0-alpine@sha256:c20202e3…`。

## 準備建置 context

```sh
python3 deploy/nuni-api/security/current-base/prepare.py --verify-only
python3 deploy/nuni-api/security/current-base/prepare.py --source <內容 tree 為 6d4a8981 的正式來源 checkout> --out <新目錄>
```

`prepare.py` 只在本機產生 context，並逐步核對中間 tree 與候選 tree；不部署、不跑 migration、不推 registry。映像用既有做法在 Fly 遠端 builder 只建只推（`--build-only --push`），不建立 release、不動機器。

## 映像內容核對

box 沒有 docker daemon，所以用 crane 匯出檔案系統後核對：

```sh
crane config registry.fly.io/nuni-api@<digest> > candidate-config.json
crane export registry.fly.io/nuni-api@<digest> - | tar -x -C <rootfs>
node deploy/nuni-api/security/current-base/image-contract.mjs <rootfs> --baseline <現行正式映像 rootfs> --config candidate-config.json
```

會檢查：映像設定的 User（config.User）是 node 或 uid 1000、rootfs 的 `/etc/passwd` 裡 node 帳號 uid 1000、`dist/index.js` 與通知 worker 存在、migration 最新為 285 且 SHA-256 不變、通知防護有接上、未夾帶 vitest／vite／terser／typescript／tsup，以及各修補套件版本。給了對照組時，也會確認 migration 數量與 285 內容跟正式一致，並且 `dist/` 與對照組逐檔相同（路徑、類型、內容）。缺少 `--config` 時會失敗，避免只靠 passwd 就通過。

## 上線

換正式映像需要另外取得明確同意。只用 `fly machine update --image` 一台一台換，不用 `fly deploy`／`fly secrets deploy`，不跑 `release_migration`。
