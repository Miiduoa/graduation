import * as FileSystem from 'expo-file-system/legacy';

function cacheAbortError(): Error {
  return Object.assign(new Error('Cache operation aborted'), { name: 'AbortError' });
}

function checkCacheAbort(signal?: AbortSignal): void {
  if (signal?.aborted) throw cacheAbortError();
}

export async function cachePrivateBlob(
  blob: Blob,
  filename: string,
  signal?: AbortSignal,
): Promise<{ uri: string; dispose: () => Promise<void> }> {
  checkCacheAbort(signal);
  const base64 = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    let settled = false;
    function finish(action: () => void): void {
      if (settled) return;
      settled = true;
      signal?.removeEventListener('abort', onSignalAbort);
      reader.onload = null;
      reader.onerror = null;
      reader.onabort = null;
      action();
    }
    function onSignalAbort(): void {
      if (settled) return;
      // Settle independently of native abort events, which may be missing.
      finish(() => reject(cacheAbortError()));
      try { reader.abort(); } catch { /* Best effort on older native implementations. */ }
    }
    reader.onload = () => finish(() => {
      const result = reader.result;
      const separator = typeof result === 'string' ? result.indexOf(',') : -1;
      if (typeof result !== 'string' || separator < 0 ||
          !/^data:[^,]*;base64$/i.test(result.slice(0, separator)) ||
          (blob.size > 0 && separator === result.length - 1)) {
        reject(new Error('無法讀取檔案'));
        return;
      }
      resolve(result.slice(separator + 1));
    });
    reader.onerror = () => finish(() => reject(new Error('無法讀取檔案')));
    reader.onabort = () => finish(() => reject(cacheAbortError()));
    signal?.addEventListener('abort', onSignalAbort, { once: true });
    if (signal?.aborted) {
      onSignalAbort();
      return;
    }
    try { reader.readAsDataURL(blob); } catch (error) { finish(() => reject(error)); }
  });
  // Native FileReader may finish after the view has closed. Do not write stale data.
  checkCacheAbort(signal);
  if (!FileSystem.cacheDirectory) throw new Error('暫時無法儲存檔案');
  const safe = filename.replace(/[^a-zA-Z0-9._-]/g, '_');
  const uri = `${FileSystem.cacheDirectory}private-${Date.now()}-${Math.random().toString(36).slice(2)}-${safe}`;
  const dispose = () => FileSystem.deleteAsync(uri, { idempotent: true });
  try {
    await FileSystem.writeAsStringAsync(uri, base64, { encoding: FileSystem.EncodingType.Base64 });
    // Native writes cannot necessarily be interrupted. Remove the file if cancelled mid-write.
    checkCacheAbort(signal);
  } catch (error) {
    // A native write can fail after creating a partial private file.
    try { await dispose(); } catch { /* Preserve the original write error. */ }
    throw error;
  }
  return { uri, dispose };
}
