# nuni 工具檢索學生模型與蒸餾驗證

## 2026-12-04 後續訓練

最新候選與完整證據在 [retrieval-v4](retrieval-v4/README.md)。這次使用
1,022 列訓練／314 列校準資料實際執行 CPU fitting，補強既有讀取工具旁的
缺漏領域，並保留原權重、原工具順序、八個工具上限與既有授權。

凍結程式及權重後，一次執行預先保留的 128 個新題：正向需求所需工具
完整可用由 **50／100 提升至 69／100**；負例新增 0／28，既有成功案例
退步 0，另有 1 題新增一個不相關讀取工具。七項預先固定門檻均通過。
這是合成題的 schema 檢索結果，仍有 31 個正例未完整涵蓋，沒有證明
LLM 回答、參數、實際資料讀取或端到端任務的成功率。

本次也保留 [retrieval-v2](retrieval-v2/README.md) 與
[retrieval-v3](retrieval-v3/README.md) 兩輪未通過的全部結果。各輪驗收題
不同，不能直接比較三個分數。沒有將失敗題刪除、改標籤或反覆測同一批題
直到通過；後續方向只根據失敗類型與開發資料診斷決定。

原 Qwen native tool-call v3 checkpoint 已找回並核對，但本次環境缺少
固定基底模型與原 PyTorch／Transformers／PEFT 執行套件，**本次新增
native LoRA 更新數為 0**。本目錄的小型檢索訓練不能冒充 Qwen 續訓或
正式 Groq 模型更新。原 native 續訓仍由既有 PR #981 的契約與恢復紀錄追蹤。

以下為首次合併版本的歷史紀錄；其中的訓練筆數、模型 ID 與測試數量不代表
本次重新執行。最新狀態以各輪凍結資料、逐題報告與精確 GitHub head 為準。

---

這一輪實際訓練的是 **CPU 上的小型工具檢索模型**，目標是讓 Web Agent 的口語查詢拿得到必要工具。它以本輪助理編寫的合成標籤作為 hard targets，學習字元特徵與工具領域的關係。這是監督式工具路由訓練；沒有宣稱重新訓練了正式環境的 GPT-OSS，也沒有呼叫另一個雲端教師模型取得其權重、logits 或內部推理。

## 為什麼先訓練這一層

最初診斷基底為 `e782e114f3514aeeaf887745764a360b2ff4bc8f`。當時真實 `selectTools()` 對「還欠老師什麼東西」「我快餓昏了，附近有什麼能買」只提供今日摘要與開頁工具。即使語言模型理解了需求，也無法呼叫未提供的查詢工具。提交期間同步主線的套件安全更新後，評估已改用 `2a90d8e989d4798887f9ca80b2098fd81b6c4886` 作為精確比較基底；兩版工具選擇程式相同，資料與模型權重維持固定。

學生模型只在原規則落入泛用回退或泛用菜單回退時補充讀取工具。已有明確路由的服務繼續使用既有規則。學生模型不產生參數、不改寫使用者語句、不執行工具、不新增寫入工具，也不更動原有角色、資源權限及操作確認。

## 實際訓練產物

| 項目 | 本輪結果 |
| --- | --- |
| 教師標籤來源 | `assistant-authored-synthetic`，沒有真人對話 |
| 訓練／校準／獨立測試 | 352／56／100 筆 |
| 模型 | 8 類 one-vs-rest、L2 logistic regression |
| 特徵 | NFKC、小寫、Unicode 字母與數字、1–3 字元 binary n-grams、L2 正規化 |
| 詞彙表 | 1,438 個特徵，只由訓練集建立 |
| 產物大小 | 242,370 bytes，純 JSON，Web 推論不新增套件或網路請求 |
| 模型 ID | `nuni-tool-retrieval-v1-9a75b1c3c4b81cec` |
| 模型 SHA-256 | `9f0e573ea783bf1565ca1df1abea0e328f009cd8e54000f6c3d6113162347075` |

正則化強度、coverage 與各類別閾值只用 validation 選擇。整組 scenario family 不跨資料分割；獨立測試集在訓練前凍結，沒有加入訓練或用來選擇閾值。資料、模型、推論程式與報告都有指紋驗證。

`food_orders`、`availability` 沒有達到校準條件，閾值為 `1.01`，本輪維持停用。其餘六類可補強課務、餐點、課表、個人行程、校園位置及公車工具。停用的是本輪新增的學生模型類別，既有訂單與空檔功能仍照原規則工作。

## 獨立測試結果

實際執行新舊 TypeScript `selectTools()`；沒有以 Python 模型預測取代正式選擇流程。

| 指標 | 結果 |
| --- | --- |
| 正向案例所需工具全部可用：原版 | 13／82（15.9%） |
| 正向案例所需工具全部可用：本輪 | 41／82（50.0%） |
| 新增完整覆蓋案例 | 28 |
| 原本完整覆蓋、修改後退步 | 0 |
| 負例被新增工具 | 0／18 |
| 正例被額外加入不相關讀取工具 | 2／82，共 2 個工具 |
| 原有工具被移除／新增寫入工具 | 0／0 |

這是刻意包含口語與邊界條件的合成測試集，不能推估正式流量的整體準確率，也不是完整任務完成率。模型、帳號權限、實際資料來源與工具執行的端到端效果仍需另行驗證。`reports/heldout.json` 保留全部案例與每類 precision／recall，包括沒改善的案例；沒有挑掉難題。

已確認改善的例子：

- 「還欠老師什麼東西」會補上 `get_due_work`。
- 「我快餓昏了，附近有什麼能買」會補上門市與菜單工具。
- 「上次記下來的面試約在什麼時候」會補上 `get_calendar`。
- 「校門前那班車到底還要等多久」會補上 `get_transit`。

