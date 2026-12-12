import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  acknowledgeTronClassDraftHandoff,
  createTronClassDraftHandoff,
  discardTronClassDraftHandoff,
  readTronClassDraftHandoff,
  type TronClassDraftHandoffScope,
} from './tronClassDraftHandoff';
import { buildTronClassWorkHref, parseTronClassWorkLanding } from './tronClassWorkLanding';
import type { TronClassLocalDraft } from '@/features/tronclass/tronClassLocalDraft';
import { clearTronClassSnapshotContinuity } from './tronClassSnapshotContinuity';

const scope: TronClassDraftHandoffScope = {
  owner: 'platform:alice', context: 'a'.repeat(43), campus: 'pu',
  revision: 'b'.repeat(32), courseId: 12, homeworkId: 51,
};
const ids: string[] = [];
const draft = (): TronClassLocalDraft => ({
  courseId: 12, homeworkId: 51, content: '這是已整理的作業內容。',
  files: [new File(['first file bytes'], '報告.pdf', { type: 'application/pdf' }),
    new File(['second file bytes'], '附件.txt', { type: 'text/plain' })],
});
function stage(value = draft(), identity = scope) {
  const id = createTronClassDraftHandoff(identity, value);
  ids.push(id);
  return id;
}
beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2026-12-11T09:00:00+08:00'));
});
afterEach(() => {
  ids.splice(0).forEach(discardTronClassDraftHandoff);
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe('same-document assignment draft handoff', () => {
  it('retires File handles on an authentication boundary even when no workspace is mounted', () => {
    const id = stage();
    clearTronClassSnapshotContinuity();
    expect(readTronClassDraftHandoff(id, scope)).toBeNull();
  });
  it('carries text and the original File handles without putting content, names or authority in the URL or storage', () => {
    const write = vi.spyOn(Storage.prototype, 'setItem');
    const original = draft();
    const id = stage(original);
    const href = buildTronClassWorkHref({ ...scope, draftHandoff: id })!;
    const landing = parseTronClassWorkLanding(new URL(href, 'https://nuni.tw').searchParams)!;
    expect(landing.draftHandoff).toBe(id);
    expect(decodeURIComponent(href)).not.toContain(original.content);
    for (const file of original.files) expect(decodeURIComponent(href)).not.toContain(file.name);
    expect(href).not.toContain(scope.context);
    expect(href).not.toContain(scope.owner);
    const first = readTronClassDraftHandoff(id, scope)!;
    expect(first).toEqual(original);
    expect(first.files[0]).toBe(original.files[0]);
    expect(first.files[1]).toBe(original.files[1]);
    expect(first.files.map(file => [file.name, file.size, file.type])).toEqual(
      original.files.map(file => [file.name, file.size, file.type]));
    expect(write).not.toHaveBeenCalled();
  });

  it('keeps a draft available through failed preparation reads and consumes it only after acknowledgement', () => {
    const id = stage();
    expect(readTronClassDraftHandoff(id, scope)).not.toBeNull();
    expect(readTronClassDraftHandoff(id, scope)).not.toBeNull();
    expect(acknowledgeTronClassDraftHandoff(id, scope)).toBe(true);
    expect(readTronClassDraftHandoff(id, scope)).toBeNull();
    expect(acknowledgeTronClassDraftHandoff(id, scope)).toBe(false);
  });

  it('isolates the captured draft and every read from later array or text edits', () => {
    const original = draft();
    const expected = { ...original, files: [...original.files] };
    const id = stage(original);
    original.content = 'edited in the source';
    original.files.pop();
    const read = readTronClassDraftHandoff(id, scope)!;
    read.content = 'edited at the destination';
    read.files.length = 0;
    expect(readTronClassDraftHandoff(id, scope)).toEqual(expected);
  });

  it.each([
    { owner: 'platform:bob' }, { owner: 'firebase:alice' }, { context: 'new-login' },
    { campus: 'nthu' }, { revision: 'c'.repeat(32) }, { courseId: 13 }, { homeworkId: 52 },
  ])('rejects and retires a token presented under a changed identity %j', patch => {
    const id = stage();
    expect(readTronClassDraftHandoff(id, { ...scope, ...patch } as TronClassDraftHandoffScope)).toBeNull();
    expect(readTronClassDraftHandoff(id, scope)).toBeNull();
  });

  it('expires before restoration even if a suspended tab has not run its expiry timer', () => {
    const id = stage();
    vi.setSystemTime(Date.now() + 10 * 60_000);
    expect(readTronClassDraftHandoff(id, scope)).toBeNull();
    expect(acknowledgeTronClassDraftHandoff(id, scope)).toBe(false);
  });

  it('releases expired File handles through the timer and makes capacity available again', () => {
    for (let count = 0; count < 5; count++) stage();
    expect(() => stage()).toThrow('五份');
    vi.advanceTimersByTime(10 * 60_000);
    expect(readTronClassDraftHandoff(ids[0], scope)).toBeNull();
    expect(() => stage()).not.toThrow();
  });

  it('rejects a clock rollback instead of extending the handoff lifetime', () => {
    const id = stage();
    vi.setSystemTime(Date.now() - 1);
    expect(readTronClassDraftHandoff(id, scope)).toBeNull();
  });

  it('discards an abandoned navigation without affecting another prepared draft', () => {
    const first = stage(), second = stage();
    discardTronClassDraftHandoff(first);
    expect(readTronClassDraftHandoff(first, scope)).toBeNull();
    expect(readTronClassDraftHandoff(second, scope)).not.toBeNull();
  });

  it.each([
    ['another course', { courseId: 99 }], ['another assignment', { homeworkId: 99 }],
    ['overlong content', { content: 'x'.repeat(20001) }],
    ['too many files', { files: Array.from({ length: 5 }, () => new File(['x'], 'small.txt')) }],
    ['an object posing as a file', { files: [{ name: 'fake.txt', size: 1, type: 'text/plain' }] }],
  ] as const)('rejects %s', (_name, patch) => {
    expect(() => stage({ ...draft(), ...patch } as TronClassLocalDraft)).toThrow('草稿無法接續');
  });

  it('enforces the existing per-file and total-byte limits before retaining a handoff', () => {
    const bytes = new Uint8Array(10 * 1024 * 1024);
    const full = new File([bytes], 'full.pdf');
    expect(() => stage({ ...draft(), files: [new File([bytes, new Uint8Array(1)], 'large.pdf')] })).toThrow();
    expect(() => stage({ ...draft(), files: [full, full, new File(['x'], 'extra.txt')] })).toThrow();
    const id = stage({ ...draft(), files: [full, full] });
    expect(readTronClassDraftHandoff(id, scope)?.files).toEqual([full, full]);
  });

  it('does not retain submission tokens or confirmation state supplied alongside local fields', () => {
    const id = stage({ ...draft(), token: 'old-confirmation', uploaded: [{ id: 7 }], confirmed: true } as TronClassLocalDraft);
    expect(Object.keys(readTronClassDraftHandoff(id, scope)!)).toEqual(['courseId', 'homeworkId', 'content', 'files']);
  });
});
