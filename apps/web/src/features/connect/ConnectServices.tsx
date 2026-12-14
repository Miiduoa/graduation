'use client';

/**
 * 社群服務 (Figma M31 「限時動態與社群服務」 → M129): every community area that
 * does not fit the three 交流 sections, as name-only rows.
 * Links keep the browsing campus (campusServiceHref).
 */
import { useSearchParams } from 'next/navigation';
import { CampusIcon } from '@/components/CampusIcon';
import { EntryGroup, EntryRow, SectionHeading } from '@/components/ui';
import { campusServiceHref, useCampusNavigationSearch } from '@/lib/campusNavigation';
import styles from './Connect.module.css';

export function ConnectServices() {
  const params = useSearchParams();
  const search = useCampusNavigationSearch(params);
  const href = (path: string) => campusServiceHref(path, search);
  return (
    <div className={styles.column}>
      <section className={styles.subsection} aria-labelledby="connect-services-feeds">
        <SectionHeading id="connect-services-feeds" title="動態" />
        <EntryGroup label="動態">
          <EntryRow name="限時與打卡" icon={<CampusIcon name="map" />} href={href('/community?tab=realtime')} />
          <EntryRow name="追蹤的動態" icon={<CampusIcon name="people" />} href={href('/connect?tab=following')} />
          <EntryRow name="校園看板" icon={<CampusIcon name="announcements" />} href={href('/community?tab=boards')} />
        </EntryGroup>
      </section>
      <section className={styles.subsection} aria-labelledby="connect-services-more">
        <SectionHeading id="connect-services-more" title="社群服務" />
        <EntryGroup label="社群服務">
          <EntryRow name="學習夥伴" icon={<CampusIcon name="course" />} href={href('/community?tab=buddy')} />
          <EntryRow
            name="跨校公開交流"
            icon={<CampusIcon name="social" />}
            href={href('/social')}
            srHint="使用 nuni 帳號閱讀與參與公開看板"
          />
          <EntryRow name="朋友" icon={<CampusIcon name="friends" />} href={href('/friends')} />
          <EntryRow name="我的社團" icon={<CampusIcon name="community" />} href={href('/clubs')} />
          <EntryRow name="私訊" icon={<CampusIcon name="bell" />} href={href('/dms')} />
        </EntryGroup>
      </section>
    </div>
  );
}
