# 服務與角色流程補充：實作、條件能力與設計缺口

核對日期：2026-12-11（台灣）。程式基底 `41ad333fd255d78350bcb2784ac6a5eed5e96707`；本輪服務整合提交 `eba0453e1bf98663d04f6875a67c4c95a86b6cbf`。以下是實際來源審查與本機回歸結果，沒有把候選程式當成已部署，也沒有把目標流程當成目前能力。各來源行號以 services worktree 上述提交為準。

## 這一批已完成的範圍

- `/services` 共用原 ServiceDirectory 的搜尋、IME、分類、公開篩選、校園上下文、history 與返回列焦點。`/profile` 提供全部服務、探索、校園生活、社群、好友，以及明確的平台／校內私訊入口。既有授課、門市、校方與平台資格仍由 NuniAccountPanel / AccountIdentity 的伺服器證據產生。
- 平台私訊保留平台帳號與校內 Firebase 帳號隔離；單次、一天有效邀請；最新邀請取代舊碼；姓名與邀請碼在 429 後保留；不確定是否送達的訊息保留原文字與同一個訊息 ID 重試。邀請期限來自同一次伺服器寫入的 expiresAt。背景輪詢不清除操作錯誤；切換帳號丟棄舊畫面、輸入與延遲回應。
- Cookie 現況與紀錄、政策與管理入口、個資草稿→預覽→複製／郵件交接、行銷退訂草稿、瀏覽器推播取消與 8 秒未知結果。沒有加「已送出申請」或「已完成行銷退訂」的假回條。
- Google／學校帳密同意卡保持未勾選；未同意按鈕停用且 handler 仍檢查。Google start 在撤銷舊 session／聯絡 OAuth 前驗證同意 payload；callback 分開已取消、過期、session 改變與不可用。當前 TronClass 學校綁定邏輯沒有換回舊契約。
- Web 外宿本人撤回，後端交易確認與冪等重試；承辦審核與撤回競態讀回最終結果；已確認寫入但重讀失敗分開呈現。宿舍後端、共享 withdrawn 型別與 Web 介面已接上；Native 本輪沒有新增撤回 UI。

驗證：750 項 Web 測試通過、121 項宿舍後端測試通過、Web `tsconfig.build.json` 型別檢查 0 errors、提交後 UI design gate 通過。平台私訊 Firestore emulator 檔案已保留，本輪未啟動 emulator；不得把該檔案存在當成 emulator 通過。全範圍 `tsconfig.json` 含測試的初次檢查曾遇到 Node 預設 2 GB heap 上限；正式 build tsconfig 在 4 GB heap 下通過。

整合掛點：root 在 Providers 內掛 CookieConsentNotice；root 接 all journey 的返回全部服務與四個主導覽。沒有在此提交修改這兩處。

## 1. 店家與門市人員

### 目前真實旅程

`/merchant` → 登入 nuni → `/merchant/apply` 選場域／校區、填營業主體與聯絡資料、地址／門市／服務方式 → 申請結果與狀態 → `/merchant/workspace` 選實際授權門市 → 營運設定／首次菜單／啟用 → 接單工作台。

申請欄位包含 businessKind、legalName、brandName、businessRegistrationNumber、foodBusinessRegistrationNumber、contactName、contactEmail、contactPhone、locationName、operatingAddress、serviceModes，以及 tenantId / campusId。草稿與未知收件的 pending payload 保留；重試同一份申請沿用 idempotency key。不同場域與門市各有操作草稿，帳號確認中先隱藏，確認換帳號才丟棄前一人的內容。

接單工作台已有開班、櫃檯收款紀錄、接單／無法接單、取消已接訂單、開始備餐、標記可取餐、掃描或輸入取餐憑證、交付、確認櫃檯退款與交班。交班包含期初現金、實點現金、下一班、備註；線上付款與現金分類不同。每個訂單的 allowedActions、班別與門市確認共同決定能否動作，未確認的寫入保留原操作重試，不能換成新訂單或新收款。

### 目標設計不能寫成已完成的部分

