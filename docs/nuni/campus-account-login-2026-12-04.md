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

## 2026-12-05：瀏覽器驗收與既有 Google 流程

本輪把校園登入元件的瀏覽器驗收接到既有 `scripts/tronclass/check-browser.py`，保留原本 20 個實際 Next standalone 工作區情境。新增頁面直接編譯實際 `CampusAccountEntry`、`NuniSessionProvider` 與產品 CSS；只有 Next Link 的導航包裝換成測試頁可用的連結。合成 BFF 在 loopback 回應，不開啟正式 capability、不帶正式金鑰，也不向學校送出帳密。

校園情境核對明確同意、送出後清密碼、登入兩階段與既有帳號連結、同源兩分頁的原生 Web Locks／localStorage、取消及晚到回應、pagehide 事件後清除輸入、缺少瀏覽器能力、固定錯誤訊息、安全目的地、鍵盤操作和手機排版。正常情境使用真 fetch；「傳輸忽略 abort」是明確標記的故障注入，不計為正常瀏覽器網路行為。pagehide 以合成事件驗證處理程式，不等同實際 BFCache／分頁切換驗收。報告逐組區分 standalone 工作區與隔離登入元件，沒有把合成 BFF 當作正式學校／平台端到端驗收。

另修正一般 Google 登入的暫存 cookie 競爭：舊 callback 在 token 或平台回應等待期間，新 start 可能已寫入另一份 `LOGIN_COOKIE`；舊 callback 成功或失敗後再清除同名 cookie，會讓較新的流程無法繼續。現在 callback 保留該 cookie，由原本最多 600 秒的 TTL 到期；state、期限、PKCE、目前 session 檢查與上游一次性交易仍照常驗證。新增延遲成功、token 失敗、平台回應遺失、舊 state 重播及過期 cookie 回歸。

**仍待完成的跨登入方法排序**：Google callback 與校園 complete 都可能在請求進入後等待上游，再寫入主 session cookie；Google start、登出與相容 service-access 路徑也會寫入同一 cookie。這次修復只避免刪掉較新的 Google 暫存交易，不宣稱已解決所有主 session 的晚到覆寫。Google 的整頁外站導向不能靠目前校園頁的 Web Lock 跨導航持續保護。正式共同交付設計須納入所有 writer、取消及登出，且維持現行 Google 登入在校園功能關閉時的可用性；不可直接替一般登入新增 Firebase 硬依賴來掩蓋這個缺口。

本地 Node 22.23.5 可執行單元、型別與 fixture build；本環境沒有 Chromium 本體，官方 Playwright 下載受限。本輪真 Chromium 執行證據以新 head 的既有 Build Web CI 為準。基準 `b9ff4eb1` 的既有 CI 已確認 51 個 API 單元、37 個真 PostgreSQL/Fastify 案例、9 個 retention emulator 案例、20 個工作區瀏覽器情境及 13 個一般 iOS Maestro flow；這些是前一版證據，不能代替新 head 驗證。

本輪已整合 main `cd264b104c762b0b6e5a722b7477a53574d5af30`，保留地圖、介面整理與擴充原生回歸範圍的更新。Node 22.23.5 下，登入／相關地圖回歸 9 檔共 414 案例、合併規則 59 案例通過；整合後完整 Web 型別檢查與異動 OAuth 檔案 lint 通過。隔離元件 bundle、Python 編譯及 6 個真 loopback HTTP fixture 合約測試亦通過。未變更既有 workflow、依賴或 lockfile；新增 11 個 Chromium 情境由原 Build Web 入口執行，實際結果另記於 PR。

## 登入暫存資料的清理與恢復

登入狀態的有效期與儲存資料的清理分開處理。過期、重播及被更新取代的 handoff 仍由原交易驗證立即拒絕，不等待排程刪除。

| 資料 | 清理方式 | 保護與恢復 |
| --- | --- | --- |
| Firestore state 與 `browser_` intent | 既有 TronClass retention worker 以 `expiresAt` 查詢；每個 collection 每批最多 200 筆 | 刪除前在 transaction 重新讀當前 expiry；較新的登入已延長期限時保留。沒有 expiry 或格式不合法的資料保留，游標繼續處理後方資料。 |
| PostgreSQL campus login transaction | 新 API lifecycle installer 每 60 秒嘗試一批，預設最多 100 筆；到期、消耗與交付時間都滿 24 小時後才可回收 | 若關聯的新 session 仍有效，取消紀錄繼續保留；使用 `SKIP LOCKED` 避免等待其他流程，仍把鎖住的可清理舊資料列入積欠判斷。清理不刪帳號、credential 或 session。 |

Web 延用 `TRONCLASS_RETENTION_ENABLED` 與既有近 30 分鐘成功紀錄。首次成功必須完成包含 handoff 在內的四個 collection；最近一次成功之後，仍沿用原本的 30 分鐘有效期。日誌只記當批 scanned／deleted／retained 數量，並不代表全部積欠已清空。現有三種 TronClass 資料的保留規則不變。

API 的 `installCampusLoginHost` 預設不註冊路由、不啟動工作。明確啟用時必須提供正式 host 的限流 hook；首次清理完成、沒有積欠且成功紀錄未滿 5 分鐘，才接受 start／complete／deliver。清理失敗或積欠時回覆固定的暫時不可用狀態；cancel 仍經原本的 nonce／session 驗證及相同限流，保留已開始登入的恢復路徑。關閉 host 時停止 timer 並等待正在執行的清理完成，晚到的結果不會重新開放登入。

這些接點已有程式與隔離環境測試，仍需在正式新版 Web／API 部署後確認持續運作。API installer 不是可直接替換現行正式映像的完整 host。

