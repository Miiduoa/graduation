// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { proposalPermission } from '../contracts';
import { toolNames } from '../tools';
import {
  ACTION_CATALOG,
  FLAG_REQUIRED_DOMAINS,
  actionByToolName,
  actionsForRole,
  getAction,
  isActionFlagOn,
  summarizeCatalog,
  validateCatalog,
  type ActionDefinition,
  type ActionRole,
} from './index';

const must = (id: string): ActionDefinition => {
  const action = getAction(id);
  if (!action) throw new Error('missing action ' + id);
  return action;
};

const NEVER_IDS = [
  'attendance_check_in',
  'student_card',
  'link_accounts',
  'change_assistant_permissions',
  'delete_account',
  'remove_counter_staff',
  'change_member_role',
  'platform_oversight',
  'tronclass_platform_closure',
];

describe('action catalog', () => {
  it('passes every catalog invariant', () => {
    expect(validateCatalog(ACTION_CATALOG)).toEqual([]);
  });

  it('lists every existing model tool exactly once, and nothing else', () => {
    const catalogTools = ACTION_CATALOG.flatMap((action) => (action.toolName ? [action.toolName] : []));
    expect(new Set(catalogTools).size).toBe(catalogTools.length);
    for (const name of toolNames) {
      expect(catalogTools.filter((tool) => tool === name), name).toHaveLength(1);
      expect(actionByToolName(name)?.toolName).toBe(name);
    }
    expect([...catalogTools].sort()).toEqual([...toolNames].sort());
  });

  it('keeps proposal permissions identical to the existing tool mapping', () => {
    for (const action of ACTION_CATALOG) {
      if (!action.toolName) continue;
      expect(action.permissionKey, action.id).toBe(proposalPermission(action.toolName));
    }
  });

  it('covers the design inventory and every role', () => {
    expect(ACTION_CATALOG.length).toBeGreaterThanOrEqual(101);
    const roles: ActionRole[] = ['student', 'teacher', 'club_admin', 'merchant', 'school_admin', 'platform_admin'];
    for (const role of roles) expect(actionsForRole(role).length, role).toBeGreaterThan(0);
    expect(actionsForRole('merchant').map((action) => action.id)).toContain('merchant_overview');
    expect(actionsForRole('student').map((action) => action.id)).not.toContain('merchant_overview');
  });

  it('marks exactly the actions that are never delegated', () => {
    const never = ACTION_CATALOG.filter((action) => action.status === 'never').map((action) => action.id);
    expect([...never].sort()).toEqual([...NEVER_IDS].sort());
  });

  it('only lets the assistant perform R2/R3 actions that ship with a vetted handler domain', () => {
    const DELEGATED_WRITES = ['lost_found_create', 'lost_found_resolve', 'lost_found_withdraw'];
    for (const action of ACTION_CATALOG)
      if (action.status === 'agent' && !DELEGATED_WRITES.includes(action.id))
        expect(['R0', 'R1'], action.id).toContain(action.risk);
    for (const id of DELEGATED_WRITES) {
      const action = must(id);
      expect(action.status, id).toBe('agent');
      expect(action.risk, id).toBe('R2');
      expect(action.requiresConfirmation, id).toBe(true);
      expect(action.flag, id).toBe('CAMPUS_ASSISTANT_AGENT_LOST_FOUND_WRITES_ENABLED');
    }
  });

  it('declares a flag on every delegable action, and every flag defaults to off', () => {
    for (const action of ACTION_CATALOG) {
      if (action.status === 'never') continue;
      expect(action.flag?.startsWith('CAMPUS_ASSISTANT_'), action.id).toBe(true);
      expect(isActionFlagOn(action, {}), action.id).toBe(false);
    }
  });

  it('delegates the personal schedule writes behind the personal flag', () => {
    for (const id of ['add_personal_event', 'plan_study_blocks', 'remove_personal_event']) {
      const action = must(id);
      expect(action.status, id).toBe('agent');
      expect(action.risk, id).toBe('R1');
      expect(action.requiresConfirmation, id).toBe(true);
      expect(action.flag, id).toBe('CAMPUS_ASSISTANT_AGENT_PERSONAL_WRITES_ENABLED');
      expect(action.idempotency, id).not.toBe('none');
    }
    expect(must('add_personal_event').undo).toMatchObject({ kind: 'inverse', windowMinutes: 10 });
    expect(must('plan_study_blocks').undo).toMatchObject({ kind: 'inverse', windowMinutes: 10 });
    expect(must('remove_personal_event').undo.kind).toBe('none');
  });

  it('summarizes counts that add up', () => {
    const summary = summarizeCatalog();
    expect(summary.total).toBe(ACTION_CATALOG.length);
    expect(summary.agent + summary.suggest + summary.unsupported + summary.never).toBe(summary.total);
    const { R0, R1, R2, R3 } = summary.byRisk;
    expect(R0 + R1 + R2 + R3).toBe(summary.total);
    expect(summary.never).toBe(NEVER_IDS.length);
    expect(summarizeCatalog([])).toEqual({
      total: 0, agent: 0, suggest: 0, unsupported: 0, never: 0, byRisk: { R0: 0, R1: 0, R2: 0, R3: 0 },
    });
  });

  it('looks actions up by id, role and tool name', () => {
    expect(getAction('does_not_exist')).toBeUndefined();
    expect(actionByToolName('get_schedule')?.id).toBe('student_week_schedule');
    expect(actionByToolName('not_a_tool')).toBeUndefined();
  });
});

