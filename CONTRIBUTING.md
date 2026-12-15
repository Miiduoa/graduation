# 貢獻指南

nuni 是靜宜大學資訊管理學系的畢業專題：把課表、課業與校園服務串在一起的 AI 校園助理，
正式站為 [nuni.tw](https://nuni.tw/)。第一次接觸專案，先看
[兩分鐘導覽](docs/REVIEW_IN_2_MINUTES.md) 與 [文件目錄](docs/README.md)，
再依下面流程動手。

## 開始之前

- 使用 [.nvmrc](.nvmrc) 指定的 Node.js 22.24.0 與 [package.json](package.json)
  指定的 pnpm 10.28.2，安裝與啟動方式見 [README](README.md#本機開發)
  與 [新機器設定](docs/SETUP_NEW_MACHINE.md)。
- 改 `apps/web` 或 `apps/mobile` 的畫面前，先讀
  [介面規範](docs/design/CAMPUS_ONE_INTERFACE.md) 與 [AGENTS.md](AGENTS.md)：
  服務入口只顯示名稱、不加說明小字、標題與按鈕不用「AI」字樣、不用 emoji 當圖示。
  這些規則由 `scripts/ui-design-gate.mjs` 在 CI 強制檢查。
- 改產品方向或新增功能前，先讀 [產品重整（2026-12）](docs/PRODUCT_RESET_2026-12.md)，
  確認新功能屬於核心工作，而不是再多一個入口。

## 分支與提交

- 一律從最新 `main` 開分支，不要直接推 `main`。
- 分支命名用小寫英文加連字號，前面標種類，例如 `feat/assistant-multi-provider`、
  `fix/campus-identity-sync`、`docs/readme-tidy`、`chore/deps-update`。
- 一個分支只做一件事。功能、修復與文件整理分開開 PR，方便逐支審查與合併。
- 提交訊息用一句話講清楚做了什麼，沿用 repo 既有風格（中文為主），
  例如「週課表改為真實表格，ICS 匯出真實課程」。
- 不要把密鑰、憑證、個人資料或本機設定檔提交進 repo；
  公開設定與伺服器憑證的區別見 [新機器設定](docs/SETUP_NEW_MACHINE.md)。

## 送出 PR 前的驗證

先在本機跑與變更範圍對應的檢查，全部通過再送出：

```bash
pnpm lint
pnpm typecheck
pnpm format:check
pnpm --filter web test
pnpm --filter mobile test
pnpm test:rules   # 需要 Java 21 與 Firebase emulators
```

- 只改文件時，至少跑 `pnpm format:check`，並確認新增連結指向存在的檔案。
- 改畫面時附上修改前後截圖；改助理行為時附上實際對話或操作路徑。
- 測試斷言到已移除的文案時，改成斷言文案不存在，不要把文案加回去。

## PR 審查與合併標準

- PR 說明照 [.github/pull_request_template.md](.github/pull_request_template.md) 填寫：
  做了什麼、為什麼、如何驗證、風險與回復方式。
- 合併條件：與最新 `main` 無衝突、非 Maestro 的 CI 全綠
  （無 failure、cancelled、pending）。Maestro 為 macOS runner 排隊，不擋 Web 合併，
  但失敗時仍要確認不是本次變更造成。
- CI 被整批取消時，只 Re-run failed jobs，不要取消整支 PR 的 CI，也不要平行重跑多支，
  避免佇列更塞。
- 合併採 squash merge。合併後若要上正式站，依 [Web 發布](docs/WEB_RELEASE.md)
  以當下 `main` 的完整 SHA 觸發發布，不部署舊 SHA。

## 文件約定

- 功能或流程有變動時，同一支 PR 內更新對應文件；
  入口文件是 [README](README.md) 與 [文件目錄](docs/README.md)。
- 文件只寫已實作、可驗證的行為；尚未合併的 PR 不寫成已完成能力，
  正式環境開放範圍依畫面、帳號與校園而定，要分開說明。
- 歷史紀錄（發布、驗證、稽核）保留日期與版本，不回頭改寫成現在的狀態。
- 對外產品名稱統一使用 **nuni**；舊名 Campus One 只保留在歷史文件與既有路徑。

## 回報問題

- Bug 與功能建議用 repo 的 Issue 範本開立，附上重現步驟、預期與實際結果、
  使用的裝置與帳號角色（學生／老師／店家／平台管理）。
- 涉及正式站的事故（部署版本不符、登入異常、資料矛盾）先開 issue 留下證據與時間，
  不要直接重發或盲目回滾。

## 團隊

靜宜大學資訊管理學系：楊世堅、周攸晨、顧晉瑋、吳容陞。
儲存庫維護：[顧晉瑋／Miiduoa](https://github.com/Miiduoa)。
