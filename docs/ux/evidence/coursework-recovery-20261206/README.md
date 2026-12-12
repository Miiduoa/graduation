# 2026-12-06 課務整合驗證證據包

## 固定版本與範圍

- Code candidate：e3d0f0b0f71a0419eec35828d03e8d3dd271ce63
- Git tree：ab68cc5597823f60fedf803a35d5811708d6a60d
- 已納入 main：f4f0115aa610b6cd0d1bdbceb5e6261090f7f0ff
- 前一個公開 PR1012 head：2b8cee3fb15235c8b28b878baf762aa34446f25c
- 整理時間：2026-12-06T03:10:47.840683+00:00／2026-12-06T11:10:47.840683+08:00（Asia/Taipei）。
- 本包由既有結果與 Git immutable objects 整理；沒有重跑測試、修改 repo、merge、deploy 或核准 PR。

## 逐檔去重結果

| 範圍 | 不重複測試檔 | 通過案例 |
| --- | ---: | ---: |
| Web UX | 19 | 1,215 |
| Web client／instrumentation | 4 | 149 |
| Web grades server／authorization | 5 | 324 |
| main campus-footprints | 1 | 1,288 |
| 新 main spatial scene | 1 | 94 |
| **Web 合計** | **30** | **3,070** |
| Mobile integration | 7 | 300 |
| Mobile native grades／recovery | 4 | 171 |
| **Mobile 合計** | **11** | **471** |
| Backend scraper | 3 | 311 |
| Shared decoder | 1 | 27 |
| **總計** | **45** | **3,879** |

數字由每個 JSON 的 testResults[].assertionResults 逐項計算；shared 以實際 TAP 27個ok、plan與摘要交叉核對。沒有把 Vitest describe-suite 數當成檔案數。

- Web三個Workspace檔使用最新ux-school-context-green，Destination為47項。
- Mobile Workspace178取代舊175，integration由297更新為300。
- Mobile integration client使用type-narrowing110，取代171總數中同檔舊110，不另加。
- ux-focused整輪曾失敗；只採其後未改且個別通過的檔案，失敗／變更檔由後續結果取代，沒有把該輪誤標為全綠。

這是多輪**局部測試去重ledger**，包含未提交working tree與其後相同相關來源，不是同一精確HEAD的full suite。local-verification-ledger.json 保存候選來源SHA、當時記錄的hash及差異。完整最終遠端CI必須另外取得。

## 正式 Web browser

browser-release/report.json 已實際完成：

- 精確 source head e3d0f0b0f71a0419eec35828d03e8d3dd271ce63／tree ab68cc5597823f60fedf803a35d5811708d6a60d
- build ID：5hyFHw9Atkq4pGSLkTXfw；trackedWorkingTreeModified=false
- **23/23 scenarios、110 captures、0 pageErrors**
- Chromium 143.0.7499.0
- 原報告保留 **31 consoleErrors** 診斷；主執行者說明包含預期拒絕HTTP／blocked service-worker等，沒有宣稱console為0。
- Harness digest：sha256:50c5ee7166832e46e35b3b0cfb6e0f9ad9ff3309395806128282b3fe10624319
- 真實Next standalone搭配synthetic intercepted API；沒有真人學校請求。

完整110張截圖保存在 [browser/all-captures.zip](browser/all-captures.zip)，[逐圖指紋](browser/captures-manifest.json) 與 [完整報告](browser/report.json) 可逐項核對。runs.zip只存raw report／log，不重複圖片。

### 畫面檢查

| 畫面 | 觀察重點 |
| --- | --- |
| [公開課務入口](browser/390-public-coursework-entry.png) | 校方課務在前，自建課程登入為獨立選項 |
| [手機課程與作業](browser/390-light-flow-course.png) | 首份作業與44px主要操作位於底部導覽列上方 |
| [手機深色模式](browser/390-dark-flow-course.png) | 相同內容順序與篩選能力 |
| [桌面課程](browser/1440-light-flow-course.png) | 搜尋與內容優先，切課與連線管理收合 |
| [320px／200%文字](browser/320-light-text200-clarity-course.png) | 狹窄畫面與大字仍可操作 |
| [成績狀態](browser/320-light-text200-clarity-school-activities.png) | 已公布0分與尚未公布分開呈現 |
| [自建課程登入](browser/390-classroom-school-first-native-join.png) | 公開校方課務不被額外登入擋住 |

## Build／型別 gates

| Gate | 來源log | 完成工具觀察 |
| --- | --- | --- |
| Web final-main typecheck | web-final-main-typecheck.log | session35629 exit0；19f02e0c9c94d2fa149ca5750909681a2c80636e 的tree與e3d逐位相同 |
| Mobile density typecheck | mobile-density-typecheck.log | session83530 exit0；當時密度working tree，之後Mobile未改，兩檔指紋在metadata |
| Shared typecheck | shared-typecheck.log | session64145 exit0；當時整合working tree，之後shared未改 |
| Web production build | web-build-release.log | session74892 exit0；e3d clean checkout |
| 正式browser | browser-release-run.log | session79958 exit0；精確e3d／ab68／上述build ID |

exit code 來自root明確提供的**完成工具觀察摘錄**；不是從空stdout推論，也不假稱有不存在的wrapper JSON。出處在 coordinator-completion-observations.json。

## 原始失敗與不可混用的證據

- 首輪browser：5b1dae，完成16情境後失敗，88captures；保留原report／trace。
- 第二輪browser：9e8f2d7，完成20情境後失敗，106captures；保留原report／trace。
- 兩輪都沒有完成23情境，只有最新release report證實23/23。
- browser-entry-alias失敗、school-context red、native fixture初始失敗、可變輸入red、早期型別／lint失敗等都保留。
- Campus visual **63checks／0pageErrors僅對5b1dae**，不是e3d全站驗收。
- ux-layout-prototype注入DOM/CSS，是規劃觀察且prototypeOnly=true，不計驗收。
- 舊local-verification-ledger.json及code-publication-manifest.json作為raw歷史資料保留於ZIP；本包外層更新ledger才是本次roll-up。

## 檔案

- runs.zip：150個既有raw .log/.json/.gz/.md，保留原始bytes。
- runs-manifest.json：逐entry SHA256、bytes、gzip內容SHA與ZIP SHA；已逐entry解壓讀回核對。
- local-verification-ledger.json：45檔結果、替換紀錄、候選來源hash、限制與gates。
- coordinator-completion-observations.json：如實標示的工具完成觀察摘錄。
- historical-failures-and-partials.json：失敗與partial索引。
- deployment-audit/：先前觀察原樣複製，保留原UTC／Taipei時間；只適用原時點，不冒充新部署讀取。
- package-manifest.json：完整證據目錄逐檔SHA／大小，不包含manifest自身指紋。

## 這包沒有證實的事

完整新HEAD遠端CI、獨立人工審查、指定App審查、正式部署、真人學校帳號與實機Mobile驗收不能由此取代。沒有把未驗證的secret／environment權限說成缺少。
