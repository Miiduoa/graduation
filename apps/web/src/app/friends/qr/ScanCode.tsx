'use client';

import { useLayoutEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { parseCampusQrAction, type CampusQrAction } from '@campus/shared/src/campusQr';
import { GroupJoinRejectedError, joinByCode, type MemberGroup } from '@/app/groups/groupService';
import { QrCameraScanner } from '@/components/QrCameraScanner';
import { SignInPrompt, useTronClassSignIn } from '@/components/TronClassSignedIn';
import { Button } from '@/components/ui/Button';
import { campusServiceHref } from '@/lib/campusNavigationLinks';
import { FunctionsUnconfiguredError } from '@/lib/functionsUrl';
import { Panel } from './Panel';
import styles from './qr.module.css';

type Props = {
  uid: string | null;
  school: string | null;
  login: string;
  search: string;
  onBack: () => void;
};
export function ScanCode({ uid, school, login, search, onBack }: Props) {
  const [draft, setDraft] = useState('');
  const [result, setResult] = useState<CampusQrAction | 'long' | null>(null);
  const [joined, setJoined] = useState<MemberGroup | null>(null);
  const [joinStatus, setJoinStatus] = useState<
    'idle' | 'sending' | 'unknown' | 'closed' | 'rejected'
  >('idle');
  const [urlFailed, setUrlFailed] = useState(false);
  const input = useRef<HTMLTextAreaElement>(null);
  const active = useRef(false),
    lock = useRef(false);
  const tronClassLinked = useTronClassSignIn().linked;
  useLayoutEffect(() => {
    active.current = true;
    return () => {
      active.current = false;
    };
  }, []);
  const href = (path: string) => campusServiceHref(path, search);
  function inspect(raw: string) {
    setResult(raw.trim().length > 4096 ? 'long' : parseCampusQrAction(raw));
    setDraft('');
    setUrlFailed(false);
  }
  function reset() {
    setResult(null);
    setJoined(null);
    setJoinStatus('idle');
    setUrlFailed(false);
  }
  async function join() {
    if (lock.current || !uid || !school || !result || result === 'long' || result.kind !== 'group')
      return;
    lock.current = true;
    setJoinStatus('sending');
    try {
      const group = await joinByCode(uid, school, result.joinCode, () => active.current);
      if (active.current) {
        setJoined(group);
        setJoinStatus('idle');
      }
    } catch (error) {
      if (active.current)
        setJoinStatus(
          error instanceof FunctionsUnconfiguredError
            ? 'closed'
            : error instanceof GroupJoinRejectedError
              ? 'rejected'
              : 'unknown',
        );
    } finally {
      lock.current = false;
    }
  }
  function open(url: string) {
    let win: Window | null = null;
    try {
      win = window.open('about:blank', '_blank');
      if (!win || win.closed) throw new Error('Blocked');
      win.opener = null;
      win.location.replace(url);
      setUrlFailed(false);
    } catch {
      win?.close();
      setUrlFailed(true);
    }
  }
  if (!result)
    return (
      <Panel title="掃描或貼上內容">
        <label className={styles.field}>
          QR 碼內容
          <textarea
            ref={input}
            rows={4}
            value={draft}
            placeholder="貼上網址或文字"
            onChange={(e) => setDraft(e.target.value)}
          />
        </label>
        <QrCameraScanner mode="general" onCode={inspect} onPaste={() => input.current?.focus()} />
        <div className={styles.actions}>
          <Button variant="primary" disabled={!draft.trim()} onClick={() => inspect(draft)}>
            查看內容
          </Button>
          <Button onClick={onBack}>返回</Button>
        </div>
      </Panel>
    );
  const back = <Button onClick={reset}>重新掃描</Button>;
  if (result === 'long')
    return (
      <Panel title="掃描內容過長">
        <p role="alert">掃描內容不能超過 4,096 字，請確認內容。</p>
        <Button onClick={reset}>重新貼上</Button>
      </Panel>
    );
  if (result.kind === 'invalid' || result.kind === 'unsupported') {
    if (result.kind === 'unsupported' && result.purpose === 'attendance')
      return (
        <Panel title="請到課程點名">
          <p>請在對應課程確認點名狀態。</p>
          <Link className="btn primary" href={href('/classroom')}>
            查看課程點名
          </Link>
          {back}
        </Panel>
      );
    return (
      <Panel
        title={
          result.kind === 'unsupported' && result.purpose === 'group'
            ? '未辨識到有效邀請'
            : '這個連結無法開啟'
        }
      >
        <p role="alert">內容格式不支援或邀請已失效。</p>
        {back}
      </Panel>
    );
  }
  if (result.kind === 'text')
    return (
      <Panel title="QR 碼文字內容">
        <bdi className={styles.panel}>{result.text}</bdi>
        {back}
        <Button onClick={onBack}>完成</Button>
      </Panel>
    );
  if (result.kind === 'link')
    return (
      <Panel title={urlFailed ? '無法開啟網址' : '確認開啟網址'}>
        <div className={styles.panel}>
          <strong>網址</strong>
          <bdi>{result.url}</bdi>
        </div>
        {urlFailed && <p role="alert">無法開啟新分頁，請確認瀏覽器設定。</p>}
        <div className={styles.actions}>
          <Button variant="primary" onClick={() => open(result.url)}>
            {urlFailed ? '重新開啟' : '開啟網址'}
          </Button>
          <Button onClick={reset}>{urlFailed ? '返回掃描' : '取消'}</Button>
        </div>
      </Panel>
    );
  if (!uid)
    return (
      <Panel title={tronClassLinked ? 'TronClass 已登入' : '請先登入'}>
        <SignInPrompt title={false}>
          <p>登入後才能查看校園成員或加入群組。</p>
          <Link className="btn primary" href={login}>
            登入
          </Link>
        </SignInPrompt>
        {back}
      </Panel>
    );
  if (!school)
    return (
      <Panel title="請選擇學校">
        <p>請在頁首選擇這個邀請所屬的學校，然後重新掃描。</p>
        {back}
      </Panel>
    );
  if (result.kind === 'friend')
    return (
      <Panel title="確認加好友連結">
        <div className={styles.panel}>
          <strong>對方帳號 ID</strong>
          <bdi>{result.uid}</bdi>
        </div>
        <Link
          className="btn primary"
          href={href('/community/member/' + encodeURIComponent(result.uid))}
        >
          查看對方資料
        </Link>
        <Button onClick={reset}>取消</Button>
      </Panel>
    );
  if (joined)
    return (
      <Panel title="已加入群組">
        <p role="status">{joined.name}</p>
        <Link className="btn primary" href={href('/groups/' + encodeURIComponent(joined.id))}>
          查看群組
        </Link>
        <Button onClick={reset}>繼續掃描</Button>
      </Panel>
    );
  if (joinStatus === 'unknown' || joinStatus === 'closed' || joinStatus === 'rejected')
    return (
      <Panel title={joinStatus === 'unknown' ? '加入結果尚待確認' : '無法加入群組'}>
        <p role="alert">
          {joinStatus === 'closed'
            ? '目前尚未開放加入群組。'
            : joinStatus === 'rejected'
              ? '邀請已失效或此帳號沒有加入權限。'
              : '請先查看我的群組，確認是否已加入。'}
        </p>
        {joinStatus === 'unknown' ? (
          <>
            <Link className="btn primary" href={href('/groups')}>
              查看我的群組
            </Link>
            <Button onClick={() => setJoinStatus('idle')}>返回掃描結果</Button>
          </>
        ) : (
          back
        )}
      </Panel>
    );
  return (
    <Panel title={joinStatus === 'sending' ? '正在加入群組' : '掃描結果'}>
      <div className={styles.panel}>
        <strong>群組邀請碼</strong>
        <bdi>{result.joinCode}</bdi>
      </div>
      <div className={styles.actions}>
        <Button variant="primary" loading={joinStatus === 'sending'} onClick={() => void join()}>
          {joinStatus === 'sending' ? '正在加入' : '加入這個群組'}
        </Button>
        <Button disabled={joinStatus === 'sending'} onClick={reset}>
          取消
        </Button>
      </div>
    </Panel>
  );
}
