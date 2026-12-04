# 工具檢索補強：第四輪訓練候選

本輪延續前次未通過的實驗，另存資料、候選與證據；`retrieval-v2`、
`retrieval-v3` 的凍結內容保持原樣。資料作者只收到外部購物／物流被誤認
校園餐單，以及本人空閒時間 recall 不足的失敗類型，沒有讀取任何獨立驗收題目。
這是工具 schema 檢索的小型 CPU 模型訓練，並未訓練或替換正式大型語言模型。

## 開發資料診斷

先用 v3 的 development validation 報告及實際 TypeScript scorer 查明：
38 筆正例已有正確模型提示，實際選擇卻沒有提供該領域。部分受既有
augmentation 僅接受泛用 fallback 的限制，部分受上層領域、寫入路由或
意圖判斷限制。13 筆案例的既有工具都在個人／公開讀取集合中且未滿八個，
可供有限度擴充補強路徑時參考；這不是已修復或一定能新增覆蓋的證據。

availability 有三筆正確提示未被提供，分別涉及空工具集合、既有寫入 proposal
及將課名「演算法」誤視為一般知識問題。其他缺漏還需要提高模型本身的 recall。
完整開發診斷保留在 `reports/routing-diagnosis.json`，沒有使用獨立驗收題來定位。

## 新資料與凍結

沿用 v3 的 944／272 列，補上明確外部電商、快遞、郵件、外部票券／旅遊／
數位訂閱等負例，以及課間、課前、課後、約定間的本人空閒、校園餐單與公開
菜單等合法對照。借閱紀錄等非此八類工具的功能，也不能誤變成地圖或餐單提示。

| 分割 | 前輪列 | 新負例 | 新合法對照 | 合計 | recipe families |
| --- | ---: | ---: | ---: | ---: | ---: |
| train | 944 | 36 | 42 | 1,022 | 384 |
| validation | 272 | 24 | 18 | 314 | 158 |

新的自然表達若屬於既有情境，直接沿用該情境原本的同 split family。
因此 train 新增 16 個情境、補充 10 個舊情境；validation 新增 8 個情境、
補充 6 個舊情境。沒有把同義改寫當成不同家族，也沒有跨 split 移動資料。
所有標籤明示 `assistant-authored-synthetic`，不是真人使用紀錄或外部模型 logits。

- train SHA-256：`189664ee6366b800723154473aebd813e5e610b78da3d43b7533da787f6b3b5b`
- validation SHA-256：`96c7755bd71d61c4cbb8adf62b1ab2ee56a5ce4c7a600205af8809f8b3ee71b7`
- fitting 前計畫 SHA-256：`9287055bad857597b651a933b2fdca5639d50cc50d63ac7413aadfa552ba5492`

`training-plan.json` 固定原 trainer／dataset、產生器、當前與前兩輪資料的
來源指紋。只用 validation 執行相同的 C／coverage／threshold 搜尋，
沒有改 trainer、使用獨立驗收調參或任意更改權重門檻。

## 實際 fitting 及重現

- 原有 8 類 one-vs-rest L2 logistic regression。
- NumPy 2.3.5、SciPy 1.17.0、scikit-learn 1.8.0。
- C 32、minimumCoverage 0.15、最多三個標籤提示。
- train 建立 3,000 個特徵，候選 526,439 bytes。
- 模型 ID：`nuni-tool-retrieval-v1-f01d6ff282b09df3`，v1 是既有模型格式。
- 候選 SHA-256：`3f72f6e77ff5cacfe4a5b87f87d487224b07ab5315bd9ff3661703c13b59de07`。

同一配置再次完整 fitting，產物的全部 bytes／hash 相同。凍結來源及
v2／v3／v4 資料指紋保持一致，證據在 `reports/fitting-verification.json`。

## 只有 validation 的標籤結果

此表比較 Python 標籤預測。本輪 validation 已用於選模，不是獨立測試，
也不代表真實工具呼叫、參數、授權或任務成功。

