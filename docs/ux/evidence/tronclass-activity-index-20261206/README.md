# 課程活動清單候選版：精簡驗證包

這份證據固定在 **`49ad50af5c3ac6ed8dd099e539276bd2ddac6003`**／tree **`087c5bc38f5cc5164060554063ac2af3b9a24a5f`**，包含當時已整合的 main `75913d1f8dcac811f4d844cdbda0d97c2c472c92`。它是**局部、多輪驗證的逐檔去重結果**，不是單次全量測試、此候選的新一輪 GitHub CI、部署或真人校方驗收。

## 已確認結果

| 固定49ad範圍 | 唯一測試檔 | 通過案例 |
|---|---:|---:|
| shared契約與Web/BFF | 8 | 607 |
| Web活動介面／Workspace | 3 | 214 |
| Web成績fixture相容性 | 1 | 13 |
| Mobile活動與legacy流程 | 5 | 374 |
| 已整合main759的Map相容性 | 2 | 37 |
| **49ad core合計** | **19** | **1245** |

上述最新適用結果0失敗、0跳過。更早的紅測試／filtered案例全部保留，但不加入這個總數；Mobile reader的3→14→15例及其他重跑是同檔替換。逐檔報告、來源HEAD與SHA在 [ledger.json](ledger.json)。大多單元測試曾在候選工作樹執行，透過來源SHA對上最終提交；沒有改寫原始report的HEAD。

Web與Mobile完整產品型別檢查在49ad均exit0；shared型別檢查與已列範圍的lint通過。Mobile legacy lint仍有8 warnings，不宣稱全repo lint零警告。正式Next standalone建置exit0（68.023秒），Build ID **`8JFms8qVNLZI0ujxsULd4`**，建置前後49ad來源未變。

### 正式建置上的合成瀏覽器驗證

**25／25情境、122張capture、0 pageErrors**，保留原23情境並新增2個活動清單情境。Chromium 143.0.7499.0；來源與harness均固定49ad，API由本機合成fixture攔截，`realSchoolRequests=false`。

原report保留 **33條console診斷**：25條測試環境停用service worker的addEventListener錯誤、4條合成504、2條合成403、2條合成401。沒有未分類診斷，但不能宣稱console零錯誤或離線功能可用。完整report在raw ZIP的 `activity-index-root/browser/report.json`；摘要見 [browser-summary.json](browser-summary.json)，全部122張的bytes／SHA見 [captures-manifest.json](captures-manifest.json)。

本包只永久保存4張選圖及全部122張的指紋；其餘原圖留在本次本機驗證輸出，沒有宣稱49ad的全部122張原圖已上傳GitHub artifact。後續CI產生的artifact屬於其另一次執行與受測版本，須另附實際URL，不能當成本輪原圖。圖片證明可用／來源失敗／本次未列活動的內容差異；文字可讀可換行、未見水平溢出。full-page截圖不證明所有捲動位置均無fixed nav遮擋，控制項可到達性由harness實際操作與既有斷言支持。

| 選圖 | 要確認的狀態 |
|---|---|
| [390可用活動](screenshots/390-light-activity-index-available.png) | 明確類型與同課程校方入口 |
| [320／200%文字](screenshots/320-light-text200-clarity-school-activities.png) | 大字換行與控制項呈現 |
| [1440 dark來源失敗](screenshots/1440-dark-activity-index-feed-unavailable.png) | 實際來源錯誤可見，獨立成績保留 |
| [390本次未列活動](screenshots/390-light-activity-index-known-empty.png) | 不推論整門課沒有其他活動，保留重讀／來源時間／校方入口 |

## 後來main5a的獨立相容性補充

後續整合 `5a3123cb50fa11eb0099b582b28e61bcbf071f56` 得到 **`e79b8314c94f9983bf425dadb7d99a56598e866f`**。與49ad只差 `campusWalkingGraph.ts`／其測試兩檔，且兩檔blob與該main完全相同。新增Graph原suite **1檔40／40**；e79的Web型別檢查：**exit 0，來源未變**。這不是49ad browser在新HEAD重跑。

如需合併計數，只能稱為 **19檔1245 core＋1檔40 main相容性＝20檔1285案例的多輪逐檔去重證據**。原19檔來源綁定與49ad build/browser保持不變。詳見 [compatibility-main5a.json](compatibility-main5a.json)。

## 原始失敗與能力界線

[history.json](history.json)保留每輪歸因：討論誤分類教材；新的測試matcher／selector不相容；Mobile sibling key造成成績重掛載；舊reader未定義helper／變數、malformed collection與session切換；CourseModules空清單錯誤導覽；缺type重複活動誤分類；Web兩個render漏必填props。原始red與後續green皆在ZIP，沒有刪斷言、降低門檻或把失敗隱藏成通過。

活動清單只呈現已確認的六類來源項目，不是TronClass所有活動類型的完整普查。缺欄位表示無法確認；空陣列只表示本次同步未列出。每列僅導向已驗證的同課程校方content頁，仍須在校方選活動；沒有新增逐類原生寫入、完成狀態、簽到／問卷送出或真人交易驗證。來源錯誤與成績是獨立讀取；帳戶／課程變更會撤回舊讀取。本次legacy審查不概括其他舊API／快取路徑。

## 檔案與完整性

- [raw-evidence.zip](raw-evidence.zip)：只含本輪相關原始JSON／log／既有審查收據；未放入校方第三方JS、依賴、真人帳密或完整capture archive。
- [manifest.json](manifest.json)：每個ZIP entry及外層交付檔的bytes／SHA256；封裝後逐筆重新解壓核對。
- [source.json](source.json)：固定49ad source／test／harness指紋。
- [gates.json](gates.json)：型別、scoped lint、正式建置與browser的實際來源與範圍。

舊e5a16、b967遠端CI數字不納入本包。此包整理過程沒有修改repo、執行產品測試、登入校方或推送分支。
