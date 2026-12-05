# 隱私、交易透明與無障礙改善紀錄

日期：2026-12-03（台灣）。原始查核基準：`d0de163f2804c22b51a3206d2811c26575ce79b0`。

提交前已整合最新 `main`：`1e101fd0a297c3bbc3813e58d9dce995a73ddc5b`。包含最終 Cookie 焦點修正的本機測試 commit 為 `5793e6364852138d640167461340c9efae2a2617`；下列 Web 回歸與 production 編譯已在這個版本重跑。本紀錄的後續更新只補驗證證據，沒有再改產品程式。本機 Git 沒有寫入憑證，GitHub 以連結工具建立提交，因此發布 commit ID 與本機不同，應以完整 Git tree 比對內容是否一致。

這批變更處理政策與實際功能之間的落差。下表的「已實作」指程式變更；不代表已部署、法務認證、已核實全部素材授權或整站無障礙驗收。尚缺的營運資料與部署證據保留為未完成項目。

## 20 項對照

| # | 項目 | 本輪結果與實際範圍 |
| --- | --- | --- |
| 1 | 隱私權政策 | 重寫 `/privacy`，依功能說明資料、目的、接收者、必要性、權利與申請；不虛構全部保存天數或雲端處理國家。 |
| 2 | 服務條款 | 重寫 `/terms`，說明帳號、使用者內容、學校／店家角色、費用與聯絡方式；移除沒有實作或證據支持的舊範本承諾。 |
| 3 | 退款政策 | 新增 `/refunds`，區分平台收款、店家到店付款與外部交易；沒有提供付費訂閱或全面不退款條款。 |
| 4 | Cookie 政策 | 新增 `/cookies`，揭露必要 Cookie、裝置儲存及 SDK；分析與廣告維持關閉。 |
| 5 | Cookie 同意控制 | 新增非遮擋式首次提醒與可重開的設定視窗；180 天、版本化必要項目紀錄，支援重設、儲存失敗與跨分頁同步。沒有未實作追蹤的「全部接受」按鈕。 |
| 6 | 表單同意勾選 | 網站 Google 與學校帳密登入加入兩個預設未勾確認；Google 啟動與 callback 另做伺服器驗證。權利申請草稿另有未勾選的用途／寄出確認，不要求重新接受條款才能直接來信行使權利。 |
| 7 | 不收多餘資料 | 登入確認只收版本與聲明，不新增生日、證件；權利申請不收新 email／電話／證件欄位，補充說明選填。個人檔案說明選填欄位。未宣稱完成所有後端資料表的最少必要審查。 |
| 8 | 第三方 SDK | 新增來源與用途盤點；修正 Web 歷史 analytics 預設；Mobile 分析 API 停止收集、清除舊佇列，原生設定停用分析及廣告資料。需新的安裝檔才會套用原生設定。 |
| 9 | 誘導設計 | 首頁政策入口不再預設收合；Cookie 設定可重開，不阻擋服務、不預勾非必要用途；草稿、錯誤、超時與未送出狀態明確。 |
| 10 | 隱藏費用 | 查核既有訂餐畫面保留小計、逐項費用、總額及手動確認；示範交易繼續明示合成資料、不實際扣款。未執行真實付款。 |
| 11 | 假評論 | 查核 Web 程式中的硬編碼好評、見證、假倒數與虛構人數，沒有找到該類展示；沒有查核線上資料庫全部評論，也沒有刪除真實留言。 |
| 12 | 無根據說法 | 移除法律範本的未證實支付、SLA、全面合規、固定刪除時間等說法；更正 Mobile 健康／諮商回覆的免費、時間、設備地點、保密及代預約宣稱。其他離線校園知識仍需逐項核對，不能視為即時官方資訊。 |
| 13 | 圖片替代文字 | 社群圖片加入貼文標題、圖片序號與可讀連結名稱；目前仍未提供作者逐張撰寫等價圖片說明的完整流程。 |
| 14 | 文字背景對比 | 淺色次要文字對指定背景從 4.20:1 提升至 4.59:1，必要控制邊界從 2.60:1 提升至 3.45:1；不代表所有頁面所有配色都通過。 |
| 15 | 鍵盤操作 | 改善 skip link、頁尾連結尺寸與焦點外框，沿用原生表單／按鈕；Cookie Modal 支援關閉、Escape 與焦點回復。整站實際鍵盤／讀屏旅程待驗收。 |
| 16 | 公司資訊 | 新增 `/about`，只公開現有 README 支持的專題團隊與已公開聯絡信箱；公司登記名稱、統編、代表人、營業地址仍未公告，沒有用學校地址代替。 |
| 17 | 兒童資料同意 | 新的網站登入要求本人確認 18 歲，未成年人由代理人聯絡後確認可用方式。這不是法定代理人驗證系統，未涵蓋所有舊 App、既有 session 或外部 SSO／學校帳密後端。 |
| 18 | 取消訂閱 | 新增公開 `/unsubscribe`，可取消本瀏覽器現有 Web Push，另提供帳號通知及免登入行銷退訂聯絡；不冒充取消其他裝置或不存在的付費訂閱。 |
| 19 | 字型圖片授權 | 新增 `/licenses` 與素材登錄，保留系統字型、OSM、文件元件署名；品牌、圖示與生成素材的權利證明尚待補齊。 |
| 20 | 可申請刪除資料 | 新增 `/privacy/requests` 的可預覽郵件草稿與複製備援；修正 `/account-deletion` 的 Web／App 能力說明。草稿必須由使用者寄出，產生草稿不等於建立工單或刪除資料。 |