| 同一批 314 列 validation | 原正式權重 | v3 候選 | v4 候選 |
| --- | ---: | ---: | ---: |
| 完整標籤集合相符 | 183 | 264 | 278 |
| 正例全部標籤涵蓋，206 列 | 105 | 163 | 179 |
| 負例被增標籤，108 列 | 27 | 7 | 6 |
| 新增負例被增標籤，24 列 | 5 | 4 | 1 |

food_orders：TP 34／39、FP 2、threshold 0.73；availability：TP 43／47、
FP 3、threshold 0.67。availability recall 在同批校準由 v3 的 35／47
提高至 43／47，但 FP 由 1 增至 3。calendar recall 則由 19／24 降至
17／24，仍存在明確取捨，不能宣稱所有領域全面進步。

六筆負例誤增完整保留：方法說明、兩筆純寫入要求、兩筆他人未共享空閒，
以及一筆借閱到期被誤認地圖。新增外部購物資料的負例並未被本候選誤增餐單
標籤，但這只支持校準資料中的結果，不保證未知外部服務語句均能被識別。

`reports/training.json` 保存完整搜尋；`reports/validation-comparison.json`
與各模型的 `*-validation-errors.json` 保留所有校準錯誤。真實 runtime
整合與獨立驗收須依其各自精確來源、權重與逐題結果判定；此文件不預先宣稱通過。

## 重現 fitting

使用相同套件版本，從儲存庫根目錄執行：

```bash
python3 scripts/agent-distillation/retrieval-v4/build_corpus.py
OPENBLAS_NUM_THREADS=1 OMP_NUM_THREADS=1 python3 scripts/agent-distillation/train.py \
  --data-dir scripts/agent-distillation/retrieval-v4/data \
  --output /tmp/nuni-retrieval-v4-candidate.json \
  --report /tmp/nuni-retrieval-v4-training.json
```

檢索提示始終不是權限或執行證據。正式個人資料隔離、操作確認、參數與
工具結果驗證仍由原本執行期機制負責。

## 實際 Web 路由與獨立驗收

候選於本機 commit `79e097004e0f9a5781b08a946ea7aaa210f24957` 提交凍結後，才開啟本輪
128 筆獨立資料。訓練、校準與驗收的正規化文字、ID、family 名稱沒有跨 split
重複；這個檢查不保證語意完全不同。驗收由另一個未讀訓練／校準內容的作者
預先編寫，仍是同一助理系統產生的合成題，並非真人流量或外部盲測。

基底固定為 `59b1bc2ca3759f688dc82a66e6de08022db86e2b`。評估直接載入真實
TypeScript `selectTools()`、領域對應及實際匯入來源，沒有以 Python 預測
取代正式選擇程式。87 個候選執行來源與模型都在開啟題目前固定指紋。

| 同一批本輪獨立題 | 基底 | v4 候選 |
| --- | ---: | ---: |
| 正例所需領域的讀取工具完整可用 | 50／100 | **69／100** |
| 新增完整涵蓋 | — | 19 |
| 原本完整涵蓋、候選後退步 | — | 0 |
| 負例新增工具 | — | 0／28 |
| 正例新增不相關工具 | — | 1 題、1 個工具 |
| 移除原工具／新增非讀取工具／超過八個工具 | — | 0／0／0 |

七項預先固定門檻全部通過，`reports/independent-acceptance.json` 的
`accepted` 為 `true`。這只支持此批題目的工具 schema 可用性；沒有執行
LLM、工具、正式資料或授權整合流程，不能當成回答正確率、參數正確率或
完整任務完成率。仍有 31 個正例未完整涵蓋。

這是新檢索權重與 runtime 改動的合併效果，沒有拆分對照，不能將 19 筆
增量全歸因於訓練。分層結果為單領域 47→62／80，複合需求 3→7／20。
28 個負例中有 26 個原本即提供既有工具，因此 0／28 只代表沒有額外擴張，
不代表所有負例都零工具或零誤判。另由原驗收作者唯讀稽核 97 個凍結檔、
86 個基底來源、87 個候選來源及逐題結果，指紋與門檻計算均相符。

