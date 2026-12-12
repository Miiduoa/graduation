'use client';

import Link from 'next/link';
import { useLayoutEffect, useRef, useState } from 'react';
import { useAuth } from '@/components/AuthGuard';
import { CampusIcon } from '@/components/CampusIcon';
import { SiteShell } from '@/components/SiteShell';
import { Button } from '@/components/ui/Button';
import { useOptionalNuniSession } from '@/features/nuni/Session';
import { useActiveRequest } from '@/features/platform/useActiveRequest';
import { campusServiceHref } from '@/lib/campusNavigationLinks';
import { useCampusBrowseContext } from '@/lib/useCampusBrowseContext';
import { DocumentPreview, PrintStep, type PrintStage } from './DocumentPreview';
import {
  acceptDocuments, DocumentProblem, downloadOriginal, readDocument, sizeLabel, type LocalDocument,
} from './localDocument';
import styles from './print.module.css';

type Stage = 'choose' | 'document' | 'remove' | 'download' | 'share' | 'error' | PrintStage;
const titles: Record<Stage, string> = {
  choose: '文件與列印', document: '文件預覽', remove: '移除目前文件？', share: '系統分享選單',
  download: '檔案已交由瀏覽器下載', prepare: '準備開啟列印', requested: '已要求開啟列印',
  opened: '列印視窗已開啟', error: '文件無法處理',
};

export default function PrintPage() {
  const auth = useAuth();
  const platform = useOptionalNuniSession();
  const campus = useCampusBrowseContext();
  const scope = JSON.stringify([
    auth.user?.uid, auth.loading, !!auth.error, platform?.session?.platformAccountId,
    platform?.session?.context, platform?.loading, !!platform?.error, platform?.pendingLogout,
    campus.schoolId, campus.status,
  ]);
  const [owner, setOwner] = useState<string | null>(null);
  return <PrintDesk key={scope} changed={owner !== null && owner !== scope}
    onSelection={selected => setOwner(selected ? scope : null)}
    campusHref={campusServiceHref('/explore', campus.schoolSearch)} />;
}

