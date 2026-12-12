# nuni 原文作業：預覽、首次送出與核對

2026-12-12，Asia/Taipei。涵蓋 M201–M209 的文字作業、權限、首次提交能力與結果流程；M203／M204 正常作業頁的恢復接線另見相鄰 `figma-assignment-recovery-20261212/README.md`。

## 實作與保留

- 助理只能從目前帳號和學校的已核對 nuni 課程／作業選擇目標。部分讀取時必須明確選擇，不以不完整資料推斷唯一作業。
- 原文編輯、預覽、確認與回條維持相同 body；保留空白、段落與縮排，最多 8,000 字。預覽不寫入。
- 獨立的 `submitAssignment` 助理權限預設 false，沿用版本比較更新與授權檢查。唯讀與預覽不會替使用者打開寫入權限。
- 確認前先保存原 operation 的恢復紀錄；unknown／absent／conflict 只重新核對原操作。網路逾時不是「沒有送出」的證明，不能直接開第二次送出。
- 只有 receipt 的帳號、學校、作業、原文與繳交時間通過核對，才顯示已完成。作業紀錄頁又會讀取最新真實 submission，防止歷史回條解鎖新內容。
- 已繳交或已變更的歷史作業不妨礙獨立的校園活動提案；尚未解決的未知作業操作仍阻擋跨任務寫入。
- 校方 TronClass 草稿仍保留在自己的課務流程，未把校方 homework ID 偽裝成 nuni assignment ID。
- 首次繳交候選實作以原子檢查阻擋已有內容或檔案的作業；部署來源釘選 `ce60150ace32def36e1565952e4b63313fb05794`，沒有覆蓋 #1155 的 288 migration 或 host package。

## 本機驗證

- `unit-results.json`：15 個測試檔、294 項通過、0 失敗；涵蓋 handler、adapter、原子首次繳交、權限、UI、原文及活動流程。journal 後續擴充以 M204 的最新 65 項為準，不重複加總。
- `permission-database-results.json`：10 項通過；3 項需要兩個真正 PostgreSQL 連線的測試跳過。PGlite 原子作業的 6 項測試已包含在上列 294 項中。
- `browser-results/report.json`：320／390／1440px、深淺色，共 6 組真實 Chromium 檢查；使用實際 Composer、Cards、CSS 與 SVG，確認鍵盤、原文、unknown 核對與紀錄連結，0 page errors、0 水平溢出。
- 新表單／卡片使用共同 tokens、48px 按鈕、14px 圓角與可見焦點；原文的閱讀區可用鍵盤聚焦。

![390px 原操作核對卡](browser-results/receipt-390-light.png)

## 尚待正式驗收

瀏覽器的 transport 是隔離合成回覆，沒有提交正式學生作業。首次送出的 API 候選、migration 287 與設定仍須經目前的單一主線協調流程整合發布；能力未接通時維持 M207 的明確狀態。沒有把本機 handler／SQL 通過視為 production 已能提交。原生 N46 與雲端助理的入口測試另見 native assistant 證據。
