// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import { parseAssistantAssignmentIntent } from '@campus/shared/src/assistantAssignmentIntent';
import { parseAssistantAssignmentTarget, parseAssistantAssignmentTargetRead,
  selectAssistantAssignmentTarget } from '@campus/shared/src/assistantAssignmentTargets';
import { readAssignmentSubmissionTargets } from './assignmentTargets';
import type { Adapter, Binding } from './contracts';

const workspaceId = 'cw_11111111-1111-4111-8111-111111111111';
const assignmentId = 'cwa_22222222-2222-4222-8222-222222222222';
const account = 'pa_33333333-3333-4333-8333-333333333333';
const binding: Binding = { account, schoolId: 'pu', session: 'synthetic', conversationId: 'test-conversation' };
const target = { workspaceId, assignmentId, courseTitle: '資料庫', assignmentTitle: '正規化作業', dueAt: null };
const envelope = () => ({ version: 1, schoolId: 'pu', accountId: account, targets: [target], partial: false });
const expected = { schoolId: 'pu', accountId: account };

describe('literal submission intent', () => {
  it.each(['幫我繳交作業', '請幫我把這份作業繳交', '提交「正規化作業」', '請幫我繳交作業『正規化作業』'])
  ('keeps supplied text literal and accepts an explicit command: %s', command => {
    const body = '我的原文\n  含縮排與「不要自動改寫」。內容：仍是我的原文。';
    expect(parseAssistantAssignmentIntent(command + '，內容：' + body)).toMatchObject({ body, supported: true });
  });
  it.each(['不要幫我繳交作業', '取消提交作業', '如果幫我繳交作業', '幫我繳交作業然後發通知',
    '幫我提交「正規化作業』', '幫我繳交「」作業'])('does not prepare an ambiguous or negated command: %s', question => {
    expect(parseAssistantAssignmentIntent(question)?.supported).toBe(false);
  });
  it.each(['幫我繳交TronClass作業', '幫我繳交TRONCLASS作業', '幫我繳交學校平台作業', '有哪些作業？',
    '查玩課雲未交作業和校園公告', '查未繳交作業', '這份作業要在哪裡繳交？', '我要怎麼提交作業？'])
  ('leaves existing external and read routes intact: %s', question => {
    expect(parseAssistantAssignmentIntent(question)).toBeNull();
  });
  it('retains an oversized draft but does not prepare it or truncate its content', () => {
    const body = '文'.repeat(8001);
    expect(parseAssistantAssignmentIntent('繳交作業，內容：' + body)).toEqual({ body, selector: '', supported: false });
  });
});

describe('scoped assignment targets', () => {
  it('selects only one exact title; a duplicate title requires explicit choice', () => {
    const other = { ...target, workspaceId: 'cw_44444444-4444-4444-8444-444444444444', courseTitle: '進階資料庫' };
    expect(selectAssistantAssignmentTarget([target], '')).toEqual(target);
    expect(selectAssistantAssignmentTarget([target, other], target.assignmentTitle)).toBeUndefined();
    expect(selectAssistantAssignmentTarget([target, other], '資料庫／正規化作業')).toEqual(target);
    expect(selectAssistantAssignmentTarget([target], '相似的正規化作業')).toBeUndefined();
  });
  it.each([
    { schoolId: 'nthu' }, { accountId: 'pa_44444444-4444-4444-8444-444444444444' },
    { targets: [target, target] }, { targets: Array(21).fill(target) }, { partial: 'false' }, { injected: true },
  ])('rejects wrong scope, duplicates or malformed envelope %j', patch => {
    expect(() => parseAssistantAssignmentTargetRead({ ...envelope(), ...patch }, expected)).toThrow();
  });
  it('does not execute getters in target records', () => {
    const getter = vi.fn(() => workspaceId);
    const forged = { ...target };
    Object.defineProperty(forged, 'workspaceId', { enumerable: true, get: getter });
    expect(() => parseAssistantAssignmentTarget(forged)).toThrow();
    expect(getter).not.toHaveBeenCalled();
  });
  it('reads only open, unsubmitted assignments and reports source gaps without inventing a complete list', async () => {
    const other = 'cw_44444444-4444-4444-8444-444444444444';
    const row = { id: assignmentId, courseId: workspaceId, title: target.assignmentTitle,
      kind: 'assignment', state: 'open', submitted: false };
    const adapter = { courses: vi.fn(async () => ({ partial: false, courses: [
      { id: workspaceId, title: target.courseTitle }, { id: other, title: '尚未讀到的課程' },
    ] })), work: vi.fn(async (id: string) => {
      if (id === other) throw new Error('unavailable');
      return [row, { ...row, kind: 'quiz' }, { ...row, submitted: true },
        { ...row, state: 'closed' }, { ...row, courseId: other }];
    }) } as unknown as Adapter;
    expect(await readAssignmentSubmissionTargets(adapter, binding, new AbortController().signal))
      .toEqual({ ...envelope(), partial: true });
    expect(adapter.courses).toHaveBeenCalledExactlyOnceWith({ purpose: 'coursework' });
  });
  it.each([401, 403])('does not convert authorization loss %i into an empty complete result', async status => {
    const adapter = { courses: async () => ({ partial: false, courses: [{ id: workspaceId, title: target.courseTitle }] }),
      work: async () => { throw Object.assign(new Error('denied'), { status }); } } as unknown as Adapter;
    await expect(readAssignmentSubmissionTargets(adapter, binding, new AbortController().signal)).rejects.toMatchObject({ status });
  });
  it('aborts after a late source response without exposing stale targets', async () => {
    const controller = new AbortController();
    const work = vi.fn();
    const adapter = { courses: async () => { controller.abort(); return { partial: false, courses: [{ id: workspaceId }] }; }, work } as unknown as Adapter;
    await expect(readAssignmentSubmissionTargets(adapter, binding, controller.signal)).rejects.toBeDefined();
    expect(work).not.toHaveBeenCalled();
  });
});
