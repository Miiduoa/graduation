# 校園帳號登入與同一 nuni 帳號 — 2026-12-04

## 這一輪交付

本輪接續逐課角色 PR #973，實作預設關閉的靜宜校園帳號入口：

- `/login` 只有在已確認靜宜校園、來源能力 ready、目前 nuni session 狀態可確認時，才顯示新入口。
- `/auth/platform/campus` 區分「使用校園帳號登入」與「連結到目前 nuni 帳號」，兩者都要求本人明確同意。
- Web 以固定來源的本人 profile 證據接到既有 platform account、credential、session；首次登入建立帳號，再次登入沿用同一 issuer/subject 對應。
- 已登入者可明確連結校園登入方式。來源帳號若已屬於另一個人則拒絕；不以 email、學號字串或姓名合併。
- 已驗證的來源 session 可接到既有加密 TronClass binding。同一個 nuni 帳號可繼續使用課程、作業、公告與教材流程；連線失敗保留登入與可恢復狀態。
- 已有不同 LMS binding 時不直接換綁；已驗證的 TronClass credential 可使用既有 Google linking 管理入口。

程式碼與平台 API **候選** 已一起提供，不代表正式站已開通。此輪沒有套用正式 migration、建立真實金鑰、註冊遠端 API、開啟登入旗標或替使用者發學生證。

## 身分證據的範圍

| 來源／證據 | 這版可用於 | 不能由此推定 |
| --- | --- | --- |
| 固定 `https://tronclass.pu.edu.tw/api/profile`，正整數 ID 與明確一致的本人帳號 | 校園來源帳號控制權、canonical credential 對應 | 在學、在職、全域學生／教師權限、正式學生證 |
| 已驗證 nuni session 與明確連結同意 | 將另一個本人登入方式連到目前平台帳號 | 把別人的 source credential 移入目前帳號 |
| 既有逐課 student／teacher／unknown 證據 | 課務呈現、教師作業排除個人待交等既有規則 | 全校教師或學生資格、任意課程操作權 |
| 後端逐次 enrollment／作業授權 | 該使用者當下被允許的課程操作 | 整站 API 權限或所有 TronClass 功能皆可用 |
| 校方學籍／在職／發證契約 | 後續正式身分與發證接點 | 這一輪 profile 登入自動完成這些契約 |

這版不呼叫會預設建立 active membership 的舊 school-profile writer。原有 Firebase 校務帳號與資料也不會僅靠同學號自動遷移。

## 登入與交付

1. 瀏覽器先持有同源 `nuni-campus-account-login` Web Lock；無鎖支援、鎖被其他視窗持有或無法保存本機協調值時，不送出帳密。
2. 鎖內建立／讀取 32-byte 隨機 `browserFlow`。此值只協調同瀏覽器的校園登入交易，沒有登入、身分、資料存取權；密碼與來源 cookies 不寫入 localStorage。
3. BFF 接受同源、限大小的 JSON，核對明確模式及 consent。連結模式另核對目前 `X-Campus-Session`；一般登入拒絕已有 session 或待登出狀態。
4. 與舊 PU 登入共用 IP／帳號限流；明確已取消的請求在限流前停止。伺服器記錄 browserFlow 的最新 intent，才開始學校登入。
5. 平台先建立 300 秒 transaction；未部署候選 API 時不向學校送密碼。固定 profile 的本人證據經專用 Ed25519 key 簽成最多 60 秒 assertion，綁定 transaction／nonce。
6. 平台以既有唯一 issuer/subject credential 決定 canonical account。純登入只建立 **180 秒** staged session；Web 拒絕舊 API 回傳較長 TTL。連結既有帳號保留原 handle。
7. Web 重新核對 session principal，透過既有 binding service 接上本人 LMS session。部分連線失敗回 `needs-connection`；關帳 barrier 則整體拒絕。
8. 純登入先回傳 60 秒加密 HttpOnly pending cookie 及不含 session handle 的 state。共享 Firestore ledger 保存 state／session／browser hashes 與期限。
9. 新的 complete 請求核對 state、一次性消耗 handoff、檢查目前 cookie，再確認 platform principal。單次 `deliver` 將同一 handle 原子延長至 24 小時。
10. **寫入主 cookie 前最後一個非同步操作**是原子核對目前 browserFlow 的最新 intent。較舊流程在驗證／交付等待期間被取代時，只撤銷自己的 handle，不送出主 cookie。

前端持鎖直到完整回應解析及成功導航呼叫，避免合法校園 UI 同時送出兩個 cookie 交付流程。一次性 ledger 防同 state 重播；browser intent 防不同 state 的晚到交付。這些不等同已驗證所有既有 Google／舊登入流程的跨頁排序，正式瀏覽器仍需整合驗收。

pending cookie 在成功與失敗時都不主動清除，讓 60 秒 TTL 到期，避免較晚回覆刪除較新的 pending cookie。未進入交付的 staged handle 最多 180 秒；交付結果不明時不重試寫入，嘗試撤銷已知新 handle。既有帳號的成功 credential 連結不會因網路取消而被當作未發生。

## 實作位置

