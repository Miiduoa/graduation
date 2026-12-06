# Web 外框入口規則

外框（頁首、側欄、底部分頁）在每一頁都會出現，所以這裡多一個入口，全站就多一個。
這份文件記錄目前的入口分工，新增入口前請先對照。

## 一件事，一個入口

| 使用者想做的事           | 唯一入口                                                     | 定義位置                                        |
| ------------------------ | ------------------------------------------------------------ | ----------------------------------------------- |
| 回到某個主要區域         | 側欄／底部分頁：今天、探索、課務、交流、我的                 | `packages/shared/src/primaryDestinations.ts`    |
| 問助理（當下這頁）       | 頁首「問 nuni」                                              | `apps/web/src/components/AppHeader.tsx`         |
| 完整助理工作區頁面       | 頁首「問 nuni」；沒有共用工作區時，從助理面板內的「助理工作區」進入完整頁面 | `apps/web/src/components/AppHeader.tsx`         |
| 找服務（搜尋與分類瀏覽） | 頁首「搜尋與所有服務」選單；選單內的「尋找校園服務」連到 `/search` | `apps/web/src/components/CampusServiceMenu.tsx` |
| 切換校園                 | 頁首校園選擇器                                               | `apps/web/src/components/SchoolSelector.tsx`    |
| 帳號、登入、登出         | 頁首帳號選單或「登入」                                       | `apps/web/src/components/AppHeader.tsx`         |
| 校園生活目錄             | 桌面側欄「校園生活」（`/life` 目前沒有其他外框入口）         | `apps/web/src/components/AppHeader.tsx`         |

規則：

1. 外框不為同一件事放第二個入口。要換位置，就把舊的移走。
2. 區域內的次級導覽只列這個區域自己的分頁。課務的分頁由
   `packages/shared/src/academicSections.ts` 與 `apps/web/src/lib/academicSections.ts` 定義；
   個別頁面不再重複列出同一排分頁（行事曆頁只保留「校園活動／個人行程」這組類型切換）。
3. `apps/web/src/components/AppHeader.test.tsx` 的
   `gives each global job exactly one entrance in the shell` 會擋下重複入口。
   若確實要調整分工，請同時更新這份文件與該測試。

## 尚未收斂的地方

以下是已知的重複，屬於產品決定，沒有在外框整理時一併更動：

- 訪客首頁除了頁首的校園選擇器，卡片內還有「搜尋校園」與「瀏覽校園」兩個選校欄位，
  以及一個「搜尋其他服務」欄位（`apps/web/src/app/page.tsx` 與 `components/today/`）。
- 「探索」（`/explore`）與「校園生活」（`/life`）在主要導覽上都歸在同一個分頁
  （`apps/web/src/lib/primaryNavigation.ts`），但是兩個不同的頁面。
- 課務同時有 nuni 課程（「課程與作業」）與校方學習平臺兩套課程入口。校方作業在課務導覽
  只留一個入口：`TRONCLASS_INTEGRATION_ENABLED` 開啟時顯示「玩課雲」（`/tronclass` 工作區，
  僅限靜宜或未選校園），並取代唯讀的「校方作業與教材」（`/school-lms`）；未開啟時維持原本
  的唯讀入口。規則在 `apps/web/src/lib/academicSections.ts` 的 `academicLmsSections`。
  `/school-lms` 頁面本身仍可由既有連結開啟。

桌面側欄也保留「支援與回饋」(`/support`)；這是錯誤復原入口，不是第二個服務搜尋入口。

## 首頁資料來源

首頁（`apps/web/src/app/page.tsx`）分別讀取兩個來源，各自有載入中、失敗與更新時間：

| 來源代號 | 讀取函式                                                         | 需要的身分                           |
| -------- | ---------------------------------------------------------------- | ------------------------------------ |
| `nuni`   | `loadNuniHomeSections`（`apps/web/src/lib/nuniHomeOverview.ts`） | nuni 平臺帳號工作階段                |
| `school` | `loadHomeData`（`apps/web/src/lib/homeOverview.ts`）             | Firebase 使用者（需已設定 Firebase） |

畫面上若要合併顯示兩個來源的課程或待辦，必須保留各筆資料的來源，
失敗時也要分開說明是哪一個來源沒有讀到。
