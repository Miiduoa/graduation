# Native v4 與線上 Agent 的接線狀態

本頁依訓練前來源 commit `57c0b0f66f40a0ed74a3ebbd05c8c8deac31108f` 的程式做唯讀核查。沒有讀取部署環境變數的值，以下描述可核對的程式路徑與預設；不能代替部署實況證據。

## 目前模型呼叫路徑

| 元件 | 程式來源 | 模型來源／預設 |
| --- | --- | --- |
| Web V2 | `apps/web/src/lib/nuni/assistantV2/handler.ts` → `groq.ts` 的 `createProviderModel()` | 主路徑指定 Groq `openai/gpt-oss-120b`；備援為 Cloudflare endpoint，預設 `@cf/openai/gpt-oss-120b` |
| Python AI-server | `backend/ai-server/config.py`、`llm_client.py` | 透過 Ollama 或 OpenAI-compatible HTTP；provider 預設 Groq，模型預設 `qwen/qwen3-32b`，本機 Ollama 預設 `qwen3:8b` |
| 既有自訓練流程 | `backend/ai-server/self_training/growth_engine.py` | 候選停在 `awaiting_evaluation`，不自動替換 runtime adapter |

這些 provider 路徑沒有載入本輪固定 Qwen3-0.6B 基底與 `selected/adapter_model.safetensors` 的分支。保存 LoRA、完成 fitting 或通過離線評估，都不會自行改變上述 Web 模型呼叫。

## 可採用候選需要的最小接線

1. 先完成固定資料、基底、權重及 evaluator 身分驗證，以及預先封存的新題驗收。未通過的候選留作實驗證據。
2. 建立可載入精確 base revision 與選定 LoRA 的推論服務；服務啟動時驗證 candidate manifest 與 adapter hashes，沿用 native tokenizer template。
3. 在 Web V2 的 `Model` 介面增加明確可選的 native provider，傳遞既有 `messages/tools`，解析原生工具呼叫成同一種回應結構，再由既有 runner、參數驗證與帳號授權處理實際執行。
4. 以相同工具協定做端到端測試，確認停止、追問、跨工具結果引用、錯誤回復及實際服務時間，再依發布流程採用。

Python 舊 `tool_planner` 的工具包含 `createFoodOrder` 等另一套名稱；本輪訓練目標是 Web 的 11 個 read schemas。單純更換 AI-server 的模型名稱，不能證明兩套工具協定已接通。

本輪的 fitting 與獨立生成會另外記錄結果。本頁沒有宣稱新模型已啟用、已部署或已改善正式流量。
