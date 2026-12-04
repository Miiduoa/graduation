# 第二輪 native 工具訓練資料

這是 **assistant-authored-synthetic** 的專用訓練資料，沒有呼叫外部教師 API，沒有真人對話或正式帳號資料。所有人名、資源 ID、結果與日期均為程式化的合成情境；生成資料不代表已訓練模型。

## 規模與獨立性

- 40 種人工定義的對話模板、**38 個分割家族**，每種模板 60 個 slot 變體，共 **2,400 條完整對話**。
- 30 個家族留在 train：**1,860 條對話、4,755 個 assistant prefixes**。
- 8 個家族留在 validation：**540 條對話、1,440 個 assistant prefixes**。
- 每種模板有六種簡短的禮貌開頭，並變化日期、時間長度、ID、結果狀態與適用個人情境。單日和區間課表／個人行程只是日期變體，各自合併為一個家族，不跨分割。
- **2,400 條變體不是 2,400 個獨立語意任務**。日期、數字、角色及換詞都不另計家族。validation 是開發資料，不能取代另外凍結的獨立驗收集。

家族分割在模型訓練前固定。生成器只讀目前 11 個 native read schema，不讀上一輪任何資料、獨立驗收、網路或使用者資料。`data/manifest.json` 保存精確來源 SHA-256、家族與 prefix 計數；`data/metadata.jsonl` 保留角色、模板及 slot 變體資訊，避免把額外欄位混入 native 契約。

## 訓練範圍

內容包括本人訂單列表與明細、按工具結果選擇資源、時間查詢與多輪改口、課務與空檔、課表與位置、訂單與個人行程、菜單與時間、交通站點與到站，以及不完整來源、引用文字、取消查詢、未提供的寫入與不可信工具文字。

每條對話提供 2–4 個真實 read schemas，且至少有一個未使用的合理干擾工具。訂單明細、門市菜單與到站查詢只能引用同一使用者輪次先前工具結果中出現的 ID；新使用者輪次會重新建立來源綁定。

六種 profile 均有資料，但專業角色僅訓練共通個人時間／公開位置工具與來源邊界。教師待批、店家營運、社團管理、校務統計及平台管理 reader 沒有加入這份 11 工具 allowlist。不得將它稱為這些職務功能的完整訓練。角色情境不是授權。

工具結果是合成 projection；沒有呼叫正式 adapter。CampusMapRead 使用 `synthetic-campus`、`school-pois` 與合成位置，交通使用合成站點。來源相依檢查與 native schema 檢查不取代正式帳號、資源權限或端到端驗收。

## 重現與供訓練器使用

從 repo 根目錄重新生成相同來源：

```bash
python3 scripts/agent-distillation/scale-v2/generate.py
python3 -m unittest discover -s scripts/agent-distillation/scale-v2 -p test_corpus.py -v
```

將已凍結 shards 轉成暫存訓練檔，不重新分割家族、不讀獨立驗收：

```bash
python3 scripts/agent-distillation/scale-v2/generate.py \
  --verify-only --export-prefixes /tmp/nuni-scale-v2-prefixes
```

輸出 `train.jsonl`、`valid.jsonl` 與相容 `nuni-native-distillation-v1` 的 `manifest.json`；manifest 同時綁定原始 source shards manifest，保留每行的 `prefixFamilies` 與 `prefixTrajectoryIds`，可在訓練前按家族固定抽 validation 子集。每個 prefix 結束於 assistant 決策，適合僅監督最後 assistant 的訓練器。訓練器還應核對 token 長度與模板對齊，不能靜默截掉工具結果或目標。

資料固定後，如果發現來源錯誤，必須修正資料版本、重新匯出並重新綁定訓練證據；不能把修正後的 hash 套到已完成的舊訓練。
