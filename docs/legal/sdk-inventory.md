# 第三方 SDK 與裝置儲存盤點

核對日期：2026-12-03。程式基準：`d0de163f2804c22b51a3206d2811c26575ce79b0`，加上本次隱私控制修改。

此表記錄程式中可確認的用途與資料流。套件存在不等於正式環境已啟用；正式環境的合約、資料地區、保留期限、供應商後台與實際網路流量仍須以部署證據核對。

## 本次修正

- Web 的 `webPreferences.privacy.analytics` 過去預設為 `true`，但沒有相應分析 SDK。現在預設與讀回值均為 `false`，不把歷史預設值當成同意。
- Web 的 Cookie 提醒、政策頁設定與頁尾入口共用 `cookieConsent.ts`。只記錄「必要項目」選擇，分析與廣告欄位必須為 `false`。記錄含版本、選擇時間、期限，不含帳號或裝置識別碼，最多 180 天有效；過期、損壞或舊版記錄重新顯示告知。瀏覽器不允許儲存時僅在本次頁面保留，並清楚告知。
- 首次提醒置於主要服務內容之前的一般文件流，不浮在畫面底部，不設獨立捲動區，也不攔截鍵盤焦點。使用者可直接繼續操作；只有主動開啟「Cookie 設定」時才出現既有可關閉的 Modal。
- 重設選擇只移除 `nuni-cookie-preferences-v1`，不清除登入、課表或其他功能資料。跨分頁修改及開啟中的到期會同步更新。它不是服務條款、行銷或未來追蹤的同意。
- Mobile 原先在匯入分析服務時啟動佇列與定時傳送，`setUserId`、`setUserProperties` 與 `flush` 也不完整尊重開關。本版保留呼叫介面，但不蒐集事件、不保存身分、不啟動 SDK 或傳送工作；啟動與清理只嘗試刪除舊 `@analytics_queue`。一般 `configure({ enabled: true })` 不能重新啟用。
- Mobile 原生 Firebase Analytics 加上 `analytics_collection_deactivated: true`，同時關閉自動蒐集、分析/廣告儲存、廣告識別碼、IDFV 及自動畫面追蹤設定。iOS 的既有 Info.plist 與 Expo 產生設定同步，Android 由 React Native Firebase 的 Gradle/manifest 設定讀取 `apps/mobile/firebase.json`。
- 原生停用需新的 iOS/Android 安裝檔，不能以 JavaScript 測試或 OTA 宣稱舊安裝檔已停止自動蒐集。`runtimeVersion` 已更新為 `…-privacy-4`，避免與舊原生環境混發。

## 已檢查項目

| 元件／供應商 | 實際用途及資料 | 啟動條件／控制 | 程式依據 |
| --- | --- | --- | --- |
| Firebase Web Auth、Firestore、Functions | 登入狀態、使用者要求讀寫的校園資料與功能請求 | 環境配置及登入／個別功能；屬服務相關資料流，不能因拒絕分析而整組停用 | `apps/web/src/lib/firebase.ts` |
| Firebase Storage | 使用者要求上傳或讀取的檔案 | 依上傳功能及權限；保留既有路徑與帳號權限檢查 | `apps/web/src/lib/community/media.ts` |
| Google 登入 | 使用者選擇登入後的身分驗證與登入識別資料 | 使用者主動進入登入流程；不是廣告同意 | Firebase Auth 與各端登入流程 |
| Supabase | LMS v2 的資料存取及持續登入狀態 | `isLmsV2Enabled()` 關閉時不建立 client；啟用時 `persistSession`／自動更新 session | `apps/web/src/lib/supabaseClient.ts` |
| nuni 平台必要 Cookie | 簽章／加密工作階段與登入交換 | 正式環境 `__Host-` 名稱、HttpOnly、Secure、SameSite=Lax；期限由 session 決定 | `apps/web/src/lib/nuni/server.ts`、`platform-gateway.ts` |
| TronClass／校務介接 | 使用者綁定後的校方工作階段及課務資料 | 依學校連線與功能授權；不是瀏覽器分析 Cookie | `apps/web/src/lib/server/tronClassBinding.ts`、`puCampusClient.ts` |
| Leaflet／OpenStreetMap | 地圖顯示，地圖圖磚請求會讓圖磚服務接收 IP 與一般連線資訊 | 開啟地圖畫布後向 `tile.openstreetmap.org` 請求圖磚；保留來源標示 | `apps/web/src/app/map/MapCanvas.tsx` |
| Hugging Face Transformers | 下載指定版本辨識模型，Web Worker 進行圖片／文字辨識，模型快取至瀏覽器 | 使用者啟動辨識；下載限定 GET、允許資源來源、`credentials: omit`、`referrerPolicy: no-referrer` | `apps/web/src/lib/personalImportAi.worker.ts`、`personalImportAiConfig.ts` |
| 瀏覽器語音 API | 聽寫與朗讀；不同瀏覽器或語音服務可能連至供應商 | 使用者選擇語音功能及瀏覽器麥克風權限；不能統一聲稱完全離線 | `VoiceDictationButton.tsx`、`SpokenReply.tsx`、`StudyReadAloud.tsx` |
| Expo 通知／APNs／FCM | 推播權杖、平台及通知投遞資料 | 裝置支援、配置有效且取得通知權限後註冊；提供獨立通知設定 | `apps/mobile/src/services/notifications.ts` |
| React Native Firebase Analytics | 套件仍列於依賴；本版 JS 分析服務停止收集，原生設定停用 | 無有效獨立同意流程，因此本版不提供分析啟用入口；需重建 App 才套用原生停用 | `apps/mobile/src/services/analytics.ts`、`apps/mobile/firebase.json`、`app.config.ts`、`ios/mobile/Info.plist` |
| Mobile 自家錯誤回報（不是第三方分析 SDK） | 裝置診斷、錯誤與 breadcrumb；可本機保存 | 遠端 URL 預設不存在，只有 `EXPO_PUBLIC_ERROR_REPORTING_ENABLED=true` 且 HTTPS endpoint 合法才配置遠端；啟用部署需另核對目的、資料欄位與權限 | `apps/mobile/src/services/errorReporting.ts`、`apps/mobile/app.config.ts` |
| Mobile 自家效能量測（不是 Firebase Performance SDK） | 本機記憶體中的效能數值；URL 已縮成 origin，支援停止與清除 | 開關與既有權限 epoch；本次不修改正在獨立開發的效能模組 | `apps/mobile/src/services/performance.ts` |
| PWA／瀏覽器儲存 | 離線頁面、選擇的外觀、登入及功能快取 | 依功能、Service Worker 與使用者操作；不能一律稱為追蹤 | `ServiceWorkerRegistration.tsx`、`AppearancePreferences.tsx`、`webPreferences.ts` |

