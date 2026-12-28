'use client';

import { useEffect, useRef, useState } from 'react';
import { getAuth } from '@/lib/firebase';
import { isPrivateFileObjectPath, resolvePrivateMedia } from '@/lib/privateFiles';
import { openStaticPdf, type StaticPdf } from './PrivateAttachmentPdf';
import { Modal } from './ui/Modal';
import styles from './PrivateAttachment.module.css';

type Props = { path: string; name: string; onClose: () => void };
type Preview = { kind: 'pdf'; pdf: StaticPdf } | { kind: 'text'; text: string } | { kind: 'error' };
const ACTIVE_PDF = /\/(?:JavaScript|JS|Launch|AA|XFA|RichMedia|EmbeddedFile|SubmitForm|GoToR|URI|Movie|Sound)\b/i;

async function loadPreview(path: string, name: string, signal: AbortSignal): Promise<Preview> {
  if (!isPrivateFileObjectPath(path)) throw new Error('Invalid source');
  const media = await resolvePrivateMedia(path, signal);
  signal.throwIfAborted();
  if (!(media instanceof Blob) || !media.size) throw new Error('Unavailable');
  const mime = media.type.split(';')[0].trim().toLowerCase();
  if (/\.txt$/i.test(name) && mime === 'text/plain' && media.size <= 1024 * 1024) {
    const text = new TextDecoder('utf-8', { fatal: true }).decode(await media.arrayBuffer());
    if (text.includes('\0') || /<\s*[!/?a-z][^>]*>/i.test(text)) throw new Error('Not plain text');
    return { kind: 'text', text };
  }
  if (/\.pdf$/i.test(name) && mime === 'application/pdf' && media.size <= 25 * 1024 * 1024) {
    const data = new Uint8Array(await media.arrayBuffer());
    signal.throwIfAborted();
    const raw = new TextDecoder('latin1').decode(data);
    if (!/^%PDF-(?:1\.[0-7]|2\.0)\s/.test(raw) || !/%%EOF\s*$/.test(raw) ||
        ACTIVE_PDF.test(raw.replace(/#([\da-f]{2})/gi, (_, hex) => String.fromCharCode(parseInt(hex, 16))))) {
      throw new Error('Not a static PDF');
    }
    return { kind: 'pdf', pdf: await openStaticPdf(data, signal) };
  }
  throw new Error('Unsupported type');
}

function PdfPage({ pdf, number, zoom }: { pdf: StaticPdf; number: number; zoom: boolean }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const [state, setState] = useState<'loading' | 'ready' | 'failed'>('loading');
  useEffect(() => {
    const node = canvas.current;
    if (!node) return;
    const controller = new AbortController();
    const { signal } = controller;
    void pdf.render(node, number, signal).then(() => {
      if (!signal.aborted) setState('ready');
    }, () => {
      if (!signal.aborted) setState('failed');
    });
    return () => {
      controller.abort();
      node.width = 0;
      node.height = 0;
    };
  }, [pdf, number]);
  return (
    <div className={styles.sheet} tabIndex={0} role="region" aria-label="PDF 內容">
      {state === 'loading' && <span role="status">正在載入第 {number} 頁…</span>}
      {state === 'failed' && <span role="alert">無法顯示這一頁。</span>}
      <canvas
        ref={canvas}
        hidden={state !== 'ready'}
        role="img"
        aria-label={`文件第 ${number} 頁`}
        className={zoom ? styles.enlarged : undefined}
      />
    </div>
  );
}

function PreviewSession({ path, name, onClose, onRetry }: Props & { onRetry: () => void }) {
  const [preview, setPreview] = useState<Preview>();
  const [page, setPage] = useState(1);
  const [zoom, setZoom] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    const fail = () => {
      if (signal.aborted) return;
      controller.abort();
      setPreview({ kind: 'error' });
    };
    const timeout = setTimeout(fail, 30_000);
    let unsubscribe: (() => void) | undefined;
    // Skip an opening that was already closed or replaced before its first read.
    void Promise.resolve().then(async () => {
      if (signal.aborted) return;
      const auth = getAuth();
      const uid = auth?.currentUser?.uid;
      if (!auth || !uid) return fail();
      unsubscribe = auth.onAuthStateChanged((user) => {
        if (user?.uid !== uid) fail();
      });
      const result = await loadPreview(path, name, signal);
      if (auth.currentUser?.uid !== uid) return fail();
      if (!signal.aborted) setPreview(result);
    }).catch(fail).finally(() => clearTimeout(timeout));
    return () => {
      clearTimeout(timeout);
      unsubscribe?.();
      controller.abort();
    };
  }, [path, name]);

  const count = preview?.kind === 'pdf' ? preview.pdf.count : 0;
  return (
    <Modal isOpen title="附件預覽" description={name} size="xl" onClose={onClose}
      footer={count > 0 && (
        <div className={styles.controls}>
          <button type="button" className={`btn ${styles.action}`} onClick={() => setZoom(!zoom)}>
            {zoom ? '符合寬度' : '放大'}
          </button>
          <button type="button" className={`btn ${styles.action}`} disabled={page <= 1} onClick={() => setPage(page - 1)}>上一頁</button>
          <span aria-live="polite" aria-atomic="true">第 {page} 頁，共 {count} 頁</span>
          <button type="button" className={`btn ${styles.action}`} disabled={page >= count} onClick={() => setPage(page + 1)}>下一頁</button>
        </div>
      )}
    >
      {!preview && <span role="status">正在讀取附件…</span>}
      {preview?.kind === 'error' && (
        <div className={styles.controls}>
          <span role="alert">無法讀取附件。請確認存取權限與檔案格式。</span>
          <button type="button" className={`btn ${styles.action}`} onClick={onRetry}>重試預覽</button>
        </div>
      )}
      {preview?.kind === 'text' && <pre className={styles.sheet} tabIndex={0}>{preview.text}</pre>}
      {preview?.kind === 'pdf' && <PdfPage key={page} pdf={preview.pdf} number={page} zoom={zoom} />}
    </Modal>
  );
}

export function PrivateAttachmentPreview(props: Props) {
  const [attempt, setAttempt] = useState(0);
  return <PreviewSession key={attempt} {...props} onRetry={() => setAttempt(attempt + 1)} />;
}
