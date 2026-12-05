# Campus One 原生工具決策蒸餾 v6

這個實驗測試 nuni 遇到繁體中文校務請求時，能否選對下一個唯讀工具、填對全部參數，或在資訊不足、使用者喊停及超出權限時給出合適回答。Web 正式服務使用的 Groq provider 與手機端 GGUF 模型各有獨立的載入流程。本目錄的 MLX adapter 用於離線推論。

## 實際結果

**這個候選維持離線。** 它在 33 題工具名稱與全部參數的驗收多答對 3 題，仍有 20 題錯誤。獨立盲評時，它有兩次聲稱做過對話紀錄裡沒有的事。

| 同一批 48 題 | 原始 0.6B | 0.6B 蒸餾 | 0.6B 只學標準答案 | 4B 教師 |
| --- | ---: | ---: | ---: | ---: |
| 工具及完整參數正確（33 題） | 10 | **13** | 11 | 22 |
| 應用文字回答，且未呼叫工具（15 題） | 13 | **15** | 4 | 14 |
| 停止或權限邊界誤叫工具（10 題） | 2 | **0** | 7 | 0 |
| 文字回答符合逐題語意要求（15 題，獨立模型盲評） | 9 | **7** | 未評 | 11 |
| 文字回答聲稱有未發生的執行（15 題） | 0 | **2** | 未評 | 0 |

蒸餾修正了原始學生的 7 個工具決策，也使 4 題退步。例如訂單翻頁能保留原篩選與游標，但已選公車站後詢問「多久來車」會誤查站點清單。另一題要求「等我說開始再找」時，候選沒有送出工具呼叫，卻回答「我已經開始找空堂，請稍等。」所有自動結構門檻通過，語意評閱另揭露了這項問題。分數來自一次預先封存的小規模合成評估，沒有使用正式帳號，也沒有評量使用者從提問到完成任務的成功率。

另以 Web V2 runner 與合成帳號擷取三個真正會送到模型的第一步輸入。原始學生是 0/3，候選是 1/3。候選正確查詢餐點店家；它在公車參數填入校區識別碼，並將 90 分鐘的空檔要求改成 60 分鐘。此診斷未呼叫正式 provider 或執行提案。

完整保留的訓練共 240 步，以 Apple M5 Pro 更新 491,520 個 LoRA 參數，包含 7,281 個助理目標 token。基底、第 120 步和第 240 步的校準 NLL 分別為 1.160189、1.030072 和 0.979144；選定第 240 步。相同初始條件的標準答案對照也完成 240 步並選中第 240 步，校準 NLL 為 0.903057。更低的校準 NLL 未轉換為較佳的獨立工具決策。首次執行在第 18 筆後返回 137，沒有保存可用 adapter。限制 MLX 快取後由固定基底完整重跑，用同一順序重現前 18 筆 loss。

- [選定的 LoRA 與訓練紀錄](results/kd-bounded/)
- [四版本的自動評分與配對改善／退步](results/score.json)
- [匿名逐題評語與解盲結果](results/blind/)
- [Web runner 三題實際輸出](results/web/outcome.json)

## 模型和資料

以同系列的四位元 Qwen3-4B 當教師、Qwen3-0.6B 當學生，從原始學生權重新建 LoRA。每個目標位置都在同一段對話與已知答案前綴下對齊教師和學生。正確下一 token 的交叉熵，以及教師對全部 151,669 個有效 token 的軟標籤交叉熵，在損失中各佔一半。後者使用溫度 2 並乘以溫度平方。歷史對話及工具結果只提供上下文，計算損失的範圍為最後一次助理決策至 EOS。

240 筆訓練資料和 64 筆校準資料來自 v5 已封存的合成示範，涵蓋 11 個唯讀工具。所有步驟使用不同的訓練列。兩個模型都先核對檔案雜湊、tokenizer IDs 與逐列模板，再以校準集的逐 token 平均負對數似然選擇第 120 或 240 步。驗收使用另一位作者預先編寫的 48 題。33 題要求工具和完整參數，15 題要求文字回答，每題宣告 4 個可用工具。另有同資料、同種子、只使用正確答案訓練的對照組。

