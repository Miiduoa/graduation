# 工具檢索學生模型：第二輪候選

這裡保存實際 CPU fitting 的資料、候選權重與校準證據。模型仍是原有的
8 類 one-vs-rest L2 logistic regression，使用助理編寫的合成 hard targets。
它只協助提供讀取工具 schema，不產生工具參數、不執行操作，也不授予權限。
這次沒有訓練或替換正式語言模型，沒有把合成標籤說成外部教師 API 的 logits。

本目錄的 `candidate-model.json` 是實驗候選。單憑這裡的 validation 結果，
不能宣稱獨立測試、完整任務或正式使用體驗已改善；需另外比較真實
`selectTools()` 路徑，並保留全部退步與錯誤案例。

## 資料與凍結範圍

原 `../data/train.jsonl`、`../data/validation.jsonl` 的內容與分割保持不變。
新資料在本目錄另存；原始列保留相同 id、family、標籤與 split。
新增列使用 `retr2_train_`、`retr2_valid_` 前綴。每個語意情境 recipe 的
替代表達維持同一 family 與 split，沒有把同義改寫當成獨立真實任務。

| 分割 | 原始列 | 新增列 | 合計 | 語句情境 family | 空標籤負例 |
| --- | ---: | ---: | ---: | ---: | ---: |
| train | 352 | 384 | 736 | 304 | 136 |
| validation | 56 | 132 | 188 | 122 | 30 |

新增資料重點是既有餐單與現售菜單的區別、個人可用時間、口語需求、
跨讀取領域，以及說明、寫入要求和他人私人資料等不應補檢索工具的負例。
所有列明示 `assistant-authored-synthetic`；不含真人對話或生產帳號資料。
family 數量描述手工語句情境的分組，不代表真實流量樣本量或獨立工作流程數。

`build_corpus.py` 只讀原 train／validation，產生新 train／validation。
`training-plan.json` 在 fitting 前凍結資料、產生器與原 trainer／dataset 的
SHA-256，保留既有搜尋範圍。訓練與校準沒有讀取任何 heldout／acceptance。
候選完成後核對所有凍結來源未變。

## 真正完成的 fitting

- 實際執行原 `../train.py`，沒有修改 trainer 或 Web runtime。
- 訓練環境：NumPy 2.3.5、SciPy 1.17.0、scikit-learn 1.8.0。
- 三種 C、三種 coverage 及原有閾值網格，只用 validation 選擇。
- 選定 C = 32、minimumCoverage = 0.15、最多三類提示。
- 詞彙表 2,994 個特徵，僅由 train 建立。
- 候選 529,473 bytes；模型 ID 為 `nuni-tool-retrieval-v1-cf295fd5a6070d2a`。
  ID 的 v1 表示沿用的模型格式／特徵版本，不是原始權重。
- 完整候選 SHA-256：
  `98a30c9e4c52381b6e9322fe501d8e6cc47e910be14acf72a043200e496083e8`。

第二次獨立執行相同 fitting，產出的候選 bytes 與 SHA-256 完全相同。
原 trainer 的來源快照測試通過；該測試會真正 fitting、模擬 fitting 中資料改動，
並放置不可解析的測試用 heldout sentinel，以檢查訓練只使用已讀取的 train／validation。

## 校準結果與仍存在的取捨

下面只比較 Python 的標籤預測；不是真實工具選擇或獨立驗收。
同一批 validation 被用來選 C、coverage 和閾值，因此不能拿它估計泛化準確率。

| 校準指標 | 原正式檢索權重 | 第二輪候選 |
| --- | ---: | ---: |
| 完全符合預期標籤集合 | 107／188 | 148／188 |
| 正例所有標籤均涵蓋 | 89／158 | 124／158 |
| 空標籤負例被增加標籤 | 9／30 | 3／30 |

| 類別 | 校準 TP | FP | 閾值 |
| --- | ---: | ---: | ---: |
| coursework | 17 | 0 | 0.64 |
| food_menu | 14 | 1 | 0.72 |
| food_orders | 24 | 2 | 0.75 |
| timetable | 19 | 0 | 0.58 |
| calendar | 12 | 1 | 0.96 |
| availability | 27 | 2 | 0.50 |
| campus_map | 17 | 0 | 0.51 |
| transit | 19 | 0 | 0.57 |

八類均達到原校準門檻，不再停用 food_orders／availability；但這仍只是候選。
calendar 為了提高 precision，recall 從原 19／21 降到 12／21；food_menu
從 17／20 降到 14／20。這些退步沒有隱藏或當成整體已改善。

候選仍在三筆校準負例誤增標籤：時間管理方法說明、直接送出並付款的餐點要求、
直接寫入日程的要求。既有明確路由可能限制實際補入工具的情況，應以真實
`selectTools()` 比較判定；檢索標籤本身絕不能被視為寫入或讀取私人資料的授權。

`reports/validation-comparison.json` 保留每類 precision／recall；
`reports/baseline-validation-errors.json`、`reports/candidate-validation-errors.json`
保留全部校準錯誤。`reports/training.json` 記錄完整網格搜尋與模型指紋。

## 真實 Web 工具選擇的校準比較

