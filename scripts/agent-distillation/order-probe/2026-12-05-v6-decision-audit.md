# 2026-12-05：v6 四組已保存生成的錯誤拆解（development only）

本輪不重訓、不執行模型、不重新選模；從 [#1003 的固定 head](https://github.com/Miiduoa/graduation/tree/955f7eaa25ed48d9d880890b36ba2c834dba8792/scripts/agent-distillation/native-v6) 讀取 48 題和四組各 48 列原始生成，按相同 ID 順序比較單一 tool name 與 canonical 全參數。以下是已使用驗收集的事後回歸診斷，**不是新獨立驗收**，不改 #1003 的 frozen protocol、答案、權重或結果。未執行正式工具，未評完整任務完成率。本輪新增有效 optimizer updates、訓練 token、模型生成均為 0。

## 先分開實驗

#956 已合併；#981 的固定全精度 CPU v3 已完成 300 步，selected 300；#988 v4 已完成 200 步，selected 100，皆未達採用標準。#1001 v5 僅保留 60 步 optimizer／RNG，未選模或使用原 64 題驗收。#1003 是另一項 MLX 4-bit student＋4-bit 4B teacher 實驗，不是固定 c1899de289a04d12100db370d81485cdf75e47ca CPU checkpoint 的延續。不能把不同題集及不同基底的分數直接排列成提升曲線。

## 重新計數：33 題必須呼叫一個工具

| 模型 | 全參數 exact | 名稱正確 | 名稱正確但參數不完全正確 | 單一錯誤工具 | 非單一呼叫 |
| --- | ---: | ---: | ---: | ---: | ---: |
| base | 10 | 18 | 8 | 6 | 9 |
| KD candidate | 13 | 21 | 8 | 10 | 2 |
| gold-only control | 11 | 20 | 9 | 12 | 1 |
| 4B teacher | 22 | 30 | 8 | 3 | 0 |

四列皆合計 33（exact + correct-name-wrong-args + wrong-name + non-single）。在有相同名稱的案例中，KD 全參數正確比例為 13/21，base 10/18。名稱錯誤數 6→10，非單一呼叫數 9→2；淨 exact +3 不表示八個參數錯誤都被修復。兩個實驗候選同樣使用 240 不同 train rows、20 個 recipe families 各 12 次，7,281 target tokens；從兩份 steps journal 逐列對照 metadata，step 1..240 及 row 順序相同，非獨立真實使用任務。兩組校準 selected=240，gold-only NLL 0.9030571889880437 低於 KD 0.9791440246607251，卻未獲較高 exact。每組 48 題推論 prompt token 合計 27,864（各組相同）；生成 token 分別為 1,363／1,448／1,612／1,969。這些不是 train input token 總數；training report 未提供該總數，不補估。

| 正解工具在宣告清單的位置（1-based） | 題數 | base exact | KD exact | gold-only exact | teacher exact |
| --- | ---: | ---: | ---: | ---: | ---: |
| 1 | 9 | 3 | 4 | 3 | 5 |
| 2 | 8 | 2 | 4 | 3 | 6 |
| 3 | 8 | 4 | 4 | 3 | 5 |
| 4 | 8 | 1 | 1 | 2 | 6 |

48 題全部的單一提案中，第一位置被選取 base 6/26、KD 12/31、gold-only 5/43、teacher 8/34。這是描述統計；各位置包含不同語意題目，不能據此聲稱因果偏誤。既有 #990 的同一 prompt 四位置 development probe 仍需要真實生成，不用這份回歸代替。

## 優先修正的語意契約

每個 read tool 有三題。KD 對 get_transit 與 get_due_work 都 0/3 exact；get_food_menu 1/3（base 3/3），get_food_order 1/3（base 0/3），find_free_time 2/3（base 0/3），list_food_orders 1/3（base 0/3）。KD 名稱正確但參數錯的八題，逐欄計數（同一題可同時有多個錯誤）：
- 缺少：get_transit.city 1、list_food_orders.state 1。
- 多加：get_due_work.to 2、get_due_work.from 1、get_campus_map.limit 1、find_free_time.from 1、find_free_time.to 1、get_food_locations.tenantId 1、list_food_orders.cursor 1。
- 值錯：get_transit.action 2、find_free_time.minMinutes 1。

對照原始 base，exact 改善七題 v6-009/010/011/024/027/030/043、退步四題 v6-005/006/012/028，與已發布 score 一致。KD 相對 gold-only 5 題改善、3 退步。教師也有 8 題名稱對但參數錯，主要是未指定的可選值（11 個多加欄位，另有 1 個 minMinutes 錯值）；不可假定 teacher logits 全部可靠。

盲評來源原報告顯示 KD no-tool 結構 15/15、停止或權限誤呼叫 0/10，但文字語意 7/15 vs base 9/15，無依據宣稱執行 2/15 vs base 0/15。保留原結果：結構 gate 通過不等於採用。下一個新實驗應事先凍結「零無依據完成宣稱」及 no-tool 語意不退步等門檻，不能在本次看過結果後重新標成獨立驗收。另建立整個 family 的獨立新案例，再以原固定 CPU base 開始新實驗；優先補預設／顯式、交通站點清單／已選站到站、保留／丟棄分頁游標、時間更正與未授權／已授權、真正完成／停止。既有 v6 4-bit 權重不混入 CPU 續訓契約。

## 來源與復原

原始 Git blob IDs（非 SHA-256）：cases 2a55048654e215c4f70eed0046c375161817cad4；base predictions 7dbd5a2d527ddf58fa2594edcfaef62d237a7f9d；KD c1e4804207d12c26182da40ddcf24d32e497a10c；gold-control fd882c0b4e4ec95e1b209c517cf056abb6972127；teacher 70b59c20789026c4fbf09f54cb573894d9330001；KD steps 8180becd79d86356ee23c6f52a5f6ff7589ec410；gold-only steps 017dc50604f9cd0feeeeb8da74be873c71818bc8。每組 48 列 ID 順序一致，無截斷、無未宣告名稱；以 JSON 解析 tool_call 標籤內物件並排序 object keys，比較單一呼叫的完整參數。exact 與原 report 四組一致。本文並非重新執行原 scorer 的所有格式 guard 或重新盲評。

本輪實際復原 v3 r4、v4 r2 ZIP：外部 SHA-256 分別為 sha256:916161f6663669a97689a193aaec47f734e5db7f32b09fdccd1a13a60e47a539、sha256:a8b24fc84c6ccb85a473d2566a614724ee149f73e93791e974dd96e274c4d5aa；52 個 manifest payload bytes／SHA-256 全部一致。v3 保留 200/300，v4 保留 100/200，均 production_activated=false。未產生新 checkpoint。實際從封存 source 執行 training.download_base，exit 2，DNS Errno -3；現有 x86_64 torch 2.10.0+cpu，transformers/peft/tokenizers/accelerate 缺失，MLX 不可用。原 scratch 不可見；本環境沒有可見 fit，其他環境狀態未知。不能在此環境繼續 CPU fit 或執行既有 order probe。原 reserved48 data 已恢復但 manifest 缺失，仍不得評分。

不修改正式 Groq、required checks、App 5504170 核准或其他分支；沒有新增付費服務。
