import { playbackSessionKey, playbackSeconds, playbackProgressPercent } from '../../utils/videoPlaybackState';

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
