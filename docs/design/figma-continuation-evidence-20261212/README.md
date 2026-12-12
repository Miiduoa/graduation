# 本輪畫面與驗證證據

這裡保留2026-12-12工作版本的合成資料驗收。測試直接使用產品元件／樣式，但以測試帳號、路由或API替身隔離正式服務。**未驗收正式登入、部署、真實訂單、校方資料寫入或手機原生裝置能力。**

測試來源manifest含每個實際讀取檔案的SHA-256與替身範圍。manifest中的gitHead是建置時工作樹的起始提交；對未提交改動應以檔案hash核對。快照不是任意後續main的證據，程式變更後需重建與重跑。

## 店家菜單與庫存

- [3組瀏覽器／30項檢查](merchant-checks.json)、[460個實際來源與隔離邊界](merchant-tested-sources.json)。
- [1440px淺色](merchant-menu-1440-light.png)、[390px深色](merchant-menu-390-dark.png)、[320px深色／200%字體](merchant-menu-320-dark-200.png)。
- [391項流程回歸結果](merchant-tests.txt)。

驗證讀取、新增、編輯、停售、補貨、整元售價、保留訂單份數、焦點與換帳號；DOM檢查包括沒有破圖與橫向溢出。截圖中「合成資料驗收」控制區只存在QA，不是產品入口。

## 教師跨課程批閱

- [4組瀏覽器／24項檢查](teacher-checks.json)、[192個實際來源與隔離邊界](teacher-tested-sources.json)。
- [1280px淺色](teacher-1280-light-100-queue.png)、[320px淺色](teacher-320-light-100-queue.png)、[320px深色](teacher-320-dark-100-queue.png)、[640px／200%字體](teacher-640-light-200-queue.png)。
- [182項流程回歸結果](teacher-tests.txt)。

驗證完整作業／測驗父層的指定學生落點、鍵盤焦點、瀏覽器返回、篩選與零寫入。正式SiteShell在這個教師fixture中是隔離邊界，不能將它描述成完整正式站驗收。

## 原生我的與設定

- [9組RN-web情境](native-checks.json)、[實際來源與隔離邊界](native-tested-sources.json)。
- [我的淺色](native-me-390-light.png)、[我的深色](native-me-320-dark.png)。
- [權限淺色](native-permissions-390-light.png)、[權限深色](native-permissions-320-dark.png)。
- [帳號留意淺色](native-awareness-390-light.png)、[帳號留意深色](native-awareness-320-dark.png)。
- [手機通知淺色](native-device-390-light.png)、[手機通知深色](native-device-320-dark.png)。
- [136項測試](native-tests.txt)、[原生型別檢查](native-types.txt)、[原生ESLint](native-eslint.txt)。

RN-web預覽涵蓋實際React Native元件與SVG載入，無法證明iOS／Android真機、NFC、推播授權或原生打包。

## 程式與版本

- [Web型別檢查](web-types.txt)、[shared型別檢查](shared-types.txt)。
- [GitHub查核快照](github-status.json)：main、CI／CodeQL及#1147／#1148狀態；這是查核時間的狀態。
- [上游SQL／組裝候選驗證](../../../deploy/nuni-api/merchant-menu/verification.json)另記錄16＋8項測試、固定上游來源及未完成發布條件。

重跑腳本在`/scripts/qa/merchant-workspace`、`/scripts/qa/teacher-review`、`/scripts/qa/native-account-design`。編譯bundle與快取可重建，不保存在這份證據目錄。
