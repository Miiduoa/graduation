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
