# GitHub 保存與版本對應

本輪程式與測試的本機版本為 `618902474889f69fbe73f30e442cbfa0cb61dbcf`，第一份完整證據提交為 `685e39d2852d44f55621dfba20ed2e13a4a5f945`。其後只補上這份保存方式說明，產品來源雜湊不變。

直接 HTTPS `git push` 因雲端終端沒有 GitHub 寫入認證而失敗。已連線的 GitHub 連接器具備實際寫入能力，因此透過其 Git blob、tree、commit 與 branch API 保存完整交付內容，沒有查找或匯出其他服務的認證。

## 完整內容核對

1. 以已存在的 #1142 tree 為建立基底，使用 Git 物件 SHA 重用遠端已存在的內容。
2. 上傳每個新二進位檔案時，核對 GitHub 回傳的 blob SHA 必須與本機一致。文字檔保留原 UTF-8 bytes 與 executable mode。
3. 建立最終 tree 後，回傳的 tree SHA 必須與本機完整交付 HEAD 的 tree SHA 相同，才可建立遠端 commit 與工作分支。
4. 遠端 commit 以 `8996b4f750ba0cf1ee4b1851696161823dd327a8` 及 `33d9269201ae3c8aeeca58831df7fcd47c354ed0` 作為 parents，保留已整合的 main 與 #1142 來源。
5. 由 GitHub API 產生的 commit 包含不同的作者／時間中繼資料，所以 commit SHA 會不同。這不代表程式不同；完整 tree 與 [source-hashes.json](source-hashes.json) 是內容比對依據。

實際遠端 commit 與核對結果會在同次開發回報及 Campus One 版本紀錄中列出。本文件不預先猜測遠端 SHA，也不把本機 commit 編號當成已發布的 GitHub ref。

只建立 `work/figma-complete-20261212` 工作分支，不修改候選 PR、不合併 main、不新增重疊 PR、不發布正式環境。本機驗證與檔案樹一致性仍不能取代正式合併審查、CI 與實機／正式服務驗收。