| 部分 | 來源 |
| --- | --- |
| 入口、同意、瀏覽器鎖、取消與目的地 | `apps/web/src/app/auth/platform/campus/` |
| 固定同源 BFF、密碼限流、兩步 cookie 交付 | `apps/web/src/lib/nuni/campusAccountLogin.ts` |
| 共享一次性交付／browser intent | `apps/web/src/lib/server/campusLoginHandoff.ts` |
| profile 證據、assertion、平台 API、既有 LMS binding | `apps/web/src/lib/server/tronClassCampusSignIn.ts`、`tronClassIdentityEvidence.ts`、`puCampusClient.ts` |
| canonical account resolver、一次性交付與候選 SQL | `deploy/nuni-api/account-linking/campus-login-*` |
| Google linking eligibility／登入方式顯示 | 既有 `google-link-service.mjs`、`accountLoginMethods.ts`、`GoogleLinkEntry.tsx` |
| 管理端專用資料規則 | `backend/firestore/firestore.rules` 的 `_campusLoginHandoffs` |

API 欄位、鎖序、SQL migration／ACL、金鑰輪替與 rollback 詳見 [平台候選 README](../../deploy/nuni-api/account-linking/README.md)。

## 開啟前的實際條件

`NUNI_CAMPUS_LOGIN_ENABLED=false` 為預設值；範例設定不含真實金鑰。

1. 在正確的 production host 版本套用經審查、編號及 checksum 的 migration，註冊 start／complete／deliver／cancel 路由及真實限流、log redaction、窄範圍 runtime ACL。
2. 專用 Ed25519 private key 僅進 Web runtime secret store，對應 public key 進平台 API，雙方 pin 同一 key ID。不得使用 `NEXT_PUBLIC_` 或提交真實 key。
3. Firebase Admin、既有登入限流、來源 binding 的 retention 與平台關帳 worker 都需可用，並有近期成功紀錄。
4. **部署 `_campusLoginHandoffs.expiresAt` 的實際清理政策**，包含 state 與 `browser_` 文件。程式的 expiry 檢查只拒絕過期使用，不會刪除文件；目前尚無已部署 TTL／清理證據。平台 transaction 清理需保留有界的遺失回覆取消窗口。
5. 在隔離環境完成真實 PostgreSQL／Fastify、Firebase rules、支援瀏覽器與多視窗交付驗收；確認登入、連線、取消、停權、關帳、重播、來源衝突與未知交付的行為。
6. 取得校方／來源允許的連線與身分整合契約，以及 repository 要求的獨立人工 auth/security review。證據齊全後才逐步開啟；不靠打開旗標代替這些條件。

這份候選採本人同意的伺服器 adapter，不宣稱 TronClass 已對 nuni 提供官方 OAuth/OIDC 身分提供者；正式 SSO 能力應以校方契約及文件為準。

## 驗證與未完成事項

本機測試使用合成帳密、subject、session 與暫時產生的測試金鑰，沒有真實校務登入或課務寫入。重現命令及最終數量記錄於 PR 的 exact-head 驗證區段，避免本文件把迭代重跑重複加總。

```sh
node scripts/build-functions-shared.cjs
node --max-old-space-size=6144 node_modules/typescript/bin/tsc -p apps/web/tsconfig.json --noEmit
node --test deploy/nuni-api/account-linking/google-link-service.test.mjs deploy/nuni-api/account-linking/google-link-routes.test.mjs
cd apps/web
node ../../node_modules/vitest/vitest.mjs run src/lib/server/tronClassCampusSignIn.test.ts src/lib/server/tronClassCampusContract.test.ts src/lib/server/tronClassIdentityEvidence.test.ts src/lib/server/puCampusClient.test.ts src/lib/server/campusLoginHandoff.test.ts src/lib/nuni/campusAccountLogin.test.ts src/lib/nuni/server.test.ts src/lib/signInOptions.test.ts src/app/login/page.test.tsx src/app/auth/platform/campus/CampusAccountEntry.test.tsx src/app/auth/platform/campus/page.test.tsx src/lib/nuni/accountLoginMethods.test.ts src/app/auth/platform/link/google/GoogleLinkEntry.test.tsx src/app/map/mapService.test.ts --maxWorkers=3
```

本機 Node 24.22.3；repository 要求的 Node 22.23.5 與 lockfile 環境、真正 PostgreSQL 鎖／DDL、Firebase emulator rules 及瀏覽器腳本，須看這版 CI 的實際結果。CI 通過與正式站／校方驗收分別記錄，不以互相替代。

完整 CI 的 pull_request 目標限 `main`／`develop`，CodeQL 限 `main`。因此 PR #974 以 `main` 為目標並明列依賴 #973，讓正式檢查能實際觸發；未改動或放寬 workflow 觸發規則。本輪功能增量從 #973 的 `31c7693be9886c25f39a1011d84ea39724bc431f` 開始，基底 PR 合併後還需核對整合差異與最新檢查。

受覆核的 `ci.yml` 保持原 blob，不修改其 policy pin。原 Google account service／route 測試入口會明確 import 三個 campus suite，原 PostgreSQL runner 也執行新增 campus cases；因此原 CI 命令會實際跑完兩種登入的全部 assertions。直接對五個檔案使用 glob 會把 imported suites 重複執行，驗證數量以這兩個既有入口為準。

仍未完成：正式 API host 部署、真實來源授權與登入驗收、既有 Firebase 資料同人遷移／衝突處理、native 正式登入交付、校方有效學籍／在職證據與正式數位學生證發證契約、TronClass 全功能清單及逐項 read/write 接口覆蓋。