1. **線上補件尚未接通。** needs-information 可以顯示審核原因；上游沒有修改既有申請、上傳補件或重送同筆申請 API。新申請不是補件，前端還會擋同門市重複送件。來源：`packages/shared/src/merchantJourney.ts:30`，`apps/web/src/features/merchant/MerchantWorkspace.tsx:555`。
2. **後續菜單與庫存編輯尚未接通。** initial-menu 是啟用前一次性建立；第一次可填 initialStock，但不是已營業門市隨時增品項、改菜單或調庫存。來源：`packages/shared/src/merchantJourney.ts:41`；`packages/shared/src/nuniMerchantOperations.ts:298`。
3. **延長備餐時間不是現有訂單指令。** 現有 execute 分支是 open-shift、handover、record-counter-payment、accept、reject、cancel-accepted、confirm-counter-refund、fulfill-pickup、start-preparation、mark-ready；沒有延長 ETA 指令。來源：`apps/web/src/features/merchant/MerchantOrderDesk.tsx:162`。
4. **金流依能力開通。** onlinePaymentAvailable 為 false 時線上支付選項停用；櫃檯退款是店員實際退款後登記，不是介面代為轉帳。來源：`apps/web/src/features/merchant/MerchantOperations.tsx:923`；`apps/web/src/features/merchant/MerchantOrderDesk.tsx:662`。
5. **示範餐飲與正式營運需維持分流。** AccountDemoDiningPanel 是明示的示範操作，不可把示範訂單／已準備好當成真實門市回條。來源：`apps/web/src/features/merchant/MerchantWorkspace.tsx:15`，`apps/web/src/features/food/AccountDemoDiningPanel.tsx:18`。

### 下一階段設計重點

以一個「門市＋班別＋隊列」工作區承載當班操作；多店切換固定可見。保留既有菜單未建立、已建立且不可再次提交、營運設定衝突、新設定與草稿選擇、未知寫入、權限重驗中、接單暫停但既有訂單仍可處理等狀態。補件與後續菜單編輯應先設計明確的尚未提供／現有聯絡流程；等 API 合約完成後再變成可送出表單。

## 2. 校方管理與行政承辦

### 目前真實旅程

`/school/admin` → 用被指派的 nuni／Google 帳號登入 → API workspace 確認 school_admin / school_staff → 選本人有角色的學校。

school_admin 可在能力有開通時管理校方人員、學校資訊與店家。school_staff 並不自動取得人員管理能力。校方人員可新增、停用／移除、指定管理員；school-invites 能力存在時，可先用未登入過的同事信箱保留角色，否則該同事需先登入一次。切學校／離開有未送內容時，保留既有防遺失機制。

來源：`apps/web/src/features/school-admin/SchoolAdminConsole.tsx:105`（權限與錯誤讀取）、`:245`（角色與能力）、`:278`（人員）、`:318`（職員）、`:328`（學校設定與店家）。

### 目標設計與目前能力差異

- `/school/admin` 目前是學校設定、人員與校內店家管理，**不是通用的行政案件辦理系統**。沒有統一案件指派、補件附件、跨處室轉派、待辦 SLA、正式校務核准等整合流程。一般 school_staff 目前會看到權限範圍，不會因職員名稱就有一個可操作案件佇列。
- 請假核閱 `/leave/review` 與課務申訴 `/teacher` 各自有現有角色與課程範圍；不能把它們都歸為校方 admin 任意核准的案件。請假與申訴的站內狀態也不能稱為已完成校方正式核假／更改學籍或成績。
- 當前 school_admin 是否能改學校細節／店家分別看 `school-detail`／`school-merchants`；學校開通／關閉仍由平台營運處理。設計不能因看得到角色就顯示所有寫入動作。

下一階段應先把「人員與開通」與「案件承辦」兩條旅程分開。待辦能用現有資料聚合時可以呈現，但每個案件仍回到原始授權 handler；附件補件與跨處室指派需要新的 API 與資料模型，不能靠 UI 補上完成感。

## 3. 宿舍住宿者、輔導員與維修

### 目前真實旅程

學生 `/dormitory` 同時有個人／雲端備忘與有條件開通的正式宿舍 workflow。只有 `dormWorkflowEnabled` 與本校有效身分／住宿資格通過時，才送宿舍輔導員。

正式報修有五個階段：已送給輔導員 → 輔導員已收到 → 已安排維修 → 已修好請學生確認 → 已結案。學生可回報「還沒修好」重新開啟。輔導員可記錄學校單號、廠商、預計日期。照片只能透過授權的 repairPhoto 取得連結，不應把私人圖直接放成永久公開網址。

正式外宿輸入日期與原因，送出待核可；本人可撤回 pending。承辦只看負責棟別，核對姓名與遮罩學號；withdrawn 保留歷史，已撤回不能再審核，已審核不能再撤回。住宿名冊改變會拒絕舊申請。來源：`packages/shared/src/dormWorkflow.ts:1`、`:51`、`:65`，`backend/functions/dormWorkflow.js:767`、`:838`。