## 實作位置

| 部分 | 來源 |
| --- | --- |
| 入口、同意、瀏覽器鎖、取消與目的地 | `apps/web/src/app/auth/platform/campus/` |
| 固定同源 BFF、密碼限流、兩步 cookie 交付 | `apps/web/src/lib/nuni/campusAccountLogin.ts` |
| 共享一次性交付／browser intent | `apps/web/src/lib/server/campusLoginHandoff.ts` |
| handoff 有界清理與近成功紀錄 | `apps/web/src/lib/server/tronClassRetention.ts`、`tronClassRetentionScheduler.ts` |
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
4. 部署本版包含 `_campusLoginHandoffs.expiresAt` 的 retention worker，確認 Firestore 權限、持續成功紀錄與積欠情況；API 安裝 lifecycle／transaction 清理接點並完成真實 host 的限流、資料庫連線 timeout 與日誌遮蔽。程式已提供，正式環境的執行證據仍待取得。
5. 在隔離環境完成真實 PostgreSQL／Fastify、Firebase rules、支援瀏覽器與多視窗交付驗收；確認登入、連線、取消、停權、關帳、重播、來源衝突與未知交付的行為。
6. 取得校方／來源允許的連線與身分整合契約，以及 repository 要求的獨立人工 auth/security review。證據齊全後才逐步開啟；不靠打開旗標代替這些條件。

這份候選採本人同意的伺服器 adapter，不宣稱 TronClass 已對 nuni 提供官方 OAuth/OIDC 身分提供者；正式 SSO 能力應以校方契約及文件為準。

## 驗證與未完成事項

本機測試使用合成帳密、subject、session 與暫時產生的測試金鑰，沒有真實校務登入或課務寫入。重現命令及最終數量記錄於 PR 的 exact-head 驗證區段，避免本文件把迭代重跑重複加總。

```sh
node scripts/build-functions-shared.cjs
node --max-old-space-size=4096 node_modules/typescript/bin/tsc -p apps/web/tsconfig.json --noEmit --incremental false
node --test deploy/nuni-api/account-linking/google-link-service.test.mjs deploy/nuni-api/account-linking/google-link-routes.test.mjs
cd apps/web
node ../../node_modules/vitest/vitest.mjs run --maxWorkers=3 \
  src/lib/server/tronClassCampusSignIn.test.ts src/lib/server/tronClassCampusContract.test.ts \
  src/lib/server/tronClassIdentityEvidence.test.ts src/lib/server/puCampusClient.test.ts \
  src/lib/server/campusLoginHandoff.test.ts src/lib/nuni/campusAccountLogin.test.ts src/lib/nuni/server.test.ts \
  src/lib/signInOptions.test.ts src/app/login/page.test.tsx \
  src/app/auth/platform/campus/CampusAccountEntry.test.tsx src/app/auth/platform/campus/page.test.tsx \
  src/lib/nuni/accountLoginMethods.test.ts src/app/auth/platform/link/google/GoogleLinkEntry.test.tsx \
  src/app/map/mapService.test.ts src/lib/tronClassIntegrationClient.test.ts \
  src/lib/server/tronClassRetention.test.ts src/lib/server/tronClassRetentionScheduler.test.ts \
  src/instrumentation.schedulers.test.ts
```

本輪 Web／App 與 TypeScript 使用 Node 24.22.3；API 單元與真實 PostgreSQL／Fastify 另以 repository 指定 Node 22.23.5 驗證。PostgreSQL 17.12 只在隔離程序的 loopback 啟動，測試後關閉；Firestore retention 的真實 emulator 案例亦已通過。完整 lockfile 環境、Firestore client rules 與瀏覽器腳本，仍須看新 head 的完整 CI。CI、隔離環境測試與正式站／校方驗收分別記錄。

完整 CI 的 pull_request 目標限 `main`／`develop`，CodeQL 限 `main`。因此 PR #974 以 `main` 為目標並明列依賴 #973，讓正式檢查能實際觸發；未改動或放寬 workflow 觸發規則。本輪功能增量從 #973 的 `31c7693be9886c25f39a1011d84ea39724bc431f` 開始，基底 PR 合併後還需核對整合差異與最新檢查。

受覆核的 `ci.yml` 保持原 blob，不修改其 policy pin。原 Google account service／route 測試入口會明確 import campus assertion／service／route／host suites，原 PostgreSQL runner 也執行新增 campus cases；既有 Firestore rules 命令已包含 retention emulator suite。因此原 CI 命令會實際執行新增驗證，沒有刪減測試或放寬檢查。直接對所有測試檔使用 glob 會把 imported suites 重複執行，驗證數量以這兩個既有 Node 入口為準。

2026-12-04 接續整合：#974 合併 main `59b1bc2ca3759f688dc82a66e6de08022db86e2b`，兩處 scoped sync 測試衝突保留 `courseContextVersion: 1`，同時保留 main 的課程範圍核對；Web／App 課務回歸已重跑。合併修復提交為 `467f1d6228146c8d72d4916f8c265c1919f4aa2a`，後續清理增量仍須各自最新 head 的 CI。

目前倉庫的 closure overlay 要求 `2e7cc189…` tree，保存的舊 composed builder 無法重建該版本。正式接線必須取得對應版本的完整授權來源，再分配 migration 編號與 checksum、核對 ACL、rate limiter、request log redaction 及相容回滾映像；歷史 host 不能當作目前可發布的完整來源。

仍未完成：正式 API host 部署、真實來源授權與登入驗收、既有 Firebase 資料同人遷移／衝突處理、native 正式登入交付、校方有效學籍／在職證據與正式數位學生證發證契約、TronClass 全功能清單及逐項 read/write 接口覆蓋。
