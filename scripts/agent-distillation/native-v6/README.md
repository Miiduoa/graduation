# Campus One 原生工具決策蒸餾 v6

這個實驗測試 nuni 遇到繁體中文校務請求時，能否選對下一個唯讀工具、填對全部參數，或在資訊不足、使用者喊停及超出權限時給出合適回答。Web 正式服務使用的 Groq provider 與手機端 GGUF 模型各有獨立的載入流程。本目錄的 MLX adapter 用於離線推論。

## 模型和資料

以同系列的四位元 Qwen3-4B 當教師、Qwen3-0.6B 當學生，從原始學生權重新建 LoRA。每個目標位置都在同一段對話與已知答案前綴下對齊教師和學生。損失為兩項的等權平均：正確下一 token 的交叉熵，以及教師對全部 151,669 個有效 token 的軟標籤交叉熵。後者使用溫度 2 並乘以溫度平方。歷史對話及工具結果只提供上下文，計算損失的範圍為最後一次助理決策至 EOS。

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
