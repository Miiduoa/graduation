# 合併順序與協調

本文件安排開發候選進入 `main` 的順序，減少同時更新基底及重跑 CI 的負載。它不授予額外權限，也不取代使用者指示、GitHub rulesets 或[合併閘門](../security/nuni-merge-gate.md)。

## 協調方式

- **單一協調者：**由「nuni 程式碼現代化」任務維護目前隊首與下一筆候選。其他開發任務提供修正、測試及阻擋原因，不各自批次同步所有 PR 的 `main`。
- **只同步隊首：**準備整合的候選才更新至當時最新 `main`。其餘分支保留 head；前一筆合併後，再處理下一筆。遇到衝突或檢查失敗，由協調者記錄原因並明確調整順序。
- **CI 期間固定 head：**同一輪先整理必要修正與相關測試，再一次 push。檢查執行中不為排版、紀錄或例行追主線反覆推送；發現必須修復的問題時，完成修正後再開始新一輪驗證。
- **同輪完成審查準備：**已完成開發且具備審查所需證據的 Draft，在同輪轉為 ready for review；尚有具體開發或驗證缺口時保留 Draft 並寫清楚。Ready 不代表可以合併，也不改變此處排序。
- **以最新證據合併：**送出合併前重新讀取 main、候選 head、必要 checks、指定 App 核准及未解討論。必須符合當時生效的規則；本機測試、一般留言、舊 head 的結果或自行建立的狀態都不能代替真正的 App／CI 證據。

## 初始處理順序

以下是待整合的排序，不是已通過驗收的清單。每次只推進一筆；不要求每輪建立新 PR。

| 順序 | 候選 | 收尾重點 |
| --- | --- | --- |
| 1 | [#1147](https://github.com/Miiduoa/graduation/pull/1147) | 先減少閘門重驗負載，完成必要檢查與指定 App 核准。 |
| 2 | [#1148](https://github.com/Miiduoa/graduation/pull/1148) | 接續驗證 Web 測試分片及覆蓋率合併；輪到時才同步新 main。 |
| 3 | [#1116](https://github.com/Miiduoa/graduation/pull/1116) | 先整合 Web／App 課務工作區與測驗、成績、活動的來源及範圍契約。 |
| 4 | [#1123](https://github.com/Miiduoa/graduation/pull/1123) | 整合登入、共同課務入口與教材來源，保留前一筆已合入的行為。 |
| 5 | [#1129](https://github.com/Miiduoa/graduation/pull/1129) | 整合混合工作量、讀書排程、執行回執及恢復，逐項保留共同來源的邊界。 |
| 6 | [#1142](https://github.com/Miiduoa/graduation/pull/1142) | 最後收斂導覽與畫面，核對已合入的課務、排程及恢復流程。 |

[#1149](https://github.com/Miiduoa/graduation/pull/1149) 列為後續可進入審查的候選，不插入上述隊列。快照時其當前 head 的 25 個 checks 均為 success／skipped、無 review threads，但落後 main 兩個 commits 且沒有指定 App 核准。輪到時仍需重新核對。

## 大型分支保留原則

#1116、#1123、#1129、#1142 都保留為獨立候選，不能僅依標題、PR 說明或部分相同檔案宣稱互相取代。關閉來源 PR 前，必須另有 patch／行為與測試的完整保留證據。

快照時四支 head 的六組 ancestry 比對全部為 `diverged`，共同祖先均是下列 main；沒有任一支 head 包含另一支 head。完整變更清單及 Git tree 的 blob 比對也顯示只有部分內容相同：

| 比較 | 共同變更檔案 | 相同 blob | 不同 blob |
| --- | ---: | ---: | ---: |
| #1116／#1142 | 116 | 64 | 52 |
| #1123／#1129 | 65 | 5 | 60 |
| #1129／#1142 | 39 | 2 | 37 |

同檔案的 blob 不同不等於必然衝突；相同 blob 也不等於整支 PR 功能相同。整合時逐項保留行為，不用後一支的整份檔案直接覆蓋前一支成果。

## 版本證據快照

取樣時間：**2026-12-11 17:09–17:12（Asia/Taipei）**。這是歷史快照，不是永久狀態，也不能作為未來合併的核准。

- main：[`9e2d9c65afbdc3585c49f40a2eb097c937ae9ff9`](https://github.com/Miiduoa/graduation/commit/9e2d9c65afbdc3585c49f40a2eb097c937ae9ff9)。
- 查核當時 [main ruleset](https://github.com/Miiduoa/graduation/rules/26004626) 要求指定 App **5504170** 的「審查通過」及必要 CI；40 筆 open PR 的當前 head 都未取得該 App 的成功核准。
- #1147、#1148 當時均無未解 review threads，且相對上述 main 的 `behind_by=0`，但必要工作尚在排隊／執行，不能直接合併。

| PR | 查核 head |
| --- | --- |
| #1147 | `a32496b3a76363368f345f2ebdab92acc62074e9` |
| #1148 | `3b78e87a1e368ec22da434ac991fad487f49c720` |
| #1116 | `f5340058eceb09c2d5a14170c1b4d69833e15431` |
| #1123 | `44f909da07e640b03ee8a318ed614638fce09c4e` |
| #1129 | `78f20fc7864151cab865c7b16db905167d3368c9` |
| #1142 | `3c3a3abed4334721a1e65989d9e41a59dcf2a628` |
| #1149 | `228de7f4564f7e24599deb69b3e29a6b16a62391` |

可重查的 ancestry 證據：[1116 → 1142](https://api.github.com/repos/Miiduoa/graduation/compare/f5340058eceb09c2d5a14170c1b4d69833e15431...3c3a3abed4334721a1e65989d9e41a59dcf2a628?per_page=1)、[1123 → 1129](https://api.github.com/repos/Miiduoa/graduation/compare/44f909da07e640b03ee8a318ed614638fce09c4e...78f20fc7864151cab865c7b16db905167d3368c9?per_page=1)、[1129 → 1142](https://api.github.com/repos/Miiduoa/graduation/compare/78f20fc7864151cab865c7b16db905167d3368c9...3c3a3abed4334721a1e65989d9e41a59dcf2a628?per_page=1)。

協調者每次推進只需記錄已合併項目、下一個隊首與實際阻擋，更新必要的排序資訊；歷史快照保留原取樣時間，不冒充目前狀態。
