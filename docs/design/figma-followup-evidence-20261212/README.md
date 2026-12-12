# Figma同日續作的驗證證據

本目錄對應[本輪續作](../figma-followup-20261212.md)。當時本機基底HEAD為`ae65e47997106f3d5731c740dbba513a1bb8770d`，實際待提交產品內容以各manifest的SHA-256為準。驗收使用合成資料，沒有正式校務、訂單或OAuth送出。

測試輸出保留實際結果；部分文字紀錄僅移除尾端多餘空白行，以通過版本庫的whitespace檢查。

## 教師成績簿

- [60項測試](teacher-tests.txt)、[4情境／36項瀏覽器檢查](teacher-checks.json)、[12個實際來源](teacher-tested-sources.json)。
- [桌面淺色](teacher-1280-light-100-gradebook.png)、[320px淺色](teacher-320-light-100-gradebook.png)、[320px深色](teacher-320-dark-100-gradebook.png)、[200%文字](teacher-640-light-200-gradebook.png)。
- 瀏覽器使用實際工作區、共用欄位、樣式與CSV序列化器。正式頁框、帳號與Firestore資料不是這份fixture的驗收範圍。

## 助理任務

- [100項測試輸出](../evidence/assistant-task-navigation-20261212/unit-tests.txt)、[機讀測試結果](../evidence/assistant-task-navigation-20261212/unit-results.json)。
- [8情境／136項檢查與243個來源指紋](../evidence/assistant-task-navigation-20261212/browser-results.json)。
- [桌面](../evidence/assistant-task-navigation-20261212/1280-light.png)、[手機警告狀態](../evidence/assistant-task-navigation-20261212/320-dark-warning.png)、[200%文字](../evidence/assistant-task-navigation-20261212/320-dark-text200.png)。
- 使用原AssistantThread、任務清單與確認卡；原操作handler由計數器隔離並確認導航不觸發寫入。manifest不把基底HEAD當作未提交變更已在遠端的證據。

## 登入與裝置記憶

- [199項登入測試](login-tests.txt)、[登入瀏覽器結果](login-checks.json)、[執行輸出](login-browser.txt)。
- [390px登入頁](login-consent-390.png)、[1440px登入頁](login-consent-1440.png)。使用真實Next開發頁與原smoke案例，未送出OAuth；這不等於完整production CI。
- [32項原生測試](native-tests.txt)、[Mobile全案型別](native-types.txt)、[登入與原生ESLint](login-native-eslint.txt)。
- [9個相關來源與驗證邊界](consent-memory-followup.json)。原生Alert以Jest驗證，並非iOS／Android實機或N37像素驗收。

## 整合

- [215項合入增量測試](merged-delta-tests.txt)、[最終Web型別](web-types.txt)、[變更Web檔案ESLint](web-eslint.txt)。
- [前輪首次推送核對](initial-push.json)、[兩個合併的內容樹對照](integration-objects.json)、[GitHub查核快照](github-status.json)。
- 分支推送不表示main已合併或正式部署；前輪歷史證據仍保存在原目錄，各自對應當時的來源版本。
