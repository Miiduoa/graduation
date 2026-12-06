# 跨端介面與操作整理

本次整合從 main `282207b12f0b99caddc0ccbfa64c9b4b931f4c44` 開始，承接 #999 與 #1002 的介面精簡，再調整實際共用的網頁與 App 互動。驗證期間同步主線至 `f0d33432e38dc690ca9d100892ca9dbe7c66273d`，保留新增的助理取消規劃與取餐查詢修正。

## 使用者看得到的改變

- 首頁、課務、服務目錄、搜尋、社群、點餐、設定和角色入口沿用同一套精簡文案。功能名稱直接作為入口，保留帳號、授課、裝置或點餐狀態等必要條件。
- 網頁主導覽、麵包屑和服務列會在真正等待換頁時出現提示。快速完成的切換不閃提示，切換期間原畫面和連結仍可操作。
- 手機觸控開啟服務選單時先顯示服務；點搜尋框才進入輸入。鍵盤啟動和搜尋快捷鍵仍直接進入搜尋框。
- 生活與交流服務可以逐一移除關鍵字、分類或免登入限制，保留其他條件與校園。移除後焦點回到對應控制。沒有結果時可以只放寬登入條件。
- 網頁讀取狀態保留文字、加入裝飾骨架；動畫改為移動獨立圖層。系統或站內減少動態設定生效時，狀態仍可讀。
- App 按鈕、篩選與可點卡片採用 120ms 按壓回饋，功能列使用底色回饋，避免按住時文字變淡。點擊不等待動畫，停用、處理中、卸載或減少動態設定變更會中止動畫。
- App 長按鈕與篩選名稱可換行。`AISection` 保留子項目的 key，重新排序後輸入內容仍屬於原項目。

## 採用的 skills

| 來源 | 本次運用 |
| --- | --- |
| [Vercel Web Design Guidelines](https://github.com/vercel-labs/agent-skills/blob/main/skills/web-design-guidelines/SKILL.md) | 真正的連結／按鈕語意、焦點返回、URL 篩選、觸控目標、窄畫面及減少動態效果。 |
| [Vercel React Best Practices](https://github.com/vercel-labs/agent-skills/blob/main/skills/react-best-practices/SKILL.md) | 沿用既有元件與資料來源，保留輸入與子項目的生命週期，不以重掛整頁製造動畫。 |
| [Vercel React Native Skills](https://github.com/vercel-labs/agent-skills/blob/main/skills/react-native-skills/SKILL.md) | 共用 Pressable、穩定列表身分、按壓與停用狀態、可及名稱。 |
| [Expo Animation](https://github.com/expo/skills/blob/main/plugins/expo/skills/expo-animation/SKILL.md) | 高頻操作保持短促、動畫不阻擋操作、只改 transform、減少動態與取消行為一起實作。 |
| [Expo Native UI](https://github.com/expo/skills/blob/main/plugins/expo/skills/expo-native-ui/SKILL.md) | 長文字、鍵盤、明確載入狀態與操作恢復。依專案現有 Expo 54／React Native 0.81.5 使用可用 API。 |

沒有執行來源文件的安裝或回報指令。Expo 最新指南中的 SDK 56、Reanimated 4 與新 Router API 並未直接導入；本次保留既有原生依賴，使用現有 native-driver 動畫。

導頁提示使用 [Next.js `useLinkStatus`](https://nextjs.org/docs/app/api-reference/functions/use-link-status)，不以 click 計時器推測成功。同步導航的元件 fixture 明確回傳 idle；真實路由另外驗證。

## 整合邊界

#999 與 #1002 的原始提交保留在本分支歷史中。最新 main 的課務識別、助理取消規劃及取餐查詢修復一併保留。本輪沒有合入其他正在開發的 TronClass、通知背景排程或模型訓練分支。

本機流程測試、瀏覽器合成資料、原生裝置和正式部署分別記錄。通過其中一項不代表其他項目完成。合併遵守儲存庫現行必要檢查與指定 App 審查。

## 驗證紀錄

本輪的受測版本、結果、截圖與尚未完成的項目記於相鄰 `evidence/product-experience-20261205` 目錄。歷史 #999／#1002 的數字不計入本輪測試。
