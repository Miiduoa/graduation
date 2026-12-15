if (typeof window !== 'undefined') throw new Error('Server only');

import type { ActionRisk, ActionRole } from '../registry';

export type JsonValue =
  | string
  | number
  | boolean
  | null
  | JsonValue[]
  | { [key: string]: JsonValue };

export type JsonObject = { [key: string]: JsonValue };

export type PlanStep = {
  stepId: string;
  /** Id of an action in the action catalog. */
  actionId: string;
  args: JsonObject;
  /** Ids of earlier steps that must have completed first. */
  dependsOn?: string[];
};

export type Plan = {
  runId: string;
  steps: PlanStep[];
};

/** Short-lived end-user credentials for APIs that act as the user's own client identity. */
export type RunCredentials = {
  firebaseIdToken?: string;
};

export type RunContext = {
  userId: string;
  schoolId: string;
  roles: ActionRole[];
  /** The user's own Platform session. Passed through to handlers; never elevated or swapped. */
  session: string;
  env: Record<string, string | undefined>;
  now: () => number;
  /**
   * Passed through to handlers only. Never logged, stored, audited or sealed into a run token.
   */
  credentials?: RunCredentials;
  /** Request-scoped cancellation; used when the executor is not given its own signal. */
  signal?: AbortSignal;
};

/** A JSON Schema object describing an action's arguments, used for the planner tool definition. */
export type JsonSchema = { readonly [key: string]: unknown };

export type ConfirmationPreview = {
  title: string;
  /** One plain Traditional Chinese sentence describing exactly what will happen. */
  effect: string;
  details: { label: string; value: string }[];
  tone: 'neutral' | 'caution';
};

export type ExecuteOptions = {
  /** Undefined when the action's idempotency strategy is "none". */
  idempotencyKey: string | undefined;
  signal: AbortSignal;
};

export type ExecuteOutcome = {
  result: unknown;
  /** Opaque handler token that undo() understands. Only honoured for actions with inverse undo. */
  undoToken?: string;
};

export interface ActionHandler {
  readonly actionId: string;
  /** Required by the handler registry; optional here for backwards compatibility. */
  readonly inputSchema?: JsonSchema;
  /**
   * Validates and normalizes raw arguments. Must be deterministic: the parsed value is hashed
   * and bound into confirmation tokens. Throws ExecutionError code 'invalid_args' on bad input.
   */
  parseArgs?(raw: unknown): JsonObject;
  execute(args: JsonObject, ctx: RunContext, options: ExecuteOptions): Promise<ExecuteOutcome>;
  preview?(args: JsonObject, ctx: RunContext): Promise<ConfirmationPreview>;
  undo?(undoToken: string, ctx: RunContext): Promise<void>;
}

/** Handlers throw this to report a classified failure. Anything else becomes "handler_error". */
export class ExecutionError extends Error {
  readonly code: string;
  readonly retryable: boolean;

  constructor(init: { code: string; message: string; retryable?: boolean }) {
    super(init.message);
    this.name = 'ExecutionError';
    this.code = init.code;
    this.retryable = init.retryable ?? false;
  }
}

export type ConfirmationCard = {
  runId: string;
  stepId: string;
  actionId: string;
  risk: ActionRisk;
  preview: ConfirmationPreview;
  /** Signed, short-lived. Only a user-submitted copy of this token counts as confirmation. */
  token: string;
};

/** Serializable snapshot used to resume a paused or failed run. */
export type RunState = {
  runId: string;
  plan: Plan;
  /** Index of the first step that has not completed. */
  cursor: number;
  completed: Record<string, unknown>;
};

export type ProgressEvent =
  | { type: 'run_started'; runId: string; totalSteps: number; resumed: boolean }
  | { type: 'step_started'; runId: string; stepId: string; actionId: string }
  | { type: 'step_needs_confirmation'; runId: string; stepId: string; card: ConfirmationCard }
  | {
      type: 'step_succeeded';
      runId: string;
      stepId: string;
      actionId: string;
      result: unknown;
      undoToken?: string;
    }
  | {
      type: 'step_replayed';
      runId: string;
      stepId: string;
      actionId: string;
      result: unknown;
      undoToken?: string;
    }
  | {
      type: 'step_failed';
      runId: string;
      stepId: string;
      actionId: string;
      code: string;
      message: string;
      retryable: boolean;
    }
  | { type: 'run_paused'; runId: string; cursor: number; state: RunState }
  | { type: 'run_finished'; runId: string; completed: number }
  | { type: 'run_failed'; runId: string; code: string; message: string; state: RunState };
