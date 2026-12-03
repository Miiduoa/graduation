/**
 * Type-only contract for assistant tools (plan / execute / verify).
 * Design: docs/assistant/2026-12-03-tool-protocol.md
 *
 * This file adds no runtime behaviour and is intentionally not re-exported from
 * the package index yet. Existing calendar execution code is unchanged.
 */

export type AssistantToolRisk = 'read' | 'write';

export type AssistantToolSourceRef = {
  /** Human-readable source label, e.g. a course platform or a manual import. */
  label: string;
  /** ISO 8601 instant of the last successful read. */
  updatedAt: string;
};

export type AssistantToolContext = {
  schoolId: string;
  /** Platform or school account scope; never derived from request text. */
  accountScope: string;
  conversationId: string;
  now: () => Date;
};

export type AssistantToolConfirmation = {
  planId: string;
  /** Must equal the digest of the reviewed arguments. */
  argsDigest: string;
  confirmedAt: string;
};

export type AssistantToolPlan<Args, Preview> = {
  planId: string;
  /** Fixed when the preview is created; a retry never mints a new ID. */
  mutationId: string;
  /** The reviewed arguments, exactly as shown to the user. */
  args: Args;
  argsDigest: string;
  preview: Preview;
  sources: readonly AssistantToolSourceRef[];
  expiresAt: string;
};

export type AssistantToolVerifyResult<Receipt> =
  | { status: 'verified'; receipt: Receipt }
  | {
      status: 'absent' | 'conflict';
      /** Only a retry of the same token, arguments and mutation ID is allowed. */
      retryable: boolean;
      /** Describes the original confirmation, never a new authorization. */
      authorizationValid: boolean;
    }
  | { status: 'revoked'; alreadyRevoked: boolean };

export type AssistantReadTool<Args, Result> = {
  name: string;
  risk: 'read';
  parseArgs(raw: unknown): Args;
  read(args: Args, ctx: AssistantToolContext): Promise<{
    result: Result;
    sources: readonly AssistantToolSourceRef[];
  }>;
};

export type AssistantWriteTool<Args, Preview, Receipt> = {
  name: string;
  risk: 'write';
  /** JSON data only: implementations must not execute getters. */
  parseArgs(raw: unknown): Args;
  /** Must have no side effects. */
  plan(args: Args, ctx: AssistantToolContext): Promise<AssistantToolPlan<Args, Preview>>;
  /** Runs only after confirmation; success of this call is not completion evidence. */
  execute(
    plan: AssistantToolPlan<Args, Preview>,
    confirmation: AssistantToolConfirmation,
    ctx: AssistantToolContext,
  ): Promise<void>;
  /** Read-only read-back; the only source of a verified receipt. */
  verify(
    plan: AssistantToolPlan<Args, Preview>,
    ctx: AssistantToolContext,
  ): Promise<AssistantToolVerifyResult<Receipt>>;
  parseReceipt(raw: unknown, plan: AssistantToolPlan<Args, Preview>): Receipt;
  /** Only for proposals that have not been executed. */
  revoke?(
    plan: AssistantToolPlan<Args, Preview>,
    ctx: AssistantToolContext,
  ): Promise<AssistantToolVerifyResult<Receipt>>;
};

export type AssistantTool<Args, Preview, Receipt, Result = never> =
  | AssistantReadTool<Args, Result>
  | AssistantWriteTool<Args, Preview, Receipt>;

/** Identity helper that keeps tool definitions type-checked at the call site. */
export function defineAssistantWriteTool<Args, Preview, Receipt>(
  tool: AssistantWriteTool<Args, Preview, Receipt>,
): AssistantWriteTool<Args, Preview, Receipt> {
  return tool;
}

export function defineAssistantReadTool<Args, Result>(
  tool: AssistantReadTool<Args, Result>,
): AssistantReadTool<Args, Result> {
  return tool;
}
