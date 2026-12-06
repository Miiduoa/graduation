# 角色流程整頓：一個帳號、一份「我的工作」

更新：2026-12-06（Asia/Taipei）。本文記錄這次整頓的診斷、統一模型與實作範圍；部署與實機驗收另行記錄。

## 1. 問題：使用者不知道自己是誰、該去哪裡

盤點 Web 與 App 的實際程式後，混亂來自四個結構性原因，而不是單一畫面：

1. **同一件事有多套判斷。**
   - 角色列舉至少 9 套：`CampusRole`、`ResolvedAppRole`、`AuthRole`、App 的 `AppRole`／`UserRole`（兩份相同定義）、`RoleGroup`（兩份）、`ResolvedDashboardRole`、`DemoRole`（Web、App 各一）、`AssistantWorkContext`、`AssistantRoleProfileId`。
   - 「是不是老師」在 Web 有 4 種規則，授課角色標籤有 3 套寫法（負責老師／課程負責老師…）。
   - App 把店家歸入 `staff` 權限群組，因此店家會在抽屜看到「設施與工單」。
2. **App 其實是兩個 App。**
   - 只有靜宜學校登入成功的人會進入五分頁導覽；訪客、Google 帳號、老師、店家全部留在以登入頁為中心的單一長頁。
   - 這一頁把「我是誰（登入）」和「我要做什麼（工作）」混在一起。「店家與教職員入口」對每個人顯示同一份固定清單，不看實際資格。
3. **兼任身分沒有入口。**
   - App 學校登入後只看一個主要角色：有門市指派的學生、助教或社團幹部在抽屜找不到店家入口。
   - 校方管理員／公告編輯在 Web 找不到自己的公告管理頁，只能從平台營運工作台進入。
   - 有兩處文案叫使用者去「我的 → 切換角色」，但這個功能不存在。
4. **同一個東西有多個名字。**
   - Google 平台帳號被稱為「Google 帳號」「nuni 帳號」「平台帳號」「我的 nuni」。
   - 平台管理入口在四個地方叫「平台管理」「平台工作／進入平台工作台」「前往平台管理」「管理員入口」。

## 2. 統一模型

採用常見的「單一帳號＋工作切換」模式，三個概念分開，各自只有一個來源：

| 概念 | 意義 | 來源 | 畫面名稱 |
| --- | --- | --- | --- |
| nuni 帳號 | 用 Google 登入，網頁與 App 共用 | 平台 session | `ACCOUNT_TERMS.platformAccount` |
| 學校連線 | 另外連接學校系統，只影響校方資料 | 學校 session／membership | `ACCOUNT_TERMS.schoolConnection` |
| 我的工作 | 這個帳號另外能處理的工作 | 伺服器證據 → `resolveAccountWork()` | `ACCOUNT_TERMS.workSection` |

**每個帳號都有日常課務**（課程與作業、課表、校園服務），不需要角色。「我的工作」只列兼任工作，固定順序：

1. **授課**：有效課程中 `memberRole` 不是 `student`。
2. **店家**：已授權門市或進駐申請；補件等下一步優先顯示。
3. **校方工作**：本校 membership 為 `teacher`（課務申訴審核），或 `admin`／`editor`（另加校園公告管理）。
4. **平台管理**：平台 session 的 `isPlatformOperator`。

規則：

- 只接受伺服器證據，不接受自選身分、職稱、示範帳號前綴或學號。結果只決定入口，目的頁與 API 仍各自授權。
- 查詢失敗是「未知」，保留重試，不顯示成「沒有工作」。
- 換帳號、登出或 session 失效時立即清空；舊回應不寫入新帳號畫面。
- 沒有兼任工作的帳號不顯示空的工作選單。
- 已擁有的工作不再出現在「其他身分與工作入口」說明中。

## 3. 這次的實作

### 共用（`packages/shared/src/accountWork.ts`）

