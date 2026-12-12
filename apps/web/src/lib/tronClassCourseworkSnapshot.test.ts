import { expect, it } from 'vitest';
import type { TronClassCourseworkView } from './useTronClassCoursework';
import { currentTronClassCourseworkSnapshot } from './tronClassCourseworkSnapshot';

const now = Date.parse('2026-12-11T08:00:00+08:00');
function source(): TronClassCourseworkView {
  const revision = 'a'.repeat(32);
  return {
    phase: 'ready', message: '', reconnect: false,
    connection: { schoolId: 'pu', connected: true, revision, account: 'student', userName: null, expiresAt: null },
    snapshot: { revision, fetchedAt: new Date(now).toISOString(), partial: false, errors: [],
      courses: [], homework: [], announcements: [], materials: [] },
  };
}

it('projects the same verified snapshot without fetching or copying private source data', () => {
  const view = source();
  expect(currentTronClassCourseworkSnapshot(view, now)).toBe(view.snapshot);
});

it.each(['disabled', 'checking', 'reading', 'disconnected', 'error'] as const)(
  'immediately hides retained data during %s', phase => {
    expect(currentTronClassCourseworkSnapshot({ ...source(), phase }, now)).toBeNull();
  },
);

it.each(['revision', 'missingRevision', 'disconnected', 'expiry', 'oldSnapshot', 'futureSnapshot', 'invalidTime'])(
  'does not project school coursework with invalid %s evidence', boundary => {
    const view = source();
    if (boundary === 'revision') view.snapshot!.revision = 'b'.repeat(32);
    if (boundary === 'missingRevision') view.connection!.revision = null;
    if (boundary === 'disconnected') view.connection!.connected = false;
    if (boundary === 'expiry') view.connection!.expiresAt = new Date(now).toISOString();
    if (boundary === 'oldSnapshot') view.snapshot!.fetchedAt = new Date(now - 300_000).toISOString();
    if (boundary === 'futureSnapshot') view.snapshot!.fetchedAt = new Date(now + 60_001).toISOString();
    if (boundary === 'invalidTime') view.snapshot!.fetchedAt = 'unknown';
    expect(currentTronClassCourseworkSnapshot(view, now)).toBeNull();
  },
);
