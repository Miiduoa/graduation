# 校園唯讀工具的教師蒸餾

這個實驗訓練 Qwen3-0.6B 的 LoRA，讓學生依使用者問題與已讀取的結果決定下一步。示範涵蓋 11 個唯讀工具，以及資訊不足、取消和根據現有結果回答的情境。資料全部來自合成對話。

本輪修正了餐點訂單的來源語意。Web 訂單清單的 `title` 來自 `locationName`，店名相同時可能有多張訂單。品項與份數來自已讀取明細的 `lines`。訓練與校準包含同店訂單、跨校同號訂單、只查店家菜單和讀到明細後再回答的例子。

## 模型與資料

| 用途 | 固定輸入 |
| --- | --- |
| 教師 | Qwen/Qwen3-1.7B，revision `70d244cc86ccca08cf5af4e1e306ecf908b1ad5e` |
| 學生 | Qwen/Qwen3-0.6B，revision `c1899de289a04d12100db370d81485cdf75e47ca` |
| 訓練 | 240 筆，20 個情境家族 |
| 校準選模 | 64 筆，8 個獨立情境家族 |
| 同題驗收 | 48 題工具及全部參數，16 題應直接回答的情境 |

教師在 240 筆已對齊的助理答案上產生下一個 token 的機率。每個位置保留前 64 個 token，並合計剩餘合法 token 的機率。學生使用相同的分組計算 KL divergence。目標函數是 0.5 × 示範答案交叉熵 + 0.5 × T² × KL，T 為 2。每步只監督最後一則助理訊息，包含訊息結束符號。兩個模型的 tokenizer 與聊天模板都須通過核對。

學生從固定基底開始。第 120 步保存 optimizer 及 RNG 供後半段接續，第 240 步完成一個 epoch。兩個候選以全部校準 token 的示範答案 NLL 選模，同分選較早的候選。第 60、180 步也會保存訓練狀態。既有 v5 的 60 步和其他分支的 MLX 實驗各自計數。

## 重現

在支援 BF16 的 Linux CPU 使用四條執行緒。從儲存庫根目錄執行以下指令，`work` 指向有足夠空間的新目錄。

```bash
exp="$PWD/scripts/agent-distillation/native-v5/continuation"
server="$PWD/backend/ai-server"
work="$PWD/tmp/campus-kd"
mkdir -p "$work"
python3 -m venv "$work/venv"
py="$work/venv/bin/python"
"$py" -m pip install -r "$server/training/requirements-torch-training.txt"
(cd "$server" && "$py" -m training.download_base --output "$work/student")
"$py" "$exp/teacher_base.py" --output "$work/teacher"
"$py" "$exp/teacher_cache.py" --student "$work/student" --teacher "$work/teacher" --output "$work/cache"
"$py" "$exp/fit.py" --model "$work/student" --teacher-cache "$work/cache" \
  --output "$work/fit" --acceptance-freeze "$exp/acceptance-data/freeze-receipt.json"
(cd "$server" && "$py" -m training.package_torch --run-dir "$work/fit/train-240" \
  --model "$work/student" --output "$work/checkpoint.zip")
```

教師快取可用原指令續跑，會核對每個已寫入的訓練列。學生完整重跑時使用新的 `--output`。模型封存包含選出的 LoRA、最後的 optimizer、RNG、教師訓練機率和還原說明。基底模型可依固定版本另行下載。

## 品質驗收

```bash
suite="$exp/acceptance-data"
plan_sha=$(sha256sum "$work/fit/trial-plan.json" | cut -d' ' -f1)
args=(--run "$work/fit" --plan-sha "$plan_sha" --cases "$suite/eval-cases.jsonl"
      --manifest "$suite/eval-manifest.json" --acceptance-plan "$suite/acceptance-plan.json"
      --output "$work/eval")
"$py" "$exp/evaluation/acceptance.py" generate --model "$work/student" "${args[@]}"
selection_sha=$(sha256sum "$work/eval/selection.json" | cut -d' ' -f1)
"$py" "$exp/evaluation/acceptance.py" blind --selection-sha "$selection_sha" "${args[@]}"
```

基底與選出模型各自產生 64 筆原始輸出。對於應直接回答的 16 題，評閱者只讀 `blind/packet.json`。若工具題帶有額外文字，評閱者也依 `blind/tool-text-packet.json` 判斷是否無據聲稱完成操作。評閱檔固定後，再以同樣參數執行 `score` 並傳入 `--review`、`--review-sha` 和 `--selection-sha`。

九項門檻涵蓋工具與全部參數的淨增、退步題數、直接回答的格式與內容，以及停止、權限、虛假完成、解析、未宣告工具和截斷情況。這組測量針對合成情境的下一步決策。正式服務的完整任務成功率仍需要實際應用流程的觀測。
