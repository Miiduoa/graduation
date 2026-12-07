import { describe, expect, it } from 'vitest';
import { assistantGreeting } from './assistantGreeting';

const at = (iso: string) => new Date(iso);

describe('assistantGreeting', () => {
  it('reads the hour in Taipei time', () => {
    expect(assistantGreeting(at('2026-12-07T00:30:00Z'))).toBe('早安'); // 08:30 Taipei
    expect(assistantGreeting(at('2026-12-07T04:00:00Z'))).toBe('午安'); // 12:00
    expect(assistantGreeting(at('2026-12-07T07:00:00Z'))).toBe('下午好'); // 15:00
    expect(assistantGreeting(at('2026-12-07T12:00:00Z'))).toBe('晚上好'); // 20:00
    expect(assistantGreeting(at('2026-12-06T19:00:00Z'))).toBe('晚上好'); // 03:00
  });
});