Web 執行程式未找到 Google Analytics、Google Tag Manager、Meta Pixel、Hotjar、Mixpanel、PostHog 或 Sentry 的初始化。`src/lib/server/fixtures/alcat-login.html` 含校方原始 HTML 的 gtag 字串，該檔為伺服器解析測試 fixture，不能把文字命中當成 nuni 網站執行追蹤碼的證據。這個結果不涵蓋正式環境可能由託管平台或代理額外注入的腳本。

## 發布前須完成的部署驗收

1. 以最終 commit 建置新 App，檢查 iOS 產物 Info.plist 與 Android 合併 manifest 的分析停用值。升級安裝也要驗證，不只測試首次安裝。
2. 用乾淨瀏覽器及新／升級 App 捕捉網路請求，驗證登入前、拒絕非必要、重開設定與重新啟動後沒有分析／廣告傳送。不可只憑搜尋程式碼宣布整站合規。
3. 登入、校務綁定、推播、地圖與使用者啟用的 AI 仍需正常工作；這些必要或選用功能的目的與第三方說明應保持一致。
4. 若要加入分析或廣告：先新增目的、資料欄位、供應商、期限、版本化明確選擇、撤回後停止並清理的實作及測試，再解除原生停用。不得沿用此版的必要項目告知記錄。

## 官方設定依據

- [Firebase iOS Analytics 蒐集設定](https://firebase.google.com/docs/analytics/ios/configure-data-collection)：deactivated 設定優先於一般開關與之前儲存的 runtime 啟用值。
- [Firebase Android Analytics 蒐集設定](https://firebase.google.com/docs/analytics/android/configure-data-collection)：manifest 中的永久停用與廣告識別碼設定。
- [React Native Firebase Analytics 設定](https://rnfirebase.io/analytics/usage)：`firebase.json` 的自動蒐集與畫面追蹤設定。已另對照本地安裝版本的 `@react-native-firebase/app/firebase-schema.json`、`ios_config.sh` 及 Analytics Android Gradle/manifest 讀取邏輯。

## 本次測試範圍

- Web：必要項目儲存、畸形／過期／舊版資料、跨分頁、儲存被拒、到期、重設不碰課務、提醒／設定互動與 Escape/焦點還原。
- Mobile JS：啟動只清舊佇列；所有既有身分／事件／設定入口不載入 SDK、不讀寫事件、不設傳送 timer；清理失敗不轉為上傳。
- Expo：實際讀取 app.config 產出的 iOS 停用旗標及新的 runtimeVersion。
- 以上不替代原生安裝檔、實機網路與正式環境驗收。
- 本輪無法使用瀏覽器預覽完成實際視覺驗收；Cookie 提醒的版位已改為文件流，仍須在發布版本實測手機版、鍵盤與讀屏操作。
