# 助理工具協定設計：plan / execute / verify

> 狀態：設計草案，尚未實作。對應 `docs/REDESIGN.md` 的「工具協定」。現行行事曆流程見 `2026-11-07-verified-execution.md`。

## 為什麼要泛化

目前「確認後寫入、讀回才算成功」只在 `calendar.create` 落地（`packages/shared/src/assistantExecution.ts` 的收據驗證器）。其他工具若各自重做一套，會重複實作驗證、冪等與失敗復原。本協定把現有原則抽成每個工具都必須遵守的介面。

## 從現有行為得出的原則

1. 沒有確認不寫入；單一 `confirmed: true`、HTTP 200 或模型文字都不是完成證據。
2. 完成證據只能由儲存層讀回產生，驗證器只驗格式與一致性。
3. 同一個 `mutationId` 重送不得產生第二筆；結果不明時只做原 ID 唯讀核對。
4. 撤銷只限未執行提議；已派送而結果不明的寫入不能說成已撤回。
5. 憐證以帳號、校園、對話與參數摘要綁定，跨帳號或跨校的晚到結果不得顯示。
6. 成功範圍要說清楚：「行程已保存」不等於作業已繳交。

## 介面草案

```ts
type ToolRisk = 'read' | 'write';

interface ToolContext {
  schoolId: string;
  accountScope: string;        // 平台帳號或校園帳號，不從請求文字推得
  conversationId: string;
  now: () => Date;
}

interface ToolPlan<Args, Preview> {
  planId: string;
  mutationId: string;          // 預覽順序就固定，之後不再產生新 ID
  args: Args;                  // 原始審閱參數
  argsDigest: string;          // 綁定確認 token
  preview: Preview;            // 完整預覽：日期、起訖時間、名稱、衝突
  sources: SourceRef[];        // 資料來源與更新時間
  expiresAt: string;           // 現行為五分鐘
}

type VerifyResult<Receipt> =
  | { status: 'verified'; receipt: Receipt }
  | { status: 'absent' | 'conflict'; retryable: boolean; authorizationValid: boolean }
  | { status: 'revoked'; alreadyRevoked: boolean };

interface AssistantTool<Args, Preview, Receipt> {
  name: string;                // 例如 'calendar.create'
  risk: ToolRisk;
  parseArgs(raw: unknown): Args;                       // 嘗試 JSON data only，不執行 getter
  plan(args: Args, ctx: ToolContext): Promise<ToolPlan<Args, Preview>>;   // 無副作用
  execute(plan: ToolPlan<Args, Preview>, confirmation: Confirmation, ctx: ToolContext): Promise<void>;
  verify(plan: ToolPlan<Args, Preview>, ctx: ToolContext): Promise<VerifyResult<Receipt>>;  // 唯讀讀回
  parseReceipt(raw: unknown, plan: ToolPlan<Args, Preview>): Receipt;      // 對應 parseAssistantCalendarReceipt
  revoke?(plan: ToolPlan<Args, Preview>, ctx: ToolContext): Promise<VerifyResult<Receipt>>;
}
```

`read` 工具只需要 `plan`（直接回傳結果與來源），不需要 `execute` 與 `verify`。

## 與現有程式的對應

| 協定 | 現有對應 |
|---|---|
| `parseArgs` | `parseAssistantCalendarEvent` |
| `parseReceipt` | `parseAssistantCalendarReceipt`、`parseAssistantCalendarExecutionResult` |
| `verify` 的狀態 | `AssistantCalendarReceipt`（verified）、`AssistantCalendarCheck`（absent／conflict）、`AssistantCalendarRevocation`（revoked） |
| `verify` 的 HTTP 入口 | `POST /api/nuni/assistant/reconcile` |
| 建立收據 | `createAssistantCalendarReceipt`（只能在讀回後呼叫） |

遷移時 `calendar.create` 是第一個工具：行為不變，只是包成上述介面。`operation` 欄位由固定字串改為工具名稱，收據 `version` 需要升版並保留舊版解析。

## 遷移步驟

1. 在 `packages/shared` 新增型別與一個共用的 registry（僅型別與 helper，不改行為）。
2. 把 `calendar.create` 包成 `AssistantTool`，原有 615 項測試需原樣通過，不得減弱斷言。
3. 新增工具契約測試：未確認不寫、同 ID 不重複、回應遺失可恢復、跨帳號隔離，對所有工具一體適用。
4. 讀書計畫保存（現有 saved plan）改用同一協定，驗證「共用協定」可行。
5. 其他寫入工具再逐一遷移。不支援代辦的服務不註冊為工具，只保留連結入口。

## 驗收

- 現有 shared 收據契約、Web V2、手機 Agent 相關測試全數通過。
- 工具契約測試對 registry 中每一個寫入工具都執行。
- 型別檢查沿用 `noUncheckedIndexedAccess` 與 `exactOptionalPropertyTypes`。
- 這些是受控回歸證據，不等於正式環境的使用者任務完成率。

## 待決議

- `plan` 是否需要持久化（目前手機回執只保留在對話生命週期，後續由 mobile-task-recovery 補上 journal）。
- 跨工具的批次執行如何表示部分成功（現行為：遇到不明結果就停止後續寫入）。
