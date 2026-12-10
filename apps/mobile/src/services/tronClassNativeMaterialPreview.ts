import { assertAssignmentFileMagic } from '@campus/shared/src/assignmentFiles';
import type { NativeTronClassDownloadedFile } from './tronClassNativeDownload';

/** Read-only, bounded local preview. Never executes HTML, opens URLs or writes files. */
export type NativeTronClassMaterialPreview =
  | { kind: 'text'; text: string }
  | { kind: 'image'; uri: string };

const types: Record<string, string> = {
  txt: 'text/plain', jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp',
};
const mime = (name: string) => types[/\.([a-z0-9]+)$/i.exec(name)?.[1].toLowerCase() ?? ''];
export function canPreviewNativeTronClassMaterial(name: string): boolean {
  return typeof mime(name) === 'string';
}

const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
function base64(bytes: Uint8Array): string {
  let result = '';
  for (let i = 0; i < bytes.length; i += 3) {
    const a = bytes[i], b = bytes[i + 1] ?? 0, c = bytes[i + 2] ?? 0;
    result += alphabet[a >> 2] + alphabet[((a & 3) << 4) | (b >> 4)] +
      (i + 1 < bytes.length ? alphabet[((b & 15) << 2) | (c >> 6)] : '=') +
      (i + 2 < bytes.length ? alphabet[c & 63] : '=');
  }
  return result;
}

/** Both the authorized listing and BFF attachment metadata must agree. */
export function createNativeTronClassMaterialPreview(
  name: string,
  file: NativeTronClassDownloadedFile,
): NativeTronClassMaterialPreview | null {
  const type = mime(name);
  if (!type || mime(file.filename) !== type || file.contentType !== type ||
    !file.bytes.length || file.bytes.length > (type === 'text/plain' ? 64 * 1024 : 1024 * 1024)) return null;
  try {
    assertAssignmentFileMagic(type === 'text/plain' ? 'file' : 'image', type, file.bytes);
    if (type === 'text/plain') {
      const text = new TextDecoder('utf-8', { fatal: true }).decode(file.bytes);
      // Some native decoders may substitute invalid bytes despite the fatal option.
      if (Array.from(text).some(character => {
        const code = character.charCodeAt(0);
        return (code < 32 && code !== 9 && code !== 10 && code !== 13) || code === 127 || code === 0xfffd;
      })) return null;
      return { kind: 'text', text };
    }
    return { kind: 'image', uri: `data:${type};base64,${base64(file.bytes)}` };
  } catch {
    return null;
  }
}
