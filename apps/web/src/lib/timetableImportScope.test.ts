import assert from 'node:assert/strict';
import { describe, it } from 'vitest';
import {
  createTimetableImportScopeGuard,
  timetableImportScopeIdentity,
} from './timetableImportScope';

const alice = { owner: 'platform:pa_1', schoolId: 'pu', ready: true as const };
const bob = { owner: 'platform:pa_2', schoolId: 'pu', ready: true as const };

describe('課表匯入 scope generation 隔離模型', () => {
  it('A→B 帳號切換後舊 capture 失效', () => {
    const guard = createTimetableImportScopeGuard(alice);
    const active = guard.capture();
    assert.equal(active(), true);
    guard.commit(bob);
    assert.equal(active(), false);
  });

  it('同一帳號換校後舊 capture 失效', () => {
    const guard = createTimetableImportScopeGuard(alice);
    const active = guard.capture();
    guard.commit({ ...alice, schoolId: 'ntu' });
    assert.equal(active(), false);
  });

  it('pendingLogout／未就緒後舊 capture 失效', () => {
    const guard = createTimetableImportScopeGuard(alice);
    const active = guard.capture();
    guard.commit({ ...alice, ready: false });
    assert.equal(active(), false);
  });

  it('卸載後舊 capture 失效，且不會因同一 scope 再 commit 而復活', () => {
    const guard = createTimetableImportScopeGuard(alice);
    const active = guard.capture();
    guard.dispose();
    assert.equal(active(), false);
    guard.commit(alice);
    assert.equal(active(), false);
  });

  it('A→B→A 後舊 capture 仍失效，只有新 capture 有效', () => {
    const guard = createTimetableImportScopeGuard(alice);
    const oldAlice = guard.capture();
    guard.commit(bob);
    const bobActive = guard.capture();
    guard.commit(alice);
    assert.equal(oldAlice(), false);
    assert.equal(bobActive(), false);
    assert.equal(guard.capture()(), true);
  });

  it('貼上文字所屬的 scope identity 隨帳號與校園改變', () => {
    assert.notEqual(timetableImportScopeIdentity(alice), timetableImportScopeIdentity(bob));
    assert.notEqual(
      timetableImportScopeIdentity(alice),
      timetableImportScopeIdentity({ ...alice, schoolId: 'ntu' }),
    );
    assert.notEqual(
      timetableImportScopeIdentity(alice),
      timetableImportScopeIdentity({ ...alice, ready: false }),
    );
  });

  it('同一 committed scope 再 commit 不升 generation，有效儲存仍通過', () => {
    const guard = createTimetableImportScopeGuard(alice);
    const active = guard.capture();
    const generation = guard.generation();
    guard.commit({ ...alice });
    assert.equal(guard.generation(), generation);
    assert.equal(active(), true);
  });
});
