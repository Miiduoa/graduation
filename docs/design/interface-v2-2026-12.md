# nuni 介面 v2：設計規格（2026-12）

> 狀態：實作中。本文件記錄這一輪「全面更新」採用的設計決策與驗收條件。各項實際完成範圍以提交紀錄與測試結果為準。

這一輪從三個方向整理 nuni 的 Web 與 App：

1. **流程**：每個主要使用者流程都只保留一個焦點與一個主要動作，說明文字收進「了解更多」。
2. **視覺**：沿用紙白與墨綠的品牌，但更克制——系統字體、語意色、品牌色只出現在主要按鈕與重點標記。
3. **動態**：統一的動態 token、按壓回饋、進出場、頁面轉場與觸覺回饋，全部尊重「減少動態效果」。

誠實狀態的原則不變（見 [design-system.md](design-system.md)）：載入、讀取失敗、沒有資料、尚未開放分開呈現；正式回執之前不顯示完成；不加入行銷詞與裝飾性數字。

## 設計依據

nuni 只採用外部設計指南的**規則與數值**（Tailwind、motion/react、Reanimated 4、Expo Router 等為前提的做法一律不引入新套件），動態以核心 `Animated`（native driver）實作，Web 頁面轉場以執行期偵測包裝 `<ViewTransition>`，測試環境退回 Fragment。

參考 OpenAI Apps SDK UI 指南與 `@openai/apps-sdk-ui` 的 token（4px 網格、緩動曲線、品牌色只用於強調）、Apple HIG（Motion、Tab bars、Materials、Playing haptics、Generative AI）、Material 3 Motion、W3C clreq（中文排版）與 WCAG 2.2 AA。

## 視覺 token

### 色彩

- 延續既有語意名稱（`--bg`、`--surface`、`--text`、`--muted`、`--border`、`--brand`…），不改名，只整理數值與結構。
- Web 以 `light-dark()` 一次寫出淺色與深色；`:root` 宣告 `color-scheme: light dark`，`data-theme` 只切換 `color-scheme`。兩份重複的深色區塊合併為一份。
- 深色維持 OLED 黑底（`#000000`），淺色頁面底色為 `#ffffff`。`theme-color` meta、manifest 與 `offline.html` 與頁面底色一致。
- 品牌綠只用在主要按鈕、選取狀態與重點標記。文字、圖示與分隔線使用中性色。不使用裝飾性漸層。
- `--accent-soft`、`--focus-ring`、`::selection` 由 `--brand` 以 `color-mix()` 推導，自訂強調色時一起改變。

### 字體與排版

- 系統字體：`-apple-system, BlinkMacSystemFont, 'Segoe UI', 'PingFang TC', 'Noto Sans TC', 'Noto Sans CJK TC', 'Microsoft JhengHei', sans-serif`。不載入網路字型。
- `<html lang="zh-Hant-TW">`，讓瀏覽器選用台灣的標點字形。
- 中文標題的字距一律為 0（clreq：中文為密排，負字距會擠壓字形）。App 的 `letterSpacing` 同步改為 0。
- 行高：介面內文 1.5–1.6；助理回答 1.7；標題 1.25–1.35。助理回答限制 `max-inline-size: 38em`。
- 數字使用 `font-variant-numeric: tabular-nums`（時間、數量、倒數）。
- 標題使用 `text-wrap: balance`；段落使用 `text-wrap: pretty`（不支援時自然退回）。

### 間距、圓角、層級

- 4px 網格。App 的 `space.lg`／`space.xl` 調整到 24／32。
- 圓角：6／10／14／20／24 與膠囊。App 由 3–12 的偏方正比例調整為 4／8／12／16／20，與 Web 接近。
- 陰影克制：以邊框分層為主，浮起元件（選單、對話框、通知）才使用陰影。
- Web z-index 有固定刻度：`--z-sticky 20`、`--z-header 30`、`--z-nav 40`、`--z-panel 65`、`--z-popover 200`、`--z-toast 300`、`--z-modal 400`。

## 動態系統

