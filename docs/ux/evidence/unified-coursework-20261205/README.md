# 課務整合：最新版本與驗收證據

本輪已送出 [PR #1012](https://github.com/Miiduoa/graduation/pull/1012)。這份紀錄區分已完成的程式、本機驗證、歷史 CI、最新遠端檢查與正式發布；沒有進行真人校方登入、交作業、交卷或改分。

## 最新版本

| 項目 | 精確版本 |
| --- | --- |
| 已整合 main | `56941bfbda527e482d722502c1a9dc2918076a9e` |
| 完成 Web 建置與瀏覽器驗證的本機來源 | `81fe1c18a20567b54b6a66d2c88af218e176c662` |
| GitHub 相同 Web runtime 來源 tree | [`497cd02b3a0d8234446674be25a051719ffaa360`](https://github.com/Miiduoa/graduation/commit/497cd02b3a0d8234446674be25a051719ffaa360) |
| Runtime tree | `a5a26cb1a2b77d6ad74e9450ae786a319d8cdad1` |
| 最終程式與測試提交 | [`f2b9614b354127a15c81c5f8be2c4152471dce32`](https://github.com/Miiduoa/graduation/commit/f2b9614b354127a15c81c5f8be2c4152471dce32) |
| 最終 code tree | `276889bb84321a6e6065cf4dd1d8c4d14d8ada6a` |
| Next standalone build ID | `vGRPL1l-NMYbKjn82WgTC` |
| 最終建置／型別檢查 | Node `22.23.5`、Next `16.4.5` |

從 Web runtime 到 `c90fb119`，Web、shared、backend 與建置設定的來源 bytes 未變；其間整合三個 Mobile 測試邊界、Mobile CourseHub 標頭與安全歷史驗證補正。最後審查另發現 #991 的取消修正未包含於整合版本，已從 [#1014](https://github.com/Miiduoa/graduation/pull/1014) 取回兩個精確 blob：一個 Web 綁定 runtime 與它的回歸測試。因此最新 Web server 來源有變，舊建置、97 張畫面及 emulator 證據維持原來源，不冒稱重新執行。完整 tree 對照見 [publication.json](publication.json)。

取消修正先在舊 runtime 重現失敗，再於新 runtime 通過 5 檔／208 案例；完整 Web 型別與兩檔 lint 均 exit 0。原 default Node heap 的型別檢查記憶體不足紀錄保留，以 6144 MiB heap 原命令重跑通過，未修改任何型別規則或來源。指定 App 與獨立人工審查仍待完成。

## 最新已通過項目

| 範圍 | 實際結果 |
| --- | --- |
| Web 選定回歸，逐檔取最新結果 | 140 個檔案，15,380 passed、42 skipped、0 failed |
| Mobile 選定回歸，逐檔取最新結果 | 49 個檔案，1,543 passed、0 skipped、0 failed |
| 最後 main 整合影響的 Web 回歸 | 10 個檔案、403 passed，Node 22 |
| 最後 main 整合影響的 Mobile 回歸 | 8 個檔案、178 passed，Node 22 |
| Mobile 三個額外測試邊界 | 原 24 個案例，修正前 6 failed，修正後 24 passed，Node 22 |
| 最新 main 合併的 Mobile 標頭與課程隔離 | 原 CourseHub 22／22 passed，兩檔 lint exit 0；覆蓋舊結果，沒有重複加總 |
| Web／Mobile 產品型別檢查 | 最後應用來源，Node 22，兩者 exit 0 |
| 正式建置 | 原 runtime 與父版 9ae 的遠端 Web build 成功；最新取消補正須以其新 head CI 結果為準 |
| 課務實際 standalone 瀏覽器 | 22／22 情境、97 張截圖、0 page error |
| 原校園整體瀏覽器腳本 | 63／63 checks、61 張截圖、0 page error |
| 儲存計畫／修改計畫原瀏覽器腳本 | 14／14、55／55 情境全過 |
| Scraper | 初次整合的 205 個案例通過，後續未修改 scraper |
| 原 Auth／Firestore emulator acceptance | 原 verifier exit 0，實際本機登入、token 驗證、持久化、帳號隔離與 revision 競態皆過 |
| 歷史來源 digest 驗證 | 102／102 重算一致、47／47 tests、110／110 新 commit 同位置 scanner 控制成功偵測 |
| Gitleaks 8.24.3 | 原 CI 範圍、81fe1c18 歷史及實際 GitHub bb6cf18b 的完整 2,127 commits 歷史均 exit 0、0 finding；最後 child 掃描記於 PR |

數量按每個唯一測試檔保留最新結果，重跑不累加；不是所有檔案在最後 HEAD 一次完整重跑。189 個選定測試檔的 bytes 均與最終 code commit 相同；最後 5 個 Web 檔案的結果已替換，新取消案例只增加 1 項，更新帳本位於 binding-cancellation 證據包。這不代表所有歷史執行環境與相依程式樹都相同。早期 broad 批次使用 Node 24；最後受影響的回歸、型別、建置與 UI 驗收使用 Node 22。main `56941bfb` 的 33 檔介面整理原已包含於本輪；最後整合只改動上述 Mobile 標頭條件，保留來源比對與最小驗證。原執行未記錄 execution head 的項目保留 null，另列可由檔案 SHA 證明的來源 snapshot，沒有補造執行紀錄。

42 個跳過案例為三個獨立 Firestore unit suites（14＋3＋6）與 PostgreSQL suite（19）。4 個本機 Maestro 裝置流程未執行。原完整 Auth／Firestore acceptance 不取代這些 suite。它的驗收來源為初始 `c127900d1f7fc0b51daf3caad67df2fe4f3afa3b`；後續沒有把它冒稱為全 repo 最終 HEAD 重跑。

## CI 找到的問題與補正

1. 首頁隱藏重複 nuni 空卡時，也把行事曆及選用的 nuni 加課入口一起藏起來。已在校方課務後補回一列保留校園範圍的連結，PU／all、偏好衝突、精確網址與原完整導航 QA 通過。
2. Saved Plans fixture 缺少 RN Web 動畫需要的 `globalThis` 對應，取消刪除時根節點崩潰；補正 bundler 邊界。幾何量測改為有界等待實際動畫與版面穩定後執行原 44px 檢查，門檻、互動與隱私斷言保持不變。
3. Assistant Revision fixture 缺少新增導覽 hook，補上同源 history、reactive pathname/search params；原 55 個情境全過。
4. Mobile landing 的同步測試 press 早於 RN Pressability 更新。改用既有 async interaction helper，原送出與逐課隔離斷言通過；產品送出及授權程式沒有改動。
5. 三個 Mobile fixtures 分別修正多 listener 清理、可及按鈕 callback 定位、僅重設 suite 自有 mock。原舊回應與切校後舊 callback 不得開啟來源的保證保留。
6. 安全掃描將原歷史報告 4 個與本輪證據 98 個來源 SHA256 誤認為金鑰。每筆都以原 Git bytes 重算，並由另一份獨立程序對公開產品來源核對；例外僅限固定 commit／path／rule／line 及 blob。沒有整段排除檔案或修改預設 scanner 規則；新 commit 的相同 110 位置仍由真 scanner 偵測。

7. 新的乾淨 GitHub runner 缺少 squash 前固定 Podfile commit。已加入嚴格 SHA 取回與 commit 身份檢查，保留 HEAD／FETCH_HEAD／refs 和原全部 blob pins；47 個驗證測試與 110 個 scanner 控制通過。五項原 browser CI 與 Mobile Agent 在父版 bb6cf18b 已遠端通過，完整結果和版本邊界見 [最後 CI 補正](ci-history-fetch/README.md)。

8. 校方未收到登入請求、Firestore 退還限流額度卡住時，舊 caller 取消仍會等待。使用既有取消等待器及後置 check，已啟動的 cleanup 只清掉該次 attemptId；既有 binding 不變。新案例在舊 runtime 失敗、修正後通過，相關 208 項驗證與原始失敗見 [取消補正](binding-cancellation/README.md)。

## 畫面與完整資料

- [手機課程入口](browser/mobile-courses.png)
- [桌面課程入口](browser/desktop-courses.png)
- [作業編輯](browser/mobile-assignment.png)
- [320px、200% 大字課程活動](browser/large-text-school-activities.png)
- [最新 97 張課務畫面與原始報告](browser/all-captures.zip)
- [最新數量與來源摘要](current-verification.json)
- [CI 補正、最新 main、完整校園截圖與原始驗證檔](ci-followup/evidence.zip)
- [乾淨環境的歷史 Git 物件修正與父版遠端結果](ci-history-fetch/evidence.zip)
- [綁定取消修正、原始 red/green 與更新測試帳本](binding-cancellation/evidence.zip)

所有學校／帳號資料都是合成 fixture。課務腳本開啟整合旗標；校園通用腳本維持原 CI 的關閉旗標及原 40 項服務斷言，兩者各自保留環境紀錄。`classroom-with-account-service-fallback.png` 中的帳號重試提示來自刻意未配置的本機 503 回覆，證明課程入口與草稿仍可操作，不代表帳號服務皆正常。模擬收件回條不是校方真人收件證據。

完整 ZIP 內含逐檔帳本、命令、exit code、來源與環境、原始失敗及通過 log、scanner 來源校驗、102 個逐筆 proof、全部 61 張校園畫面。原始 JSON／log 的 bytes 保留在 ZIP 或 gzip，附 archive index。初次完整整合紀錄可在 [7e74d035 原始版本](https://github.com/Miiduoa/graduation/blob/7e74d035fb9985696ffad60bd1c0757fabffdf99/docs/ux/evidence/unified-coursework-20261205/README.md) 查核，既有初次 source manifests 與 emulator 檔案未被改寫。

## 遠端與正式發布仍分開驗收

舊 `7e74d035` 的完整 Web CI 曾通過 41,911 cases、148 skipped；該 head 的 Mobile／Security 失敗促成上述補正。這些歷史 CI 不是新 head 的通過證據；最新遠端狀態以 PR checks 為準。

合併仍須指定 GitHub App 的「審查通過」、必要遠端 CI、最新 main、已解決討論及 auth/privacy/security 的獨立人工審查。程式審查 agent 不替代人工核准。部署順序為 BFF → Web／App，並須校方測試課程逐項驗收。附件、重交、小組、交卷、點名、互評、批改等仍有校方表單相依；沒有宣稱全部 TronClass 原生寫入完成。完整能力矩陣見 [課務整合說明](../../2026-12-05-unified-coursework.md)。
