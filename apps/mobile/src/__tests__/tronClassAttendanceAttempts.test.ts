import {
  readNativeTronClassAttendanceAttempts as read,
  rememberNativeTronClassAttendanceAttempts as remember,
  retainNativeTronClassAttendanceRevision as retain,
  type AttendanceAttempt,
} from '../services/tronClassAttendanceAttempts';

const owner = 'platform:attendance-journal-a';
const otherOwner = 'platform:attendance-journal-b';
const revision = 'a'.repeat(32);
const nextRevision = 'b'.repeat(32);
const scope = { owner, revision, courseId: 10 };
const attempt: AttendanceAttempt = {
  session: { id: 51, title: '課堂點名', method: 'number', startedAt: null, endsAt: null },
  state: 'unknown', retry: { id: 51, method: 'number', endsAt: null }, error: '', notice: '',
};

beforeEach(() => {
  jest.useFakeTimers();
  retain(owner, null);
  retain(otherOwner, null);
});
afterEach(() => { jest.useRealTimers(); });

test('isolates account, binding and course and retains neither retry grants nor secret fields', () => {
  const input = { ...attempt, numberCode: '0123', token: 'do-not-retain',
    session: { ...attempt.session, numberCode: '0123' } };
  remember(scope, { 51: input });
  expect(read({ ...scope, owner: otherOwner })).toEqual({});
  expect(read({ ...scope, revision: nextRevision })).toEqual({});
  expect(read({ ...scope, courseId: 11 })).toEqual({});
  const restored = read(scope);
  expect(restored[51]).toEqual({ ...attempt, retry: null });
  expect(JSON.stringify(restored)).not.toMatch(/numberCode|0123|token|do-not-retain/);
  restored[51].session.title = 'changed locally';
  expect(read(scope)[51].session.title).toBe('課堂點名');
});

test('a confirmed receipt and a verified binding change retire only the matching scope', () => {
  remember(scope, { 51: attempt });
  remember({ ...scope, courseId: 11 }, { 51: attempt });
  remember({ ...scope, revision: nextRevision }, { 51: attempt });
  remember({ ...scope, owner: otherOwner }, { 51: attempt });
  remember(scope, { 51: { ...attempt, state: 'confirmed' } });
  expect(read(scope)).toEqual({});
  expect(read({ ...scope, courseId: 11 })[51].state).toBe('unknown');
  retain(owner, nextRevision);
  expect(read({ ...scope, courseId: 11 })).toEqual({});
  expect(read({ ...scope, revision: nextRevision })[51].state).toBe('unknown');
  expect(read({ ...scope, owner: otherOwner })[51].state).toBe('unknown');
});

test('bounds retained course scopes and attempts without reviving retry authorization', () => {
  for (let courseId = 1; courseId <= 33; courseId++) remember({ ...scope, courseId }, { 51: attempt });
  expect(read({ ...scope, courseId: 1 })).toEqual({});
  expect(read({ ...scope, courseId: 2 })[51].retry).toBeNull();
  const attempts = Object.fromEntries(Array.from({ length: 501 }, (_, index) => [index + 1,
    { ...attempt, session: { ...attempt.session, id: index + 1 } }]));
  remember(scope, attempts);
  expect(Object.keys(read(scope))).toHaveLength(500);
  expect(read(scope)[501].retry).toBeNull();
});

test('expires the in-memory journal after 24 hours of monotonic elapsed time', () => {
  remember(scope, { 51: attempt });
  jest.advanceTimersByTime(24 * 60 * 60 * 1000 - 1);
  expect(read(scope)[51].state).toBe('unknown');
  jest.advanceTimersByTime(1);
  expect(read(scope)).toEqual({});
});