function PrintDesk({ changed, onSelection, campusHref }: {
  changed: boolean;
  onSelection(selected: boolean): void;
  campusHref: string;
}) {
  const [stage, setStage] = useState<Stage>('choose');
  const [selection, setSelection] = useState<LocalDocument | null>(null);
  const [failure, setFailure] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState<'read' | 'share' | null>(null);
  const [version, setVersion] = useState(0);
  const input = useRef<HTMLInputElement>(null);
  const current = useRef<AbortController | null>(null);
  const pending = useRef<AbortController | null>(null);
  const capture = useActiveRequest();
  const lock = useRef(false);
  const title = changed ? '文件範圍已改變'
    : stage === 'document' && selection?.kind === 'office' ? '用其他 App 開啟 Word 文件'
      : titles[stage];

  useLayoutEffect(() => {
    const node = input.current;
    const cancelled = () => setNotice('已取消選擇文件。');
    node?.addEventListener('cancel', cancelled);
    return () => {
      node?.removeEventListener('cancel', cancelled);
      pending.current?.abort();
      current.current?.abort();
    };
  }, []);

  function reset(stage: Stage) {
    setNotice('');
    setFailure('');
    setStage(stage);
  }

  function pick() {
    if (lock.current || !input.current) return;
    setNotice('');
    try {
      input.current.click();
    } catch {
      setFailure('無法開啟檔案選擇器，請使用其他瀏覽器。');
    }
  }

  async function choose(file: File | undefined) {
    if (lock.current) return;
    if (!file) {
      setNotice('已取消選擇文件。');
      return;
    }
    lock.current = true;
    const live = capture();
    const request = new AbortController();
    pending.current = request;
    onSelection(true);
    setBusy('read');
    setFailure('');
    setNotice('');
    try {
      const next = await readDocument(file, request.signal);
      if (!live() || request.signal.aborted) return;
      current.current?.abort();
      current.current = request;
      setSelection(next);
      setVersion(value => value + 1);
      setStage('document');
    } catch (error) {
      if (!live() || request.signal.aborted) return;
      request.abort();
      setStage('error');
      setFailure(error instanceof DocumentProblem ? error.message : '無法開啟這份文件，請重新選取。');
    } finally {
      if (live()) {
        pending.current = null;
        lock.current = false;
        setBusy(null);
      }
    }
  }

  async function share() {
    if (!selection || lock.current) return;
    const live = capture();
    const data = { files: [selection.file], title: selection.file.name };
    setNotice('');
    setFailure('');
    lock.current = true;
    setBusy('share');
    try {
      if (typeof navigator.share !== 'function' || !navigator.canShare?.(data)) {
        setFailure('此瀏覽器不支援分享檔案，請先下載。');
        return;
      }
      await navigator.share(data);
      if (live()) setStage('share');
    } catch (error) {
      if (!live()) return;
      if ((error as { name?: string })?.name === 'AbortError') setNotice('已取消分享。');
      else setFailure('無法開啟系統分享選單，請先下載檔案。');
    } finally {
      if (live()) {
        lock.current = false;
        setBusy(null);
      }
    }
  }

  function download() {
    if (!selection || lock.current) return;
    try {
      downloadOriginal(selection.file);
      reset('download');
    } catch {
      setFailure('無法下載檔案，請使用系統分享選單或更換瀏覽器。');
    }
  }

  function remove() {
    if (lock.current) return;
    current.current?.abort();
    current.current = null;
    setSelection(null);
    onSelection(false);
    reset('choose');
    setNotice('已移除目前文件。');
  }

  const back = () => reset(selection ? 'document' : 'choose');
  const file = selection?.file;
  const chooseAgain = changed || stage === 'error';
  const printable = selection?.kind === 'image' || (selection?.kind === 'pdf' && selection.pdf);
  return (
    <SiteShell title={title} showAcademicNavigation={false}>
      <div className={styles.page} aria-busy={!!busy}>
        <input ref={input} type="file" hidden aria-label="選取本機檔案" accept={acceptDocuments}
          onChange={event => {
            const file = event.currentTarget.files?.[0];
            event.currentTarget.value = '';
            void choose(file);
          }} />
        {changed && <p role="status">登入帳號或學校已變更，請重新選取目前帳號要處理的文件。</p>}
        {failure && <p role="alert" className={styles.error}>{failure}</p>}
        {notice && <p role="status">{notice}</p>}
        {busy && <p role="status">{busy === 'share' ? '正在開啟系統分享選單…' : '正在讀取文件…'}</p>}
        {stage === 'choose' || stage === 'error' ? <>
          {!chooseAgain && <>
            <p>支援 PDF、PNG、JPEG 與 Word 文件，每個檔案上限 25 MB。</p>
            <section className={styles.file}>
              <h2>文件</h2>
              <Button fullWidth className={styles.picker} disabled={!!busy} onClick={pick}
                icon={<CampusIcon name="orders" />}>選擇檔案</Button>
            </section>
          </>}
          {selection ? <Button onClick={back} disabled={!!busy}>返回文件</Button>
            : <Link className={styles.back} href={campusHref}>返回校園</Link>}
          <Button size="lg" variant="primary" disabled={!!busy} onClick={pick}>
            {chooseAgain ? '重新選取文件' : '選擇文件'}
          </Button>
        </> : selection && file && (stage === 'prepare' || stage === 'opened' || stage === 'requested') ? (
          <PrintStep selection={selection} stage={stage} onStep={setStage} onBack={back} onDownload={download} />
        ) : selection && file && stage === 'document' ? (
          <div className={selection.kind === 'office' ? styles.stack : styles.workspace}>
            {selection.kind !== 'office' && <DocumentPreview key={version} selection={selection} />}
            <div className={styles.stack}>
              <section className={styles.file}>
                <h2>檔案</h2>
                <div className={styles.name}><CampusIcon name="orders" /><strong>{file.name}</strong></div>
                <dl><dt>大小</dt><dd>{sizeLabel(file.size)}</dd></dl>
              </section>
              {selection.kind === 'office' && <p>若要列印，請先在 Word 將文件另存為 PDF。</p>}
              <Button disabled={!!busy} variant={printable ? 'default' : 'primary'} size="lg"
                onClick={() => void share()}>用其他 App 開啟或分享</Button>
              <Button disabled={!!busy} onClick={download}>下載檔案</Button>
              <div className={styles.manage}>
                <Button disabled={!!busy} variant="ghost" onClick={pick}>更換文件</Button>
                <Button disabled={!!busy} variant="danger" onClick={() => reset('remove')}>移除文件</Button>
              </div>
              {printable && <Button size="lg" variant="primary" disabled={!!busy}
                onClick={() => reset('prepare')}>預覽並列印</Button>}
            </div>
          </div>
        ) : file ? <>
          {stage === 'download' && <p>請在瀏覽器的下載項目確認檔案。</p>}
          {stage === 'share' && <p>請在接收的 App 確認文件。</p>}
          <dl className={styles.info}><dt>文件</dt><dd>{file.name}</dd></dl>
          {stage === 'remove' ? <>
            <Button size="lg" onClick={back}>保留文件</Button>
            <Button size="lg" variant="danger" onClick={remove}>移除文件</Button>
          </> : <Button size="lg" variant="primary" onClick={back}>回到文件</Button>}
        </> : null}
      </div>
    </SiteShell>
  );
}
