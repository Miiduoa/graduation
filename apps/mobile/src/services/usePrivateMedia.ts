import { cachePrivateBlob } from './privateFileCache';
import { useEffect, useMemo, useState } from 'react';
import { isPrivateFileObjectPath, resolvePrivateMedia } from './privateFiles';

export function usePrivateMedia(value: string | null | undefined) {
  // A previous request can refer to a cache file already removed by cleanup.
  const request = useMemo(() => ({ value }), [value]);
  const [result, setResult] = useState<{ request: typeof request; url: string | null } | null>(null);
  useEffect(() => {
    if (!isPrivateFileObjectPath(request.value)) return;
    const controller = new AbortController();
    let active = true;
    let cached: Awaited<ReturnType<typeof cachePrivateBlob>> | undefined;
    void resolvePrivateMedia(request.value, controller.signal)
      .then(async (media) => {
        if (!active) return;
        if (media instanceof Blob) {
          const extension = media.type.split('/')[1]?.replace(/[^a-zA-Z0-9]/g, '') || 'bin';
          cached = await cachePrivateBlob(media, `media.${extension}`, controller.signal);
          if (!active) {
            await cached.dispose().catch(() => {});
            return;
          }
        }
        const url = cached?.uri ?? (typeof media === 'string' ? media : null);
        if (active) setResult({ request, url });
      })
      .catch(() => {
        if (active) setResult({ request, url: null });
      });
    return () => {
      active = false;
      controller.abort();
      void cached?.dispose().catch(() => {});
    };
  }, [request]);
  return value && !isPrivateFileObjectPath(value)
    ? value
    : result?.request === request
      ? result.url
      : null;
}
