# 原生助理：雲端同意、文字作業、公告與活動

本輪來源核對日期：2026-12-12（Asia/Taipei）。這份紀錄只涵蓋 N32、N43–N46 與其原生入口；不代表全 298 畫板完成，也不代表正式服務或實機已驗收。

## 設計來源與落地

Figma file `0rOjDd7VMebeofIgRALBRJ`，read-only session `aea2da8a-add5-4578-be65-f51f8410820d`。每頁同時讀取 live design context（含 screenshot）及完整 interaction context；本目錄的 JSON、PNG 為原始證據。

| 畫板 | 精確來源 | 本輪實作 |
| --- | --- | --- |
| N32 | [69:7707](https://www.figma.com/design/0rOjDd7VMebeofIgRALBRJ/nuni?node-id=69-7707) | 公開公告、活動各自讀取／分卡／更新時間；來源不完整、未執行的複合要求獨立顯示；資料內的精確 ID 與 school provenance 才能開啟詳細頁。 |
| N43 | [79:6351](https://www.figma.com/design/0rOjDd7VMebeofIgRALBRJ/nuni?node-id=79-6351) | 雲端使用預設關閉；明示資料使用後，能力查核成功才啟用；保留手機功能。 |
| N44 | [79:6401](https://www.figma.com/design/0rOjDd7VMebeofIgRALBRJ/nuni?node-id=79-6401) | 使用方式、改用手機功能、既有助理權限頁；自然語句中的確定性作業流程先於模型。 |
| N45 | [79:6518](https://www.figma.com/design/0rOjDd7VMebeofIgRALBRJ/nuni?node-id=79-6518) | 雲端行程的已核對回條與手機副本分開；同步失敗不抹掉雲端成功，也不重送寫入。 |
| N46 | [79:6570](https://www.figma.com/design/0rOjDd7VMebeofIgRALBRJ/nuni?node-id=79-6570) | nuni 課程／作業選擇、原文編輯、8,000 字上限與核對；保留內部空白和段落，超長貼上保留全文但禁止預覽。 |

卡片沿用 native theme（20px 頁邊、16px 卡片內距、14px 圓角、48px 按鈕）與現有四分頁。N32 移除外層訊息框的重複內距，避免 350px 卡片縮成雙層窄框。保留目前 MeAiFirst 對話／工作工具與工作情境入口。

## 行為與資料邊界

- 全域 AIChat 和 CampusAssistant 在平台 session 有效且不在 loading/logout/error 時使用平台 client；舊 Firebase 課表不會混入平台帳號。
- 新 scope 的 render 同步隱藏舊對話私有資料、草稿、卡片與回條；late callback 必須同時符合 scope、client generation 和自己的 operation lock，不能解開較新的操作。
- 只有學生工作情境可讀取作業 targets／預覽。教師、店家、學校、平台、社團工作情境不發出這些請求。這不影響既有其他工作工具。
- targets 部分讀取時，即使文字只匹配一份作業，也必須手動選擇；沒有讀完不會假裝只有一份。預覽回覆必須恰好一張卡，且 workspace、assignment、原文完全一致。
- 尚未解決的草稿／review／unknown 回條鎖定工作情境；收合草稿完整帶回課程、作業與原文後可切換。verified／submitted／revoked 才解除待辦鎖。
- 寫入前持久化 recovery journal。unknown／absent／conflict 只提供核對；不提供取消或再次送出。重啟後也只核對原 operation。確認與核對不會被 transport 自動 retry 成第二筆寫入。
- 作業提交權限是獨立的 `submitAssignment`，預設 false。唯讀流程和文字作業預覽不會隱含同意雲端模型。
- 公開公告／活動只用公開來源；不取私有課務、不送模型。來源範圍與部分失敗分開記錄，活動報名等未支援動作明確保留為未執行。
- 雲端行程已建立但手機 mirror 不可用時，「查看雲端行事曆」開啟真實 Web 行事曆；既有 native PersonalCalendar 只讀本機副本，因此不能導航到尚不存在的 local row。mirror 已核對時才開精確本機事件。

## 來源差異與限制

N32 prototype 指向公告／活動總覽；現有原生詳細路由能接受被核對的 ID，因此點資料卡開精確記錄，另外保留活動總覽動作。N45 的兩個按鈕在 Figma 沒有 prototype edge，依現有雲端／本機資料合約接線。

本輪 Figma 臨時 services／arrow SVG 下載回傳 0 bytes，已向 Figma MCP 提交工具回報；使用專案既有 native icons 和分頁，沒有把臨時 URL 當 runtime 來源。這部分不宣稱新下載圖示的逐像素一致。

## 本輪驗證

執行環境 Node 22.23.5，Jest 使用 repository root 的既有依賴，全部 runInBand。

| 證據 | 結果 |
| --- | --- |
| `final-complete-entry.json` / `.log` / `-command.json` | **最新完整入口回歸：CampusAssistantScreen.test.tsx 全檔 139/139 passed、0 skipped**，包含 CampusAssistant 與 AIChat 兩個真實入口及其餘 137 項；09:33:52–09:35:16 +08:00，exit 0。 |
| `native-safety-final.json` / `.log` / `-command.json` | 最新 client、scope／競態安全、原生整合與 N32，4 suites、63/63 passed。與上一列及 broad run 有重疊，不將數字相加成新總量。 |
| `native-tests.json` / `.log` / `-command.json` | 初次 broad run 的歷史紀錄：21 suites，712 tests；710 passed，2 failed。兩個失敗均位於同一 CampusAssistantScreen.test.tsx，原因為歷史還原斷言仍要求已移除的「已儲存計畫」tab；現已由上列 139/139 完整回歸確認修正。 |
| `native-entry-final.json` / `.log` / `-command.json` | 修正當時的局部診斷：斷言改為現有「工作工具／切換工作情境」後，兩個入口 2/2 passed、137 skipped。此局部結果已由最新全檔 139/139、0 skipped 取代。 |

前述 broad run 包含既有 agent-device、語意、工作情境、公開課程、行程批次／回復、權限和 transport 的回歸。新增風險測試涵蓋原文不符、target 不符、多張預覽卡、重複草稿、晚到回呼、新舊 session 重疊、取消後保留、超長全文、非學生零私有讀取、partial 手選、回條鎖與 reconcile-only。最後一次入口驗證沒有使用 test-name pattern，沒有跳過該檔其餘案例；未為了舊斷言恢復已移除 UI。

課表、Google 綁定及校方原頁整合後，完整原生 `tsconfig.json` 於 2026-12-12 09:28:11–09:28:39 +08:00 以 `tsc -p tsconfig.json --noEmit` 通過，exit 0（原設定 `strict: false`，不宣稱 strict）。完整命令與結果見相鄰 `figma-native-google-link-20261212/mobile-typecheck-final-result.json`，log 為同名前綴 `.log`。尚未執行 iOS／Android 裝置視覺比對，也未用真實學校／正式助理服務帳號提交任何作業。