政策、SDK 及素材明細見 [legal](../legal/README.md)、[SDK 盤點](../legal/sdk-inventory.md)、[素材登錄](../legal/asset-register.md)；無障礙量測與個資／退訂測試見 [品質紀錄](../quality/trust-accessibility-20261203.md)。

## 登入確認的技術邊界

- Google 登入要求同源 POST、表單格式、最多 1024 bytes，以及三個各出現一次的欄位；舊版、缺欄、重複或額外欄位先拒絕，再決定是否撤銷舊 session 或聯絡上游。
- 加密登入交易包含政策版本、伺服器時間及成年人聲明，callback 仍核對 state、PKCE、10 分鐘期限與其他分頁是否已登入。
- 完成登入後保留此次確認的收據；它不是帳號層級的持久稽核或代理人身分驗證。既有 session 不會因缺少新收據被偽造同意或強制失效。
- 學校帳密的新增確認是網站表單守門；這次沒有改動學校／SSO 後端契約。不能用 UI 限制宣稱所有帳號管道均已完成法律上的同意證明。

## 驗證環境與結果

本機使用 Node 24.22.3 及既有依賴快取，主套件版本為 Next 16.4.5、React 19.1.0、TypeScript 5.9.3、Vitest 4.1.12。專案指定 Node 22；本輪未改 lockfile、套件版本或 CI 的執行環境，本機結果不能代替 GitHub 的指定版本安裝與檢查。

### Web

在 `apps/web` 執行以下 18 套回歸，606 項通過（包含首次 Cookie 提醒開啟設定、Escape 關閉後回到同一按鈕的新增回歸）：

```sh
node --max-old-space-size=4096 ../../node_modules/vitest/vitest.mjs run --maxWorkers=2 \
  src/lib/server/accountConsent.test.ts src/lib/nuni/server.test.ts \
  src/components/NuniSignIn.test.tsx src/app/login/page.test.tsx \
  src/app/settings/page.test.tsx src/lib/publicSitemap.test.ts \
  src/lib/cookieConsent.test.ts src/lib/webPreferences.test.ts \
  src/components/privacy/CookiePreferences.test.tsx \
  src/lib/privacyRequest.test.ts src/lib/browserPushSubscription.test.ts \
  src/app/privacy/requests/PrivacyRequestForm.test.tsx \
  src/app/unsubscribe/BrowserPushUnsubscribe.test.tsx \
  src/components/AppFrame.test.tsx \
  src/app/community/_components/FeedTab.following.test.tsx \
  'src/app/community/post/[postId]/page.test.tsx' \
  src/app/page.test.tsx 'src/app/course/[courseId]/page.test.tsx'
```

