# Figma 接續開發：我的、偏好、原生點名與外宿

後續串接查核發現原生 HTTP transport 與建置旗標未接齊；已在[點名、測驗與入口串接修正](figma-tronclass-entry-closure-20261211.md)補上真實 client → transport 回歸。下列 489 項是本輪原有範圍，不代表當時已通過真實傳輸整合。

本輪從 PR [#1142](https://github.com/Miiduoa/graduation/pull/1142) 的
`3c3a3abed4334721a1e65989d9e41a59dcf2a628` 接續。核對時 main 為
`9e2d9c65afbdc3585c49f40a2eb097c937ae9ff9`，已包含在該分支。
以下只記錄本輪增量；先前改版的驗收見
[整合驗證](redesign-implementation-validation-20261211.md)。

## 設計與實作依據

- [Figma 原稿](https://www.figma.com/design/0rOjDd7VMebeofIgRALBRJ)：
  N13 我的 `51:3756`、N34 外觀與語言 `69:7985`，以及點名／簽到與外宿申請流程。
- 沿用已批准的四個主入口：今天、助理、課務、我的；Web 使用既有 SiteShell，
  App 使用既有原生畫面容器與主題，不把不同平台的瀏覽器列或返回列直接照搬。
- 核對其他候選的既有工作後挑選相容變更：
  [#1121](https://github.com/Miiduoa/graduation/pull/1121)
  `40c937ab313c7166e88f89e51ab053ed52f6932b`、
  [#1120](https://github.com/Miiduoa/graduation/pull/1120)
  `4eb92b7cd683e977948e45841cc7ae65333177e1`、
  [#1126](https://github.com/Miiduoa/graduation/pull/1126)
  `89180be532a6a14b8580e83084992ef65393cfd4`。
  這是選擇性整合，沒有把這些分支的全部 tree 覆蓋到 #1142。

## 這輪完成的內容

### Web「我的」

將身分、連結、偏好與權限、常用入口分組，手機以卡片排列，桌面採兩欄。
個人資料改為可用鍵盤展開，保留編輯、學生證、學校帳號、會員／角色、社群作品、
課務與其他原有服務。圖示取自 Figma 資產並存入專案；使用既有深綠、暖白與深色 token。

新增宿舍、記憶與持續留意入口。記憶與留意會等資料載入後展開對應設定並定位，
校園 query 和 hash 保留；入口本身不改寫設定。帳號驗證失敗時，即使 Auth 仍保留
先前的 user 物件，也不顯示其私人資料或社群時間軸。

### App 外觀、語言與探索

N34 接上系統／淺色／深色、四個重點色彩、繁中／英文，並從其他語言保留原有五種選項。
訪客未選校時可以從今天與我的開啟設定。四個主入口的名稱跟隨語言，分頁結構不變。
外觀和語言保存採序列化處理，晚到的讀取不能蓋掉較新的選擇；語言最後一筆寫入失敗時
讀回保存值，必要時回到最後成功選擇。`campus://settings/language` 在訪客與學校登入
兩種導覽殼層皆可解析，並保留回到我的的路徑。

英文探索把已顯示的英文服務／任務名稱加入搜尋；仍保留中文、分類、校園範圍與原提示詞。
這項變更沒有把所有課程內容或整個產品宣稱為完整多語翻譯。

### 原生點名與外宿

TronClass 課程加入點名分頁與專用資料讀取，點名入口登入後仍回到正確工作區。
依來源時間處理截止、回到前景重新確認、送出結果不明時讀回核對、保留課程身分及連線版本。
同名點名仍以課程範圍辨識；教師課程保留校方管理入口。原有作業、公告、教材、測驗及
測驗回條沒有被候選版本移除。一般清單錯誤不再誤清除有效課務草稿；確定失去指定課程
權限時才收起該課內容。

交叉審查另修正送出途中換頁造成未知結果遺失的問題：送出前同步保存未確認操作，
父層在寫入期間保護分頁／課程／連線切換。相同帳號、連線版本、課程離頁再回來會保留
待確認狀態；初始或背景讀取仍顯示 pending 時，不自動開放重送。保存層不記錄點名碼、
token 或 retry 授權，最多保留 32 個範圍、每範圍 500 筆，採 24 小時單調時計期限。
這是 App 程序內的記憶體保護，冷啟動後不保留。

住宿生可撤回待核准外宿申請，管理側有獨立的外宿審核入口。收到更新回執後若重新整理
失敗，畫面會明示紀錄已更新、需重讀，不把成功寫入誤報為失敗；同時審核的衝突會重讀狀態。
撤回控制項使用主題危險色與 48 px 高度。

## 最後版本驗證

環境：Node 22.23.5、pnpm 10.28.2，使用鎖定依賴。下表是本輪最後版本；
不累加先前重跑的測試數量。

| 範圍 | 結果 | 證據 |
| --- | --- | --- |
| Web：我的、記憶、留意、探索、服務目錄 | 5 suites，104 tests 通過 | [測試輸出](evidence/figma-continuation-20261211/web-regressions.txt) |
| App：點名、課務、測驗、宿舍、設定、主題、導覽 | 同一輪 15 suites，489 tests 通過 | [測試輸出](evidence/figma-continuation-20261211/native-regressions.txt) |
| Web 全案 TypeScript | exit 0；使用 4 GB Node heap | `tsc -p apps/web/tsconfig.json --noEmit` |
| App 全案 TypeScript | exit 0 | `tsc -p apps/mobile/tsconfig.json --noEmit` |
| 相關 ESLint | 0 errors；保留既有 hooks／test any warnings | 未放寬規則 |
| UI design gate | 相對 main 的整合 diff，0 issues | foundation、CSS、入口文案及 helper copy |
| Web 真實元件隔離瀏覽器 | 11 情境全部通過 | [結果](evidence/figma-continuation-20261211/profile-browser.json) |
| App 設定 RN-web 元件預覽 | 390／320 px 互動通過 | [結果](evidence/figma-continuation-20261211/preferences-browser.json) |
| 格式 | `git diff --check` 通過 | 未更新 lockfile |

Web 11 情境包含桌面、390 px、320 px 深色、320 px／200% 文字／減少動態、訪客、
平台登入、載入中、空資料、個人資料讀取失敗、身分驗證失敗、長姓名／200% 文字。
檢查了水平溢出、44 px 服務列、SVG 尺寸與載入、鍵盤展開個人資料，以及目的地實際
route 檔案、校園參數和設定 hash。目的地 fixture 僅驗證導覽 URL，沒有冒充目的地端到端流程。

RN-web 驗證 48 px 控制項、深淺色、重點色、英文、重載保存與五種語言入口。
200% 原生 fontScale 的直向排列另由 Jest 驗證。這是 React Native Web 元件檢查，
不是 iOS／Android 實機、VoiceOver／TalkBack 或完整原生導覽驗收。

兩組瀏覽器檢查均只使用合成資料，阻擋外部請求與非 GET 請求。
[測試來源指紋](evidence/figma-continuation-20261211/tested-sources.json)
記錄當時實作與驗收來源的 SHA-256；不以舊 commit 的 CI 替代本輪驗證。

## 實際元件畫面

- [我的：手機](evidence/figma-continuation-20261211/profile-phone.png)
- [我的：桌面](evidence/figma-continuation-20261211/profile-desktop.png)
- [我的：320 px 深色](evidence/figma-continuation-20261211/profile-320-dark.png)
- [App 偏好：淺色](evidence/figma-continuation-20261211/preferences-390-light.png)
- [App 偏好：320 px 深色英文](evidence/figma-continuation-20261211/preferences-320-dark.png)

畫面來自實際產品元件。個人資料與帳號是合成測試資料；App 原生圖示、觸覺回饋與安全區
在 RN-web fixture 中有替代邊界，不能據此宣稱整頁與 Figma 逐像素相同。

## 重現方式

Web 回歸在 `apps/web` 執行：

```sh
pnpm exec vitest run src/app/profile/page.test.tsx src/app/settings/AgentMemorySettings.test.tsx src/app/settings/AgentPerceptionSettings.test.tsx src/components/ExploreExperiences.test.tsx src/lib/campusServices.test.ts --maxWorkers=2
```

App 的 15 個測試檔完整列在測試輸出最後一行；在 `apps/mobile` 使用
`pnpm exec jest --runInBand --watch=false` 加上該清單執行。

隔離瀏覽器在專案根目錄執行，需 Python Playwright 與 Chromium：

```sh
node scripts/qa/profile-design/build.mjs
python scripts/qa/profile-design/check.py
node scripts/qa/preferences-design/build.mjs
python scripts/qa/preferences-design/check.py
```

可用 `CHROME_PATH` 指定既有 Chromium。產物寫入已忽略的 `artifacts` 子目錄；
驗收邊界分別記於兩組 script 的 README。

## 發布界線

此文件記錄程式實作與本機驗證，不宣稱已合併或部署。GitHub 上的新 head、CI、CodeQL、
指定審查與發布狀態必須在提交後另查。合併政策與 `publicationEnabled` 沒有改動。
本輪未重跑完整 production build、Firestore emulator、正式學校帳號寫入或原生實機。
TronClass 教師管理、官方測驗作答與先前藍圖列出的後端缺口仍須依既有邊界處理。
