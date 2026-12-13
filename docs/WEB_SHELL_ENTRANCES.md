# Web 外框入口規則

外框（頁首、側欄、底部分頁）在每一頁都會出現，所以這裡多一個入口，全站就多一個。
這份文件記錄目前的入口分工，新增入口前請先對照。

## 一件事，一個入口

| 使用者想做的事           | 唯一入口                                                     | 定義位置                                        |
| ------------------------ | ------------------------------------------------------------ | ----------------------------------------------- |
| 回到某個主要區域         | 側欄／底部分頁：今天、探索、課務、交流、我的                 | `packages/shared/src/primaryDestinations.ts`    |
| 問助理（當下這頁）       | 頁首「問 nuni」                                              | `apps/web/src/components/AppHeader.tsx`         |
| 完整對話頁面             | 頁首「問 nuni」；對話面板右上的「展開」進入完整頁面（`/ai-assistant`） | `apps/web/src/components/AppHeader.tsx`         |
| 回到沒做完的事、看助理注意到的事 | 同一個頁首「問 nuni」：按鈕上的數字就是待處理件數；過去的任務在完整頁面左側「最近的任務」 | `apps/web/src/components/AppHeader.tsx`、`apps/web/src/features/nuni/assistant/AssistantConversationLayout.tsx` |
| 找服務（搜尋與分類瀏覽） | 頁首「搜尋與所有服務」選單；選單內的「尋找校園服務」連到 `/search` | `apps/web/src/components/CampusServiceMenu.tsx` |
| 切換校園                 | 頁首校園選擇器                                               | `apps/web/src/components/SchoolSelector.tsx`    |
| 帳號、登入、登出         | 頁首帳號選單或「登入」                                       | `apps/web/src/components/AppHeader.tsx`         |
| 校園生活目錄             | 「探索」頁的「校園服務」→「全部校園服務」（外框不另放入口） | `apps/web/src/components/ExploreExperiences.tsx` |

規則：

1. 外框不為同一件事放第二個入口。要換位置，就把舊的移走。
2. 區域內的次級導覽只列這個區域自己的分頁。課務的分頁由
   `packages/shared/src/academicSections.ts` 與 `apps/web/src/lib/academicSections.ts` 定義；
   個別頁面不再重複列出同一排分頁（行事曆頁只保留「校園活動／個人行程」這組類型切換）。
3. `apps/web/src/components/AppHeader.test.tsx` 的
   `gives each global job exactly one entrance in the shell` 會擋下重複入口。
   若確實要調整分工，請同時更新這份文件與該測試。

## 2026-12-07 收斂決定

原本列在「尚未收斂」的項目，依「一件事只有一個入口」做了以下決定：

| 原本的重複 | 決定 | 實作位置 |
| --- | --- | --- |
| 首頁「校園服務」另有一個「搜尋其他服務」欄位，和頁首「搜尋與所有服務」重複 | 拿掉首頁欄位；首頁只保留四個常用服務與「全部校園服務」連結（只帶瀏覽校園參數） | `apps/web/src/components/today/TodayWelcome.tsx` |
| 訪客還沒選校園時，選校卡片另有「先看生活服務」，和同一區塊的校園服務重複 | 拿掉；選校卡片只做「選校園」這一件事 | 同上 |
| 「探索」（`/explore`）只有助理範例，校園生活目錄（`/life`）另由側欄「校園生活」進入 | 比照 App 的「探索」：先列「校園服務」，再列助理用法；移除側欄「校園生活」 | `apps/web/src/components/ExploreExperiences.tsx`、`AppHeader.tsx` |
| 訪客首頁顯示空的「首頁偏好」（只寫「選擇校園後，可以另外設定」） | 訪客選好校園才顯示 | `apps/web/src/components/today/CampusPersonalizationSection.tsx` |
| 訪客首頁顯示「數位學生證」，但個人卡片需要登入 | 登入後才在首頁提供學生證捷徑；「我的」與服務目錄仍可找到 | `apps/web/src/app/page.tsx` |
| 服務目錄有三種切法：頁首「所有服務」（`/search`）、「探索」的生活目錄（`/life`）、「交流」目錄（`/connect`），分類一致但 `/search` 版面不同 | 保留三種範圍，版面統一：一列一項，服務圖示、名稱、右側使用條件；`/search` 分類按鈕附項目數 | `apps/web/src/app/search/page.tsx`、`apps/web/src/lib/serviceJourneys.ts` |
| `packages/shared/src/canonicalRoutes.ts` 宣稱是路由收斂的唯一來源，但內容與實際轉址相反（例如它寫 `/profile → /me`，實際是 `/me → /profile`），若照註解接進 `next.config.ts` 會造成無限轉址 | 刪除；實際轉址以各頁 `redirect()` 為準 | — |