仍未改善的例子包括「我的便當好了沒」及部分空檔／複合任務。這些類別與案例不能被宣稱已完成。歷史訊息與模型回覆預算等其他限制也沒有因這次訓練消失。

## 重現小模型訓練

以下從儲存庫根目錄執行。訓練工具使用獨立 Python 環境；這些依賴不加入 Web 正式執行環境。

```bash
python3 -m venv /tmp/nuni-retrieval-training
/tmp/nuni-retrieval-training/bin/python -m pip install -r scripts/agent-distillation/requirements.txt
/tmp/nuni-retrieval-training/bin/python -m unittest discover -s scripts/agent-distillation -p 'test_dataset.py' -v
OPENBLAS_NUM_THREADS=1 OMP_NUM_THREADS=1 /tmp/nuni-retrieval-training/bin/python scripts/agent-distillation/train.py \
  --output apps/web/src/lib/nuni/assistantV2/toolRetrievalModel.json \
  --report scripts/agent-distillation/reports/training.json
node scripts/agent-distillation/evaluate.mjs \
  --baseline 2a90d8e989d4798887f9ca80b2098fd81b6c4886 \
  --output scripts/agent-distillation/reports/heldout.json
node --test scripts/agent-distillation/evaluate.test.mjs
```

評估會核對所有 baseline 程式輸入與指定 Git commit 的 blob 相同，並核對依賴 manifests。不同版本的其他模組不能混入舊版結果；若依賴或基底更新，應先建立可比對的版本，再更新證據。訓練開始後不得為改善分數修改既有持出集；下一輪若用它診斷問題，須另建未使用的新驗收集。

## 大型語言模型的 native tool-call 蒸餾管線

本輪也修正 Python／MLX 路徑，保留 `tools`、`assistant.tool_calls`、`tool.tool_call_id` 與工具結果。每個 assistant 決策輸出獨立 prefix，整組 scenario family 留在同一 split；native 訓練使用 `--mask-prompt`。不能將 native 工具對話混入舊文字格式後悄悄丟掉工具欄位。

從 `backend/ai-server` 執行離線資料準備：

```bash
python -m training.distillation_data \
  --input training/examples/native_read_traces.jsonl \
  --output data/native-distillation-example
```

此命令只驗證並匯出資料，不下載或訓練模型。五個示例是格式與管線示範，**不是足夠用來驗收 LLM 能力的訓練集**。工具 schema 來自當前 Web 的 11 個實際讀取工具，snapshot 由 Web 測試核對；Python 的 advertised-schema 結構檢查不取代正式 `validateTool()` 的細部條件、來源核對與資源權限。例如時間 `HH:MM`、查詢期間上限、公車 arrivals 的 `city`／`stopId` 與資源 ID 格式，仍以 Web 執行期驗證為準。

MLX 路徑需要可執行 MLX 的環境及確切的本地基底模型。確認模型 tokenizer 支援此原生工具格式後，對經過審核的完整資料使用：

```bash
python -m training.finetune \
  --model /absolute/path/to/verified-base-model \
  --data /absolute/path/to/reviewed-native-traces.jsonl \
  --output /absolute/path/to/new-candidate-adapter \
  --iters 200 --rank 16
```

每輪使用新的輸出目錄。已有訓練輸入 manifest 的目錄會在轉檔前被拒絕，避免覆寫舊候選的資料與設定證據。

這次執行環境為 Linux x86_64，未執行預訓練 LLM 的 MLX 權重訓練，沒有把格式測試或 tiny-model CI 當作 nuni 模型能力提升。

MLX 官方格式與 prompt masking 依據：

- [MLX-LM LoRA／資料格式](https://github.com/ml-explore/mlx-lm/blob/main/mlx_lm/LORA.md)
- [MLX-LM ChatDataset 實作](https://github.com/ml-explore/mlx-lm/blob/main/mlx_lm/tuner/datasets.py)

## 修正成長紀錄的證據問題

原 growth loop 訓練前後都評估同一個正在執行的 Ollama 模型，沒有載入新 adapter，卻可能紀錄 `model_updated=true`。現在訓練成功只代表產生候選：

- 每輪保留獨立原始資料、MLX splits、設定檔與 adapter。
- 綁定原始資料、實際 MLX splits、設定檔、執行命令、基底模型／tokenizer、adapter config 與 weights 的 SHA-256；訓練前後核對實際輸入沒有改變。
- 遠端模型名稱不冒充固定 checkpoint 指紋。
- 狀態保留 `awaiting_evaluation`、`production_activated=false`。
- 不使用舊關鍵字評分替換最佳 adapter，也不自動切換正式模型。
- 合併資料時按完整內容去重，保留所有不同的工具對話。

只有真正載入候選 adapter、與相同基底在同一持出任務比較，並核對工具、參數、權限與結果，才有足夠證據決定是否採用候選。訓練完成、評估通過與正式啟用是三個分別記錄的狀態。

## 本輪驗證範圍

- 完整 Web `assistantV2`：98 檔、5,229 項通過；原有測試期待值沒有修改。
- 本輪 Python native／growth／bootstrap：50 項通過。
- 資料契約與實際 CPU 訓練來源快照：8 項通過；評估器：9 項通過。
- 4 個變更 TS 入口及 919 個實際匯入來源的 focused strict TypeScript：0 errors；對應 ESLint 通過。
- 本機 Node 為 24.22.3，Python 為 3.12.16；正式 CI 仍須使用儲存庫指定 Node 版本驗證。
- 本輪沒有修改正式語言模型、依賴 lockfile、CI／合併規則或資料庫權限；合併與部署狀態以 GitHub 精確 head 的檢查為準。