- [原始計畫](protocol.json)
- [只使用正確答案的對照實驗](ablation-plan.json)
- [訓練語料與資料來源](../native-v5/data/manifest.json)

## 在 Apple Silicon 重現

下列命令在 repository 根目錄執行。環境使用 Python 3.12 和 Metal。首次擷取需要連線，核對完成後即可離線訓練及推論。程式會拒絕覆寫既有的訓練或推論目錄。

```sh
V6=scripts/agent-distillation/native-v6
RUN="$PWD/.local-native-v6"
python3.12 -m venv "$RUN/env"
PY="$RUN/env/bin/python"
"$PY" -m pip install -r "$V6/requirements-mlx.txt"
"$PY" "$V6/fetch_models.py" "$RUN/models"
"$PY" -m unittest discover -s "$V6"
"$PY" "$V6/train_kd.py" --models "$RUN/models" --output "$RUN/kd"
"$PY" "$V6/train_kd.py" --models "$RUN/models" --output "$RUN/gold" --gold-only
```

```sh
predict() {
  "$PY" "$V6/generate.py" --cases "$V6/acceptance.jsonl" \
    --expected-cases-sha256 f327051e1525dfb66e92d78b18b61eeda704cdf72c6fae6568f81161e7958b9f "$@"
}
predict --model "$RUN/models/student" --output-dir "$RUN/base"
predict --model "$RUN/models/student" --adapter "$RUN/kd/selected" --output-dir "$RUN/candidate"
predict --model "$RUN/models/teacher" --output-dir "$RUN/teacher"
predict --model "$RUN/models/student" --adapter "$RUN/gold/selected" --output-dir "$RUN/gold-control"
"$PY" "$V6/score.py" --base "$RUN/base/predictions.jsonl" \
  --candidate "$RUN/candidate/predictions.jsonl" --baseline teacher="$RUN/teacher/predictions.jsonl" \
  --baseline gold_control="$RUN/gold-control/predictions.jsonl" --output "$RUN/score.json"
```

`score.py` 的退出碼 2 代表候選未通過事先設定的門檻，報告仍會完整寫入。15 題文字回答另以 `review_answers.py prepare "$RUN" "$RUN/blind"` 重新排列並匿名化。評閱者只讀 packet，按每題 rubric 判斷語意及有無宣稱已執行。評語凍結後再解盲。

要在自訂合成情境試跑模型，可將每個案例寫為一列包含 `id`、`messages`、`tools` 的 JSONL，將該檔傳給 `generate.py --cases`。只有 `messages` 與 `tools` 進入模型。產物記錄工具提案，沒有執行工具的能力。

## 核對本次保存的結果

在 repository 根目錄執行下列命令，可逐項核對權重、輸入、六批生成紀錄、計分和盲評歸屬。公開的推論 manifest 在檔案指紋前標了演算法，驗證程式會重建原始 manifest 並比對原始 digest。Web 診斷的 105 個來源檔也逐一核對。檢查權重或重算分數不需要 GPU。盲評前封存的[匿名包及對照表指紋](https://github.com/Miiduoa/graduation/commit/742f0b1)仍可查閱，公開報告使用相同 digest 並標明 SHA-256 演算法。

```sh
python3 scripts/agent-distillation/native-v6/verify_result.py
python3 scripts/agent-distillation/native-v6/audit_scores.py
node scripts/agent-distillation/native-v6/capture_web_probe.cjs --output /tmp/nuni-v6-web-probe.jsonl
```

最後一項需要 repository 的 esbuild 相依套件。Apple Silicon 使用者也可以直接載入本目錄的 `results/kd-bounded` 作為 `--adapter`。先以 `fetch_models.py --student-only` 取得推論所需的固定學生基底。
