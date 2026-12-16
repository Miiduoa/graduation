// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import type { ActionDefinition } from '../../registry';
import type { ActionHandler } from '../types';
import { createHandlerRegistry, DOMAIN_HANDLER_FACTORIES } from './index';
import { lostFoundHandlerFactory } from './lostFound';
import { PERSONAL_WRITES_FLAG, personalHandlerFactory } from './personal';

const base = {
  roles: ['student'],
  site: 'bff',
  uiApi: 'test',
  requiresConfirmation: false,
} as const;

const CATALOG: ActionDefinition[] = [
  {
    ...base,
    id: 'personal_note_save',
    domain: 'personal',
    title: '儲存筆記',
    risk: 'R1',
    status: 'agent',
    idempotency: 'mutationId',
    undo: { kind: 'none', reason: '測試' },
  },
  {
    ...base,
    id: 'personal_event_create',
    domain: 'personal',
    title: '新增個人行程',
    risk: 'R1',
    status: 'agent',
    idempotency: 'mutationId',
    undo: { kind: 'inverse', via: 'remove', windowMinutes: 10 },
  },
  {
    ...base,
    id: 'club_post_publish',
    domain: 'club',
    title: '發布社團貼文',
    risk: 'R2',
    status: 'agent',
    idempotency: 'derived',
    undo: { kind: 'none', reason: '測試' },
    requiresConfirmation: true,
  },
  {
    ...base,
    id: 'account_delete',
    domain: 'account',
    title: '刪除帳號',
    risk: 'R3',
    status: 'never',
    idempotency: 'none',
    undo: { kind: 'none', reason: '不可逆' },
    requiresConfirmation: true,
  },
];

function handler(actionId: string, extra: Partial<ActionHandler> = {}): ActionHandler {
  return {
    actionId,
    inputSchema: { type: 'object' },
    parseArgs: (raw) => raw as Record<string, never>,
    execute: async () => ({ result: null }),
    ...extra,
  };
}

describe('createHandlerRegistry', () => {
  it('registers only the personal factory by default, and it is inert while its flag is off', () => {
    expect(DOMAIN_HANDLER_FACTORIES).toEqual([personalHandlerFactory, lostFoundHandlerFactory]);
    expect(createHandlerRegistry({}).size).toBe(0);
    expect(createHandlerRegistry({ [PERSONAL_WRITES_FLAG]: 'TRUE' }).size).toBe(0);
  });

  it('registers the personal handlers against the real catalog when its flag is true', () => {
    const registry = createHandlerRegistry({ [PERSONAL_WRITES_FLAG]: 'true' });
    expect([...registry.keys()].sort()).toEqual([
      'add_personal_event',
      'plan_study_blocks',
      'remove_personal_event',
    ]);
  });

  it('registers handlers and passes env to each factory', () => {
    const factory = vi.fn(() => [
      handler('personal_note_save'),
      handler('personal_event_create', { undo: async () => undefined }),
    ]);
    const env = { FLAG: 'true' };
    const registry = createHandlerRegistry(env, [factory], CATALOG);
    expect([...registry.keys()]).toEqual(['personal_note_save', 'personal_event_create']);
    expect(factory).toHaveBeenCalledWith(env);
  });

  it('throws for unknown, non-agent and duplicated actions', () => {
    expect(() => createHandlerRegistry({}, [() => [handler('nope')]], CATALOG)).toThrow(/unknown action/);
    expect(() => createHandlerRegistry({}, [() => [handler('account_delete')]], CATALOG)).toThrow(
      /not delegated/,
    );
    expect(() =>
      createHandlerRegistry(
        {},
        [() => [handler('personal_note_save')], () => [handler('personal_note_save')]],
        CATALOG,
      ),
    ).toThrow(/Duplicate/);
  });

  it('throws for incomplete handlers', () => {
    const noParse: ActionHandler = { actionId: 'personal_note_save', inputSchema: {}, execute: async () => ({ result: 1 }) };
    expect(() => createHandlerRegistry({}, [() => [noParse]], CATALOG)).toThrow(/parseArgs/);
    expect(() =>
      createHandlerRegistry({}, [() => [handler('personal_note_save', { inputSchema: undefined })]], CATALOG),
    ).toThrow(/inputSchema/);
    expect(() => createHandlerRegistry({}, [() => [handler('club_post_publish')]], CATALOG)).toThrow(/preview/);
    expect(() => createHandlerRegistry({}, [() => [handler('personal_event_create')]], CATALOG)).toThrow(/undo/);
  });
});
