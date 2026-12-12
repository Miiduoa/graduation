import type { ResizeMode } from 'expo-av';
import { legacyVideoPlayer, resolveLegacyVideoPlayer } from '../../utils/legacyVideoPlayer';

jest.mock('expo-av', () => ({}));

const Video = jest.fn() as unknown as typeof import('expo-av').Video;
const contain = 'contain' as ResizeMode;

describe('legacyVideoPlayer', () => {
  it('treats an incomplete native module as unavailable at import time', () => {
    expect(legacyVideoPlayer).toBeNull();
  });

  it('returns null when importing the native module throws', () => {
    expect(resolveLegacyVideoPlayer(() => {
      throw new Error('Native module unavailable');
    })).toBeNull();
  });

  it.each([null, undefined, {}])('rejects an unavailable Video export (%p)', (native) => {
    expect(resolveLegacyVideoPlayer(() => native)).toBeNull();
  });

  it('preserves the contained resize mode even when the native enum is missing', () => {
    const load = jest.fn(() => ({ Video }));
    expect(resolveLegacyVideoPlayer(load)).toEqual({ Video, resizeMode: contain });
    expect(load).toHaveBeenCalledTimes(1);
  });

  it('exposes the existing native Video component and resize mode', () => {
    const ResizeMode = { CONTAIN: contain } as typeof import('expo-av').ResizeMode;
    expect(resolveLegacyVideoPlayer(() => ({ Video, ResizeMode }))).toEqual({
      Video,
      resizeMode: contain,
    });
  });
});
