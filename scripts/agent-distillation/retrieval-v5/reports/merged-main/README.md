# 併入 `main` 之後的核對紀錄（2026-12-07）

這個目錄記錄一次核對，不是驗收，也不取代 `reports/heldout.json`。背景、數字與結論見上層 [README](../../README.md) 的「驗收之後」一節。

| 名稱 | 提交 |
| --- | --- |
| 驗收提交（模型與 `reports/` 的報告） | `c7b94826a1d22cb1caf259a341c596ae9ef98ac0` |
| 併入的 `main`（沒有本輪模型） | `bb7c4fdff9a0828d0e9fd2b4ab7691d1e4921765` |
| 受測程式 | 兩者合併後的工作目錄；108 個來源檔的指紋記在各報告裡 |

- 只讀訓練與校準資料（`data/` 的四個檔案），沒有讀取盲測集。各報告的 `data` 欄位列出讀過的檔案與指紋。
- 模型檔與 `toolRouter.ts` 和驗收提交相同（`drift.json` 的 `modelUnchanged`、`parity.json` 的 `runtimeSha256`）；沒有重新訓練，也沒有改門檻。
- 判斷標準是本輪選門檻時定下的校準限制（`../training.json` 的 `search.limits`）：兩份校準檔各自「不需查資料卻被加工具」不超過 3%、退步不超過 0.6%、新增來源至少 88% 有教師支持。

## 檔案

| 檔案 | 內容 | 讀法 |
| --- | --- | --- |
| `drift.json` | 驗收提交與合併後的 `selectTools()` 逐列比較，17,859 筆，`selectTools()` 層級 | `total` 與各檔的 `ruleLayerChanged`、`gained`、`lost`、`withAdditionsNow` |
| `compare-main-validation.json`、`compare-main-shift.json` | 合併後的系統對 `main`，執行器層級 | `gates` 用的是驗收計畫的門檻，在這裡只供參考；要看的是數值是否在校準限制之內 |
| `compare-accepted-validation.json`、`compare-accepted-shift.json` | 合併後的系統對驗收提交（同一個模型、不同的規則層），執行器層級 | 不是門檻判定。基準本身已含本輪模型，G1（提升至少 15 個百分點）必然不成立；G4 的 `byInvariant` 列出規則層清單不同的訊息，以及依驗收提交的判斷式屬於個人時段、合併後由模型補了工具的訊息。兩者都來自 `main` 的改動 |
| `invariants-main.json` | 驗收計畫的不變量，以 `main` 為基準，17,859 筆 | `violations` 為 0 |
| `parity.json` | TypeScript 的 `selectTools()` 與 Python 參考實作在合併後規則層上的對照，17,859 筆 | `pass` |
| `shadow-fit.json` | 以合併後的規則層快照把選模流程重跑一次的摘要。重跑出來的模型只放在暫存檔，沒有提交，也不出貨 | `decisionRule` 是結果出來之前寫下的判讀規則 |
| `map-skip-study.json` | 校園地圖略過條件在合併後程式上的影響（上層 README「驗收前的獨立審查」引用的數字） | `total` |

## 指令

在上層目錄（`scripts/agent-distillation/retrieval-v5`）執行，`PY`、`MODEL` 與 `ALL` 同上層 README 的「重現」。要得到相同的報告，需要在加入本目錄的那個提交上執行；`node evaluate.mjs fresh` 可以確認工作目錄是否仍是受測時的程式。

```bash
MAIN=bb7c4fdff9a0828d0e9fd2b4ab7691d1e4921765
ACCEPTED=c7b94826a1d22cb1caf259a341c596ae9ef98ac0
OUT=reports/merged-main
```

```bash
node evaluate.mjs drift --accepted $ACCEPTED $ALL --output $OUT/drift.json
```

```bash
for name in validation shift; do
  node evaluate.mjs compare --baseline $MAIN --data data/$name.jsonl --output $OUT/compare-main-$name.json \
    --near data/train.jsonl --near data/train-personas.jsonl
  node evaluate.mjs compare --baseline $ACCEPTED --data data/$name.jsonl --output $OUT/compare-accepted-$name.json \
    --near data/train.jsonl --near data/train-personas.jsonl
done
```

```bash
node evaluate.mjs invariants --baseline $MAIN $ALL --output $OUT/invariants-main.json
```

```bash
node evaluate.mjs rules $ALL --output /tmp/nuni-rules-merged.json
```

```bash
$PY train.py scores --model $MODEL $ALL --rule-layer /tmp/nuni-rules-merged.json --output /tmp/nuni-scores-merged.jsonl
```

```bash
node evaluate.mjs parity $ALL --python-scores /tmp/nuni-scores-merged.jsonl --output $OUT/parity.json
```

```bash
node map-skip-study.mjs --output $OUT/map-skip-study.json
```

選模流程重跑（四核心約 13 分鐘；輸出都在暫存檔）：

```bash
node evaluate.mjs rules --data data/validation.jsonl --data data/shift.jsonl --output /tmp/nuni-rule-layer-merged.json
```

```bash
$PY train.py fit --train data/train.jsonl --train data/train-personas.jsonl \
  --validation data/validation.jsonl --validation data/shift.jsonl \
  --rule-layer /tmp/nuni-rule-layer-merged.json --plan acceptance-plan.json \
  --output /tmp/nuni-shadow-model.json --report /tmp/nuni-shadow-training.json --weight train-personas=4 --jobs 4
```

`shadow-fit.json` 是把這兩個暫存檔與已驗收的模型檔、`../training.json` 逐欄比較後寫下的摘要：`selected` 與 `thresholds` 相同，模型檔除了 `modelId` 與 `training.data.ruleLayer` 之外每個欄位都相同。重跑出來的模型 ID 與指紋會隨快照檔的路徑改變，要比的是欄位內容。
