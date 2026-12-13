'use client';

import { ExternalMark } from '@/components/ExternalMark';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import { doc, onSnapshot } from 'firebase/firestore';
import { isActiveSchoolMembership } from '@campus/shared/src/schoolMembership';
import { useAuth } from '@/components/AuthGuard';
import { Button } from '@/components/ui/Button';
import { getAuth, getDb, isFirebaseConfigured } from '@/lib/firebase';
import styles from './schoolInfo.module.css';

type Scope = { schoolId: string; uid: string };
type Facts = { role: string; department: string; updated: Date | null };
type Identity = 'loading' | 'guest' | 'unconfirmed' | 'error' | Facts;
type StatusProps = {
  schoolId: string;
  schoolName: string;
  website: string | null;
  status?: 'open' | 'not-open';
  detail: boolean;
  selected: boolean;
};

const roles = new Map(Object.entries({
  student: '學生', teacher: '教師', professor: '教授', employee: '教職員', staff: '職員',
  department_head: '系所主管', principal: '校長', alumni: '校友', admin: '學校管理員',
}));
const taipeiDay = new Intl.DateTimeFormat('zh-TW', {
  timeZone: 'Asia/Taipei', year: 'numeric', month: 'numeric', day: 'numeric',
});
const taipeiClock = new Intl.DateTimeFormat('zh-TW', {
  timeZone: 'Asia/Taipei', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
});

function updateTime(value: unknown) {
  const date = value && typeof value === 'object' && 'toDate' in value && typeof value.toDate === 'function'
    ? value.toDate() : typeof value === 'string' && /T.*(?:Z|[+-]\d\d:\d\d)$/.test(value) ? new Date(value) : null;
  return date instanceof Date && Number.isFinite(date.getTime()) ? date : null;
}

function formatUpdate(date: Date) {
  const day = taipeiDay.format(date);
  return (day === taipeiDay.format(new Date()) ? '今天' : day) + ' ' + taipeiClock.format(date);
}

// The live school directory controls service status only. Membership and profile
// must both be fresh server snapshots for this exact principal and campus.
function useSchoolIdentity({ uid, schoolId }: Scope): Identity {
  const [identity, setIdentity] = useState<Identity>('loading');
  useEffect(() => {
    let active = true;
    let generation = 0;
    let stopMember: (() => void) | undefined;
    let stopProfile: (() => void) | undefined;
    const current = () => active && getAuth()?.currentUser?.uid === uid;
    const fail = () => {
      if (!active) return;
      generation++;
      stopProfile?.();
      setIdentity('error');
    };
    try {
      if (!isFirebaseConfigured() || !current()) throw Error();
      const db = getDb();
      stopMember = onSnapshot(doc(db, 'schools', schoolId, 'members', uid),
        { includeMetadataChanges: true }, snapshot => {
          if (!current()) return;
          const request = ++generation;
          stopProfile?.();
          stopProfile = undefined;
          if (snapshot.metadata.fromCache || snapshot.metadata.hasPendingWrites) {
            setIdentity('loading');
            return;
          }
          const member = snapshot.exists() ? snapshot.data() : null;
          if (!isActiveSchoolMembership(member, schoolId) ||
              (member.uid != null && member.uid !== uid) || (member.userId != null && member.userId !== uid) ||
              (member.profileBoundSchoolId != null && member.profileBoundSchoolId !== schoolId)) {
            setIdentity('unconfirmed');
            return;
          }
          setIdentity('loading');
          stopProfile = onSnapshot(doc(db, 'users', uid), { includeMetadataChanges: true }, result => {
            if (!current() || request !== generation) return;
            if (result.metadata.fromCache || result.metadata.hasPendingWrites) {
              setIdentity('loading');
              return;
            }
            const data = result.exists() ? result.data() : null;
            if (!data || data.schoolId !== schoolId ||
                (data.primarySchoolId != null && data.primarySchoolId !== schoolId) ||
                (member.profileBoundGeneration != null && member.profileBoundGeneration !== data.bindingGeneration) ||
                data.accountDeletionInProgress === true ||
                ['inactive', 'deleted', 'disabled', 'suspended'].includes(data.status)) {
              setIdentity('unconfirmed');
              return;
            }
            setIdentity({
              role: roles.get(data.role) ?? '校園成員',
              department: typeof data.department === 'string' && data.department.trim()
                ? data.department.trim().slice(0, 120) : '未提供',
              updated: updateTime(data.updatedAt),
            });
          }, () => { if (request === generation) fail(); });
        }, fail);
    } catch { void Promise.resolve().then(fail); }
    return () => {
      active = false;
      stopMember?.();
      stopProfile?.();
    };
  }, [uid, schoolId]);
  return identity;
}

