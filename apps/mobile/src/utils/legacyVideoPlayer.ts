import type { ResizeMode } from 'expo-av';

type LegacyVideoExports = Pick<typeof import('expo-av'), 'Video' | 'ResizeMode'>;
type LegacyVideoPlayer = {
  Video: LegacyVideoExports['Video'];
  resizeMode: ResizeMode;
};

// Keep the deprecated native module behind a single boundary until expo-video migration.
// Some older native builds throw on import or do not expose the Video component.
export function resolveLegacyVideoPlayer(
  load: () => Partial<LegacyVideoExports> | null | undefined,
): LegacyVideoPlayer | null {
  try {
    const native = load();
    if (!native?.Video) return null;
    return {
      Video: native.Video,
      resizeMode: native.ResizeMode?.CONTAIN ?? ('contain' as ResizeMode),
    };
  } catch {
    return null;
  }
}

export const legacyVideoPlayer = resolveLegacyVideoPlayer(() => {
  // eslint-disable-next-line @typescript-eslint/no-require-imports -- Optional native module may throw on import.
  return require('expo-av') as LegacyVideoExports;
});
