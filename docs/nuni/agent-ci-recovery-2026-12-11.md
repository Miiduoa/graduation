# Agent 執行分支的 CI 接線修復

本輪接續 PR #1137 的 `befec6321228d721505c672415dc529f747c0819`，
基底為 main `41ad333fd255d78350bcb2784ac6a5eed5e96707`。

## 問題與修正

GitHub `policy-tests` 的 [工作紀錄](https://github.com/Miiduoa/graduation/actions/runs/48687600894/job/149654345055)
顯示 reviewed workflow inventory 檢查失敗。先在本機重現
`.github/workflows/ci.yml` 的內容指紋漂移，修正後又查出
`.github/workflows/mobile-agent-regression.yml` 的同類問題。

- 將這兩份 workflow 還原為目前 main 已核對的內容；policy、pins、必要檢查與審查條件不變。
- 既有 `assistantExecution.test.cjs` 入口載入 delegation intent 與首次原文提交測試。
  CI 原本的 shared contract 指令因此仍會執行新增案例。
- Native 的七份 delegation／reminder 測試保留原檔，仍由必要的完整 Mobile Tests 工作自動探索。
  不再額外修改已有固定指紋的專用 workflow。

## 本機證據

環境 Node `24.22.3`；正式 CI 要求 Node `22.23.5`，不能把本機結果當成遠端 CI 通過。

| 命令／核對 | 結果 |
| --- | --- |
| 修正前 `node --test scripts/merge-gate/policy-integrity.test.mjs` | 1 通過、1 失敗，重現 CI workflow drift |
| 修正後 `node --test packages/shared/tests/assistantExecution.test.cjs scripts/merge-gate/*.test.mjs` | 93 通過、0 失敗、0 略過；含 30 項執行契約與 63 項 policy 測試 |
| `python3 scripts/merge-gate/maestro-reports.test.py` | 1 通過 |
| `jest --listTests --json --runInBand` | 探索 652 個 Mobile 測試檔；核對下列七檔均包含在完整 CI 範圍內 |
| `git diff --check` | 通過 |

探索核對的七份測試為：`nativeAssistantV2.test.ts`、`nativeAssistantDelegation.test.ts`、
`features/campusAssistantNativeIntegration.test.tsx`、`personalEventReminders.test.ts`、
`personalEventReminderConsistency.test.tsx`、`personalEventReminderRecovery.test.tsx`、
`personalEventReminderCancellation.test.tsx`。探索只證明測試會被選取，不代表本輪重跑全部 Mobile 測試。

## 首次作業繳交的發布界線

重新核對現有 route、atomic helper、migration 287 與 adapter 後，沒有再建立重複候選。
完整 API 建置仍需要 source tree `6d4a898131e24530c7dac9eb70fb36243e825b14`，
再由既有 security preparation 產生 `ce60150ace32def36e1565952e4b63313fb05794`。
本輪目前可讀的 GitHub repository 與本機 checkout 未取得這份完整來源。

因此本輪只修復可重現的 CI 接線問題，沒有啟用正式首次繳交、執行正式 migration 或宣稱已部署。
發布仍須完整來源、目前 head 的 CI／CodeQL／指定審查，以及正式執行與讀回證據。
