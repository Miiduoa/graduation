// @vitest-environment node
import { describe, expect, it } from 'vitest';
import {
  AUDIT_EVENT,
  MemoryAuditSink,
  buildAuditRecord,
  createLogAuditSink,
  pseudonymizeActor,
} from './audit';
import type { AuditInput } from './audit';

const SECRET = 'audit-test-secret';
const INPUT: AuditInput = {
  userId: 'user-raw-id-42',
  runId: 'run-1',
  stepId: 's1',
  actionId: 'personal_event_create',
  risk: 'R1',
  outcome: 'ok',
  argsHash: 'a'.repeat(64),
  confirmed: false,
  durationMs: 12.4,
};

describe('buildAuditRecord', () => {
  it('emits only whitelisted fields', () => {
    const polluted = {
      ...INPUT,
      args: { secret: 'SENSITIVE' },
      session: 'platform-session-token',
      result: { leak: true },
    } as unknown as AuditInput;
    const record = buildAuditRecord(polluted, SECRET);
    expect(Object.keys(record).sort()).toEqual(
      ['actionId', 'actor', 'argsHash', 'confirmed', 'durationMs', 'outcome', 'risk', 'runId', 'stepId'].sort(),
    );
    const text = JSON.stringify(record);
    expect(text).not.toContain('SENSITIVE');
    expect(text).not.toContain('platform-session-token');
    expect(text).not.toContain('user-raw-id-42');
  });

  it('pseudonymizes the actor consistently per secret', () => {
    const a = buildAuditRecord(INPUT, SECRET).actor;
    expect(a).toBe(pseudonymizeActor('user-raw-id-42', SECRET));
    expect(a).toBe(buildAuditRecord(INPUT, SECRET).actor);
    expect(a).not.toBe(buildAuditRecord(INPUT, 'other-secret').actor);
    expect(a).not.toBe(buildAuditRecord({ ...INPUT, userId: 'someone-else' }, SECRET).actor);
    expect(a).toMatch(/^[0-9a-f]{24}$/);
  });

  it('rounds duration and clamps bad values', () => {
    expect(buildAuditRecord(INPUT, SECRET).durationMs).toBe(12);
    expect(buildAuditRecord({ ...INPUT, durationMs: -5 }, SECRET).durationMs).toBe(0);
    expect(buildAuditRecord({ ...INPUT, durationMs: Number.NaN }, SECRET).durationMs).toBe(0);
  });

  it('only keeps well-formed error codes', () => {
    expect(buildAuditRecord({ ...INPUT, outcome: 'failed', errorCode: 'rate_limited' }, SECRET).errorCode).toBe(
      'rate_limited',
    );
    expect(
      buildAuditRecord({ ...INPUT, outcome: 'failed', errorCode: 'user said: hunter2 / secret' }, SECRET).errorCode,
    ).toBe('invalid_code');
    expect('errorCode' in buildAuditRecord(INPUT, SECRET)).toBe(false);
  });

  it('requires a secret', () => {
    expect(() => buildAuditRecord(INPUT, '')).toThrow();
  });
});

describe('createLogAuditSink', () => {
  it('writes exactly one assistant.action record per call', () => {
    const logs: { event: string; fields: Record<string, unknown> }[] = [];
    const sink = createLogAuditSink((event, fields) => void logs.push({ event, fields }), { actorSecret: SECRET });
    sink.record(INPUT);
    expect(logs).toHaveLength(1);
    expect(logs[0]?.event).toBe(AUDIT_EVENT);
    expect(logs[0]?.fields.actor).toBe(pseudonymizeActor('user-raw-id-42', SECRET));
    expect(JSON.stringify(logs)).not.toContain('user-raw-id-42');
  });
});

describe('MemoryAuditSink', () => {
  it('collects whitelisted records', () => {
    const sink = new MemoryAuditSink(SECRET);
    sink.record(INPUT);
    sink.record({ ...INPUT, outcome: 'denied', errorCode: 'role_denied' });
    expect(sink.records.map((record) => record.outcome)).toEqual(['ok', 'denied']);
    expect(JSON.stringify(sink.records)).not.toContain('user-raw-id-42');
  });
});
