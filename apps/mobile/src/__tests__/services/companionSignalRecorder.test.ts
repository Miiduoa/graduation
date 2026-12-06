import AsyncStorage from '@react-native-async-storage/async-storage';
import { setDoc } from 'firebase/firestore';
import { getFirebaseApp } from '../../firebase';
import {
  flushCompanionEvents,
  getCompanionQueueSize,
  primeCompanionRecorder,
  recordCompanionEvent,
} from '../../services/companionSignalRecorder';

jest.mock('@react-native-async-storage/async-storage', () => ({
  __esModule: true,
  default: { getItem: jest.fn(), setItem: jest.fn() },
}));
jest.mock('../../firebase', () => ({ getFirebaseApp: jest.fn(() => ({})) }));
jest.mock('firebase/firestore', () => ({
  getFirestore: jest.fn(() => ({})),
  collection: jest.fn(() => ({})),
  doc: jest.fn(() => ({})),
  setDoc: jest.fn(),
  serverTimestamp: jest.fn(),
}));

const getItem = AsyncStorage.getItem as jest.Mock;
const setItem = AsyncStorage.setItem as jest.Mock;
const writeEvent = setDoc as jest.Mock;
const firebaseApp = getFirebaseApp as jest.Mock;
let stored: string | null;

function queuedIds(): string[] {
  return JSON.parse(stored ?? '[]').map(
    (event: { payload: { assignmentId: string } }) => event.payload.assignmentId,
  );
}

function record(assignmentId: string, uid: string | null = 'student') {
  return recordCompanionEvent('assignment_submitted', { uid, payload: { assignmentId } });
}

beforeEach(async () => {
  getItem.mockReset();
  setItem.mockReset();
  writeEvent.mockReset();
  firebaseApp.mockReset();
  stored = null;
  getItem.mockImplementation(async () => stored);
  setItem.mockImplementation(async (_key: string, value: string) => {
    stored = value;
  });
  writeEvent.mockResolvedValue(undefined);
  firebaseApp.mockReturnValue({});
  await primeCompanionRecorder();
});

it('preserves all events when multiple callers record concurrently', async () => {
  await Promise.all([record('first'), record('second'), record('third')]);
  expect(queuedIds()).toEqual(['first', 'second', 'third']);
  expect(getCompanionQueueSize()).toBe(3);
});

it('does not block recording during a network write or discard the new event at flush completion', async () => {
  await record('old');
  let finishWrite!: () => void;
  let notifyStarted!: () => void;
  const started = new Promise<void>((resolve) => { notifyStarted = resolve; });
  writeEvent.mockImplementationOnce(() => new Promise<void>((resolve) => {
    finishWrite = resolve;
    notifyStarted();
  }));
  const flushing = flushCompanionEvents();
  await started;
  try {
    await record('new');
    expect(queuedIds()).toEqual(['old', 'new']);
  } finally {
    finishWrite();
  }
  await expect(flushing).resolves.toEqual({ flushed: 1, remaining: 1 });
  expect(queuedIds()).toEqual(['new']);
  expect(getCompanionQueueSize()).toBe(1);
});

it('does not overwrite stored events after a transient storage read failure', async () => {
  await record('old');
  getItem.mockRejectedValueOnce(new Error('storage unavailable'));
  await expect(record('during-failure')).resolves.toBeUndefined();
  expect(queuedIds()).toEqual(['old']);
  await record('recovered');
  expect(queuedIds()).toEqual(['old', 'recovered']);
});

it('does not treat a malformed queue snapshot as empty storage', async () => {
  await record('old');
  stored = '{not-json';
  await expect(record('during-parse-failure')).resolves.toBeUndefined();
  expect(stored).toBe('{not-json');
  stored = JSON.stringify([{
    kind: 'assignment_submitted',
    at: '2026-11-26T00:00:00.000Z',
    eventId: 'kept',
    payload: { assignmentId: 'old' },
    uid: 'student',
  }]);
  await record('recovered');
  expect(queuedIds()).toEqual(['old', 'recovered']);
});

it('does not treat a non-array queue snapshot as empty storage', async () => {
  await record('old');
  stored = '{"payload":{"assignmentId":"corrupt"}}';
  await expect(record('during-shape-failure')).resolves.toBeUndefined();
  expect(JSON.parse(stored)).toEqual({ payload: { assignmentId: 'corrupt' } });
});

it('resolves when Firebase initialization fails and leaves the queue intact', async () => {
  await record('kept');
  firebaseApp.mockImplementation(() => {
    throw new Error('firebase unavailable');
  });
  await expect(flushCompanionEvents()).resolves.toEqual({ flushed: 0, remaining: 1 });
  expect(queuedIds()).toEqual(['kept']);
  expect(writeEvent).not.toHaveBeenCalled();
});

it('retains failed writes and events without a uid while removing only successful writes', async () => {
  await record('failed');
  await record('anonymous', null);
  await record('success');
  writeEvent.mockRejectedValueOnce(new Error('offline'));
  await expect(flushCompanionEvents()).resolves.toEqual({ flushed: 1, remaining: 2 });
  expect(queuedIds()).toEqual(['failed', 'anonymous']);
  expect(writeEvent).toHaveBeenCalledTimes(2);
});

