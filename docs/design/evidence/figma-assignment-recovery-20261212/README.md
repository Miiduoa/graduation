# 作業紀錄頁的原操作核對 — 2026-12-12

## 本輪修正

助理送出作業後，若結果不明，既有助理頁會保留原操作 journal；正常的課程作業頁原先沒有讀取這份紀錄，使用者返回作業頁後仍可能再次送出、覆寫或撤回。

本輪把 M204 的「有待核對的原操作／核對原操作」接到實際 `AssignmentCard`。核對以原簽章、原 mutation、原對話與原文進行，只呼叫原操作的唯讀 reconcile 與目前作業紀錄讀取。成功回執還必須與目前作業的實際繳交內容一致，更新畫面後才解除該筆 journal 的阻擋。

既有 `CourseAssignments` 已使用 `AssignmentCard`，不需要更換整個作業頁。搜尋、作業分類、繳交文字、檔案、教師回饋、草稿衝突處理、修改與撤回都保留；只有對應的未完成操作會鎖住同一作業的寫入。

## Figma 來源與互動

檔案：`0rOjDd7VMebeofIgRALBRJ`；session：`aea2da8a-add5-4578-be65-f51f8410820d`。本輪以 `figma-design-to-code` 技能取得以下完整 context、截圖與互動。

| 畫面 | Node | 設計互動與實作 |
| --- | --- | --- |
| M204，nuni 作業繳交紀錄 | `79:6273` | 原課程／作業名稱、待核對狀態、48px「核對原操作」；原型連到 M203，實作在同一份作業中展開核對區，保留既有紀錄與草稿。 |
| M203，核對原繳交操作 | `79:6256` | 「繳交結果尚未確認」、「請核對原操作，不要再次送出。」、「重新核對原操作」與「查看這份作業紀錄」；返回只收合核對區，明確點擊重新核對才發出讀取。 |

`M203.json/png`、`M204.json/png` 與兩份 interactions JSON 保存本輪來源。這兩張設計沒有獨立圖像素材。警示、卡片、字級、14px 圓角與 48px 主要操作使用既有產品 token、Button 與深色模式。

M203 prototype 的成功導向是 M205；產品依實際核對結果，在目前作業頁顯示回執並更新真正的繳交紀錄。這份驗證不宣稱已完成獨立 M205 頁面的視覺比對。未知、來源變更或讀取失敗不會模擬成功導向。

## 精確範圍與解除條件

### 同一作業與跨校園

原 journal 依 platform owner、session context、school 保存。讀取詳細內容仍使用既有嚴格 parser；本輪沒有更改 save、remove、verified 的協定。

新增的 `locateAssistantSubmissionJournals` 是唯讀 locator。它只枚舉同一 owner/context 的 canonical storage key，解析後只回傳**精確 workspaceId 與 assignmentId** 的 schoolId，不回傳其他校園原文、簽章或對話。其他 owner/context 的 raw value 不會被讀取；最多檢查 4096 個 storage key、64 個符合的 scope、256 KiB 同範圍資料，超限、解析錯誤或 storage 不可讀時維持阻擋。

現有 `NuniWorkspace` 沒有 schoolId，不能假定切換校園就會換成另一份平台作業。因此，校園 A 存有原操作而目前切到 B 或全部校園時，同一 workspace/assignment 仍鎖住寫入，只提供「回原校園核對」與同一作業的校園連結，不揭露其他校園原文。不同帳號、context、workspace 或 assignment 不共用 journal 內容。

### 原操作核對

進入作業頁、開啟核對區與重新載入頁面都不會自動 confirm 或 reconcile。使用者明確操作後，才用原 token、args、conversationId、schoolId 與 session header 呼叫 `/api/nuni/assistant/reconcile`；沒有建立新 mutation，也沒有透過此流程再次繳交。

結果為 verified 仍不足以直接解鎖。接著以正常課程 API 重新讀取目前作業，要求唯一且相符的 workspace/assignment、platform account、submitted 狀態、原文、繳交時間與空檔案清單。檢查後更新 `AssignmentCard` 真正顯示的 snapshot，再比對實際採用的 snapshot，最後才移除這一筆原 mutation 的 journal。若畫面已取得較新的內容，保留較新的內容與原 journal。

unknown、absent、conflict、revoked、歷史 verified 紀錄、最新來源不一致與讀取失敗都維持寫入阻擋。revoked 可回助理處理原保留紀錄；這個紀錄頁不自行以撤銷狀態推斷可重送。多筆原操作只會移除已核對的那一筆。

手動送出與撤回都在 mutation 開始前同步重讀 journal，避免頁面尚未收到通知時繞過阻擋。選檔、文字輸入、草稿覆寫選項在阻擋期間停用，但不清除原有本機草稿。核對中的重複點擊被同步擋住；帳號、校園、context 或作業變更會終止該次生命週期，A→B→A 後晚到回應不能移除 journal 或覆蓋新畫面。

## 本輪驗證

### 單元與整合

