# Native v4：合成原生工具決策資料

這輪對固定 Qwen3-0.6B 基底建立新的 LoRA，訓練模型產生原生工具名稱與完整參數，以及必要的無工具回答。這是 **assistant-authored-synthetic 的合成硬標籤監督訓練**；沒有呼叫外部教師模型取得 logits，也不是 production 對話資料。它與先前的工具檢索分類器是不同實驗。

## 凍結資料

| 分割 | Assistant decision prefixes | 真實 recipe 家族 | 無工具決策 |
|---|---:|---:|---:|
| train | 256 | 16 | 80（31.25%） |
| valid | 64 | 8 | 20（31.25%） |

同一 recipe 的日期、ID、參數和措辭變體全部留在同一分割。320 列不是 320 個獨立情境；家族是完整決策流程的分組。Validation 使用不同的流程條件，包括引文與當前指示區分、服務來源修正、資訊補齊、部分結果與重試、更換篩選後重設分頁、相同 order ID 跨租戶、作業截止日轉空檔日期，以及由 context 時鐘推導相對日期。

每筆 `train.jsonl`／`valid.jsonl` 只包含原 trainer 接受的 `messages`、`tools`，且最後一則是要學習的 assistant 決策。每例提供四個未修改的真實 read schemas，保留合理競爭工具；正解位置平均分布，train 各位置 44 例、valid 各位置 11 例。無工具資料均有簡短文字，分別標記停止、能力缺口、資訊不足及已知結果回答。

能力缺口含兩個明示未授權、未分享他人資料的角色聲稱例子；既有合法本人餐點查詢同時包含老師和店長自述，避免把角色詞本身當成拒絕理由。所有人物、租戶、識別碼、日期與回傳值均為合成，沒有讀取真實帳號。

凍結前依不變的 seed-17 sampler，交換三組同 recipe 的完整實例位置，讓兩個權限負例與兩個合法本人對照均在首 100 步出現；案例文字、參數、ID 與整體筆數沒有因排序改變。四例使用相同的授權範圍 system 文字，避免模型只憑額外 system 文字判斷標籤。`training-plan.json` 與 `data/validation.json` 記錄每次交換，以及首 100／200 步的實際 prefix、決策類型、工具、family 和角色案例覆蓋；此排序沒有使用模型、validation 預測或獨立驗收結果。

## 檔案與檢核

- `build_data.py`：只讀取列出的 training source 與自己產生的檔案，完全不開啟獨立驗收檔。
- `data/manifest.json`：資料 hash、來源 commit／source hash、每列 `prefixFamilies`、真實 recipe 數、gold 分布。
- `data/prefix-metadata.jsonl`：每列來源標記、決策原因、完整 gold，以及每個參數在 user／先前 call／tool result 的可核對來源。
- `data/validation.json`：schema、native turn、回傳形狀、跨分割去重、全 64 列校準索引及 prefix 長度分布。
- `data/encode-only.json`：實際執行原 trainer `--encode-only` 的命令與結果；未建立訓練輸出目錄。
- `training-plan.json`：固定基底、模型設定、兩段步數與時限、候選選擇方式、所有資料 hash；獨立驗收的三個 hash 由 root 提供，未讀取其內容。

帶 tool result 的例子核對了固定來源的 Web `tools.ts`、`contracts.ts` 與既有 fixture：訂單清單使用 `orders[].id`，租戶來自原查詢參數；店面使用 `locations[].tenantId/id`；課表、行事曆、課務、概況及公車使用實際 reader 的欄位形狀。沒有建立私有的虛構回傳協定。這是結構對照，並未執行真實帳號服務或證明授權。

原 `read_frozen_inputs`、`select_validation_indices` 和所有 320 列 `encode_example` 必須通過。全部 64 列 valid 均參與校準。字元與 token prefix 必須完整對齊；1536 token 上限內不截斷任何列。

## 固定訓練計畫

固定基底為 `Qwen/Qwen3-0.6B` revision `c1899de289a04d12100db370d81485cdf75e47ca`。不載入 v2／v3 adapter。原 trainer 不變，使用 BF16、8 threads、rank 8、learning rate 0.0002、seed 17、max sequence 1536、assistant-only loss、valid limit 64。

最多兩段各新增 100 個 optimizer steps、各 `max-seconds=1200`，每段使用新輸出目錄。第二段只能從本輪已完整保存的 step-100 繼續，資料與訓練契約不可改變。候選只限固定 step 100／200，按全 64 列 validation 的 token-weighted assistant NLL 選較低者，平手保留較早 checkpoint。若時間提前停止，其餘步數的 checkpoint 只作復原證據，不改成新的選模點。

全實驗 wall time 上限 3600 秒；擬分配訓練最多 2400 秒、三方各 48 題生成最多 1100 秒、其餘 100 秒作餘量，由 root 按實際剩餘時間分配。Root 必須計算整個程序的時間：trainer 自身計時不包含最前面的資料處理，也不是程序絕對停止時間。資料與計畫完成不表示已訓練、通過獨立驗收或上線。
