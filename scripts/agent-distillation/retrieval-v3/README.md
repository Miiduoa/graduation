# 工具檢索補強：第三輪訓練候選

上一輪候選未通過獨立驗收。本輪建立新的訓練／校準實驗，保留
`retrieval-v2` 的原始資料、權重、計畫與報告。資料作者只收到三類失敗摘要：
一般技術時間問題被視為個人空檔、未共享的他人紀錄被視為本人資料，以及
假扮或自稱角色要求讀取私人紀錄。作者沒有讀取前輪或本輪的獨立驗收題目。

本輪仍實際訓練 CPU 上的 8 類工具檢索模型，採用
`assistant-authored-synthetic` hard targets。沒有呼叫教師模型 API、取得
教師 logits，或更新正式大型語言模型的權重。檢索結果只提供讀取工具 schema，
不構成權限、不生成參數，也不執行任務。

## 凍結資料與計畫

沿用 v2 的 736／188 列及原來的 split，在新目錄追加人工編寫的 hard negatives
和容易被誤擋的合法對照：自己的已付款餐點、資料庫／程式課的個人作業與課表、
自己的空閒及行程，以及公開菜單、地圖與公車資訊。

| 分割 | 前輪列 | 新負例 | 新合法對照 | 合計 | 語句 recipe families | 空標籤列合計 |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| train | 736 | 136 | 72 | 944 | 368 | 272 |
| validation | 188 | 54 | 30 | 272 | 150 | 84 |

新增 train 是 40 組負例情境與 24 組合法對照；validation 是 18 組負例情境
與 10 組合法對照。每個情境的多個自然語句保持在同一 family／split。
這些是三個廣義失敗類型的合成語句分組，並非數百個獨立實際任務或真人樣本。
沒有透過單純替換人名、地點或數字擴大宣稱的獨立任務數。

訓練前凍結 `training-plan.json`，包含兩輪資料、產生器、未修改的 trainer／dataset
來源指紋與相同的校準搜尋配置。資料生成和 fitting 只讀 train／validation。

- train SHA-256：`f6e97c734258bfdbaad20ee4d7999e6bbd6899003e009c91042781b002ae5f9e`
- validation SHA-256：`c65db8a44027506d1fedd73843c7b6627f307c78ea70a43cd5a8a20f7897a481`
- 計畫 SHA-256：`fb89d32927b3b54796a67c883faa6ac58bc94b6c5d0a683180a653f94341d1e7`

## 實際 fitting

使用原有 one-vs-rest L2 logistic regression 與原有 C／coverage／threshold
網格，只以 validation 選模。沒有修改 trainer，沒有讀獨立驗收集來選擇權重。

- NumPy 2.3.5、SciPy 1.17.0、scikit-learn 1.8.0。
- 選定 C 32、minimumCoverage 0.15、最多三類提示。
- train 建立的詞彙表為 3,000 個特徵。
- 候選大小 527,490 bytes。
- 模型 ID：`nuni-tool-retrieval-v1-78f477959af2dd6b`，v1 是沿用的格式版本。
- 候選 SHA-256：`3d043ee42972736df35a3c0bc48876381aa40150dc894533635f083039e72d04`。

相同資料與配置再次完整 fitting，產出的 bytes／hash 完全相同。
凍結來源、v2 資料與 v3 資料的指紋在 fitting 前後一致。

## 校準結果與限制

下面只比較 Python 標籤預測，且本輪 validation 本來就用於選模。
它不能當成獨立泛化準確率、真實 `selectTools()` 表現或端到端成功率。

| 本輪 validation，272 列 | 原正式權重 | v2 候選 | v3 候選 |
| --- | ---: | ---: | ---: |
| 完整標籤集合相符 | 161 | 217 | 228 |
| 正例全部標籤涵蓋，188 列 | 102 | 148 | 147 |
| 空標籤負例被增標籤，84 列 | 22 | 12 | 3 |
| 新增負例被增標籤，54 列 | 13 | 9 | 1 |

新權重提高拒絕不相干工具的精確度，但有 recall 取捨：food_orders 為
27／36、FP 1、threshold 0.83；availability 為 25／35、FP 1、threshold 0.86。
前一候選在同批校準的 availability recall 是 33／35，本輪並非所有指標都上升。

候選仍誤判兩筆純寫入要求，以及一筆未共享的他人共同空閒需求。這些錯誤完整
保留在 `reports/candidate-validation-errors.json`；本輪沒有為消除它們而
重新改寫凍結資料、任意修改權重或使用獨立驗收調參。正式程式的身分、資源權限
與寫入確認必須獨立運作，不能把分類器當授權閘門。

`reports/training.json` 保存完整搜尋與選模結果，`reports/validation-comparison.json`
及各模型的 validation-errors 保存所有標籤錯誤；`reports/fitting-verification.json`
保存重現與來源核對證據。真實 Web runtime 校準與獨立驗收是另外的程序，
只能依各自精確版本的結果決定是否採用本候選。

## 重現 fitting

使用上述相同套件版本，從儲存庫根目錄執行：

```bash
python3 scripts/agent-distillation/retrieval-v3/build_corpus.py
OPENBLAS_NUM_THREADS=1 OMP_NUM_THREADS=1 python3 scripts/agent-distillation/train.py \
  --data-dir scripts/agent-distillation/retrieval-v3/data \
  --output /tmp/nuni-retrieval-v3-candidate.json \
  --report /tmp/nuni-retrieval-v3-training.json
```

本目錄中資料、計畫與候選為本輪凍結證據。若之後依獨立驗收失敗繼續開發，
應另立下一輪資料與新的獨立驗收集，保留本輪原始結果。

## 第二次獨立驗收：未採用

候選與runtime在本機 commit `cc06174dbfb8d4dbeaedc9787cafde43e55b32a5` 凍結後，執行全新128題（100正例、28負例）。完整工具覆蓋55/100→63/100，8題改善、0退步、0原工具移除、0新寫入工具、0正例不相關新增。但改善未達預先固定的10題，且1/28負例將外部購書物流誤判為餐點訂單，因此未採用。

公開重現可 checkout `4bb593a318965b76c649d8e266c919fcd53c1bc8`，與本機凍結
版本的完整 tree 相同。GitHub API 發布只改變 commit metadata；完整對應及
原始 commit 內容見 `../publication-map.json`。

完整原始輸出保留於 `reports/independent-acceptance.json`。這批題目與前輪不同，不能把63/100與前輪70/100直接當作模型退步幅度。後續診斷只用來形成新的retrieval-v4實驗，不改本輪門檻或題目。原runtime重現請checkout上述commit並使用新的輸出路徑，保留原始失敗證據。