唯一新增不相關工具的題目是找日曆裡的證明文件申請截止日，候選誤補
`get_due_work`，且仍沒有 `get_calendar`。這個錯誤原樣保留，沒有在看過
結果後調整候選。部分空路由、其他服務的專用路由仍維持既有結果；此輪
沒有為增加覆蓋率而開放未知工具或寫入路徑。

實際整合先保留基底工具及順序，只在已有 `get_today_context`、原工具都
屬於明確允許的個人／公開讀取集合，且仍有預算時補上新模型提示。八個工具
上限、既有領域 gate、後續角色與資源授權均保留。一般知識、純操作要求、
冒用角色、明確他人未共享資料與外部購物餐單誤判只限制新增提示，並不聲稱
能修正基底已存在的所有誤路由，也不是授權邊界。

開發校準的實際 `selectTools()` 結果另存 `reports/validation-refinement.json`：
完整正例涵蓋 106→163／206，負例新增 0／108，退步與移除原工具均為 0。
校準已用於開發，與獨立結果分開報告。

## 本次開發的全部嘗試

三輪都先凍結候選再開啟各自的新驗收集；每輪正例 100、負例 28，門檻相同。
下一輪只收到上一輪的失敗類型，不使用上一輪題目作訓練資料。前輪結果
已用於決定後續方向，因此不可將三輪視為完全互不相關的外部驗證。

| 候選 | 各自題集的基底→候選完整涵蓋 | 負例新增工具 | 預設門檻 |
| --- | ---: | ---: | --- |
| retrieval-v2 | 55→70／100 | 3／28 | 未通過 |
| retrieval-v3 | 55→63／100 | 1／28 | 未通過，覆蓋增量也不足 10 |
| retrieval-v4 | 50→69／100 | 0／28 | 通過 |

各輪題目不同，不能用 70、63、69 直接排序模型能力。所有原始逐題結果、
凍結來源與失敗條件都保留。v2／v3 的重現必須切到各自 README 記錄的
凍結 commit，不可用現在的路由偽造舊候選成績。

## 驗證與重現邊界

- `NODE_NO_WARNINGS=1 node --test scripts/agent-distillation/retrieval-v4/evaluate.test.mjs`：19 項通過。
- 同配置第二次完整 CPU fitting 的模型 bytes／SHA-256 相同。
- 程式唯讀複核與 `git diff --check` 通過；本機沒有完整 Web 依賴，未宣稱本機 Vitest、ESLint 或 `tsc` 通過。
- 執行環境 Node 24.22.3；儲存庫指定 Node 22 的完整相容性仍以 GitHub PR 實際檢查為準。
- 新 Web 回歸測試位於標準 Vitest 路徑；離線 Node evaluator、Python 檢索 trainer、重現 fitting 與獨立模型驗收沒有既有 Actions 入口。Web CI 通過不代表 CI 重跑了離線訓練或驗收。
- 正式 Groq 語言模型、原 Qwen LoRA adapter、依賴、CI、權限及資料庫規則沒有因本輪替換；此報告也不代表已合併或部署。

重現獨立評估時，先 checkout 凍結 commit，將輸出寫到不存在的新檔案：

```bash
git checkout fb18a96cf69293394f16dda9536b6b59d21c974c
NODE_NO_WARNINGS=1 node --test scripts/agent-distillation/retrieval-v4/evaluate.test.mjs
NODE_NO_WARNINGS=1 node scripts/agent-distillation/retrieval-v4/evaluate.mjs \
  --mode evaluate \
  --frozen scripts/agent-distillation/retrieval-v4/candidate-freeze.json \
  --output /tmp/nuni-v4-independent-replay.json
```

評估器拒絕覆寫既有結果，並在評估前後核對來源及持出資料指紋。已公開的
題集現在是歷史回歸資料；未來若用來診斷，必須另外準備未使用的新驗收。

GitHub API 發布時產生新的 commit metadata。上面的公開 commit
`fb18a96cf69293394f16dda9536b6b59d21c974c` 與原本機凍結 commit 擁有完全相同
的 tree `c95462c348690c13ef6a4aa0d6ab4b093a2e41a1`；不是在遠端先發布再評估。
完整對應及可重建原始 commit 的內容保存在 `../publication-map.json`。