function Details({ props, identity, retry }: { props: StatusProps; identity: Identity; retry?: () => void }) {
  const { schoolId, schoolName, website, status, detail } = props;
  const confirmed = typeof identity === 'object';
  const account = confirmed ? '已登入' : identity === 'loading' ? '確認中…'
    : identity === 'guest' ? '未登入' : identity === 'error' ? '無法確認' : '尚未確認';
  const availability = status === 'not-open' ? '尚未開通' : status === 'open' ? '已開通' : '尚未確認';
  const href = '/school-info?campus=' + encodeURIComponent(schoolId);
  const recovery = identity === 'error' && <div className={styles.recovery}>
    <p role="alert">目前無法確認校園身分。</p>
    {retry && <Button type="button" onClick={retry}>重新確認</Button>}
  </div>;

  if (detail) return <section className={styles.serviceStatus} aria-labelledby="service-status-heading">
    <h2 id="service-status-heading">{status === 'not-open' ? '學校尚未啟用校務服務' : '校務服務狀態'}</h2>
    {status === 'not-open' && <p>目前無法在 nuni 送出校務申請。</p>}
    <h3>{schoolName}</h3>
    <dl className={styles.facts}>
      <div><dt>服務狀態</dt><dd>{availability}</dd></div>
      <div><dt>你的校園身分</dt><dd>{confirmed ? '已確認' : account}</dd></div>
    </dl>
    {recovery}
    <div className={styles.actions}>
      {website && <a className="btn primary" href={website} target="_blank" rel="noopener noreferrer">開啟校方網站<ExternalMark glyph={false} /></a>}
      <Link className="btn" href={href}>返回學校資訊</Link>
    </div>
  </section>;

  return <section className={styles.member} aria-label="校園身分">
    <dl className={styles.facts}>
      <div><dt>目前身分</dt><dd>{confirmed ? identity.role : identity === 'loading' ? '確認中…' : '尚未確認'}</dd></div>
      <div><dt>系所</dt><dd>{confirmed ? identity.department : '—'}</dd></div>
      <div><dt>TronClass 帳號</dt><dd>{account}</dd></div>
      <div><dt>資料更新</dt><dd>{confirmed && identity.updated ?
        <time dateTime={identity.updated.toISOString()}>{formatUpdate(identity.updated)}</time> : '—'}</dd></div>
    </dl>
    {recovery}
  </section>;
}

function VerifiedDetails({ props, uid }: { props: StatusProps; uid: string }) {
  const [attempt, setAttempt] = useState(0);
  return <IdentityRead key={attempt} props={props} uid={uid} retry={() => setAttempt(value => value + 1)} />;
}

function IdentityRead({ props, uid, retry }: { props: StatusProps; uid: string; retry: () => void }) {
  const identity = useSchoolIdentity({ uid, schoolId: props.schoolId });
  return <Details props={props} identity={identity} retry={retry} />;
}

function AccountDetails({ props }: { props: StatusProps }) {
  const { user, loading, error, refreshUser } = useAuth();
  if (loading) return <Details props={props} identity="loading" />;
  if (error) return <Details props={props} identity="error" retry={() => void refreshUser()} />;
  if (!user || user.isAnonymous || user.uid.startsWith('cw_') || !user.uid || user.uid.includes('/'))
    return <Details props={props} identity="guest" />;
  return <VerifiedDetails key={JSON.stringify([user.uid, props.schoolId])} props={props} uid={user.uid} />;
}

export function SchoolServiceStatus(props: StatusProps) {
  return props.selected ? <AccountDetails props={props} /> : <Details props={props} identity="unconfirmed" />;
}