it('keeps the in-memory snapshot within the persisted queue budget', async () => {
  await record('x'.repeat(65_000));
  expect(queuedIds()).toEqual([]);
  expect(getCompanionQueueSize()).toBe(0);
});

it('does not evict an existing event when an incoming event cannot fit alone', async () => {
  await record('kept');
  await record('x'.repeat(65_000));
  expect(queuedIds()).toEqual(['kept']);
  expect(getCompanionQueueSize()).toBe(1);
});

it('does not let an incoming uid-less event evict a syncable event', async () => {
  const owned = 'a'.repeat(35_000);
  await record(owned);
  await record('b'.repeat(35_000), null);
  expect(queuedIds()).toEqual([owned]);
  await expect(flushCompanionEvents()).resolves.toEqual({ flushed: 1, remaining: 0 });
});

it('evicts an existing uid-less event before an older syncable event', async () => {
  const owned = 'a'.repeat(20_000);
  const newest = 'c'.repeat(20_000);
  await record(owned);
  await record('b'.repeat(30_000), null);
  await record(newest);
  expect(queuedIds()).toEqual([owned, newest]);
  expect(getCompanionQueueSize()).toBe(2);
});

it('recovers usable rows on record without rewriting storage during prime', async () => {
  await record('old');
  await record('anonymous', null);
  const valid = JSON.parse(stored ?? '[]');
  const mixed = JSON.stringify([null, valid[0], 7, [], { ...valid[0], uid: 123 },
    { ...valid[0], payload: [] }, { ...valid[0], eventId: '' }, valid[1]]);
  stored = mixed;
  setItem.mockClear();
  await primeCompanionRecorder();
  expect(getCompanionQueueSize()).toBe(2);
  expect(stored).toBe(mixed);
  expect(setItem).not.toHaveBeenCalled();
  await record('new');
  expect(queuedIds()).toEqual(['old', 'anonymous', 'new']);
});

it('flushes valid neighbours of malformed rows and retains failed or anonymous events', async () => {
  await record('failed');
  await record('anonymous', null);
  await record('success');
  const [failed, anonymous, success] = JSON.parse(stored ?? '[]');
  stored = JSON.stringify([failed, null, { kind: 'assignment_submitted' }, anonymous,
    { ...success, at: false }, success]);
  writeEvent.mockRejectedValueOnce(new Error('offline'));
  await expect(flushCompanionEvents()).resolves.toEqual({ flushed: 1, remaining: 2 });
  expect(writeEvent).toHaveBeenCalledTimes(2);
  expect(queuedIds()).toEqual(['failed', 'anonymous']);
});

it('does not replace mixed storage when recovery cannot be persisted', async () => {
  await record('old');
  const mixed = JSON.stringify([null, ...JSON.parse(stored ?? '[]')]);
  stored = mixed;
  setItem.mockRejectedValueOnce(new Error('storage unavailable'));
  await record('not-saved');
  expect(stored).toBe(mixed);
  await record('recovered');
  expect(queuedIds()).toEqual(['old', 'recovered']);
});

it('only removes acknowledged events for the same owner and preserves anonymous collisions', async () => {
  await record('owner-a', 'student-a');
  await record('owner-b', 'student-b');
  await record('anonymous', null);
  const events = JSON.parse(stored ?? '[]');
  stored = JSON.stringify(events.map((event: object) => ({ ...event, eventId: 'shared-id' })));
  writeEvent.mockResolvedValueOnce(undefined).mockRejectedValueOnce(new Error('offline'));
  await expect(flushCompanionEvents()).resolves.toEqual({ flushed: 1, remaining: 2 });
  expect(queuedIds()).toEqual(['owner-b', 'anonymous']);
  expect(writeEvent).toHaveBeenCalledTimes(2);
  await expect(flushCompanionEvents()).resolves.toEqual({ flushed: 1, remaining: 1 });
  expect(queuedIds()).toEqual(['anonymous']);
});

it('does not overwrite an empty but present storage value or report it as an empty queue', async () => {
  await record('kept');
  stored = '';
  setItem.mockClear();
  await primeCompanionRecorder();
  expect(getCompanionQueueSize()).toBe(1);
  await expect(flushCompanionEvents()).resolves.toEqual({ flushed: 0, remaining: 1 });
  await record('not-saved');
  expect(stored).toBe('');
  expect(setItem).not.toHaveBeenCalled();
  expect(writeEvent).not.toHaveBeenCalled();
});

it('updates the last known count on successful prime and preserves it on failed reads', async () => {
  await record('first');
  await record('second');
  expect(getCompanionQueueSize()).toBe(2);
  stored = null;
  getItem.mockRejectedValueOnce(new Error('storage unavailable'));
  await primeCompanionRecorder();
  expect(getCompanionQueueSize()).toBe(2);
  await primeCompanionRecorder();
  expect(getCompanionQueueSize()).toBe(0);
});
