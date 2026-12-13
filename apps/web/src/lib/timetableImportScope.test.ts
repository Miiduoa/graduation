import assert from 'node:assert/strict';
import { describe, it } from 'vitest';
import {
  createTimetableImportReviewLease,
  createTimetableImportScopeGuard,
  replayTimetableImportLayoutEffects,
  timetableImportScopeIdentity,
  timetableImportSessionKey,
} from './timetableImportScope';

const alice = {
  owner: 'platform:pa_1',
  schoolId: 'pu',
  ready: true as const,
  sessionKey: timetableImportSessionKey('c'.repeat(43)),
};
const bob = {
  owner: 'platform:pa_2',
  schoolId: 'pu',
  ready: true as const,
  sessionKey: timetableImportSessionKey('c'.repeat(43)),
};
const aliceRotated = {
  ...alice,
  sessionKey: timetableImportSessionKey('d'.repeat(43)),
};

function livePair(committed = alice) {
  const guard = createTimetableImportScopeGuard(committed);
  const lease = createTimetableImportReviewLease();
  lease.enter();
  return { guard, lease };
}

describe('課表匯入 scope generation 隔離模型', () => {
  it('A→B 帳號切換後舊 capture 失效', () => {
    const { guard, lease } = livePair();
    const active = guard.bindActive(lease);
    assert.equal(active(), true);
    guard.commit(bob);
    assert.equal(active(), false);
  });

  it('同一帳號換校後舊 capture 失效', () => {
    const { guard, lease } = livePair();
    const active = guard.bindActive(lease);
    guard.commit({ ...alice, schoolId: 'ntu' });
    assert.equal(active(), false);
  });

  it('pendingLogout／未就緒後舊 capture 失效', () => {
    const { guard, lease } = livePair();
    const active = guard.bindActive(lease);
    guard.commit({ ...alice, ready: false });
    assert.equal(active(), false);
  });

  it('卸載後舊 capture 失效，且不會因同一 scope 再 commit 而復活', () => {
    const { guard, lease } = livePair();
    const active = guard.bindActive(lease);
    guard.dispose();
    assert.equal(active(), false);
    guard.commit(alice);
    assert.equal(active(), false);
  });

  it('A→B→A 後舊 capture 仍失效，只有新 capture 有效', () => {
    const { guard, lease } = livePair();
    const oldAlice = guard.bindActive(lease);
    guard.commit(bob);
    const bobActive = guard.bindActive(lease);
    guard.commit(alice);
    assert.equal(oldAlice(), false);
    assert.equal(bobActive(), false);
    assert.equal(guard.bindActive(lease)(), true);
  });

  it('貼上文字所屬的 scope identity 隨帳號、校園與 session 改變', () => {
    assert.notEqual(timetableImportScopeIdentity(alice), timetableImportScopeIdentity(bob));
    assert.notEqual(
      timetableImportScopeIdentity(alice),
      timetableImportScopeIdentity({ ...alice, schoolId: 'ntu' }),
    );
    assert.notEqual(
      timetableImportScopeIdentity(alice),
      timetableImportScopeIdentity({ ...alice, ready: false }),
    );
    assert.notEqual(timetableImportScopeIdentity(alice), timetableImportScopeIdentity(aliceRotated));
    assert.notEqual(alice.sessionKey, 'c'.repeat(43));
    assert.notEqual(alice.sessionKey, 'd'.repeat(43));
  });

  it('同一 committed scope 再 commit 不升 generation，有效儲存仍通過', () => {
    const { guard, lease } = livePair();
    const active = guard.bindActive(lease);
    const generation = guard.generation();
    guard.commit({ ...alice });
    assert.equal(guard.generation(), generation);
    assert.equal(active(), true);
  });

  it('layout-effect 重播後舊 capture 失效，新 bind 仍可寫入', () => {
    const guard = createTimetableImportScopeGuard(alice);
    const lease = createTimetableImportReviewLease();
    guard.commit(alice);
    lease.enter();
    const tooEarly = guard.bindActive(lease);
    replayTimetableImportLayoutEffects(guard, lease, alice);
    assert.equal(tooEarly(), false);
    assert.equal(guard.bindActive(lease)(), true);
  });

  it('同一帳號 session context 輪替後舊 capture 失效', () => {
    const { guard, lease } = livePair();
    const active = guard.bindActive(lease);
    guard.commit(aliceRotated);
    assert.equal(active(), false);
    assert.equal(guard.bindActive(lease)(), true);
  });

  it('僅核對畫面卸載時舊 capture 失效，父 scope 仍在', () => {
    const { guard, lease } = livePair();
    const parentGen = guard.generation();
    const active = guard.bindActive(lease);
    lease.leave();
    assert.equal(guard.generation(), parentGen);
    assert.equal(active(), false);
    lease.enter();
    assert.equal(guard.bindActive(lease)(), true);
  });
});
