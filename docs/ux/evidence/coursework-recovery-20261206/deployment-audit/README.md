# 部署路徑唯讀查核證據

本包保存 /root/integration_audit 已經完成的觀察。它沒有新增部署、merge、review、登入或真人 TronClass 請求。

## 版本與時間

- 正式 nuni.tw 在 2026-12-06 02:31:17 UTC／10:31:17 Asia/Taipei 的健康檢查輸出顯示 revision `1087c3180b64826dd5fffe2913123ca10a8105b8`。
- GitHub main 在本次查核期間由 `99e4718141ad9a4874f0fa836cef9778366dc23d` 前進至 `c56477b38524471b79b8a889ff2b6265a9d663a6`；兩個快照都保留。
- 公開 PR1012 head 仍為 `2b8cee3fb15235c8b28b878baf762aa34446f25c`，base SHA 欄位仍為 `56941bfbda527e482d722502c1a9dc2918076a9e`；最後快照 mergeable=false / dirty。
- 本包不是未發布 code candidate `5b1dae682724e5d0f060d5f1cce88d902eaf46c3` 的 CI／上線證據。

## 原始資料與保留限制

- `github/ruleset-26004626.json` 和 `github/pr-2b8cee3-check-runs.json.gz`：封存時只補讀這兩個既有唯讀 endpoint。保存 connector 的 structuredContent.content **原字串**，沒有改其內容／空白；原始 HTTP headers 與網路封包不是工具提供的資料。
- 其他 github JSON：從先前 functions.store 保留的完整 decoded API JSON 序列化；不是原始 HTTP bytes，原 JSON 空白不作保證。沒有造出不曾保存的 request timestamp。各檔 manifest 記錄可證實的 UTC／Taipei 時間範圍。
- `health-observations.json`：健康檢查只有完成工具輸出的摘錄，沒有保留原 HTTP response 檔或 headers。明確標示 excerpt；不能稱作新的成功 GET，也不能稱作原始 response bytes。
- `health-status-exec-stdout.txt`：逐字保留 completed exec session 85712 顯示的 observation JSON；其中 body 本來就是 Python 解析後的欄位。
- gzip 只是封存格式。manifest 的 sha256 與長度區分 archived bytes 與 decompressed content bytes。

## 這次補讀確定的 gates

ruleset 26004626 active、strict、bypass actors=[]、current_user_can_bypass=never。43 個 PR checks 為 40 success／3 skipped，指定 App 5504170 的「審查通過」沒有出現。3 個 review 全部 COMMENTED；沒有 APPROVED。required approval count=0 與 repo 的高風險人工審查政策是不同條件。

本包包含 legacy commit status API 的 pending／空 statuses；不能用它覆蓋 check-runs 的實際完成狀態。EAS Preview skipped 也不能當成 preview 已發布。

## 沒有驗證的事

沒有讀取 token／secret，沒有驗證 production environment 線上保護設定或 worker readiness，也沒有斷言 Fly／EAS／商店憑證缺少。匿名 TronClass status 回401只證實當時端點與登入邊界，不能當作本人已發布課程成績的驗收。

## 來源與重讀方式

GitHub 資料透過 `mcp__codex_apps__github_fetch({url})`；review threads 透過專用唯讀工具。每個精確 endpoint 與可保留時間都在 `manifest.json`。所有檔案均為公開 repo metadata、公開健康狀態或其摘要，未包含授權標頭或私人課務內容。