### 決策順序

1. **該不該動？** 每天操作上百次的動作（切換分頁、設定開關、捲動）不加動畫或使用平台預設；鍵盤觸發的動作不加動畫。
2. **目的是什麼？** 回饋、空間連續、狀態改變、避免突兀跳動、說明。說不出目的就不加。
3. **只動 `transform` 與 `opacity`**（App 另可用 native driver 支援的顏色）。不動 width／height／margin，不使用 `transition: all`。
4. **減少動態效果**：Web 同時尊重 `prefers-reduced-motion` 與帳號的 `data-reduced-motion`；App 使用 `useReducedMotion()`。此時移除位移、縮放與閃爍，只保留說明狀態的淡入淡出或直接切換。

### Token（Web 與 App 同值）

| 名稱      | 數值  | 用途                      |
| --------- | ----- | ------------------------- |
| `instant` | 100ms | 按壓回饋                  |
| `fast`    | 150ms | hover、顏色、小型狀態     |
| `normal`  | 200ms | 一般 UI 轉換、選單出現    |
| `enter`   | 240ms | 卡片、訊息、頁面內容進場  |
| `exit`    | 160ms | 離場（比進場快約 20–30%） |
| `move`    | 320ms | 畫面內位移、指示器移動    |
| `sheet`   | 400ms | 底部面板、對話框          |

| 緩動       | 曲線                              | 用途                                   |
| ---------- | --------------------------------- | -------------------------------------- |
| `enter`    | `cubic-bezier(0.19, 1, 0.22, 1)`  | 進場、展開（OpenAI enter）             |
| `exit`     | `cubic-bezier(0.3, 0, 0.8, 0.15)` | 離場（Material emphasized accelerate） |
| `move`     | `cubic-bezier(0.65, 0, 0.35, 1)`  | 畫面內移動                             |
| `standard` | `cubic-bezier(0.2, 0, 0, 1)`      | 一般屬性轉換                           |
| `spring`   | `linear(…)`，不支援時退回 `enter` | 指示器、按鈕回彈                       |

App 的 `Animated.spring` 使用 stiffness／damping（mass 1）：

| 預設     | stiffness | damping | 用途                         |
| -------- | --------- | ------- | ---------------------------- |
| `press`  | 1755      | 84      | 按壓回彈（約 150ms，無回彈） |
| `snappy` | 632       | 50      | 分頁指示器、切換、膠囊       |
| `gentle` | 247       | 31      | 一般進場（約 400ms，無回彈） |
| `sheet`  | 439       | 33.5    | 面板（約 300ms，輕微回彈）   |

### 共用模式

- **按壓**：按鈕 `scale(0.97)`，100–150ms；整列清單只改變底色，不縮放。回饋在按下時開始，不延遲動作。
- **進場**：`opacity 0→1` 加 `translateY 8px→0`，240ms `enter` 曲線。清單只在第一次出現時錯開 30ms，最多 150ms；重新整理或回到頁面時不再播放。
- **離場**：160ms，`exit` 曲線；移除完成待辦時先淡出再收合高度。
- **選單與對話框**：Web 使用 `@starting-style`；從觸發點附近 `scale(0.96)` 加淡入。背景遮罩淡入。
- **頁面轉場**：Web 以 `<ViewTransition>` 讓主要內容淡入，頁首、側欄與底部導覽保持不動；階層前進（清單→詳細）才使用方向性位移。App 推入使用平台預設，減少動態時改為淡入；分頁之間不滑動。
- **載入**：骨架與最終版面形狀一致；脈動透明度 0.55↔1（約 1.2s），減少動態時靜止。
- **等待助理回覆**：只顯示客戶端真正知道的階段；超過 10 秒加上「仍在整理，可停止」。不偽造逐字串流。

### 觸覺回饋（App）

