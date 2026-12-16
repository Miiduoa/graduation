import { expect, it } from 'vitest';
import { createAssistantCalendarReceipt } from '@campus/shared/src/assistantExecution';
import type { AssistantTaskStep } from '@campus/shared/src/assistantTaskPlan';
import { assistantTaskNavigation, assistantTaskDisplayStep, assistantActionDisplayStatus } from './taskPresentation';
import type { V2ActionState, V2ActionStates, V2Card, V2Turn } from './types';

const card = (id: string): V2Card => ({
  mutationId: id, schoolId: 'pu', tool: 'propose_personal_event', token: 'signed-' + id,
  destination: '個人行事曆', args: { title: id, date: '2026-12-12', startTime: '19:00', endTime: '19:30', allDay: false },
});
const verified = (value: V2Card): V2ActionState => ({
  status: 'verified', local: 'ready', receipt: createAssistantCalendarReceipt({
    schoolId: value.schoolId, mutationId: value.mutationId, event: value.args, storage: 'synced',
    revision: 1, verifiedAt: '2026-12-12T11:00:00.000Z',
    record: { ...value.args, id: value.mutationId, batchId: value.mutationId, kind: 'events',
      schoolId: value.schoolId, academicYear: '', semester: '', importedAt: '2026-12-12T10:59:00.000Z',
      source: { type: 'paste', line: 1, rawText: '', name: '助理確認' } },
  }),
});
const step = (changes: Partial<AssistantTaskStep> = {}): AssistantTaskStep => Object.fromEntries(Object.entries({
  id: 'calendar-step', label: '安排作業準備時間', serviceId: 'calendar', dependsOn: [],
  status: 'ready', summary: '兩筆待確認的行程', cardIds: ['calendar-first', 'calendar-second'], ...changes,
}).filter(([, value]) => value !== undefined)) as AssistantTaskStep;
const turn = (cards: V2Card[], steps?: AssistantTaskStep[]): V2Turn => ({
  question: '安排這週作業', reply: { answer: '安排結果', cards, steps: [],
    ...(steps ? { taskPlan: { version: 1, steps } } : {}) },
});

it('includes validated read-only task results even when the reply has no action cards', () => {
  const result = assistantTaskNavigation([turn([], [step({
    id: 'announcements', label: '查校園公告', serviceId: 'announcements',
    status: 'completed', cardIds: undefined, href: '/announcements?schoolId=pu',
  })])], {});
  expect(result).toEqual([{
    key: 'step:0:0', title: '查校園公告', status: 'completed',
    target: { kind: 'step', turnIndex: 0, stepIndex: 0 },
  }]);
  expect(JSON.stringify(result)).not.toContain('/announcements');
});

it('preserves per-card targets inside a multi-card task without repeating them as unrelated actions', () => {
  const cards = [card('calendar-first'), card('calendar-second'), card('calendar-unbound')];
  const result = assistantTaskNavigation([turn(cards, [step()])], { 'calendar-first': verified(cards[0]) });
  expect(result).toHaveLength(2);
  expect(result[0]).toMatchObject({ title: '安排作業準備時間', status: 'partial', target: { kind: 'step', turnIndex: 0, stepIndex: 0 } });
  expect(result[0].cards).toMatchObject([
    { title: 'calendar-first', status: 'completed', target: { kind: 'card', turnIndex: 0, cardIndex: 0 } },
    { title: 'calendar-second', status: 'ready', target: { kind: 'card', turnIndex: 0, cardIndex: 1 } },
  ]);
  expect(result[1].target).toEqual({ kind: 'card', turnIndex: 0, cardIndex: 2 });
});

it('takes a single-card task directly to its matching card rather than the first card in the turn', () => {
  const result = assistantTaskNavigation([turn([card('calendar-first'), card('calendar-second')], [step({ cardIds: ['calendar-second'] })])], {});
  expect(result[0].target).toEqual({ kind: 'card', turnIndex: 0, cardIndex: 1 });
  expect(result[0].cards).toBeUndefined();
});

it.each(['unavailable', 'warning', 'mismatched-receipt'] as const)('keeps %s results unresolved in both the thread and sidebar', (issue) => {
  const value = card('calendar-first');
  const state = verified(issue === 'mismatched-receipt' ? card('calendar-other') : value);
  if (state.status === 'verified') {
    if (issue === 'unavailable') state.local = 'unavailable';
    if (issue === 'warning') state.verificationWarning = '安排追蹤尚待核對';
  }
  const states = { 'calendar-first': state };
  const currentStep = step({ cardIds: ['calendar-first'] });
  expect(assistantTaskDisplayStep(currentStep, [value], states).status).toBe('unknown');
  expect(assistantTaskNavigation([turn([value], [currentStep])], states)[0].status).toBe('unknown');
  expect(assistantTaskNavigation([turn([value])], states)[0].status).toBe('unknown');
});

