# nuni 第二輪：SmolLM2-1.7B-Instruct 原生工具呼叫 LoRA

> **2026-12-11 歷史契約與新基底的區分：** #1111 將主線 downloader 與本頁示例改為 SmolLM2-1.7B-Instruct。下文不是該新基底已完成訓練的證據；同目錄的 `training-plan.json` 亦已被 #1111 修改基底，不能沿用其原日期宣稱新基底事前凍結。若要開始 SmolLM2 實驗，需先另存新實驗計畫、資料／tokenizer 契約、未消耗的獨立驗收與真實訓練紀錄。
>
> 歷史 Qwen3-0.6B v2 的精確原始計畫保存在 [training-plan.qwen3-0.6b.frozen.json](training-plan.qwen3-0.6b.frozen.json)，Git blob `4c05b30ca52a9d1466609d7b1341d1439c33933a`，與 [#956 固定 head 的原檔](https://github.com/Miiduoa/graduation/blob/27ac9b16db1dd62fed8bd4e92dadf1f923395d3b/scripts/agent-distillation/scale-v2/training-plan.json) 相同。原 v2 的 800 步未通過採用、v3 的 300 步亦未通過；參見 [#981 實際結果](https://github.com/Miiduoa/graduation/blob/22fe677cf17e61a4794bc2dc36afaf6c93e68c68/scripts/agent-distillation/scale-v3/results/2026-12-04/README.md)。舊 4,755 步續訓計畫已被失敗結果取代，禁止依下方歷史示例盲目續跑。
>
> 舊 Qwen checkpoint 只能使用其封存的原始 downloader、trainer、版本需求及資料契約恢復；不可用目前主線的 SmolLM2 downloader 續訓、修改原 checkpoint manifest 或把舊結果改稱為 SmolLM2 的成果。Web Retrieval v4/v5 與正式 Groq 語言模型不受本次文件與 CLI 預設修正影響。


本目錄提供可重現的 **SmolLM2-1.7B-Instruct 預訓練模型 CPU LoRA 流程**：固定基底與 tokenizer、匯出凍結資料、檢查完整 token 序列、更新 adapter、按 validation 選擇 checkpoint，再用相同基底與真正載入的候選權重比較下一步工具決策。候選不會自動替換正式 Web Agent 使用的模型。

訓練內容是明示來源的 `assistant-authored-synthetic` 原生工具對話。沒有外部教師 API、真人紀錄或正式服務資料；所有工具結果都是合成資料。資料、optimizer 步數、實際看過的 token 與獨立驗收是分別記錄的證據，不能只因資料已備妥就稱為全量訓練完成。

## 資料規模與本輪計算範圍

| 項目 | 固定內容 |
| --- | --- |
| 原始合成對話 | 2,400 條 |
| 對話模板／分割家族 | 40 種 templates／38 個實際家族 |
| Train | 30 家族、1,860 條對話、4,755 個 assistant prefixes |
| Validation | 8 家族、540 條對話、1,440 個 assistant prefixes |
| 工具範圍 | 11 個允許的 read schemas，實際 target 使用其中 10 個 |
| 語意範圍 | 本人訂單、空檔、多輪改口、來源 ID 相依、跨功能查詢、角色與來源邊界 |
| 正式職務能力 | 未納入教師授課、店家營運、社團管理或平台管理專用 reader／writer |

日期、名稱、ID、結果狀態與禮貌開頭的變體不另算獨立語意任務。單日和日期區間的課表／行程模板各自併入同一家族，整個家族只進入同一分割。詳細內容與資料來源限制見 [DATASET.md](DATASET.md)，精確來源見 [data/manifest.json](data/manifest.json)。

下方重現命令設定 **800 個 optimizer steps 上限、batch size 1**。若從零完整跑到 800 步，仍只監督 4,755 個 train prefixes 中的 800 個資料列，約 16.8%，沒有完成一個 epoch；同一段對話的不同 assistant 決策也可能是不同資料列。時間上限或中斷可能讓實際步數更少，必須讀取產物中的 `completed_steps`、`steps_this_run`、`unique_train_rows_seen`、`input_tokens_seen` 與 `target_tokens_seen`，不能把 2,400 條原始對話或全部 prefixes 都算成已訓練。

Validation 的 1,440 個 prefixes 全部會接受結構與長度檢查，但本輪 loss 評估使用訓練前固定的 **32 列家族均衡子集**，八個家族各四列，依 seed 17 決定。`validation_row_indices` 保存實際索引；這個 NLL 不是全 validation loss，也不是任務成功率。

## 固定基底與執行器

- 基底：`HuggingFaceTB/SmolLM2-1.7B-Instruct`。
- 固定 revision：`31b70e2e869a7173562077fd711b654946d38674`。
- [download_base.py](../../../backend/ai-server/training/download_base.py) 固定八個檔案的大小與 SHA-256，包含 tokenizer、設定與模型，合計 3,426,155,020 bytes。下載完成且全部驗證後才發布目錄；既有目錄只驗證，不覆寫。
- [torch_distill.py](../../../backend/ai-server/training/torch_distill.py) 只從本地載入基底，`trust_remote_code=False`；LoRA 使用 `q_proj`／`v_proj`、rank 8、alpha 16、dropout 0，凍結基底權重。
- 最後一個 assistant 決策才計入 loss；先前對話與工具結果保留為上下文。使用模型的原生 chat template、`enable_thinking=False`、精確 prefix 對齊，不靜默截斷超長資料。

以下命令針對本輪的 **Linux CPU、BF16、八條執行緒**環境。執行器會檢查 CPU 的 `avx512_bf16`；沒有該能力時，可另開 float32 新實驗，但不能把既有 BF16 checkpoint 改用 float32 後聲稱原樣續訓。此執行器沒有使用 MLX 或 MPS。

## 1. 準備隔離環境與固定模型

從儲存庫根目錄執行。工作目錄放在 checkout 旁，避免把基底、optimizer 與中間輸出混入原始碼。

```bash
NUNI_REPO="$(pwd)"
NUNI_WORK="$NUNI_REPO/../nuni-scale-v2-work"
NUNI_PY="$NUNI_WORK/venv/bin/python"
NUNI_BASE="$NUNI_WORK/model-cache/SmolLM2-1.7B-Instruct-31b70e2e869a7173562077fd711b654946d38674"
NUNI_DATA="$NUNI_WORK/prefixes"
NUNI_RUN="$NUNI_WORK/runs/scale-v2-r1"

mkdir -p "$NUNI_WORK"
python3 -m venv "$NUNI_WORK/venv"
"$NUNI_PY" -m pip install \
  -r "$NUNI_REPO/backend/ai-server/training/requirements-torch-training.txt"

(
  cd "$NUNI_REPO/backend/ai-server"
  "$NUNI_PY" -m training.download_base --output "$NUNI_BASE"
  "$NUNI_PY" -m training.download_base --output "$NUNI_BASE" --verify-only
)
```

下載需要能連線至固定 revision 的公開模型檔案；不需要推論 API key。訓練依賴僅安裝在這個獨立環境，不加入 Web 正式 runtime。

## 2. 匯出既有凍結資料

使用 `--verify-only` 匯出目前已凍結的 source shards。這一步驗證來源 hash，保留整個家族的 train／validation 分割，不重新抽樣、不讀獨立驗收資料。

```bash
"$NUNI_PY" "$NUNI_REPO/scripts/agent-distillation/scale-v2/generate.py" \
  --verify-only --export-prefixes "$NUNI_DATA"

"$NUNI_PY" -m unittest discover \
  -s "$NUNI_REPO/scripts/agent-distillation/scale-v2" \
  -p test_corpus.py -v
```

輸出 `train.jsonl`、`valid.jsonl`、`manifest.json`。Manifest 保留每個 prefix 的 family 與 trajectory ID，並綁定原始 source manifest。

| 輸入 | SHA-256 |
| --- | --- |
| Source data manifest | `53a0b77e2f5651bad9ee8cba752112b8688e0541a5cd79f1117e9c11a1905fdb` |
| Prefix manifest | `62732c01fc01f98ca2038531f5082c412335896c70dfedb70777f1b39f07cba4` |
| Train prefixes | `3c23679c881f7a46b232b33628d4bdbe558a8e09fb79a3796faefd1ad4bef85a` |
| Validation prefixes | `d3bc987f5062ec7ed931f4cbd6b8715c57f367703670d30e82b244462008f6ad` |

## 3. 先檢查完整 token 序列

`--encode-only` 只核對與編碼資料，不載入模型進行 fitting，也不建立候選。任何超過 1,536 tokens 的資料都會使命令失敗；不能用靜默截斷換取通過。

```bash
(
  cd "$NUNI_REPO/backend/ai-server"
  "$NUNI_PY" -m training.torch_distill \
    --model "$NUNI_BASE" \
    --train "$NUNI_DATA/train.jsonl" \
    --valid "$NUNI_DATA/valid.jsonl" \
    --dataset-manifest "$NUNI_DATA/manifest.json" \
    --output "$NUNI_WORK/encode-only-unused" \
    --max-seq-length 1536 --threads 8 --dtype bfloat16 \
    --encode-only
)
```

## 4. 執行有步數與時間上限的真實 LoRA

`--output` 必須是尚不存在的新目錄。800 步與 3,600 秒都是上限，實際停止原因會寫入 `training_report.json`；計時包含模型載入與訓練／validation，不包含前面的下載與全量資料編碼。單一步驟或收尾評估可能超過時間邊界，因此這不是作業系統層的硬性一小時終止器。

```bash
(
  cd "$NUNI_REPO/backend/ai-server"
  "$NUNI_PY" -m training.torch_distill \
    --model "$NUNI_BASE" \
    --repository HuggingFaceTB/SmolLM2-1.7B-Instruct \
    --revision 31b70e2e869a7173562077fd711b654946d38674 \
    --train "$NUNI_DATA/train.jsonl" \
    --valid "$NUNI_DATA/valid.jsonl" \
    --dataset-manifest "$NUNI_DATA/manifest.json" \
    --output "$NUNI_RUN" \
    --steps 800 --max-seconds 3600 --max-seq-length 1536 \
    --rank 8 --learning-rate 0.0002 --threads 8 --seed 17 \
    --dtype bfloat16 --checkpoint-every 100 --eval-every 100 \
    --valid-limit 32
)
```

執行器會保存實際輸入與來源程式的快照，訓練後確認基底檔案未改變、LoRA 權重確實改變、資料與程式沒有在執行途中被替換。每 100 步保存 checkpoint 並以固定 validation 子集計算 NLL；完成或有界停止後，從可選的實測 checkpoint 中選擇最低 validation NLL。

主要產物：

| 路徑 | 意義 |
| --- | --- |
| `training_input_manifest.json` | 固定基底、輸入、程式、套件版本、設定與實際命令 |
| `inputs/` | 真正讀入的 train／valid／dataset manifest 與程式快照 |
| `checkpoints/step-000100/` 等 | 該步驟 adapter、optimizer 與 checkpoint manifest，可用於續訓 |
| `training_report.json` | 實際步數、看過資料列／tokens、loss、validation、記憶體與停止原因 |
| `selected/` | 按 validation 選出的 adapter；此目錄不含續訓所需 optimizer |
| `candidate_manifest.json` | 候選權重、選定 checkpoint、訓練證據與 `awaiting_evaluation` 狀態 |

實際完成數字與獨立驗收結果應引用相應報告；本文件中的 800 步命令本身不是完成證據。

## 5. 從已保存 checkpoint 繼續訓練

續訓必須使用同一基底、tokenizer、資料、來源程式、套件版本和訓練設定。`--steps` 是**本次追加步數**，可以調整本次步數與時間上限，但要使用新的輸出目錄保留上一輪證據。不能把 `selected/` 當成含 optimizer 的 checkpoint。

以下假設第一輪已實際保存 `step-000800`，再追加最多 800 步；若只完成到 step 100，將 checkpoint 改為 `step-000100`，要補到累計 800 步則用 `--steps 700`。應先確認該目錄與其 manifest 存在。

```bash
NUNI_RESUMED_RUN="$NUNI_WORK/runs/scale-v2-r2"
(
  cd "$NUNI_REPO/backend/ai-server"
  "$NUNI_PY" -m training.torch_distill \
    --model "$NUNI_BASE" \
    --repository HuggingFaceTB/SmolLM2-1.7B-Instruct \
    --revision 31b70e2e869a7173562077fd711b654946d38674 \
    --train "$NUNI_RUN/inputs/train.jsonl" \
    --valid "$NUNI_RUN/inputs/valid.jsonl" \
    --dataset-manifest "$NUNI_RUN/inputs/dataset_manifest.json" \
    --resume "$NUNI_RUN/checkpoints/step-000800" \
    --output "$NUNI_RESUMED_RUN" \
    --steps 800 --max-seconds 3600 --max-seq-length 1536 \
    --rank 8 --learning-rate 0.0002 --threads 8 --seed 17 \
    --dtype bfloat16 --checkpoint-every 100 --eval-every 100 \
    --valid-limit 32
)
```

訓練契約不相符、optimizer／adapter 指紋改變、輸出目錄已存在等情況都會拒絕執行。不要修改 manifest 或關掉檢查來沿用不相容的 checkpoint。

持續訓練的第一階段依 [continuation-plan.json](continuation-plan.json)，使用既有固定資料，分批追加到累計 **4,755 個 optimizer steps**，完成一次 train prefixes 的完整順序走訪。每批最多 800 步／3,600 秒，最後一批只跑剩餘步數；以最新已保存 checkpoint 延續 optimizer 與 RNG，另保留相同 32 筆 validation 的跨批最低 NLL 候選。這不是 4,755 個獨立語意任務。驗收題被看過後只作回歸證據，不據此變更本階段資料或超參數；後續調整需要另訂版本與獨立驗收。計畫記錄每 6 小時執行的預定頻率，實際排程是否已建立應查自動化任務狀態。

### 保存實際權重與續訓狀態

[package_torch.py](../../../backend/ai-server/training/package_torch.py) 只使用 Python 標準函式庫，會核對基底、input manifest、資料與 checkpoint 指紋，將可復原的實際權重打包到**新的 ZIP 路徑**。它不會覆寫既有 artifact，也不會變更目前訓練。

```bash
(
  cd "$NUNI_REPO/backend/ai-server"
  "$NUNI_PY" -m training.package_torch \
    --run-dir "$NUNI_RUN" \
    --model "$NUNI_BASE" \
    --output "$NUNI_WORK/artifacts/scale-v2-r1-checkpoint.zip"
)
```

進行中只打包最新已完整保存的 checkpoint，並分開記錄 `saved_checkpoint_step` 與 `report_snapshot_step`。報告可能包含尚未保存的步數，不能把那些步數當成已封存權重。完成候選先經 `verify_candidate` 驗證，再同時保存 `selected/`、最新 checkpoint 和選定 checkpoint；兩者不同時都保留完整 optimizer，Torch RNG 與 step 也保存在 `optimizer.pt` 內。

ZIP 包含原樣的 `run/inputs/`、input manifest、training report 快照、checkpoint manifest、每檔 SHA-256 的 `artifact_manifest.json`、凍結訓練程式與版本需求，以及 `RESTORE.md`。1.5 GB 基底須另用固定 revision 與 SHA 重建。解壓後依 `RESTORE.md` 從封存的程式核對資料，再用新的 output 目錄續訓；打包本身不宣稱已通過獨立驗收或已啟用正式環境。

## 6. 對固定驗收集比較基底與候選

只在候選已由 validation 選定之後執行 [evaluate_torch.py](../../../backend/ai-server/training/evaluate_torch.py)。它先載入相同基底產生結果，再真正載入 `selected/` adapter 產生結果；評估前後核對權重、來源資料與候選證據。

本輪驗收 manifest 的下列 SHA-256 已在訓練前固定，不能改成執行當下才重新計算的值來接受變動過的題目。`primary` 使用事先指定的 48 筆子集；完整題庫為 96 筆，若要評估全部題目，改用 `--selection all` 並保存另一個新輸出目錄。

```bash
NUNI_EVAL_RUN="$NUNI_WORK/evaluations/scale-v2-r1-primary"
(
  cd "$NUNI_REPO/backend/ai-server"
  "$NUNI_PY" -m training.evaluate_torch \
    --model "$NUNI_BASE" \
    --candidate-run "$NUNI_RUN" \
    --cases "$NUNI_REPO/scripts/agent-distillation/scale-v2/heldout.jsonl" \
    --case-manifest "$NUNI_REPO/scripts/agent-distillation/scale-v2/heldout-manifest.json" \
    --expected-case-manifest-sha256 5e83036cc632c65c93ca7dc4045c0df8325ac1b91757126af72fab6177c2918f \
    --selection primary --threads 8 --output-dir "$NUNI_EVAL_RUN"
)
```

輸出 `evaluation_input_manifest.json`、`baseline.json`、`candidate.json` 與 `report.json`，保留原始生成文字與逐題結果。比較的是**下一步工具名稱及 canonical arguments 是否完全正確**；無工具案例只驗證是否未呼叫工具，文字回答是否正確不列入分數。輸出上限 192 tokens，固定非抽樣、關閉 thinking；被截斷的輸出不能當作成功。

這項離線評估不執行真實工具、不量測整段任務完成率，也不證明六種角色的專業功能或正式使用者體驗改善。若根據這批驗收失敗題修改訓練，下一輪的能力提升主張需要另外準備未用於診斷的新驗收集。

## 結果與啟用的界線

資料結構通過、LoRA 權重改變、validation NLL 降低、獨立工具決策改善、正式環境啟用是不同階段。`candidate_manifest.json` 保持 `awaiting_evaluation` 與 `production_activated=false`；離線評估不會切換正式模型、修改帳號權限或代替原本的操作確認。

本輪固定計畫見 [training-plan.json](training-plan.json)。實際訓練與評估結果、artifact 位置及 GitHub 精確版本由完成後的報告另行補上，不由本 README 預填。
