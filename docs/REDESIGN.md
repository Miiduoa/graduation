# nuni 重新設計提案：Agent-first

> 狀態：提案（Draft）。本文件不代表任何功能已實作、已合併或已部署。
>
> 使用者體驗面（首頁、對話、視覺語言、動態與文案）見 [nuni v2 體驗設計](redesign/2026-12-06-ai-first-experience.md)。

## 目標

把 nuni 從「功能很多的校園 App」改成「一個對話入口 + 一組可驗證的代理工具」。保留現有「讀取來源 → 找時段 → 確認後執行 → 讀回核對」的安全流程，並把它變成全專案共用的工具協定。

## 現況問題（2026-12-03 盤點）

- 後端分散：Firebase Functions、Supabase、Neon 遷移工具、Fly nuni-api、Render staging；不同後端身分不互通。
- 入口過多：服務目錄 43 個識別項目，不代表都能代辦。
- 工程流程受阻：main ruleset 26004626 需要 App 5504170 的「審查通過」，#787 記錄 #780／#782／#786 check suite 持續 queued；#336 有 18 個 PR 待整合；#209 有 8 個依賴升級分支。
- 技術債：#370 nuni-api 13 GHSA／18 high；#742 CocoaPods 於 2026-12 進入唯讀。
- repo 根目錄混有 docx／pptx／xlsx 與 demo 腳本；另有 nuni-v2、campus-one-v2 兩條重寫線。

## 產品設計

1. **單一入口**：「今天」頁以輸入框加動態卡片為主；服務入口改為助理可呼叫的工具。
2. **串流與可見步驟**：每次工具呼叫即時顯示狀態（例如「正在讀取課表…」）。
3. **預覽 → 確認 → 讀回**：所有寫入操作共用同一元件與協定。
4. **側邊畫布**：讀書計畫、課表、作業清單可在側邊面板編輯，對話負責指令。
5. **記憶與提醒**：記住修課、偏好時段與已保存計畫；提供查看、修改、刪除的設定頁。
6. **明確能力邊界**：每個回答標示來源與更新時間；不能代辦的服務僅提供連結並明說。

## 架構

```
Client (Expo + Next.js, packages/shared)
   | SSE 串流
   v
Agent Gateway
  - 模型層：工具呼叫 + 結構化輸出，可替換、可依複雜度路由
  - Tool Registry：schema + 權限 + plan / execute / verify
  - Policy：身分、校園隔離、寫入需確認
  - Trace：每次呼叫留紀錄，供 evals 重播
   v
單一資料層（建議 Postgres + RLS，待決議）
   v
Connectors：TronClass／LMS、公告、公車、圖書館（以唯讀為主）
```

### 工具協定

每個工具必須實作：

- `plan(input)`：回傳完整預覽，不產生副作用。
- `execute(planId, confirmation)`：僅在使用者確認後執行，重新核對來源與衝突。
- `verify(executionId)`：讀回相符紀錄才回報成功；結果不明時保留操作供核對。

### Evals

將 [`AI助理對話測試與訓練套件.xlsx`](archive/AI助理對話測試與訓練套件.xlsx) 轉為自動化測試集，放入 CI；變更 prompt 或模型時重跑，以通過率為門檻。

## 工程整頓（優先）

1. 查明 #787 queued 原因；必要時由維護者決定是否調整 ruleset（不冒用 App 狀態、不強制合併）。
2. #336 的 18 個 PR 分三類：合併／關閉／改寫進新架構。
3. 處理 #370 與 #742。
4. 把 docx／pptx／xlsx 與 demo 腳本移出根目錄（例如 docs/thesis/）。
5. 決定 nuni-v2、campus-one-v2 與本 repo 的關係，避免三線並行。

## 6 週節奏

| 週  | 目標                                   | 驗收                       |
| --- | -------------------------------------- | -------------------------- |
| 1   | merge gate、PR 分類、repo 清理         | PR 可正常合併              |
| 2   | 安全依賴（#370、#742）                 | 告警歸零或有書面風險接受   |
| 3   | Tool Registry 與 plan／execute／verify | 「建立準備行程」改用新協定 |
| 4   | 串流 UI 與單一入口                     | 「今天」頁可對話並顯示步驟 |
| 5   | evals 進 CI、記憶設定頁                | 對話測試集有通過率門檻     |
| 6   | 口試 Demo 與文件整理                   | 3 分鐘 Demo 一次跑完       |

## 待決議

- 資料層選 Postgres 或 Firestore。
- nuni-v2 是否成為新主線。
- 口試日期，用來決定只做前 4 週或全部。