- `ACCOUNT_TERMS`：兩端共用的帳號與工作用語。
- `loadAccountWorkEvidence()`：讀取授課課程、已授權門市與進駐申請。三項各自成功或失敗；由 Web 原有載入器移入，行為不變。
- `resolveAccountWork()`：把證據排成有序的工作清單（純函式）。
- `schoolWorkLinks()`：本校角色可進入的校方工作。
- `ACCOUNT_WORK_ACCESS_GUIDE`、`accountWorkAccessGuideFor()`：還沒有某項工作時，如何取得。
- `availableAssistantWorkContexts()`：助理只提供帳號實際擁有的工作情境（供後續接入）。
- `PLATFORM_ADMIN_LABEL`、`TEACHING_ROLE_LABEL`：統一名稱。

### App

- 登入入口頁移除頁首固定的「店家與教職員入口」。登入後改顯示依證據產生的「我的工作」：
  - 只教一門課時直接開該課程。
  - 店家開門市工作區。
  - 平台管理開網頁。
  - 查詢失敗時可重試。
- 「Google 帳號／我的 nuni」統一為「nuni 帳號」。
- 「其他身分與工作入口」收進帳號卡，並隱藏已擁有的工作。
- 學校登入後的抽屜選單：
  - 「工作模式」改為「我的工作」。
  - 有有效門市指派者，不論主要角色都能看到「店家工作台」（原「商家接單」）。
  - 店家不再看到「設施與工單」。
- 移除指向不存在的「我的 → 切換角色」的文案。

### Web

- `accountIdentity` 改用共用載入器。
- 首頁「我的工作」新增「校方工作」：
  - 校方管理員與公告編輯第一次能從首頁直接進入「校園公告管理」。
  - 原本獨立的「課務申訴審核」提示也併入這一區。
- 平台管理入口在首頁、個人中心、服務目錄一律稱為「平台管理」。
- 首頁授課角色標籤改用 `TEACHING_ROLE_LABEL`。
- 登入頁的「其他身分與工作入口」名稱改由共用常數提供。

## 4. 尚未處理（建議順序）

1. **App 單一導覽殼層。** 讓訪客與 Google 帳號也使用五分頁，私人校務頁仍由學校 session 守門。這需要把 `PreAuthStack` 的公開頁併入各分頁，並重新驗證深層連結與 Maestro 流程，應獨立成一個 PR。
2. **收斂角色列舉。** App 的 `permissions.ts`／`data/types.ts` 改為從 `packages/shared/src/roles.ts` 推導，刪除無人使用的 `useDemoRole`、`useMerchantContext`、`canonicalRoutes.ts` 與舊 i18n 分頁名稱。
3. **助理工作情境。** Web 與 App 的情境選單改用 `availableAssistantWorkContexts()`，不再提供帳號沒有的情境。
4. **帳號用語全面替換。** Web 仍有大量「Google 帳號」「平台帳號」字樣，應分批改用 `ACCOUNT_TERMS`，並同步測試。
5. **其他已知缺陷：**
   - App `TokenExpiredModal` 只在學校 session 就緒時掛載，但就緒條件排除了過期狀態，因此永遠不會出現。
   - App `AdminDashboard` 的 `RouteGuard` 只放行 `users.role=admin`，擋掉了畫面本身支援的公告編輯。

## 5. 驗證

本機以 Node 22.23.5 執行。以下為本次執行的結果；未合併提交以 PR Checks 為準。

- Web：`apps/web` TypeScript 通過。共用工作身分、我的工作、身分載入、首頁、個人中心、搜尋、登入與帳號頁等測試通過。
- App：`apps/mobile` TypeScript 通過。登入入口頁（含新的我的工作 6 項）、抽屜（含新的 5 項）、訪客登入、公開服務導覽、口試示範、探索頁等測試通過。
- Maestro `01_onboarding` 的帳號卡標題斷言同步改為「nuni 帳號」。本機沒有模擬器，尚未實際執行原生 E2E。
