'use client';

import { useEffect, useRef, useState } from 'react';
import type { StaticPdf } from '@/components/PrivateAttachmentPdf';
import { Button } from '@/components/ui/Button';
import { preparePrint, type LocalDocument } from './localDocument';
import styles from './print.module.css';

function PdfPage({ pdf, number }: { pdf: StaticPdf; number: number }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const [state, setState] = useState<'reading' | 'ready' | 'failed'>('reading');
  useEffect(() => {
    const node = canvas.current;
    if (!node) return;
    const read = new AbortController();
    void pdf.render(node, number, read.signal).then(() => {
      if (!read.signal.aborted) setState('ready');
    }, () => {
      if (!read.signal.aborted) setState('failed');
    });
    return () => {
      read.abort();
      node.width = node.height = 0;
    };
  }, [number, pdf]);
  return <>
    {state === 'reading' && <p role="status">正在讀取第 {number} 頁…</p>}
    {state === 'failed' && <p role="alert">無法顯示這一頁，請下載原檔查看。</p>}
    <canvas hidden={state !== 'ready'} ref={canvas} role="img" aria-label={`文件第 ${number} 頁`} />
  </>;
}

export function DocumentPreview({ selection }: { selection: LocalDocument }) {
  const [page, setPage] = useState(1);
  const [failed, setFailed] = useState(false);
  if (selection.kind === 'office') return null;
  const pdf = selection.kind === 'pdf' && selection.pdf;
  return (
    <section aria-label="文件內容" className={styles.preview}>
      {selection.kind === 'image' && !failed ? (
        // eslint-disable-next-line @next/next/no-img-element -- Local blobs must never reach the image optimizer.
        <img src={selection.url} alt={selection.file.name} onError={() => setFailed(true)} />
      ) : pdf ? (
        <>
          <PdfPage key={page} pdf={pdf} number={page} />
          {pdf.count > 1 && <div className={styles.pages}>
            <Button disabled={page <= 1} onClick={() => setPage(page - 1)}>上一頁</Button>
            <span aria-live="polite">第 {page} 頁，共 {pdf.count} 頁</span>
            <Button disabled={page >= pdf.count} onClick={() => setPage(page + 1)}>下一頁</Button>
          </div>}
        </>
      ) : <p role="alert">這份文件無法在此預覽，請下載原檔後用其他 App 開啟。</p>}
    </section>
  );
}

export type PrintStage = 'prepare' | 'requested' | 'opened';

export function PrintStep({ selection, stage, onStep, onBack, onDownload }: {
  selection: LocalDocument;
  stage: PrintStage;
  onStep(stage: PrintStage): void;
  onBack(): void;
  onDownload(): void;
}) {
  const [progress, setProgress] = useState('');
  const [host, setHost] = useState<Window | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    const fail = () => {
      if (signal.aborted) return;
      controller.abort();
      setFailed(true);
    };
    const timer = setTimeout(fail, 90_000);
    void preparePrint(selection, signal, (page, total) => setProgress(`正在準備第 ${page} 頁，共 ${total} 頁…`))
      .then(frame => {
        if (signal.aborted) return;
        frame.addEventListener('beforeprint', () => {
          if (!signal.aborted) onStep('opened');
        }, { once: true });
        setHost(frame);
      }, fail)
      .finally(() => clearTimeout(timer));
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [selection, onStep]);

  function print() {
    if (!host || failed) return;
    try {
      // beforeprint is the evidence for the “opened” state. A browser may ignore print().
      onStep('requested');
      host.print();
    } catch {
      setFailed(true);
      onStep('prepare');
    }
  }

  return <>
    <dl className={styles.info}>
      <dt>文件</dt><dd>{selection.file.name}</dd>
      {stage === 'prepare' ? <><dt>列印位置</dt><dd>系統列印視窗</dd></>
        : <><dt>列印進度</dt><dd>請在系統列印視窗查看</dd></>}
    </dl>
    {failed && <p role="alert" className={styles.error}>無法開啟系統列印，請下載原檔後列印。</p>}
    {stage === 'prepare' && !host && !failed && <p role="status">{progress}</p>}
    {stage === 'prepare' && !failed && <p>請在系統列印視窗確認份數、紙張、彩色與雙面選項。</p>}
    {(failed || stage === 'requested') && <Button onClick={onDownload}>下載檔案</Button>}
    <Button size="lg" variant={stage === 'prepare' ? 'default' : 'primary'} onClick={onBack}>
      {stage === 'prepare' ? '取消' : '回到文件'}
    </Button>
    {stage === 'prepare' && !failed && <Button variant="primary" size="lg" disabled={!host} onClick={print}>
      開啟系統列印
    </Button>}
  </>;
}
