import type { AssistantPermissionKey } from '../contracts';

/** R0 read, R1 reversible personal write, R2 affects others but can be withdrawn, R3 irreversible or high impact. */
export type ActionRisk = 'R0' | 'R1' | 'R2' | 'R3';

export type ActionRole =
  | 'student'
  | 'teacher'
  | 'club_admin'
  | 'merchant'
  | 'school_admin'
  | 'platform_admin';

/**
 * agent: the assistant can do it today.
 * suggest: the assistant can only answer, prepare, or point to a page.
 * unsupported: no tool and no entry point yet.
 * never: deliberately never delegated to the assistant.
 */
export type ActionStatus = 'agent' | 'suggest' | 'unsupported' | 'never';

export type IdempotencyStrategy = 'none' | 'mutationId' | 'natural' | 'derived' | 'client-doc-id';

/** Where the write runs: the server (BFF) or the user's own browser session. */
export type ActionSite = 'bff' | 'client';

export const ACTION_DOMAINS = [
  'personal',
  'campus',
  'school',
  'messaging',
  'ordering',
  'account',
  'admin',
  'community',
  'club',
  'teaching',
  'merchant',
  'lost_found',
] as const;

export type ActionDomain = (typeof ACTION_DOMAINS)[number];

export type ActionUndo =
  | { readonly kind: 'none'; readonly reason: string }
  | { readonly kind: 'inverse'; readonly via: string; readonly windowMinutes: number };

export type ActionDefinition = {
  /** snake_case, unique across the catalog. */
  readonly id: string;
  readonly domain: ActionDomain;
  /** Traditional Chinese title shown to people. */
  readonly title: string;
  readonly roles: readonly ActionRole[];
  readonly risk: ActionRisk;
  readonly status: ActionStatus;
  /** The existing model tool name; only for actions with status agent or suggest. */
  readonly toolName?: string;
  readonly site: ActionSite;
  /** The same API or function the UI uses for this action. */
  readonly uiApi: string;
  readonly idempotency: IdempotencyStrategy;
  readonly undo: ActionUndo;
  readonly requiresConfirmation: boolean;
  /** Environment flag that gates the action; every flag defaults to off. */
  readonly flag?: string;
  readonly permissionKey?: AssistantPermissionKey;
};

export type CatalogSummary = {
  total: number;
  agent: number;
  suggest: number;
  unsupported: number;
  never: number;
  byRisk: Record<ActionRisk, number>;
};
