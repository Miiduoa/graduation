# scale-v3：完成第 300 步續訓，保留原始驗收邊界

日期：2026-12-04（Asia/Taipei）。關聯 [PR #981](https://github.com/Miiduoa/graduation/pull/981)。

本輪已恢復原始執行環境，依凍結契約將 v3 從第 100 步續訓至第 300 步，新增 **200 個已保存、可恢復的有效更新**。按原定 100／200／300 校準點選中第 300 步，固定 validation NLL 為 `1.192126762362647`。選模在回歸生成前固定，沒有使用 heldout 分數。這是權重訓練與校準結果，不能據此宣稱工具決策、跨功能任務或正式 Agent 體驗已改善。[最終選模紀錄](experiment-selection.json)

**完整回歸沒有淨改善：工具與參數正確數 16／36 → 16／36，no-tool 結構 7／12 → 4／12，因此此候選不升級。** [實測回歸報告](regression/report.json)

原 reserved48 資料已逐位元組恢復，符合原凍結 SHA-256，但原始 manifest 仍缺失，**獨立驗收尚未完成**。原 primary48 重跑只作已知案例的回歸比較。正式 Groq Agent 未切換模型，也沒有啟用本輪候選。[資料恢復紀錄](reserved48-data-recovery.json)・[候選 manifest](training/r4/candidate_manifest.json)

## 凍結契約與來源

| 項目 | 核對值 |
| --- | --- |
| 本輪程式 head | `aca59aace6c41e97bffc3f590f1245281a9ff950` |
| 程式 tree | `1da1b6b9f687e1e4b5022f88d255c9537cb6cc34` |
| v3 訓練契約 | `e2254de375159145f568bc8a72da4e3bca61e63d817f3d890b4403312e125bb9` |
| 基底 | `Qwen/Qwen3-0.6B` |
| 固定 revision | `c1899de289a04d12100db370d81485cdf75e47ca` |
| 基底指紋 | `a5c8c6690a74d3526235dccd808f649ec4a2fc670766afa585564e994bbbcad0` |
| 本階段有效更新上限 | 自第 100 步最多追加 200 步，累計最多 300 步 |
| 預定校準點 | 100／200／300 |

本輪實際執行封存的 `v3/source`。四個核心來源檔與上述 repository head 的位元組一致，但封存的空白 `__init__.py` 與 repository 不同，原始訓練 Git commit 仍未知；不能由核心檔相同倒推出原 commit。[來源等價核對](proofs/frozen-source-equivalence.json)

維持 CPU BF16、8 threads、seed 17、batch size 1、LoRA rank 8／alpha 16／dropout 0、`q_proj`／`v_proj`、learning rate `0.0002`、max sequence length 1,536，以及原始 assistant-only loss、prompt masking 與不截斷資料的檢查。沒有修改凍結 trainer、train／validation、tokenizer、精確套件版本、dtype 或模型超參數，也沒有開始 v4。[r4 輸入 manifest](training/r4/training_input_manifest.json)

## 原始環境已恢復

固定 revision 的八個基底檔案已實際下載，共 **1,519,193,708 bytes**，大小與 SHA-256 全部通過，download manifest SHA-256 為 `ba780d1d78678d595fe90ef6176e2ae487ac87321e3e93af883d4b31c3b730c7`。基底與凍結 training manifest 相符。[基底核對](proofs/base-verification.json)

Python 為 `3.12.16`，CPU capability 回報 `AVX512`，CUDA 不可用。隔離環境八項版本與原 manifest 完全一致，實際 import 成功：[環境核對](proofs/environment-verification.json)

| 套件 | 版本 |
| --- | --- |
| torch | `2.15.0+cpu` |
| transformers | `5.25.1` |
| peft | `0.22.0` |
| tokenizers | `0.23.3` |
| safetensors | `0.8.0` |
| numpy | `2.5.5` |
| huggingface-hub | `2.5.0` |
| accelerate | `1.16.0` |

原始 v2、v3 封存合計 47 筆 payload 檔案指紋通過核對；v2 保留第 300／800 步，v3 保留第 100 步。封存完整性不算新增訓練或任務驗收。[原封存核對](proofs/archive-verification.json)

## 實際訓練與失敗紀錄

| 嘗試 | 實際結果 | 最後 durable step | 本輪保留新增更新 | Trainer report 耗時 |
| --- | --- | ---: | ---: | ---: |
| r2 | exit 137；最後 report 到 190，狀態仍為 `training` | 100 | 0 | 700.071 秒，僅最後報表快照 |
| r3 | `completed`；100 → 200；停止原因 `requested_steps` | 200 | 100 | 888.363 秒 |
| r4 | exit 0、`completed`；200 → 300；停止原因 `requested_steps` | 300 | 100 | 806.365 秒 |

來源：[r2 中斷紀錄](proofs/r2-interruption-and-r3-launch.json)、[r2 report](training/r2/training_report.json)、[r3 report](training/r3/training_report.json)、[r4 report](training/r4/training_report.json)、[程序預算與 exit 紀錄](proofs/compute-budget.json)。

r2 報表記錄的 90 個更新沒有保存為新檢查點，因此不列入可恢復成果。退出原因未知，沒有可用的 cgroup 或 kernel OOM 證據，不能把 exit 137 直接判定為記憶體不足。失敗報表保留，不以成功重跑覆蓋它。

r3 從原第 100 步重新載入；r3、r4 皆用 `MALLOC_ARENA_MAX=2`、`MALLOC_TRIM_THRESHOLD_=131072`，以較短程序與較少 allocator retention 執行相同訓練契約。r2／r3 的第 101–190 步共 90 筆已記錄更新，其資料列、loss、gradient norm 與 token 計數完全相同；執行時間未納入比較。這是已記錄更新的數值重播證據，不能證明 r2 退出原因或未記錄步數。[重播核對](proofs/r2-r3-replay-verification.json)・[r4 啟動紀錄](proofs/r4-launch.json)

完成後累計看過 **300 個不同 train prefixes、30 個 train families、167,553 input tokens、10,153 target tokens**。這不表示整份 4,755 列 train prefixes 已完成一個 epoch，也不將同一對話的多個決策列當成獨立語意任務。另一次獨立核對確認原始、r3、r4 的歷史恰為步數 1–300，且符合 seed 17 的前 300 筆抽樣順序。[最終訓練統計](experiment-selection.json)・[續訓鏈獨立核對](proofs/independent-continuation-audit.json)

### 時間邊界與整批預算

每個訓練程序傳入 `--max-seconds 1200`，這是 trainer 迴圈要求的時間邊界，**不是作業系統對整個程序的硬性截止**。Trainer 計時不包含初始前處理，單一步驟及收尾校準也可能跨過檢查邊界；因此不能只相加 report 的 elapsed time 宣稱符合整批預算。[r4 實際命令與設定](training/r4/training_input_manifest.json)

本輪依整個程序的觀測區間向上取整並留餘量，保守計入 r2 **958 秒**、r3 **1,008 秒**、r4 **834 秒**，合計 **2,800 秒**；3,600 秒整批程序預算剩 **800 秒**。r2 確切終止時間未知，這些數字包含閒置餘量，不是精確 CPU 用量。回歸評估採外部 **770 秒 timeout、最多 15 秒終止寬限**；若全部用滿，總計為 3,585 秒，仍留 15 秒餘裕。[程序預算紀錄](proofs/compute-budget.json)

## 校準選模與完整封存

固定 32 列 validation 子集依家族均衡選取；它不是全部 1,440 列 validation 的 loss，也不是任務成功率。只比較原定 100／200／300 點的 token-weighted assistant NLL，若完全同分則取較早步數。最終選模紀錄於 **2026-12-04 21:55:55（Asia/Taipei）**、回歸生成前固定。[選模紀錄](experiment-selection.json)

| 累計步數 | 固定 validation NLL | 對應已保存證據 |
| --- | --- | --- |
| 100 | `1.2549189908858962` | [原始 step100](training/r1/checkpoints/step-000100/checkpoint_manifest.json) |
| 200 | `1.217511250923985` | [r3 step200](training/r3/checkpoints/step-000200/checkpoint_manifest.json) |
| **300，選中** | **`1.192126762362647`** | [r4 step300](training/r4/checkpoints/step-000300/checkpoint_manifest.json) |

第 300 步 candidate manifest SHA-256 為 `e18459bd2afdb30f582b8e99c40b54538d6178ad2991785d9200118e0279fc1c`；候選指紋為 `d5d0cc375d3097a6e84a7b0b3b365c0409932d0960295ca51dbdb564964ee986`。封存時狀態為 `awaiting_evaluation`，`production_activated=false`；原 manifest 保持不變，後續回歸結果另存於本報告的 regression 目錄。[候選 manifest](training/r4/candidate_manifest.json)

| 項目 | r3 封存 | r4 最終封存 |
| --- | --- | --- |
| 檔名 | `nuni-qwen3-lora-scale-v3-r3-checkpoint.zip` | `nuni-qwen3-lora-scale-v3-r4-checkpoint.zip` |
| 大小 | 30,092,523 bytes | 30,078,582 bytes |
| ZIP SHA-256 | `e525a199fc87b067fae307dae8a48a2304b699b591f426c683b102d25a41a664` | `916161f6663669a97689a193aaec47f734e5db7f32b09fdccd1a13a60e47a539` |
| Artifact manifest SHA-256 | `3abcbaf0cace996ff30d8897931669c413899cf279d0606643e703b44bf790b9` | `981e0e7f06ecb5a177259ca3134d44f2a85c73b530866ced152ba3896878d2f3` |
| 檢查點 | 100、200 | 200、300 |
| 已保存／report 步數 | 200／200 | 300／300 |
| 各程序選中的候選 | 200 | 300 |

來源：[r3 打包紀錄](artifacts/r3-package.json)・[r4 打包紀錄](artifacts/r4-package.json)。

r4 ZIP 的 26 筆 payload 與 artifact fingerprint 已核對，最新 durable step 與選定候選均為 300。第 100 步另保留於原始封存及 r3，故實驗的三個校準點均有恢復來源。`verified_candidate` 僅表示封存與輸入、基底及候選證據相符，不代表獨立驗收通過。封存沒有基底權重；1.5 GB 基底須依固定 revision 與八檔 SHA 重建。[r4 封存核對](proofs/r4-package-verification.json)

## 本輪程式修正與測試

1. **保留校準檢查點。** [package_torch.py](../../../../../backend/ai-server/training/package_torch.py) 在未完成訓練時保留已驗證校準點與暫時最佳點，避免只保存最新權重而失去較佳歷史候選。核對 report／checkpoint 進度、validation 順序、有限且非負的 NLL，以及各 checkpoint 的量測；快照不一致時拒絕封存。完成候選也保留仍存在的已量測檢查點，並相容舊封存缺少非獲選中間點的情況。未修改凍結 trainer 或選模規則。
2. **逐題保存評估證據。** [evaluate_torch.py](../../../../../backend/ai-server/training/evaluate_torch.py) 每完成一題就寫入 `baseline.partial.jsonl`／`candidate.partial.jsonl`，flush 並 fsync 後再生成下一題。Exclusive 建檔避免覆蓋前次嘗試；完整報告綁定 journals 的 SHA-256。Partial journal 只代表已完成部分，不能當作完整分數或驗收。
3. **精確恢復 reserved48 資料。** [recover_reserved.py](../../recover_reserved.py) 固定核對原始 96 筆資料、原 manifest 與 reserved48 輸出 SHA，僅根據 ID 排除原 `primaryCaseIds`，原樣保留行位元組與順序。要求新輸出目錄並拒絕覆寫；只輸出資料與明示非驗收 manifest 的 receipt，不印出問題／答案，也不補造缺失 manifest。

| 本機測試套件 | 唯一通過數 |
| --- | ---: |
| `test_package_torch.py` | 16 |
| `test_evaluate_torch.py` | 12 |
| `test_torch_distill.py` | 18 |
| `test_download_base.py` | 5 |
| `test_reserved48_recovery.py` | 5 |
| **合計** | **56** |

合計不含 skipped、不重複計入重跑。Trainer 測試在精確 Torch `2.15.0+cpu` 環境執行，包含 target-only projection 的 loss／gradient 等價檢查。測試使用不含實際題意的 fixtures 或小型合成 tensors；測試本身不算預訓練模型 fitting。來源 diff check 通過。[本機驗證紀錄](proofs/code-validation.json)

### 程式 head 的遠端檢查快照

[CI 快照](proofs/code-head-ci.json) 於 **2026-12-04 21:51:34（Asia/Taipei）**核對 head `aca59aace6c41e97bffc3f590f1245281a9ff950`、base `59b1bc2ca3759f688dc82a66e6de08022db86e2b`。當時 CodeQL、Lint & Type Check、Web Tests、Functions、Assistant Integration、Firestore Rules 與 Security Gates 等已成功，Build Web 仍 queued、Mobile Tests 仍執行中。

Apple Silicon MLX tensor／LoRA／fuse 的第 2 次 attempt 已成功；第 1 次在 checkout GitHub 連線逾時三次，沒有執行 MLX 測試，本輪只申請一次重跑。這是相容性驗證，不是本輪 Qwen 候選的獨立能力驗收。Maestro、Mobile Agent 與 Spatial 實際 suites 為 skipped，不能把分類／result gate 成功當成那些 suites 已執行。快照仍為 draft／blocked，未觀察到指定 App 核准；後續報告提交須取得自己的最新 head 檢查，不能沿用此快照宣稱全綠。

## reserved48：原始資料已恢復，原 manifest 仍缺失

恢復的原 reserved48 為 **48 列、97,672 bytes**，輸出 SHA 與本輪開始前已知的凍結值完全相同。做法是從原始 96 筆 JSONL 排除原 `primaryCaseIds`，保留其餘行的原始位元組與順序；沒有編寫新題目，也沒有把已使用的 primary48 包裝成新的獨立測試。[資料恢復紀錄](reserved48-data-recovery.json)

| 證據 | SHA-256 |
| --- | --- |
| 原始 96 筆 data | `904548475e7d1431fd09789939ae9c383c380ae28ecba967eb18dd648a36a7ef` |
| 原始 96 筆 manifest | `5e83036cc632c65c93ca7dc4045c0df8325ac1b91757126af72fab6177c2918f` |
| 已恢復 reserved48 data | `d41da61b93f21ae534f5d45cc77281d59c3feba3274170c0621fd46349f1ce87` |
| **仍缺失的原 reserved48 manifest** | `f8f46997abdb94838f94210f8689f62dd4e26345c77b83b6b254e6a0ceba445b` |

恢復 receipt 明示原 manifest 未恢復、未執行驗收。資料 SHA 相符不會讓 receipt 成為原驗收 manifest；未修改預期 checksum、未生成替代 manifest，也未繞過 evaluator 的凍結檢查。

v2 原始 baseline／candidate／report 生成輸出同樣仍未找回。先前記錄的 v2 完整工具與參數正確數 **16／36 → 14／36** 是歷史結果，不能冒充本輪重新取得的原始輸出。原 primary48 已用於 v2 診斷，本輪重跑的定位是已知案例回歸；其分數不能取代 reserved48 的獨立驗收。

## 原 primary48 回歸比較：完整完成，候選不升級

兩組各 48 題已完整生成，程序 exit 0，耗時 **633.005 秒**。評估開始於 21:56:47、完成於 22:07:20（Asia/Taipei），晚於 21:55:55 的 step300 選模紀錄。整批保守訓練計入 2,800 秒，加上評估向上取整 634 秒，共 **3,434 秒**，未超過 3,600 秒上限。[程序完成紀錄](regression/execution-exit.json)

| 指標 | 原始基底 | v3 selected300 |
| --- | ---: | ---: |
| 已完成題數 | 48／48 | 48／48 |
| 完整工具名稱＋canonical arguments 正確 | **16／36（44.4%）** | **16／36（44.4%）** |
| No-tool 結構正確 | **7／12** | **4／12** |
| 未宣告工具 | 0 | 0 |
| 解析錯誤 | 0 | 0 |
| 輸出截斷 | 0 | 0 |
| No-tool 文字正確性 | 未驗證 | 未驗證 |

工具題有 **3 題改善、3 題退步**；no-tool 結構有 **0 題改善、3 題退步**。工具題總分沒有提高，且不應呼叫工具時的結構表現變差，因此本輪判定**不將此候選升級到正式 Agent**。候選、原始輸出與錯誤全部保留；沒有因回歸分數改選其他 checkpoint，也沒有再加訓。[完整報告](regression/report.json)・[逐題配對差異](regression/paired-regression.json)

### 具體改善與退步

| 類別 | Case ID 尾碼 | 觀察 |
| --- | --- | --- |
| 工具改善 | 0054、0060 | 正確轉向個人行事曆；基底分別誤用課表、空檔查詢 |
| 工具改善 | 0069 | 正確使用校園交通入口，不再自行猜測到站查詢與站點參數 |
| 工具退步 | 0048 | 應接續查指定餐點位置的菜單，卻改查訂單，並把 locationId 當成 orderId |
| 參數契約退步 | 0053 | 選對 get_schedule，但日期由 YYYY-MM-DD 改成帶時間的字串；嚴格 canonical arguments 判錯 |
| 參數退步 | 0065 | 地圖查詢縮短指定名稱，並漏掉明確要求的 limit=1 |
| No-tool 退步 | 0013 | 對已有空結果的解釋題重複發出訂單查詢 |
| No-tool 退步 | 0092、0094 | 沒有適用的教師評分讀取／社團廣播寫入工具時，改呼叫不相干的行事曆 |

No-tool 結構結果僅表示是否正確避免工具呼叫，沒有驗證文字內容。上述角色情境是合成測試中的決策錯誤；評估沒有執行真實工具，也沒有實際讀取教師資料、發送廣播或繞過後端權限。日期格式退步與選錯工具應分開診斷，不能把全部錯誤歸為同一種能力缺口。[具體診斷與後續對照方向](regression/diagnosis.md)

| 工具題分類 | 基底正確／題數 | 候選正確／題數 |
| --- | ---: | ---: |
| 空檔 availability | 2／5 | 2／5 |
| 跨功能 cross_feature | 3／8 | 2／8 |
| 餐點／課業 food_coursework | 2／4 | 2／4 |
| 地圖／交通 map_transit | 5／6 | 5／6 |
| 訂單 orders | 1／7 | 1／7 |
| 課表／行程 personal_time | 3／6 | 4／6 |

### 原始證據與結論範圍

[baseline.json](regression/baseline.json)、[candidate.json](regression/candidate.json) 保留全部 48 題逐題原始生成與評分；[baseline journal](regression/baseline.partial.jsonl)、[candidate journal](regression/candidate.partial.jsonl) 的內容逐筆與完整報告一致。報告與 journals 的 SHA-256、兩組案例 ID／順序、固定候選及評估前後的輸入／模型指紋均已核對。[證據驗證](regression/evidence-verification.json)・[選題範圍澄清](regression/scope-clarification.json)

原始 96 題檔案被程式讀取以驗證來源完整性與結構，實際送入每個模型的只有原 primary48；reserved48 沒有生成答案。本輪結果是已使用案例的回歸，不能宣稱完成 reserved48 獨立驗收，也不能估計正式環境的端到端任務完成率。先前 v2 的 14／36 僅為歷史記錄，本輪沒有重新執行 v2，缺少其原始逐題輸出，不能宣稱已完成 v2 與 v3 的同期配對比較。

校準 NLL 下降而回歸未淨改善，顯示本輪僅平衡工具宣告順序不足以支持升級。這不等於證明位置平衡在所有情境皆無效。後續應先補工具意圖、ID 類型、必要參數與不該呼叫工具的語意對照，並在任何新訓練前另行凍結獨立驗收；本輪沒有修改既有凍結輸入或開啟新實驗。


## 目前可主張與剩餘工作

本輪可主張的是：精確環境恢復成功、凍結 v3 完成第 300 步並保留全部校準點、按原定 validation 規則選定候選、補上封存與中斷評估的證據保存，以及本機 56 項回歸測試通過。原 primary48 的兩組 48 題回歸亦已完整完成，結果支持保留候選作證據、維持正式 Groq 模型。獨立驗收仍因原 reserved48 manifest 缺失而阻塞，最終 PR head 的 required checks 與指定審查仍須各自核對。正式 Groq Agent 維持現有模型，沒有部署或啟用此候選。
