if (typeof window !== 'undefined') throw new Error('Server only');

import { ACTION_CATALOG } from '../../registry';
import type { ActionDefinition } from '../../registry';
import type { ActionHandler } from '../types';
import { lostFoundHandlerFactory } from './lostFound';
import { personalHandlerFactory } from './personal';

export type HandlerEnv = Readonly<Record<string, string | undefined>>;
export type HandlerFactory = (env: HandlerEnv) => ActionHandler[];

/** Domain PRs append exactly one factory each. */
export const DOMAIN_HANDLER_FACTORIES: HandlerFactory[] = [personalHandlerFactory, lostFoundHandlerFactory];

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * Builds the actionId → handler map. Throws (at startup) for a handler whose action is unknown,
 * not delegated to the agent, duplicated, or missing what the planner and executor rely on.
 */
export function createHandlerRegistry(
  env: HandlerEnv,
  factories: readonly HandlerFactory[] = DOMAIN_HANDLER_FACTORIES,
  catalog: readonly ActionDefinition[] = ACTION_CATALOG,
): Map<string, ActionHandler> {
  const byId = new Map(catalog.map((action) => [action.id, action] as const));
  const registry = new Map<string, ActionHandler>();
  for (const factory of factories) {
    for (const handler of factory(env)) {
      const actionId: unknown = handler?.actionId;
      const action = typeof actionId === 'string' ? byId.get(actionId) : undefined;
      if (typeof actionId !== 'string' || !action) {
        throw new Error(`Handler registered for unknown action: ${String(actionId)}`);
      }
      if (action.status !== 'agent') {
        throw new Error(`Handler registered for action not delegated to the agent: ${actionId}`);
      }
      if (registry.has(actionId)) throw new Error(`Duplicate handler for action: ${actionId}`);
      if (
        typeof handler.execute !== 'function' ||
        typeof handler.parseArgs !== 'function' ||
        !isPlainObject(handler.inputSchema)
      ) {
        throw new Error(`Handler is missing execute, parseArgs or inputSchema: ${actionId}`);
      }
      if ((action.risk === 'R2' || action.risk === 'R3') && typeof handler.preview !== 'function') {
        throw new Error(`High-risk handler is missing preview: ${actionId}`);
      }
      if (action.undo.kind === 'inverse' && typeof handler.undo !== 'function') {
        throw new Error(`Handler for an undoable action is missing undo: ${actionId}`);
      }
      registry.set(actionId, handler);
    }
  }
  return registry;
}
