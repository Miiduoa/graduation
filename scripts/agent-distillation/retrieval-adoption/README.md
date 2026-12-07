# 已訓練工具檢索模型的套用回歸

此資料夾驗證已通過歷史驗收的 retrieval-v4 權重接到目前 Web `selectTools` 後，是否保留主線工具並改善工具宣告覆蓋。沒有重新訓練或調整權重、門檻，也沒有呼叫語言模型或真實校園服務。

## 固定來源

- [原始 PR #986](https://github.com/Miiduoa/graduation/pull/986) 的完整來源 commit：`367f7e3c35ac8b780d58e437cc3b889d2b91443d`。
- [比較主線](https://github.com/Miiduoa/graduation/tree/6513ad2bd93cf69f2614e2ab8c5d415e895c226b)：`6513ad2bd93cf69f2614e2ab8c5d415e895c226b`。
- [原始 128 題](https://github.com/Miiduoa/graduation/blob/367f7e3c35ac8b780d58e437cc3b889d2b91443d/scripts/agent-distillation/retrieval-v4/heldout-independent.jsonl)：100 正例、28 負例、98 個情境家族，SHA-256 `41a2ed3608d35bcbce6a92f4ecce97b20d0afb3549402befe24e72c812e2079c`。
- [歷史驗收報告](https://github.com/Miiduoa/graduation/blob/367f7e3c35ac8b780d58e437cc3b889d2b91443d/scripts/agent-distillation/retrieval-v4/reports/independent-acceptance.json)：原始固定來源下的正例完整覆蓋為 50 → 69／100。
- 套用模型 SHA-256：`3f72f6e77ff5cacfe4a5b87f87d487224b07ab5315bd9ff3661703c13b59de07`。

程式使用 `git show <完整 SHA>:<path>` 取得原始資料、計畫、freeze、報告及模型，逐一驗證固定 SHA-256，不覆寫舊實驗資料，也不搬入全部舊訓練檔。`runtime.mjs` 是原始 v4 loader 的逐位元組副本；它以 Node 原生 TypeScript transform 載入完整真實相依來源，沒有 mock 或函式改寫。

## 重跑

使用專案要求的 Node 22.23.5，從儲存庫根目錄執行：

```sh
node scripts/agent-distillation/retrieval-adoption/run.mjs \
  --output scripts/agent-distillation/retrieval-adoption/reports/main-6513ad2b.json
```

需要保有原始 commit Git objects；淺層 checkout 可先取得：

```sh
git fetch origin refs/pull/986/head
git fetch origin 6513ad2bd93cf69f2614e2ab8c5d415e895c226b
```

預設比較固定 main 與目前工作樹。要在提交後重現同一候選，可加 `--candidate-ref <完整候選 commit SHA>`。每次輸出必須指定尚不存在的 `retrieval-adoption/reports/*.json` 路徑；再次執行改用新檔名，既有報告不會被覆寫。執行期間不要改動來源；程式會驗證載入後來源雜湊沒有改變。

每份報告保留原始來源連結與雜湊、baseline／candidate 的全部實際載入檔案 inventory、執行器版本、每題舊主線／目前主線／套用後的工具順序、覆蓋與多加工具結果。套用後必須載入原模型的精確位元組，原有基礎模型不能被替換。

驗證目前報告可以逐題重現，並確認重跑不能覆寫既有證據：

```sh
node --test scripts/agent-distillation/retrieval-adoption/run.test.mjs
```

## 本次結果

`reports/main-6513ad2b.json` 比較目前 main 與套用後工作樹：100 個正例完整覆蓋 **51 → 70**，19 題改善、0 題退步；28 個負例皆未多加工具。未新增非讀取工具、未移除主線工具、沒有超過八工具預算；有 1 次無關讀取工具新增，保留逐題紀錄。原始歷史報告的相同指標為 50 → 69，兩者對應不同主線來源。

## 結果解讀

**這 128 題已在先前實驗看過，現在只作整合回歸，不能稱為新的獨立驗收。** 原始 50 → 69 僅適用原始固定來源；目前主線的結果須看本資料夾新報告，不能沿用舊數字。

正例覆蓋沿用原報告定義：每個標記領域至少有其一個可用 reader，多領域問題需全部覆蓋。負例空標籤表示不得新增這八個領域的工具，並不表示主線原先提供的每項工具都禁止。回歸檢查要求有覆蓋改善、零既有覆蓋退步、零負例擴張、零新增非讀取工具、零移除主線工具，以及原定無關工具新增上限與八工具預算。所有失敗題仍寫入報告，失敗時 CLI 回傳非零退出碼。

這些數據只測試提供給模型的工具宣告是否涵蓋問題；不代表工具參數正確、回答正確、權限驗收、工具真的執行、端到端任務成功或正式環境已啟用。正式生效仍需另外核對 PR／main 的版本、部署版本與實際 Agent 路徑。