describe('isActionFlagOn', () => {
  const action = must('add_personal_event');
  const flag = action.flag as string;

  it('is on only for the literal string true', () => {
    expect(isActionFlagOn(action, { [flag]: 'true' })).toBe(true);
    for (const value of ['TRUE', 'True', '1', 'yes', 'on', ' true', 'true ', '', undefined])
      expect(isActionFlagOn(action, { [flag]: value }), String(value)).toBe(false);
    expect(isActionFlagOn(action, {})).toBe(false);
  });

  it('is never on for undelegated actions or actions without a flag', () => {
    expect(isActionFlagOn({ status: 'never', flag }, { [flag]: 'true' })).toBe(false);
    expect(isActionFlagOn({ status: 'agent' }, { [flag]: 'true' })).toBe(false);
  });
});

describe('validateCatalog', () => {
  const read = must('student_today_context');
  const write = must('add_personal_event');
  const flagged = must('lost_found_update');

  it('rejects duplicate ids and tool names', () => {
    expect(validateCatalog([read, read]).some((p) => p.includes('duplicate id'))).toBe(true);
    const other = { ...must('student_week_schedule'), toolName: read.toolName };
    expect(validateCatalog([read, other]).some((p) => p.includes('duplicate toolName'))).toBe(true);
  });

  it('rejects ids that are not snake_case', () => {
    expect(validateCatalog([{ ...read, id: 'NotSnake' }]).some((p) => p.includes('snake_case'))).toBe(true);
  });

  it('requires confirmation for R2 and R3', () => {
    for (const risk of ['R2', 'R3'] as const) {
      const bad = { ...flagged, risk, undo: must('submit_leave_request').undo, requiresConfirmation: false };
      expect(validateCatalog([bad]).some((p) => p.includes('must require confirmation')), risk).toBe(true);
    }
  });

  it('forbids undo on R3', () => {
    const bad = { ...must('send_private_message'), undo: { kind: 'inverse' as const, via: 'x', windowMinutes: 10 } };
    expect(validateCatalog([bad]).some((p) => p.includes('R3 action must have undo.kind'))).toBe(true);
  });

  it('checks inverse undo shape and risk', () => {
    const onRead = { ...read, undo: { kind: 'inverse' as const, via: 'x', windowMinutes: 10 } };
    expect(validateCatalog([onRead]).some((p) => p.includes('only allowed for R1/R2'))).toBe(true);
    for (const windowMinutes of [0, 31, 1.5]) {
      const bad = { ...write, undo: { kind: 'inverse' as const, via: 'x', windowMinutes } };
      expect(validateCatalog([bad]).some((p) => p.includes('windowMinutes')), String(windowMinutes)).toBe(true);
    }
    const noReason = { ...read, undo: { kind: 'none' as const, reason: ' ' } };
    expect(validateCatalog([noReason]).some((p) => p.includes('needs a reason'))).toBe(true);
  });

  it('requires idempotency on non-R0 agent actions', () => {
    const bad = { ...write, idempotency: 'none' as const };
    expect(validateCatalog([bad]).some((p) => p.includes('idempotency'))).toBe(true);
    expect(validateCatalog([{ ...read, idempotency: 'none' as const }])).toEqual([]);
  });

  it('requires a CAMPUS_ASSISTANT_ flag in sensitive domains', () => {
    for (const domain of FLAG_REQUIRED_DOMAINS) {
      const { flag, ...withoutFlag } = read;
      void flag;
      const bad: ActionDefinition = { ...withoutFlag, domain };
      expect(validateCatalog([bad]).some((p) => p.includes('must declare a CAMPUS_ASSISTANT_ flag')), domain).toBe(true);
      expect(validateCatalog([{ ...bad, flag: 'NEXT_PUBLIC_SOMETHING' }]).length, domain).toBeGreaterThan(0);
      expect(validateCatalog([{ ...bad, flag: 'CAMPUS_ASSISTANT_TEST_FLAG' }]), domain).toEqual([]);
    }
  });

  it('rejects malformed flag names in any domain', () => {
    const bad = { ...read, flag: 'campus_assistant_lower' };
    expect(validateCatalog([bad]).some((p) => p.includes('must match'))).toBe(true);
  });

  it('keeps never actions free of flags and tool names', () => {
    const never = must('delete_account');
    expect(validateCatalog([{ ...never, flag: 'CAMPUS_ASSISTANT_X' }]).some((p) => p.includes('must not declare a flag'))).toBe(true);
    expect(validateCatalog([{ ...never, toolName: 'get_schedule' }]).some((p) => p.includes('must not declare a toolName'))).toBe(true);
  });

  it('allows toolName only on agent or suggest actions', () => {
    const bad = { ...flagged, toolName: 'get_schedule' };
    expect(validateCatalog([bad]).some((p) => p.includes('toolName is only allowed'))).toBe(true);
  });

  it('rejects empty titles, uiApi and roles', () => {
    expect(validateCatalog([{ ...read, title: ' ' }]).some((p) => p.includes('title'))).toBe(true);
    expect(validateCatalog([{ ...read, uiApi: '' }]).some((p) => p.includes('uiApi'))).toBe(true);
    expect(validateCatalog([{ ...read, roles: [] }]).some((p) => p.includes('roles'))).toBe(true);
  });
});
