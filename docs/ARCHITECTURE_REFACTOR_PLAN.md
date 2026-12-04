# nuni（Miiduoa/graduation）架構收斂與重構藍圖

本文件以 AI-First 產品架構原則，整理 `Miiduoa/graduation` 目前的介面分叉與資料混亂問題，並定義四階段無痛重構路徑。

## 1. 資訊架構（IA）收斂：從 65+ 頁縮減為 3 大主區

| 目標主區 | 定位 | 收斂的現有路由（其餘建立 redirect） |
| --- | --- | --- |
| **Ask（`/`）** | 唯一 AI 主畫布 + 最多 3 張當下焦點卡（下一堂課／24h 到期作業／待確認動作） | `/`、`/today`、`/today-v2`、`/hub`、`/ai-assistant`、`/demo` |
| **Workspace（`/workspace`）** | 結構化核對區（課表、作業、成績、學分規劃統一檢視，不再區分資料來源） | `/timetable`、`/course`、`/classroom`、`/school-lms`、`/tronclass`、`/school-courses`、`/grades`、`/credit-planner`、`/calendar`、`/import` |
| **Tools（`/tools`）** | 長尾校園服務抽屜與 AI 可呼叫工具集 | `/explore`、`/life`、`/bus`、`/map`、`/cafeteria`、`/food`、`/shops`、`/orders`、`/dormitory`、`/library`、`/lost-found`、`/clubs`、`/events`、`/career`、`/announcements` |
| **Account（`/me`）** | 身分、綁定來源（Nuni／校務／TronClass）、偏好設定 | `/me`、`/profile`、`/settings`、`/student-card`、`/auth`、`/login`、`/sso`、`/connect` |

### 建議優先透過 `next.config.ts` 建立 Redirect 的重複路由

- `/today`、`/today-v2`、`/hub` -> `/`
- `/food`、`/shops` -> `/cafeteria`（Phase 2 再併入 `/tools/dining`）
- `/social` -> `/community`；`/dms` -> `/messages`
- `/school-info` -> `/school`
- `/profile` -> `/me`

## 2. AI 入口整併計畫

目前系統存在三個彼此競爭的 AI 入口：
1. `apps/web/src/components/TodayCampusEntry.tsx`（`TodayAssistantDisclosure`）
2. `apps/web/src/features/nuni/TodayAgent.tsx`（`TodayAgent`）
3. `apps/web/src/app/ai-assistant/`（被歸類在 `primaryNavigation.ts` 的 `standaloneServices`）

**收斂目標**：以單一 `AssistantShell` 作為 `/` 的核心互動介面，所有校園資料讀取與動作（排程、空堂查詢、公車、點餐、TronClass 作業追蹤）皆註冊為結構化 Tool，並以單一對話狀態管理。

## 3. 資料與身分層重構（Phase 1 已落地基礎）

- **Canonical Schema**：`packages/shared/src/todaySnapshot.ts` 定義統一的 `CanonicalCourse`、`CanonicalTask`、`CanonicalFeedback` 與 `TodaySnapshot`，由 `mergeTodaySnapshots()` 統一去重、分級（`overdue` / `due_soon` / `upcoming` / `undated`）與計算單一 `syncStatus`。
- **Unified Hook**：`apps/web/src/lib/useTodaySnapshot.ts` 封裝 `useAuth`、`useNuniSession`、`SelectedSchoolProvider` 與 `useSchoolRole`，徹底移除原本 `apps/web/src/app/page.tsx` 中在 render 期間呼叫 `setState` 的反模式。
- **下一步（Phase 1B）**：將 `apps/web/src/app/page.tsx` 改接 `useTodaySnapshot()`，並把「nuni 課程已更新／校園課程已更新」這類內部同步狀態收斂為單一靜默的同步指示器（僅在 `partial` 或 `degraded` 時顯示重試按鈕）。

## 4. 儲存層與目錄治理（Phase 3）

- 釐清 `backend/firestore`、`supabase/` 與 `backend/ai-server` 的單一資料責任域，避免同一實體跨庫重複寫入。
- 將 `apps/web/src/lib/`（250+ 檔案）與 `packages/shared/src/`（140+ 檔案）依 Domain 切分為 `academic/`、`assistant/`、`campus/`、`imports/`、`transit/`。
- 將根目錄的口試簡報與文件（`.pptx`、`.docx`、`.xlsx`、`.pdf`）移至 `docs/archive/`，保持程式碼根目錄乾淨。