| 事件     | iOS                          | Android                    | 何時                         |
| -------- | ---------------------------- | -------------------------- | ---------------------------- |
| 選取     | `selectionAsync`             | `Segment_Tick`             | 切換分頁、分段控制、篩選膠囊 |
| 確認送出 | `impactAsync(Light)`         | `Confirm`／`Context_Click` | 送出問題、按下主要送出按鈕   |
| 成功     | `notificationAsync(Success)` | `Confirm`                  | **只在**伺服器回執核對成功後 |
| 警告     | `notificationAsync(Warning)` | `Reject`                   | 結果不明或失敗               |

觸覺回饋不是唯一回饋；不在捲動、串流或進場動畫時觸發；遵守使用者在「無障礙」中的觸覺設定。

## 流程

### 共通規則

- 每個區塊最多一句說明；更長的內容收進「了解更多」。仍保留攸關誠實的句子（例如 Google 登入不會取得校籍、確認後才會送出）。
- ↗ 只用於外部連結；站內前往使用 →。
- 卡片最多兩個動作（一個主要、一個次要）。
- 鍵盤：`/` 聚焦輸入框，Enter 送出，Shift+Enter 換行，輸入法組字時（`isComposing` 或 `keyCode 229`）不送出。

### 1. 第一次使用（訪客）

選擇學校 → 看到這所學校的公開服務 → 再決定匯入課表或登入。不強迫立即建立課表。學校選擇使用可搜尋的選擇器，並且與頁首的校園切換同一份狀態。

### 2. 登入

一個標題、一個主要動作（使用 Google 帳號繼續），次要的學校帳號登入，再來是「先逛逛」。其餘說明收進「登入會分享什麼？」。檢查中、無法使用、錯誤以不同的視覺狀態呈現。

### 3. 今天

順序：問候與輸入框 → 「下一件事」卡片（下一堂課或最近到期的作業）→ 今天的課與待辦 → 校園服務。來源狀態合併為一列（更新時間、失敗來源與重試）。骨架與最終版面一致。

### 4. 助理

空白狀態：一句問候加 3–4 個情境建議。輸入框自動增高，送出鈕在等待時變成停止鈕。等待時顯示真實階段。新訊息淡入；只在讀者位於底部時自動捲動，否則顯示「回到最新回覆」。確認卡使用一致結構：標題、關鍵資訊、一行備註、動作，加上帶圖示與文字的狀態標記（待確認、處理中、核對中、已完成、結果不明、已取消）。

### 5. 探索與服務

搜尋優先，結果分成「服務」與「可以請助理做的事」，分類以膠囊切換。

### 6. 課程

共用課程頁首與骨架；跳轉導覽固定在頂端；倒數使用共用的分鐘級時鐘。

### 7. 我的與設定

帳號摘要（身分、已連接的帳號狀態、學生證），設定以清單分組；儲存狀態一致（儲存中、已儲存、未確認、重試）。

### 8. App 導覽列

指示器以 spring 移動到選取的分頁，選取的圖示改為實心，切換時觸發選取觸覺回饋；容器標示 `tablist`。分頁標籤最多放大 1.3 倍，避免大字級時覆蓋內容。

## 需要原生重建、留待下一階段

以下都需要新的 dev client 或 EAS build，這一輪不加入：

- `react-native-reanimated ~4.1.1` + `react-native-worklets 0.5.1` + `react-native-gesture-handler ~2.28.0`：手勢驅動的面板、版面動畫。
- `expo-glass-effect ~0.1.10`：iOS 26 Liquid Glass 元件。
- 原生 Liquid Glass 分頁列：需要 `react-native-screens ≥ 4.25`。
- Expo SDK 58 升級（SDK 54 已不在支援範圍；`expo-av` 需先遷移到 `expo-audio`）。

## 驗收

- Web：320／390／1365px，淺色／深色，鍵盤焦點，長內容，減少動態效果；`pnpm --filter web lint`、`typecheck`、`test` 全數通過；`node scripts/ui-design-gate.mjs` 通過。
- App：Jest 全數通過；Expo Web 截圖檢查淺色／深色；大字級下分頁列不覆蓋內容。
- 原生實機、Maestro E2E 與商店審查不在本環境驗證，另行執行。
