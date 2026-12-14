# 課務工作區：視覺、入口與操作驗收

日期：2026-12-14（Asia/Taipei）。基準版本：`fefe000a438f47af10456973fc4d0f219e2e00d7`。

本次修改實際主導覽使用的 `/classroom`，涵蓋課程清單、找教材、加入／開課、課務工具、待辦列與初次讀取。`/study` 不是目前課務主入口，沒有把修改只做在那個頁面。

## 問題與處理

| 問題 | 改動與結果 |
| --- | --- |
| 手機上找教材、加入課程排在課程及大量其他課務入口之後 | 把找教材、加入課程、我要開課移到分頁導覽下方；內容在同一頁展開 |
| 課程與所有工具混在長清單，主次不明 | 課程保留主要寬度；桌面右欄放常用工具，其餘在「更多課務」展開；手機改直向排列 |
| 打開邀請碼表單後還要自己找輸入欄 | 開啟表單立即聚焦；切換加入／開課保留未送出的草稿；關閉回原按鈕；IME 組字中的 Escape 不關閉面板 |
| 找教材與返回結果的流程缺乏清楚位置 | 上方按鈕展開搜尋；沿用既有查詢與 session/owner 校驗；從教材返回時恢復原搜尋與面板 |
| 進入課程頁就掛載隱藏待辦，對每門學生課讀取作業與測驗 | 首次切換待辦才掛載，回切後保留元件、篩選及已讀資料；仍使用靜態 import，沒有宣稱縮減 JS bundle |
| 直接以待辦 URL 進入，課程目錄讀取階段的主內容不可見 | 補上可見 status 與 busy 狀態，目錄完成後接續待辦讀取 |
| 待辦列以標題的透明 pseudo-element 覆蓋整列 | 改成整列真實 Link，一列一個鍵盤焦點，保留原目的地與 query/revision context；邊緣點擊與焦點框可驗證 |

舊版待辦右側動作文字在瀏覽器中已能透過 stretched link 導向，因此沒有把它記為原本「完全不能點」。這次是連結結構、整列焦點及可維護性的改善。

## 畫面與量測

畫面是**真實產品元件與 CSS、合成帳號及課程資料**。測試不含 SiteShell、Next server、正式登入、TronClass 連線、sidebarFooter 或線上部署。

| 同一組合成資料 | 舊版 | 新版 |
| --- | ---: | ---: |
| 390px 找教材入口距文件頂端 | 1,322px | 152px |
| 390px 加入課程入口距文件頂端 | 約 1,549px | 152px |
| 320px 找教材入口距文件頂端 | 約 1,371px | 152px |
| 320px 加入課程入口距文件頂端 | 約 1,598px | 152px |
| 初訪課程頁的 assignments / quizzes 讀取，5 門學生課 | 10 次 | 0 次 |
| 首次開啟待辦之後，再切回課程與待辦的額外作業／測驗讀取 | 不作速度宣稱 | 0 次 |

上述請求數只計平台課程的 assignments / quizzes；校方課程 overview、課程目錄及教材搜尋仍依原流程讀取。沒有以合成資料推估正式站延遲或宣稱效能提升百分比。

### 修改前：390px

![舊版手機課務；合成資料](baseline-390-light-courses.png)

### 修改後：桌面與手機

![新版桌面課務；合成資料](after-1280-light-courses.png)

| 手機淺色 | 手機深色 |
| --- | --- |
| ![新版手機淺色](after-390-light-courses.png) | ![新版手機深色](after-390-dark-courses.png) |

## 已執行驗證

