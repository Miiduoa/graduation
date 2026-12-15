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

export type RunContext = {
  userId: string;
  schoolId: string;
  roles: ActionRole[];
  /** The user's own Platform session. Passed through to handlers; never elevated or swapped. */
  session: string;
  env: Record<string, string | undefined>;
  now: () => number;
};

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