`unit-results.json` 依每檔最新結果去重，**7 檔、240 項通過、0 失敗**。

| 測試檔 | 通過 |
| --- | ---: |
| `assistantSubmissionJournal.test.ts` | 65 |
| `AssignmentSubmissionRecovery.test.tsx` | 33 |
| `AssignmentCard.test.tsx` | 59 |
| `AssignmentCard.drafts.test.tsx` | 11 |
| `CourseAssignments.test.tsx` | 16 |
| `NuniApp.test.tsx` | 54 |
| `assignmentLiveAcceptance.test.tsx` | 2 |

其中新的 recovery 案例為 33 項，locator 新增 8 項；其餘是本輪重新跑過的既有回歸。初次新測試有 fixture 問題：chai matcher 與當前環境不符、合成教師回饋缺少 required reviewedAt。修正為實際 DOM property 與有效來源契約後，新兩檔 98 項全數通過；其餘五檔 142 項在同輪已通過。報告保留批次資訊，不把失敗的早期執行記為成功，也不重複加總共用 journal 測試。

主要覆蓋原簽章、原文與回執欄位；目前來源的 body/time/account/files 差異；已有較新 snapshot；未知／歷史／撤銷結果；讀取失敗；跨校園與全部校園；其他 owner/context 原文不讀；重複點擊、晚到 A→B→A 回應；送出前新出現的 journal；文字草稿保留及檔案更新／撤回阻擋。

### 實際 Chromium

`browser-check.json`：**8 條互動流程、9 張截圖、0 page errors**。採用真實 `CourseAssignments`、`AssignmentCard`、樣式、client parsers、journal 與 recovery hook，只在帳號／校園、框架導覽與服務 transport 使用合成邊界。沒有讀寫正式學生作業。合成案例的 2099 截止時間只用來確保原修改／撤回控制可接受測試，不屬於產品資料。

覆蓋 320／390／1280px、深淺色、200% 文字、鍵盤開啟核對區，沒有水平溢出，新核對控制至少 48px。瀏覽器使用 `zh-TW`、`Asia/Taipei`。已人工檢視 390px 待核對、320px 深色 200% 與核對成功後的完整作業畫面。

八條互動實際驗證：

1. 只鎖精確的作業，其他作業可用；開啟核對不發請求，明確核對使用原 proof。
2. 未知結果重新載入後保留原 journal，不自動重送或核對。
3. 校園 A→B→全部校園保持鎖定，只揭露返回原校園的入口，返回同一作業仍保留 journal。
4. 原操作 verified 而目前內容不同，保留 journal 與寫入鎖。
5. 精確回執加上最新作業來源，先更新可見繳交紀錄，再移除該筆原 journal 並開放原修改功能。
6. 帳號 A→B→A 取消舊請求並忽略晚到回執。
7. 手動送出前重新檢查新 journal，保留本機草稿，不發出寫入。
8. 檔案替換與撤回使用同一份原操作鎖。

來源 manifest 有 **190 個 input**，digest 為 `23bb8485d580c442ac0c2a5a3d0264b28fd6f0a551a4cbeda05a74b0e1a12bc2`。每次驗證前後都核對 bundle 實際使用的來源 hash，來源有變更即失敗。這個 digest 對應這次瀏覽器執行；後續整合若改動共用來源，應以整合後的證據為準。

### 靜態檢查

`ui-gate.json` 包含四個本輪產品 UI／hook 檔，相對 HEAD 的差異與新增檔均納入，0 issues；`git diff --check` 通過。

最終 Web strict TypeScript 由根整合分工統一執行，新增入口為 `AssignmentCard.tsx` 與 `CourseAssignments.tsx`，間接包含 recovery UI、hook 與 locator。這份報告不把尚未完成的整合編譯計為通過。

## 重跑

需要 Node 22、儲存庫既有依賴、Python Playwright 與 Chromium。從儲存庫根目錄執行：

```sh
node scripts/qa/assignment-recovery-20261212/build.mjs
CHROMIUM_PATH=/path/to/chromium python scripts/qa/assignment-recovery-20261212/check.py
```

本輪 Chromium 為 `/tmp/nuni-chromium/chromium`，可由 `CHROMIUM_PATH` 指定。可重建的 JS／CSS／HTML bundle 產生於 `artifacts/assignment-recovery-20261212`，不提交；保留腳本、來源 hash、設計原始證據、截圖與結果。

從 `apps/web` 執行必要回歸：

```sh
node ../../node_modules/vitest/vitest.mjs run \
  src/lib/assistantSubmissionJournal.test.ts \
  src/features/nuni/AssignmentSubmissionRecovery.test.tsx \
  src/features/nuni/AssignmentCard.test.tsx \
  src/features/nuni/AssignmentCard.drafts.test.tsx \
  src/features/nuni/CourseAssignments.test.tsx \
  src/features/nuni/NuniApp.test.tsx \
  src/lib/nuni/assignmentLiveAcceptance.test.tsx \
  --maxWorkers=1
```