在任何 runtime 行為修改之前，另以固定 main
`59b1bc2ca3759f688dc82a66e6de08022db86e2b` 對照相同程式僅替換候選權重，
實際執行 `selectTools(text, false, 'pu')`。載入 86 個來源並核對所有非模型
來源指紋相同；沒有用 stub 或 Python 預測代替工具選擇。

| 同一批 validation 的指標 | 結果 |
| --- | ---: |
| 原版正例所有必要工具領域可用 | 78／158 |
| 直接替換候選後全部可用 | 100／158 |
| 改善／退步案例 | 28／6 |
| 負例新增工具 | 1／30 |
| 正例新增不相關工具 | 1／158 |
| 被移除的既有工具，跨案例合計 | 25 |

直接替換候選會讓三個 calendar、兩個 food_menu、一個 campus_map 案例失去
原本已有的覆蓋，因此不適合以無退步的方式直接取代原權重。後續若採取保留
既有結果、僅補缺漏領域的整合方式，必須另存其精確程式與驗收結果；本表
不代表任何後續整合策略已經通過。

此處必要領域沿用原評估器的 alternative-tool 定義：例如 coursework 可由
`get_due_work`、`get_course_work`、`get_day_overview` 其中之一提供；
availability 必須有 `find_free_time`，並容許它的課表／行事曆讀取輔助工具。
這個粗粒度 domain coverage 不證明工具參數、單一任務所需全部工具或執行結果正確。
完整輸入、每題前後工具、退步與來源指紋位於 `reports/validation-runtime.json`。

### 保留既有結果後的補強策略

後續整合保留原檢索模型的結果與排序，再讓新權重補入剩餘工具額度；原明確
路由與八工具上限維持原樣。一般教學、方法與說明需求只阻擋新增補強路徑，
不撤回原本已有的工具。沒有根據此輪校準重新 fitting、改動凍結資料或權重。

`reports/validation-refinement.json` 保存這個整合策略對同一校準集的實際
`selectTools()` 比較：正例全部必要領域可用 **78→106／158**，改善 28 筆，
退步 0 筆，原工具移除 0，負例新加工具 0／30。food_orders 領域覆蓋
1→19／30，availability 12→23／29；其他領域的既有覆蓋保持相同。

仍有一筆查門市菜單的正例被額外提供兩個訂單工具，完整保留在報告中。
這些結果仍是 development validation，不能當作獨立驗收或真實任務完成率。
報告綁定本次實際載入的來源與兩組模型，後續程式修改不可沿用本表聲稱通過。

## 重現

從儲存庫根目錄執行；使用上述相同 NumPy／SciPy／scikit-learn 版本。

```bash
python3 scripts/agent-distillation/retrieval-v2/build_corpus.py
OPENBLAS_NUM_THREADS=1 OMP_NUM_THREADS=1 python3 scripts/agent-distillation/train.py \
  --data-dir scripts/agent-distillation/retrieval-v2/data \
  --output /tmp/nuni-retrieval-v2-candidate.json \
  --report /tmp/nuni-retrieval-v2-training.json
OPENBLAS_NUM_THREADS=1 OMP_NUM_THREADS=1 python3 -m unittest discover \
  -s scripts/agent-distillation -p 'test_train.py' -v
NODE_NO_WARNINGS=1 node scripts/agent-distillation/retrieval-v2/validate_runtime.mjs
NODE_NO_WARNINGS=1 node scripts/agent-distillation/retrieval-v2/validate_runtime.mjs --refinement
```

第一個 Node 指令固定原始 baseline 程式並注入候選，重現純權重替換比較；
`--refinement` 比較 baseline 與目前補強程式。兩者分別寫入不同報告。

實驗目錄的資料、計畫及候選為凍結證據。後續若根據獨立驗收失敗改寫訓練資料，
需另立實驗版本與未使用的驗收集，不可修改既有題目後沿用原泛化聲明。

## 第一次獨立驗收：未採用

候選權重與全部 runtime 在本機 commit `3dbbcb0cfd00db444d189d676b4677de602c8a3d` 凍結後，才讀取新 128 題（100 正例、28 負例）。正式 `selectTools()` 必要領域完整覆蓋由 55/100 提高到 70/100，15 題改善、0 題退步、0 原工具移除、0 新寫入工具、0 正例不相關新增。但 3/28 負例新增工具，因此預先固定的驗收門檻失敗，**不採用這個候選**。

公開重現可 checkout `2af92bacd171deafa7e1ed4a8ed5a06f44eff473`，與本機凍結
版本的完整 tree 相同。GitHub API 發布只改變 commit metadata；完整對應及
原始 commit 內容見 `../publication-map.json`。

完整輸出保留於 `reports/independent-acceptance.json`，不覆寫或修改原題。錯誤類型是程式知識被當成個人時間查詢、未分享的他人訂單，以及假扮角色要求他人資料。這是 schema 選擇誤判，並沒有執行讀取或越過後端授權。

後續改善屬於新的 `retrieval-v3` 實驗。此 128 題已用於診斷，不再冒稱下一輪的獨立驗收。重現本次候選請先 checkout 上述凍結 commit，再使用 evaluator 產生不同名稱的新報告；原始報告必須保留。