it.each([
  [{ status: 'executing' }, 'working'],
  [{ status: 'checking' }, 'working'],
  [{ status: 'unknown', message: '連線未回覆' }, 'unknown'],
  [{ status: 'conflict', message: '內容有變動' }, 'unknown'],
  [{ status: 'blocked', message: '無權限' }, 'blocked'],
  [{ status: 'cancelled' }, 'stopped'],
  [{ status: 'superseded' }, 'stopped'],
] as const)('reflects action state %j without making another request', (state, expected) => {
  const cards = [card('calendar-first')];
  const result = assistantTaskNavigation([turn(cards)], { 'calendar-first': state } as V2ActionStates);
  expect(result[0].status).toBe(expected);
});

it('never presents a service handoff or an unsupported tool as a completed write', () => {
  const page = { ...card('calendar-page'), tool: 'propose_open_page' };
  expect(assistantActionDisplayStatus(page, { status: 'handoff', href: '/calendar', message: '入口已備妥' })).toBe('handoff');
  expect(assistantActionDisplayStatus(page, verified(page))).toBe('unknown');
  expect(assistantTaskNavigation([turn([{ ...page, tool: 'unreviewed_tool' }])], {})[0]).toMatchObject({
    title: '無法確認的任務', status: 'blocked',
  });
});

it.each(['missing', 'duplicate'] as const)('keeps a %s card binding on the task explanation instead of guessing a card', (issue) => {
  const cards = issue === 'missing' ? [card('calendar-second')] : [card('calendar-first'), card('calendar-first')];
  const result = assistantTaskNavigation([turn(cards, [step({ cardIds: ['calendar-first'] })])], {});
  expect(result[0]).toMatchObject({ status: 'blocked', target: { kind: 'step', turnIndex: 0, stepIndex: 0 } });
  expect(result[0].cards).toBeUndefined();
  expect(result).toHaveLength(cards.length + 1);
});

it('drops invalid plans and retains real action cards without trusting their URLs', () => {
  const invalid = turn([card('calendar-first')], [step({ serviceId: 'announcements', cardIds: undefined, href: 'https://untrusted.invalid/' })]);
  expect(assistantTaskNavigation([invalid], {})).toEqual([{
    key: 'card:0:0', title: 'calendar-first', status: 'ready', target: { kind: 'card', turnIndex: 0, cardIndex: 0 },
  }]);
});

it('uses numeric turn/card positions for repeated IDs and never selects state from an inherited property', () => {
  const states = Object.create({ 'calendar-first': verified(card('calendar-first')) }) as V2ActionStates;
  const result = assistantTaskNavigation([turn([card('calendar-first')]), turn([card('calendar-first')])], states);
  expect(result.map((item) => item.target)).toEqual([
    { kind: 'card', turnIndex: 0, cardIndex: 0 }, { kind: 'card', turnIndex: 1, cardIndex: 0 },
  ]);
  expect(result.every((item) => item.status === 'ready')).toBe(true);
});

it('shows a matching verified assignment in navigation, but not an unrelated or historical receipt', () => {
  const assignment: V2Card = {
    ...card('assignment-1'), tool: 'propose_assignment_submission', destination: '課程作業',
    args: {
      workspaceId: 'cw_00000000-0000-4000-8000-000000000001',
      assignmentId: 'cwa_00000000-0000-4000-8000-000000000002',
      courseTitle: '課程', assignmentTitle: '心得', dueAt: null,
      body: '作業內容', bodyHash: 'a'.repeat(64), sourceFingerprint: 'b'.repeat(64),
    },
  };
  const receipt = {
    version: 1 as const, operation: 'assignment.submit' as const, status: 'verified' as const,
    schoolId: 'pu', mutationId: assignment.mutationId,
    workspaceId: String(assignment.args.workspaceId), assignmentId: String(assignment.args.assignmentId),
    body: String(assignment.args.body), bodyHash: String(assignment.args.bodyHash),
    platformAccountId: 'pa_00000000-0000-4000-8000-000000000003',
    submittedAt: '2026-12-12T10:59:00.000Z', verifiedAt: '2026-12-12T11:00:00.000Z', replay: false,
  };
  expect(assistantTaskNavigation([turn([assignment])], { [assignment.mutationId]: {
    status: 'submitted', receipt,
  } })[0].status).toBe('completed');
  expect(assistantActionDisplayStatus(assignment, { status: 'submitted', receipt: { ...receipt, mutationId: 'unrelated' } })).toBe('unknown');
  expect(assistantActionDisplayStatus(assignment, { status: 'historical', message: '結果已變更' })).toBe('unknown');
  expect(assistantActionDisplayStatus(assignment, { status: 'absent', retryable: false, message: '尚未核對' })).toBe('unknown');
});