首頁仍保留卡片內的選校器：它只在「還沒選校園」時出現，是第一次使用的設定步驟，
選好後就消失；之後切換校園一律用頁首選擇器。

## 尚未收斂的地方

- 課務同時有 nuni 課程（「課程與作業」）與校方學習平臺兩套課程入口。校方作業在課務導覽
  只留一個入口：`TRONCLASS_INTEGRATION_ENABLED` 開啟時顯示「玩課雲」（`/tronclass` 工作區，
  僅限靜宜或未選校園），並取代唯讀的「校方作業與教材」（`/school-lms`）；未開啟時維持原本
  的唯讀入口。規則在 `apps/web/src/lib/academicSections.ts` 的 `academicLmsSections`。
  `/school-lms` 頁面本身仍可由既有連結開啟。nuni 課程與校方課程是否再合成一張清單，
  待 #1012（課務流程整理）一併決定。

桌面側欄也保留「支援與回饋」(`/support`)；這是錯誤復原入口，不是第二個服務搜尋入口。

## 首頁資料來源

首頁（`apps/web/src/app/page.tsx`）分別讀取兩個來源，各自有載入中、失敗與更新時間：

| 來源代號 | 讀取函式                                                         | 需要的身分                           |
| -------- | ---------------------------------------------------------------- | ------------------------------------ |
| `nuni`   | `loadNuniHomeSections`（`apps/web/src/lib/nuniHomeOverview.ts`） | nuni 平臺帳號工作階段                |
| `school` | `loadHomeData`（`apps/web/src/lib/homeOverview.ts`）             | Firebase 使用者（需已設定 Firebase） |

畫面上若要合併顯示兩個來源的課程或待辦，必須保留各筆資料的來源，
失敗時也要分開說明是哪一個來源沒有讀到。

## 2026-12-13 助理只留一個入口

ku 的回饋：「問 nuni」和「課業助理」分開反而更亂，「接續任務」也是。決定：

| 原本的重複 | 決定 | 實作位置 |
| --- | --- | --- |
| 課務分頁列第一格「課業助理」，連到同一個助理（只多帶 `taskProfile=student`） | 拿掉；課業問題直接問 nuni，舊連結 `/ai-assistant?taskProfile=student&q=…` 仍然有效 | `apps/web/src/components/academic/AcademicNavigation.tsx` |
| 面板收起後右下角浮動「接續任務」／「nuni 注意到 N 件事」／「N 件事需留意」按鈕，和頁首「問 nuni」上的數字重複 | 拿掉浮動按鈕；數字只在頁首「問 nuni」，按一下回到同一段對話 | `apps/web/src/components/AssistantWorkspaceProvider.tsx` |
| 同一個助理在不同地方叫「校園助理」「助理工作區」「nuni 助理」 | 一律叫「問 nuni」；完整頁面標題也是「問 nuni」 | 各入口元件 |

完整設計與流程說明：`/mnt/project-files/assistant-merge/flow.md`（專案共用資料夾）。
