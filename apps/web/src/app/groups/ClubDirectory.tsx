'use client';
import { ClubPortal } from './ClubPortal';
import { useState, type ReactNode } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { SegmentedTabs, tabId, tabPanelId } from '@/components/ui/SegmentedTabs';
import styles from './groups.module.css';

const PREFIX = 'club-directory';

export function ClubDirectory({
  children,
  uid,
  schoolId,
  tab,
}: {
  children: ReactNode;
  uid: string;
  schoolId: string;
  tab?: 'mine' | 'discover';
}) {
  const [segment, setSegment] = useState<'mine' | 'discover'>(tab === 'discover' ? 'discover' : 'mine');
  const router = useRouter();
  const params = useSearchParams();
  const updateSegment = (next: 'mine' | 'discover') => {
    setSegment(next);
    const query = new URLSearchParams(params.toString());
    query.set('schoolId', schoolId);
    query.set('tab', next);
    router.replace(`/clubs?${query.toString()}`);
  };
  return (
    <div className={styles.page}>
      <SegmentedTabs
        label="社團範圍"
        idPrefix={PREFIX}
        tabs={[
          { id: 'mine', label: '我的社團' },
          { id: 'discover', label: '找社團' },
        ]}
        selected={segment}
        onSelect={updateSegment}
      />
      <div
        id={tabPanelId(PREFIX, 'mine')}
        role="tabpanel"
        aria-labelledby={tabId(PREFIX, 'mine')}
        aria-describedby={`${PREFIX}-joined-note`}
        hidden={segment !== 'mine'}
      >
        <p id={`${PREFIX}-joined-note`} hidden>
          「我的社團」列出已加入的群組；正式社團資格由課外組確認。
        </p>
        {children}
      </div>
      {segment === 'discover' && (
        <div id={tabPanelId(PREFIX, 'discover')} role="tabpanel" aria-labelledby={tabId(PREFIX, 'discover')}>
          <ClubPortal key={`${uid}:${schoolId}`} uid={uid} schoolId={schoolId} />
        </div>
      )}
    </div>
  );
}