`/staff/dorm` 使用學校帳號與校方宿舍指派，包含報修、外宿審核、包裹、住宿生；repairs / packages / admin 分開授權，且限制棟別。包裹批次核銷保留 updated / skipped；郵務信件和一般包裹的領取顯示不同。住宿名冊 CSV、公告預覽／確認、公告推播的待處理／結果不明均需保留。

### 目標設計不能過度延伸

- **不是所有宿舍備忘都送到校方。** 本機備忘與既有雲端備忘必須維持原有標記，不能因頁面換成報修卡就變成「校方已收件」。伺服器也拒絕把舊備忘套到 dorm_staff 工作流程。來源：`apps/web/src/app/dormitory/page.tsx:591`；`backend/functions/dormWorkflow.js:801`。
- **沒有獨立維修廠商登入、指派工班／工單與雙方約時系統。** vendor / expectedDate 目前是輔導員填寫欄位，並不是系統已通知廠商或預約完成。來源：`packages/shared/src/dormWorkflow.ts:58`，`backend/functions/dormWorkflow.js:798`。
- **外宿沒有回校時間欄位。** 現有 DormLeave 的日期／原因／棟房與歷史應照實呈現，不從 Figma 示意補出實際未存的時間。來源：`packages/shared/src/dormWorkflow.ts:65`。
- **公告成功與推播送達分開。** acceptedRecipients 是通知服務接受，不等於住戶已讀；pendingRecipients / unconfirmedRecipients 不能顯示全數送達。來源：`packages/shared/src/dormWorkflow.ts:137`，`backend/functions/dormWorkflow.js:481`。
- 本輪 Web／backend 已加入撤回，**Native 的撤回按鈕仍待補**；共用 withdrawn 型別相容不代表兩端 UI 都完成。

## 4. 平台營運與管理員

### 目前真實旅程

`/admin/login` → 實際 isPlatformOperator → `/admin` 工作總覽 → 學校申請／店家申請／課班掛靠／社群檢舉 → 學校與店家目錄、公開看板、操作紀錄。

目前總覽確實聚合四個待審隊列與還沒開通的學校；單列讀取失敗保留各自重試。學校有 pending / provisioned / open / suspended / rejected；校方人員、服務與接入可依後端能力操作。已開通學校預設唯讀，平台要先啟動 15 分鐘的代操作才可修改校方人員／設定，並可結束或延長。開通／關閉等操作需要理由，不能在重設計中簡化成無範圍一鍵切換。

來源：`apps/web/src/features/admin/adminNav.ts:3`、`:41`、`:96`；`apps/web/src/features/admin/AdminOverview.tsx:113`；`apps/web/src/features/admin/AdminSchoolDetail.tsx:100`、`:202`、`:342`。

### 尚不能宣稱完成

- 總覽目前不是同步健康、失敗操作、所有私人案件的一站式營運監控。現有四個審核隊列可以保留，但新增健康指標與跨服務錯誤處理需要實際資料來源。
- 檢舉已有 hide / dismiss，不能推定有解除隱藏、任意帳號停權與可復原的通用操作。來源：`apps/web/src/features/admin/AdminReports.tsx:158`、`:274`。
- API 能力目前有 school-reopen、school-detail、school-merchants、school-invites、merchant-onboarding、merchant-application-on-behalf、merchant-interest-leads。拿不到能力時不提供新操作，不能因 Figma 有按鈕就跳過 capability 門檻。來源：`apps/web/src/lib/opsCapabilities.ts:8`。
- 管理台不提供任意使用者的學籍、成績或私人案件存取；課班掛靠是關聯，不是正式選課／學籍異動。來源：`apps/web/src/features/admin/AdminResponsibilities.tsx:5`、`:91`。

下一階段設計應保留範圍切換、role/capability 確認、代操作剩餘時間、理由、revision／衝突、未送草稿、未知寫入與回條。真正可復原的動作才呈現復原入口；未具備對應 API 的「退回、補件、停權、退款、刪除、重試同步」應列入產品待開發，不併入本次完成清單。

## 建議藍圖標記方式

每個角色章節把「目前可實作／條件開通／需要新增後端」分欄，並把角色自選與真正授權分開。先讓每個既有 handler 都有清楚入口與結果，再逐條建立尚缺能力的契約。角色名稱、畫面張數與靜態卡片數均不能當成流程完成率。