涵蓋不同登入競爭狀態、缺少／過期同意、原生 FormData 序列化、舊 session 相容、Cookie 紀錄、草稿未送出、退訂失敗／超時、圖片名稱與既有頁面行為。

完整 TypeScript `node --max-old-space-size=6144 ../../node_modules/typescript/bin/tsc -p tsconfig.json --noEmit --incremental false` 通過。46 個變動的 Web TS／TSX 檔 ESLint：0 errors、16 warnings，警告位置在既有 hooks、img 與未使用參數，未以新增 ignore 規則壓過。

Production build 使用 `NODE_OPTIONS=--max-old-space-size=6144 NEXT_TELEMETRY_DISABLED=1 node ../../node_modules/next/dist/bin/next build --webpack` 成功，包含 TypeScript、頁面與 route manifest 產生；在整合上述 main 與最後 Cookie 焦點修正後亦重跑成功。初次 dev 預覽曾遇到 `stream` 套件解析錯誤；這不是最終 production build 結果。

建置保留兩則 `todaySenseAgentRuntime.ts` 既有動態依賴警告。另外，本機共用 `node_modules` 的 symlink 指向 tracing root 外，造成 27 個 Next／styled-jsx runtime 檔案未納入 standalone；**不能把這份本地 standalone 當成已驗證可獨立部署的安裝包**。需由 CI 正常安裝依賴並完成打包驗收，本輪沒有更改追蹤範圍掩蓋這項限制。

### Mobile 與原生設定

以下 7 項通過；這些是 JS／設定驗證，沒有執行 iOS／Android 原生建置或實機測試：

```sh
# apps/mobile（3 項）
node ../../node_modules/jest/bin/jest.js src/__tests__/services/analyticsPrivacy.test.ts --runInBand

# repository root（1 + 1 + 2 項）
node --test --test-name-pattern='production Google client' scripts/prepare-eas-build.test.mjs
node --test --test-name-pattern='new native runtime' apps/mobile/modules/campus-student-card-nfc/native-config.test.cjs
node --test --test-name-pattern='production resolves|執行版本' apps/mobile/scripts/app-release-config.test.cjs
```

Mobile analytics、新增測試、app config 與健康回覆資料的 ESLint：0 errors、21 個既有警告。新的原生 runtime 為 `campus-one-native-photo-pdf-widget-live-nfc-privacy-4`，preview 使用對應 `campus-preview-` 版本。

## 發布前尚缺證據

1. 核實營運者完整法律身分、信箱可收件性、正式供應商處理地區／契約、資料保存與備份清除責任。
2. 支援未成年人帳號前，建立實際可核對、可撤回且不過度蒐集的法定代理人流程。
3. 補足素材來源／授權與使用者逐張圖片說明流程。
4. 完成新原生 App 建置與新裝／升級後的 SDK 網路驗收；OTA 不能代替原生分析停用。
5. 完成實際瀏覽器的手機版、鍵盤、放大、讀屏與對比驗收。本輪沒有成功取得可用的互動瀏覽器預覽，不能以 DOM 測試冒充實際視覺驗收。
6. 依 repository 現行保護檢查取得該 PR 最新 head/base 的 CI、CodeQL、獨立人工審查與 genuine App `審查通過`；不變更 ruleset 或 publication hold 來跳過。

本輪沒有寄送真實申請信、刪除帳號或資料、取消真實使用者通知、執行付款、發布原生 App 或將測試結果標成線上已部署。