| 驗證 | 結果與範圍 |
| --- | --- |
| Vitest | 8 個檔案，169 / 169 通過。WorkspaceList、校方課程、真實 requests regression、NuniApp、平台與校方 StudyAgenda、課表首屏、CourseMaterialSearch |
| 瀏覽器 | Chromium 143.0.7499.0 / Playwright 1.62.0；1280、390、320px × 淺／深色，加 3 個邊界情境，共 9 個 scenario、75 項檢查通過 |
| 手機、鍵盤與表單 | 無橫向溢出；主要操作高度至少 44px；邀請碼／名稱 focus、草稿保留、返回教材、工具展開及 inset focus、空資料、拒絕加入後重試、讀取失敗恢復 |
| 資料生命週期 | 初訪不讀平台待辦、首次開啟才讀、回切不重讀；使用真實 UnifiedWorkspaceList 驗證 owner 更換立即卸載舊待辦 |
| Web ESLint | 0 errors、5 warnings。4 個既有 set-state-in-effect warning；1 個新增 warning 是從 browser history 還原教材面板的 mount effect。未停用規則 |
| UI design gate | 工作目錄的新增 CSS、介面文案、helper copy 及既有 foundation 檢查通過 |
| git diff --check | 通過 |
| 完整 Web TypeScript | **未完成**：Node 22.24.0、4GB heap 執行 `tsc -p apps/web/tsconfig.json --noEmit`，程序被環境終止，exit 137；不是通過結果，仍需 CI 驗證 |
| 完整 Next build / 正式站 | **未驗證**。本輪瀏覽器開啟 `https://ninu.tw` 遇到 `ERR_HTTP2_PROTOCOL_ERROR`，無法取得正式登入後畫面；不能推論正式站對所有使用者中斷 |

`vitest.txt` 與 `eslint.txt` 保存原始測試輸出；React act warning 仍存在於既有非同步測試，169 個 assertion cases 均通過。

`baseline-report.json`、`after-report.json` 保存瀏覽器情境及請求紀錄。兩份 source manifest 保存當次來源版本與 SHA-256；QA 文件／報告標籤的後續澄清見報告註記，已測產品來源未改動。

## 網頁技能來源與實際採用

本次直接閱讀官方公開來源，沒有安裝來路不明的 skill 或執行其附帶腳本。專案既有介面規範仍是實作的約束。

| 來源 | 本次採用 |
| --- | --- |
| [Anthropic frontend-design](https://github.com/anthropics/skills/blob/main/skills/frontend-design/SKILL.md) | 為課務建立主次、字級、清單密度與可辨識的主要操作，減少重複容器 |
| [Vercel web-design-guidelines](https://github.com/vercel-labs/agent-skills/blob/main/skills/web-design-guidelines/SKILL.md) / [interface guidelines](https://github.com/vercel-labs/web-interface-guidelines/blob/main/command.md) | 44px 觸控、可見焦點、真實連結、保留 URL context、回復操作與窄螢幕 |
| [Vercel react-best-practices](https://github.com/vercel-labs/agent-skills/blob/main/skills/react-best-practices/SKILL.md) | 延後非當前功能的資料讀取，避免回切重讀；保留既有 session 與 owner 邊界 |
| [Vercel composition-patterns](https://github.com/vercel-labs/agent-skills/blob/main/skills/composition-patterns/SKILL.md) | 共用課務入口資料，分別組成完整入口清單與常用工具，沿用既有 UI controls |
| [Anthropic webapp-testing](https://github.com/anthropics/skills/blob/main/skills/webapp-testing/SKILL.md) | 測真實元件、實際互動、失敗與恢復狀態，保存前後截圖及可重現 fixture |

## 重現與後續整合

瀏覽器 fixture 位於 [`scripts/qa/academic-workspace`](../../../../scripts/qa/academic-workspace/README.md)，baseline 固定完整 SHA，可在提交後重建相同舊版對照。使用專案 Node 22 工具鏈；本次沒有變更 package 或 lockfile。

```sh
cd apps/web
node ../../node_modules/vitest/vitest.mjs run \
  src/features/nuni/WorkspaceList.test.tsx \
  src/features/nuni/WorkspaceList.school.test.tsx \
  src/features/nuni/WorkspaceList.requests.test.tsx \
  src/features/nuni/NuniApp.test.tsx \
  src/features/nuni/StudyAgenda.test.tsx \
  src/features/nuni/StudyAgenda.school.test.tsx \
  src/components/timetable/PersonalTimetable.firstScreen.test.tsx \
  src/features/nuni/CourseMaterialSearch.test.tsx --maxWorkers=2
```

推送前查核 main 仍為上述基準版本；本輪不包含 #1253 的全域配色／Card、#1250 的導覽、#1260 的身分或 #1261 的校方作業資料修復。合併與發布應沿既有主線協調流程，待此 PR 精確版本的 CI 與保護規則通過後進行。此文件是本機驗收證據，不是發布證明。
