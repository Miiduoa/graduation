import { describe, expect, it } from 'vitest';
import { homeGreeting } from './AssistantWorkspaceEntry';

// Taipei is UTC+8 without daylight saving time.
const taipei = (hour: number, minute = 0) => new Date(Date.UTC(2026, 11, 7, hour - 8, minute));

describe('homeGreeting', () => {
  it('follows the campus clock rather than the device time zone', () => {
    expect(homeGreeting(taipei(5))).toBe('早安');
    expect(homeGreeting(taipei(10, 59))).toBe('早安');
    expect(homeGreeting(taipei(11))).toBe('午安');
    expect(homeGreeting(taipei(17, 59))).toBe('午安');
    expect(homeGreeting(taipei(18))).toBe('晚安');
    expect(homeGreeting(taipei(0))).toBe('晚安');
    expect(homeGreeting(taipei(4, 59))).toBe('晚安');
  });
});
