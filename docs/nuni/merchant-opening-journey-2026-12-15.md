# 店家從申請到開店的流程

日期：2026-12-15。查核基底：`3ecb0438b02ad4d68743b54af204c9d53c5ea607`。

## 要解決的問題

店家申請、核准後的門市、首次菜單及啟用 API 原本已存在，但商家必須自行尋找入口與下一步。具有帳號示範資料的人進入預設店家頁時，正式入口還會被示範門市取代。核准之後，三份表單同時攤開，沒有連續的開店步驟。

本次以「店家能用同一個帳號從申請繼續完成公開門市」為主流程。開放線上訂單仍取決於平台既有能力，不把公開門市寫成一定能線上接單。

## 參考的官方流程

| 平台與原始來源 | 採用的原則 | 在 nuni 的實作 |
| --- | --- | --- |
| [foodpanda 台灣商家加入](https://partner.foodpanda.com.tw/zh_TW) | 認證通過後仍須準備菜單、營運資料，最後主動開啟餐廳 | 核准、開店準備、公開門市分開呈現；不以角色或核准文字取代實際營運狀態 |
| [Uber Eats 合作商家上線流程](https://www.uber.com/tw/zh-tw/blog/merchant-onboarding-process/) | 菜單名稱、售價、選項等是正式上線準備的一部分 | 建立菜單前提供本次草稿核對，修改內容即清除確認；保留首次建立的未知結果保護 |
| [Shopify 上線準備](https://help.shopify.com/zh-TW/manual/intro-to-shopify/initial-setup/setup-prepare-for-launch/) | 準備、預覽／核對、公開是不同階段 | 逐步完成設定、菜單與最後確認；核對保存內容後才呼叫既有 activate API |

這些是流程設計參考。nuni 沒有套用競品的審核天數、佣金、銀行驗證、硬體寄送或測試訂單承諾。

## 使用者路徑

| 階段 | 入口與行為 | 成功依據 |
| --- | --- | --- |
| 了解開店 | `/merchant/start`；可直接選擇開始申請、我的門市、申請進度 | 公開頁無須先取得商家角色 |
| 申請 | `/merchant/apply`；沿用真實申請欄位、核對與送件回執 | 伺服器接受的申請編號與狀態 |
| 審核 | `/merchant/workspace?view=applications` | 伺服器申請清單與審核說明 |
| 接續開店 | 核准申請精確連到自己的門市；只有一間待準備門市時可直接繼續 | tenant/location 或 applicationId 的精確配對與已確認管理權限 |
| 營運設定 | 選擇服務及平台實際支援的付款方式、確認條款 | 保存後的 managerConfirmed、termsVersion、readinessVersion |
| 菜單 | 填寫名稱、台幣售價、初始庫存、過敏原與說明；核對草稿後建立 | 首次建立回執及重新讀取的可售品項數 |
| 核對並開店 | 只核對伺服器已保存的設定與可售品項數 | activate 回應及重新確認權限；不能單靠點擊按鈕宣告成功 |
| 營運 | 接回原有訂單收銀、菜單管理及暫停／恢復流程 | 各功能既有 API 與權限 |

正式入口放在示範內容外。`?view=locations` 與 `?view=applications` 直接讀正式門市與申請，示範資料不會授予商家權限。

## 開店判斷

`packages/shared/src/merchantOpening.ts` 統一推導進度；它不取代後端授權。

- 首次準備只接受尚未啟用、merchant 與 location 均為 suspended、尚未公開的狀態。
- 營運設定要求目前條款版本、店家確認、有效服務方式、可用付款方式與已保存的設定。
- 線上收款需同時具備平台能力與個店付款資格；現場付款不依賴線上收款。
- 菜單完成使用後端的可售且有庫存品項數；歷史建立回執不能代替當前庫存。
- 任何已知或未知的缺項均不能被另一份空清單消除；未保存設定不能直接開店。
- 已營業、店家暫停及管理者停權都不重新走首次開店。
- 每次操作仍保留既有帳號隔離、版本驗證、過期回應忽略與未知結果確認。

流程一次呈現一個主要步驟，仍保留元件及草稿狀態。使用者可回看其他步驟；最終公開條件由伺服器資料決定。若平台尚未開放訂單，最後動作是公開門市，不能宣稱現在可線上接單。

## 現有後端能力邊界

核准建店及開店沿用 graduation 所釘選的上游：

- [來源版本記錄](../../deploy/nuni-api/source.json)
- [核准建店 transaction（釘選基底）](https://github.com/Miiduoa/nuni-prod/blob/9de47b4b3492325e430562c37bcad552867162db/apps/api/src/food/food-merchant-onboarding-service.ts)
- [門市服務來源 fixture 與查核資訊](../../deploy/nuni-api/merchant-menu/tests/fixtures/)

下列缺口需要另行補齊真正的後端與發布，不能用前端表單假裝已完成：

| 缺口 | 本次處理 |
| --- | --- |
| 營業時間、公休日、取餐須知、備餐時間 | 未新增沒有保存 API 的欄位；現有 settings 只接受服務與付款設定 |
| 站內補件、同筆修改重送、撤回 | 不虛構按鈕；沿用審核原因及現有補件說明 |
| 首次菜單保存後、開店前修改 | 已查核的釘選來源只支援首次建立一次；新增草稿核對，沒有放寬未啟用門市的 menu 權限 |
| 開店後菜單 CRUD | Web 已有介面，但 API 的 merchant-menu overlay 仍標記 candidate；本次沒有將其視為正式發布完成 |
| 真實店面預覽／測試訂單 | 本次提供草稿核對與保存設定摘要，沒有宣稱取得尚不存在的私有店面預覽或建立測試訂單 |
| 尚未開放申請的學校 | 保留申請場域條件，不能藉入口修改自行開放或授予角色 |

公開目錄仍受場域是否開放及既有目錄快取影響；收到門市啟用回應，不能推論任何場域都會立刻顯示於學生目錄。

## 驗證與發布

工具版本：Node 22.23.5、pnpm 10.28.2。安裝沿用 frozen lockfile，沒有修改依賴版本或 lockfile。

分批執行 17 個測試套件，共 959 個不重複案例，最終均通過：

| 範圍 | 案例數 | 結果 |
| --- | ---: | --- |
| `MerchantOpening` shared 進度條件 | 25 | 通過 |
| `MerchantOperations`、開店流程與 checklist | 51 | 通過 |
| `MerchantWorkspace.navigation` | 238 | 通過 |
| `MerchantWorkspace` | 72 | 通過 |
| `MerchantStart` | 2 | 通過 |
| login、auth/account | 223 | 通過 |
| campusServices、serviceJourneys | 71 | 通過 |
| CampusServiceMenu | 96 | 94 項原批次通過；2 項初次 timeout，所屬 5 案例集合以原 timeout 獨立重跑全過 |
| AdminMerchantGuide、AdminManagementFlows | 39 | 通過 |
| merchant、merchantOperations、merchant-operations-api | 142 | 通過 |

測試執行方式為 `pnpm --filter web exec vitest run <上述測試檔案> --maxWorkers=1`，入口整合批次曾使用 2 workers；沒有提高 timeout、刪除斷言或略過競態案例。首次菜單與設定的存在／不存在檢查同時涵蓋隱藏表單，避免因分步呈現而產生假通過。

其他檢查：

- Shared 完整 TypeScript 檢查通過。
- 本次 9 個 Web production 來源檔與其遞迴匯入的 TypeScript 檢查通過：以 `apps/web/tsconfig.build.json` 為基礎，只縮小入口 include，保留原 strict 選項、沒有使用型別 stub 或略過錯誤。
- 23 個變更的 Web source/test 檔案 ESLint：0 errors、4 個既有 hooks warnings；新增 helper 亦通過 lint。
- UI design gate：相對基底 `3ecb0438b02ad4d68743b54af204c9d53c5ea607` 的完整 staged diff 檢查通過，包含新增檔案。
- `git diff --check` 通過。
- 兩支既有 browser 檢查腳本已同步新入口名稱，並實際選擇菜單步驟後檢查草稿及禁止重送；URL、跨帳號隔離與零寫入斷言完整保留。Python 語法檢查，以及 `scripts/qa/merchant-workspace/build.mjs`／`scripts/qa/role-workflows/build.mjs` 對真實元件的驗收 bundle 均通過；實際 browser 執行仍交由 CI，不能把 bundle 成功寫成畫面驗收通過。

全站 Web TypeScript 檢查在本機分別遇到 heap OOM 與 SIGKILL，沒有取得全站通過結果；完整 Web build 未在本機完成。這些不能以變更範圍型別檢查替代，仍須保留遠端 CI／build gate。PR 的精確 head 與 CI 結果以 GitHub PR 記錄呈現。

初查先前提供的 `ninu.tw` 時發生 HTTP/2 連線錯誤；專案發布設定使用 `nuni.tw`。本輪尚未完成正式站真實商家帳號端到端驗收。元件測試中的場域、帳號、門市與菜單都是合成資料。

## 主線整合後的核對

[PR #1315](https://github.com/Miiduoa/graduation/pull/1315) 的主流程已合入 `main`。本輪以 `d24fd325610293406e3155f5a38068310a3b1fa1` 為基底重新執行 7 個核心商家套件，388／388 全數通過；這些案例包含於上述 959 個案例，不重複計入總數。

首次遠端檢查抓到跨模組同步項目：助理服務目錄與語音捷徑仍沿用舊入口、頁籤標題重複包含品牌，以及既有 browser 腳本仍定位舊的準備中門市名稱。補正保留完整目錄覆蓋、34 個 legacy 語音目的地、帳號隔離、版本、零寫入與禁止代送出斷言，不將失敗的驗收規則略過。

公開開店入口與既有店家營運服務分開處理，避免查訂單或營收時被送回申請介紹：

| 指令用途 | 目的地 | 行為 |
| --- | --- | --- |
| 開店、開店流程、在 nuni 開店、店家合作、了解進駐及舊語意探索 `/merchant` | `/merchant/start` | `merchant-start` 只導向公開頁，不讀私人資料或代送申請；保留原探索入口的公開性 |
| 店家工作區、店家後台、門市訂單與營收 | `/merchant/workspace?view=locations` | 保留 `merchant` 的既有讀取能力與門市權限；手機保留原生營運分頁 |
| 門市工作區、門市後台、門市管理、商家後台 | `/merchant/workspace?view=locations` | 明確的營運短語經既有服務導航與帳號條件，導向真實授權門市清單 |

與並行的 [PR #1320](https://github.com/Miiduoa/graduation/pull/1320) 合併時，保留主線的公開探索、開店說明別名、頁籤「開店」與防假成功測試，再補上營運入口及完整的 browser 步驟。只保留一份 `merchant-start` 服務與 capability，沒有重複定義或移除主線保護。

整合補正的本機結果：Shared 7 檔 154 項、Web 助理相關 5 檔 152 項、Mobile 2 檔 84 項、語音捷徑／服務目錄／QuickCampusEntry 3 檔 412 項、頁籤標題 4 項全部通過。這些分批結果包含既有案例重跑，不與首輪數字相加宣稱全為新增測試。Shared 完整型別檢查、本輪 10 個 Web production 入口與其遞迴匯入的型別檢查，以及所改來源的 ESLint 亦通過；更新 shared runtime 後，兩份 browser 驗收 bundle 再次建置成功。

合併、後端發布、Web 發布及正式商家驗收各自判定，不能以本機測試代表已上線。
