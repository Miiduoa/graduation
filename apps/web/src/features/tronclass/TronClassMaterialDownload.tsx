'use client';

import { useEffect, useRef, useState } from 'react';
import { assertAssignmentFileMagic } from '@campus/shared/src/assignmentFiles';
import type { PersonalImportDocumentSection } from '@campus/shared/src/imports/documents';
import { readPersonalImportDocumentFile } from '@/lib/personalImportDocuments';
import { tronClassErrorMessage, TronClassRequestError, type TronClassClient } from '@/lib/tronClassIntegrationClient';
import styles from './tronclass.module.css';

const previewTypes: Record<string, string> = {
  pdf: 'application/pdf', txt: 'text/plain', jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp',
};
const unsupported = '這份檔案無法在這裡預覽，可下載原檔閱讀。';
type Preview = { imageUrl: string; name: string } | { pages: PersonalImportDocumentSection[] } | { text: string };

function previewType(name: string) {
  return previewTypes[/\.(pdf|txt|jpe?g|png|webp)$/i.exec(name)?.[1]?.toLowerCase() ?? ''];
}

export function TronClassMaterialDownload({
  client, revision, courseId, activityId, uploadKey, name, onConnectionChanged,
}: {
  client: Pick<TronClassClient, 'downloadMaterial'>;
  revision: string;
  courseId: number;
  activityId: number;
  uploadKey: string;
  name: string;
  onConnectionChanged?: (reason?: unknown) => void;
}) {
  const [busy, setBusy] = useState<'preview' | 'download' | null>(null);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [preview, setPreview] = useState<Preview | null>(null);
  const [page, setPage] = useState(0);
  const request = useRef<AbortController | null>(null);
  const imageUrl = useRef<string | null>(null);
  const connectionChanged = useRef(onConnectionChanged);
  useEffect(() => { connectionChanged.current = onConnectionChanged; }, [onConnectionChanged]);
  // The workspace remounts this attachment when its owner, revision or material changes.
  useEffect(() => () => {
    request.current?.abort();
    if (imageUrl.current) URL.revokeObjectURL(imageUrl.current);
  }, []);

  function closePreview() {
    if (busy === 'preview') {
      request.current?.abort();
      request.current = null;
      setBusy(null);
    }
    if (imageUrl.current) URL.revokeObjectURL(imageUrl.current);
    imageUrl.current = null;
    setPreview(null);
    setPage(0);
    setMessage('');
  }

  async function read(action: 'preview' | 'download') {
    if (request.current) return;
    const controller = new AbortController();
    request.current = controller;
    setBusy(action);
    setError('');
    setMessage('');
    try {
      const { blob, filename } = await client.downloadMaterial({ courseId, activityId, uploadKey, revision }, controller.signal);
      if (controller.signal.aborted) return;
      if (action === 'download') {
        const href = URL.createObjectURL(blob);
        const link = document.createElement('a');
        link.href = href;
        link.download = filename;
        document.body.appendChild(link);
        try { link.click(); }
        finally {
          link.remove();
          setTimeout(() => URL.revokeObjectURL(href), 1000);
        }
        setMessage('已開始下載。');
        return;
      }
      if (!previewType(name) || previewType(name) !== blob.type || previewType(filename) !== blob.type) {
        setError(unsupported);
        return;
      }
      const isPdf = blob.type === 'application/pdf';
      const isText = blob.type === 'text/plain';
      if (isText && blob.size > 64 * 1024) { setError(unsupported); return; }
      const header = new Uint8Array(await blob.slice(0, 12).arrayBuffer());
      if (controller.signal.aborted) return;
      assertAssignmentFileMagic(isPdf || isText ? 'file' : 'image', blob.type, header);
      if (isText) {
        const bytes = new Uint8Array(await blob.arrayBuffer());
        if (controller.signal.aborted) return;
        const text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
        if (Array.from(text).some(character => {
        const code = character.charCodeAt(0);
        return (code < 32 && code !== 9 && code !== 10 && code !== 13) || code === 127 || code === 0xfffd;
      })) { setError(unsupported); return; }
        setPreview({ text });
      } else if (isPdf) {
        const document = await readPersonalImportDocumentFile(new File([blob], filename, { type: blob.type }), controller.signal);
        if (!controller.signal.aborted) setPreview({ pages: document.sections });
      } else {
        imageUrl.current = URL.createObjectURL(blob);
        setPreview({ imageUrl: imageUrl.current, name: filename });
      }
    } catch (reason) {
      if (controller.signal.aborted) return;
      if (reason instanceof TronClassRequestError && connectionChanged.current &&
        ['TRONCLASS_BINDING_CHANGED', 'TRONCLASS_RECONNECT_REQUIRED', 'SESSION_CHANGED', 'SIGN_IN_REQUIRED'].includes(reason.code)) {
        connectionChanged.current(reason);
      } else {
        setError(action === 'preview' && !(reason instanceof TronClassRequestError) ? unsupported : tronClassErrorMessage(reason));
      }
    } finally {
      if (request.current === controller && !controller.signal.aborted) {
        request.current = null;
        setBusy(null);
      }
    }
  }

  const current = preview && 'pages' in preview ? preview.pages[page] : null;
  return (
    <div>
      <div className={styles.actions}>
        {previewType(name) && <button type="button" className={styles.textButton} disabled={busy === 'download'}
          aria-expanded={!!preview} onClick={() => preview || busy === 'preview' ? closePreview() : void read('preview')}>
          {preview ? '關閉預覽' : busy === 'preview' ? '取消讀取' : previewType(name) === 'application/pdf' ? '閱讀 PDF 文字' : previewType(name) === 'text/plain' ? '閱讀文字' : '預覽圖片'} {name}
        </button>}
        <button type="button" className={`${styles.textButton} ${styles.sourceLink}`}
          disabled={!!busy} onClick={() => void read('download')}>
          {busy === 'download' ? '正在下載' : '下載'} {name}
        </button>
      </div>
      {busy === 'preview' && <p className={styles.muted} role="status">正在讀取教材…</p>}
      {message && <span className={styles.muted} role="status">{message}</span>}
      {error && <p className={styles.error} role="alert">{error}</p>}
      {preview && 'imageUrl' in preview && (
        // eslint-disable-next-line @next/next/no-img-element -- Private files stay in the browser.
        <img src={preview.imageUrl} alt={preview.name} style={{ maxWidth: '100%', height: 'auto' }}
          onError={() => { closePreview(); setError(unsupported); }} />
      )}
      {preview && 'text' in preview && <section aria-label={`${name} 文字預覽`}>
        <p className={styles.bodyText}>{preview.text}</p>
      </section>}
      {current && preview && 'pages' in preview && (
        <section aria-label={`${name} 文字預覽`}>
          <div className={styles.actions}>
            <button type="button" className={styles.textButton} disabled={!page} onClick={() => setPage(page - 1)}>上一頁</button>
            <span aria-live="polite">第 {page + 1} 頁，共 {preview.pages.length} 頁</span>
            <button type="button" className={styles.textButton} disabled={page + 1 >= preview.pages.length}
              onClick={() => setPage(page + 1)}>下一頁</button>
          </div>
          <p className={styles.bodyText}>{current.rows.map(row => row.cells.join(' ')).join('\n') ||
            '這一頁沒有可顯示的文字。可下載原檔查看圖表與版面。'}</p>
        </section>
      )}
    </div>
  );
}
