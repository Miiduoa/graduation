import { playbackSessionKey, playbackSeconds, playbackProgressPercent, resolvePlaybackDuration } from '../../utils/videoPlaybackState';

describe('video playback state', () => {
  it('isolates material identity even when the same URL is reused', () => {
    expect(playbackSessionKey('url', 'a', 'course')).not.toBe(playbackSessionKey('url', 'b', 'course'));
    expect(playbackSessionKey('url', 'a', 'course')).not.toBe(playbackSessionKey('other', 'a', 'course'));
    expect(playbackSessionKey('url', 'a', 'course')).not.toBe(playbackSessionKey('url', 'a', 'other'));
    expect(playbackSessionKey('url', 'a', 'course')).toBe(playbackSessionKey('url', 'a', 'course'));
  });

  it('does not collide when source fields contain separators', () => {
    expect(playbackSessionKey('a|b', 'c')).not.toBe(playbackSessionKey('a', 'b|c'));
  });

  it.each([undefined, NaN, Infinity, -Infinity, -1])('ignores invalid native timing %s', (value) => {
    expect(playbackSeconds(value)).toBeUndefined();
  });

  it.each([[0, 0], [1250, 1.25]])('converts %s milliseconds into %s seconds', (value, expected) => {
    expect(playbackSeconds(value)).toBe(expected);
  });

  it('prefers positive native duration over both the previous value and estimate', () => {
    expect(resolvePlaybackDuration(50000, 100, 200)).toBe(50);
  });

  it.each([undefined, 0, NaN, Infinity, -1])('preserves known duration for partial native timing %s', (value) => {
    expect(resolvePlaybackDuration(value, 100, 200)).toBe(100);
    expect(resolvePlaybackDuration(value, 0, 200)).toBe(200);
  });

  it.each([0, -1, NaN, Infinity])('rejects invalid material estimate %s', (estimate) => {
    expect(resolvePlaybackDuration(undefined, 0, estimate)).toBe(0);
  });

  it.each([[NaN, 10], [-1, 10], [Infinity, 10], [10, 0], [10, NaN], [10, Infinity], [10, -1]])(
    'prevents invalid progress (%s / %s) from reporting completion',
    (position, duration) => {
      expect(playbackProgressPercent(position, duration)).toBe(0);
    },
  );

  it.each([[0, 10, 0], [8.9, 10, 89], [9, 10, 90], [12, 10, 100]])(
    'preserves bounded progress (%s / %s)',
    (position, duration, expected) => {
      expect(playbackProgressPercent(position, duration)).toBeCloseTo(expected);
    },
  );
});
