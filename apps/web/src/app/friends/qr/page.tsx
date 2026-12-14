'use client';

import Link from 'next/link';
import { useState } from 'react';
import { validQrId } from '@campus/shared/src/campusQr';
import { useAuth } from '@/components/AuthGuard';
import { useSelectedSchool } from '@/components/SelectedSchoolProvider';
import { Button } from '@/components/ui/Button';
import { CampusIcon } from '@/components/CampusIcon';
import { SignInPrompt, useTronClassSignIn } from '@/components/TronClassSignedIn';
import { campusServiceHref, useCampusNavigationSearch } from '@/lib/campusNavigation';
import { schoolLoginHref } from '@/lib/navigation';
import { Panel } from './Panel';
import { ShareCode } from './ShareCode';
import { ScanCode } from './ScanCode';
import styles from './qr.module.css';

export default function QrPage() {
  const auth = useAuth(),
    campus = useSelectedSchool(),
    search = useCampusNavigationSearch(null);
  const uid =
    !auth.loading &&
    !auth.error &&
    auth.user &&
    !auth.user.isAnonymous &&
    validQrId(auth.user.uid, 128)
      ? auth.user.uid
      : null;
  const school =
    !campus.loading && campus.catalogStatus === 'ready' && !campus.requestedUnavailable
      ? campus.selectedSchoolId
      : null;
  const context = JSON.stringify([uid, school]);
  const [lastUsed, setLastUsed] = useState<string | null>(null);
  return (
    <QrDesk
      key={context}
      uid={uid}
      school={school}
      search={search}
      cleared={lastUsed !== null && lastUsed !== context}
      onUse={() => setLastUsed(context)}
    />
  );
}
type View = 'menu' | 'mine' | 'share' | 'scan';
function QrDesk({
  uid,
  school,
  search,
  cleared,
  onUse,
}: {
  uid: string | null;
  school: string | null;
  search: string;
  cleared: boolean;
  onUse: () => void;
}) {
  const [view, setView] = useState<View>('menu');
  const href = (path: string) => campusServiceHref(path, search);
  const login = schoolLoginHref(href('/friends/qr'));
  const open = (target: View) => {
    onUse();
    setView(target);
  };
  const back = () => open('menu');
  const tronClassLinked = useTronClassSignIn().linked;
  if (cleared)
    return (
      <Panel title="掃描資料已清除">
        <p>帳號或學校已變更，請重新掃描。</p>
        <Button onClick={() => open('scan')}>重新掃描</Button>
        <Button onClick={back}>返回 QR 碼</Button>
      </Panel>
    );
  if (view === 'mine' && !uid)
    return (
      <Panel title={tronClassLinked ? 'TronClass 已登入' : '請先登入'}>
        <SignInPrompt title={false}>
          <p>登入後才能產生個人名片。</p>
          <Link className="btn primary" href={login}>
            登入
          </Link>
        </SignInPrompt>
        <Button onClick={back}>返回</Button>
      </Panel>
    );
  if (view === 'mine' || view === 'share')
    return <ShareCode uid={view === 'mine' ? (uid ?? undefined) : undefined} onBack={back} />;
  if (view === 'scan')
    return <ScanCode uid={uid} school={school} search={search} login={login} onBack={back} />;
  return (
    <Panel title="QR 碼">
      {(
        [
          ['mine', '我的加好友連結'],
          ['share', '分享文字或網址'],
          ['scan', '掃描或貼上內容'],
        ] as const
      ).map(([id, label]) => (
        <button className={styles.choice} key={id} onClick={() => open(id)}>
          {label}
          <CampusIcon name="chevron" size={18} />
        </button>
      ))}
      <Link className="btn" href={href('/profile')}>
        返回我的
      </Link>
    </Panel>
  );
}
