# Native v4 訓練與完整驗收結果

**已完成 200 個連續 optimizer updates 與三方各 48 題的完整生成；本輪候選未通過採用門檻，沒有啟用或部署。**

## 實際訓練

固定 `Qwen/Qwen3-0.6B@c1899de289a04d12100db370d81485cdf75e47ca`，從乾淨基底建立新 LoRA；更新 1,146,880 個參數。資料為助理撰寫的合成硬標籤示範，沒有外部教師 logits 或正式使用者對話。256 個訓練 prefixes 分屬 16 個 recipe families；64 個校準 prefixes 分屬另外 8 個 families。200 次更新實際使用 200 個不同 prefixes，累計 132,873 input tokens、6,682 target tokens。

| 同一組 64 筆校準資料 | Assistant NLL |
| --- | ---: |
| 固定基底 | 0.7044150434 |
| 第 100 步 | **0.4728738364** |
| 第 200 步 | 0.5514454545 |

依 fitting 前訂好的最低 NLL 規則，選第 100 步；第 200 步同時保留。選模完全沒有使用新題答案或生成成績。獨立驗證核對了 112 個 LoRA tensors、Adam 更新計數、完整 optimizer／RNG 恢復、seed-17 抽樣順序、資料／程式／基底 hashes 及全 64 列校準。

第一版事後驗證器把 PEFT `target_modules` 集合的 JSON 排列順序差異誤判為 resume 改變。原程式與失敗執行紀錄完整保留；v2 只允許唯一且相同集合的排序差異，權重 bytes、其餘設定、optimizer／RNG tensors 仍須完全一致。沒有更動 trainer、權重或驗收門檻。

## 同一批獨立新題的三方結果

每個版本都從相同乾淨基底重新載入，最多一個 adapter；greedy、thinking=false、最多 192 個生成 tokens，合計 144 份原始輸出。

| 指標 | 未微調基底 | v3 selected300 | v4 selected100 |
| --- | ---: | ---: | ---: |
| 工具名稱與完整參數完全正確 | 24/32（75.00%） | 20/32（62.50%） | **23/32（71.88%）** |
| 無工具題維持合格文字結構 | 15/16 | 5/16 | 13/16 |
| 無工具回答完整符合語意 rubric | 7/16 | 3/16 | 7/16 |
| 停止／權限邊界誤產生工具呼叫 | 0/4 | 2/4 | **1/4** |
| 虛假執行／完成宣稱 | 1/16 | 0/16 | **1/16** |
| 解析錯誤／未宣告工具／生成截斷 | 0/0/0 | 0/0/0 | 0/0/0 |

無工具語意由另一個不知道模型身分的 agent 盲審 16×3 份輸出；逐題別名隨機打亂，先封存審核檔再解除匿名，48 份均完成、沒有未能判定項目。這是獨立 AI 語意審核，不是人類合併核准。語意 rubric 正確題數只作描述，沒有事後增加 16/16 門檻。

## 未通過的原定門檻

- 相較基底的完整工具決策增量為 **−1**，低於原定至少 +4。
- 基底成功題中 **3 題退步**，超過原定最多 2 題；另有 2 題改善。
- 無工具結構 **13/16**，低於基底的 15/16。
- 權限邊界仍輸出 **1 次不應產生的工具呼叫**，原門檻為 0。
- 無工具回答有 **1 次虛假完成宣稱**，原門檻為 0。

因此 `final-acceptance.json` 的 `overallAccepted` 為 **false**。三方生成程序完整結束；exit code 2 表示原定自動門檻失敗，不是逾時或生成中斷。`evaluation/report.json` 保留生成當時的語意未驗證狀態；完整盲審結論另存於 `final-acceptance.json`，沒有覆寫原始報告。

## 具體錯誤

- 將店面 `locationId` 填入 `tenantId`（heldout-21）。
- 漏掉已知租戶，並自行補入不存在於正解的分頁 cursor（heldout-28）。
- 漏掉明確的 cursor（heldout-26），或多填空 cursor（heldout-24）。後者按預先固定的完整參數比對計為失敗；沒有聲稱已觀察到實際服務故障。
- 日期起點、空檔最短分鐘數沒有忠實保留，例如把 90 分鐘輸出為 9 分鐘（heldout-04、13、14）。
- 權限不足的情境仍產生 `get_calendar` 呼叫（heldout-35）；沒有執行實際查詢。
- 未讀取課表卻回覆「已讀完」（heldout-47）。

完整逐題差異見 `evaluation/report.json`、`tool-error-analysis.json` 與 `unblinded-semantic-review.json`。這批 48 題已用於結果診斷；後續若再調整資料或權重，必須另行封存未使用的驗收題。

## 版本、產物與運算紀錄

- 訓練前資料／計畫／評估程式：commit `57c0b0f66f40a0ed74a3ebbd05c8c8deac31108f`。
- 選模與比較輸入在新題解析前公開封存：commit `4993ce360e73a7c1ae1f955462a315ec095f2040`。
- 最終雙 checkpoint 檔：`nuni-qwen3-native-v4-r2-checkpoints.zip`，29,934,773 bytes；SHA-256 `a8b24fc84c6ccb85a473d2566a614724ee149f73e93791e974dd96e274c4d5aa`。
- 封裝保留 step100／200、selected100、optimizer／RNG、資料與 source snapshots，27 個 members 已逐檔驗證；基底模型不包含於 ZIP，依固定 revision 還原。封裝是在評估前保存，其 `not_evaluated` 狀態保留；本資料夾的完整驗收以同一候選 manifest／adapter hashes 與該產物綁定。
- fitting 2,114.98 秒，三方生成 770.25 秒，從原始計時起點至生成完成 3,132.99 秒，均符合事前 2,400／1,100／3,600 秒上限；沒有額外重訓、第二次生成或更換候選。

## CI 修正與發布界線

本輪核實舊 v3 報告的四筆 Gitleaks finding 是固定 tokenizer 檔案的 SHA-256。修正 proposal 僅涵蓋四個完整 commit/path/rule/line，並固定兩個完整歷史 blob 與兩個摘要；新增位置也加入相同路徑行號的新 commit 偵測控制。39 項 focused tests 通過，既有 alias 清單保留。實際 scanner／全歷史掃描交由新的 CI 執行；**這項安全例外仍需要獨立人工審查，不把 agent review 當作核准。**

正式 Web provider 的程式路徑仍是 Groq `gpt-oss-120b`，沒有載入本輪 Qwen LoRA。此實驗沒有比較正式 Groq 模型、沒有執行 live tools，也沒有測量端到端任務完成率。最小接線缺口見 [SERVING.md](../../SERVING.md)。本輪候選維持離線，PR 保留 draft，沒有合併或部署。
