'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import { toPublicSchoolId } from '@campus/shared/src/schoolIds';
import { useAuth } from '@/components/AuthGuard';
import { CampusIcon } from '@/components/CampusIcon';
import { SiteShell } from '@/components/SiteShell';
import { SignInPrompt } from '@/components/TronClassSignedIn';
import { MaterialBookmarks } from '@/features/nuni/MaterialBookmarks';
import { useNuniSession } from '@/features/nuni/Session';
import { loadCampusPostBookmarks } from '@/lib/community/bookmarks';
import { campusServiceHref } from '@/lib/campusNavigationLinks';
import { loginHref, schoolLoginHref } from '@/lib/navigation';
import { useCampusBrowseContext } from '@/lib/useCampusBrowseContext';
import { loadMapFavorites, loadMapLocations } from '../../map/mapService';
import { readDeviceMapFavorites } from '../../map/deviceMapFavorites';
import { withProvidenceCampusPlaces } from '../../map/providenceCampus';
import styles from './saved.module.css';

const tabs = ['全部', '教材', '地點', '貼文'] as const;
type Folder = '地點' | '貼文';
type Row = { id: string; title: string; path: string };
type Results = { rows: Row[]; incomplete: boolean };

async function savedPlaces(school: string, uid: string, account: string): Promise<Results> {
  // Match the map's precedence. A failed school read must not switch to another identity.
  const ids = uid ? await loadMapFavorites(uid, school) : readDeviceMapFavorites(account, school);
  if (!ids.length) return { rows: [], incomplete: false };
  const remote = await loadMapLocations(school).catch(() => null);
  const places = withProvidenceCampusPlaces(toPublicSchoolId(school) ?? school, remote ?? []);
  const rows = Array.from(new Set(ids)).flatMap((id) => {
    const matches = places.filter((place) => place.id === id);
    if (matches.length !== 1) return [];
    return [{ id, title: matches[0].name, path: '/map?focus=' + encodeURIComponent(id) }];
  });
  return { rows, incomplete: !remote || rows.length !== new Set(ids).size };
}

async function savedPosts(school: string, uid: string): Promise<Results> {
  const { ids, posts } = await loadCampusPostBookmarks(uid, school);
  const rows = posts
    .filter((post) => post.schoolId === school && ids.includes(post.id))
    .map((post) => ({
      id: post.id,
      title: post.title || post.content.slice(0, 80) || '查看貼文',
      path: '/community/post/' + encodeURIComponent(post.id),
    }));
  return { rows, incomplete: ids.length !== rows.length };
}

function SavedList({
  kind,
  school,
  uid,
  account,
  search,
}: {
  kind: Folder;
  school: string;
  uid: string;
  account: string;
  search: string;
}) {
  const [revision, setRevision] = useState(0);
  const [data, setData] = useState<Results | 'error' | null>(null);
  useEffect(() => {
    let active = true;
    const request = kind === '地點' ? savedPlaces(school, uid, account) : savedPosts(school, uid);
    void request.then(
      (result) => {
        if (active) setData(result);
      },
      () => {
        if (active) setData('error');
      },
    );
    return () => {
      active = false;
    };
  }, [kind, school, uid, account, revision]);

  if (!data) return <p role="status">正在讀取{kind}…</p>;
  return (
    <>
      {data !== 'error' &&
        (data.rows.length > 0 ? (
          <ul>
            {data.rows.map((row) => (
              <li key={row.id}>
                <Link href={campusServiceHref(row.path, search)}>
                  <CampusIcon name={kind === '地點' ? 'map' : 'community'} size={22} />
                  <span>{row.title}</span>
                  <CampusIcon name="chevron" size={18} />
                </Link>
              </li>
            ))}
          </ul>
        ) : (
          !data.incomplete && <p>還沒有收藏的{kind}</p>
        ))}
      {(data === 'error' || data.incomplete) && (
        <div role="alert">
          <p>
            {data === 'error' ? '目前無法讀取' : '部分內容暫時無法核對，請重新讀取'}
            {kind}收藏。
          </p>
          <button
            type="button"
            className="btn"
            onClick={() => {
              setData(null);
              setRevision((value) => value + 1);
            }}
          >
            重新讀取{kind}
          </button>
        </div>
      )}
    </>
  );
}

function SavedItems() {
  const campus = useCampusBrowseContext();
  const auth = useAuth();
  const nuni = useNuniSession();
  const [tab, setTab] = useState<(typeof tabs)[number]>('全部');
  const uid = !auth.loading && !auth.error ? (auth.user?.uid ?? '') : '';
  const session = !nuni.loading && !nuni.error && !nuni.pendingLogout ? nuni.session : null;
  const account = session?.platformAccountId ?? '';
  const destination = campusServiceHref('/profile/saved', campus.schoolSearch);
  const identity = JSON.stringify([uid, account, session?.context, campus.schoolId]);
  return (
    <div className={styles.saved}>
      <div className={styles.tabs} role="group" aria-label="收藏分類">
        {tabs.map((label) => (
          <button
            type="button"
            key={label}
            aria-pressed={tab === label}
            onClick={() => setTab(label)}
          >
            {label}
          </button>
        ))}
      </div>
      {(tab === '全部' || tab === '教材') &&
        (session ? (
          <MaterialBookmarks embedded />
        ) : nuni.loading || nuni.pendingLogout ? (
          <p role="status">正在確認教材帳號…</p>
        ) : (
          <Link className="btn" href={loginHref(destination)}>
            登入查看教材收藏
          </Link>
        ))}
      {(['地點', '貼文'] as const).map(
        (kind) =>
          (tab === '全部' || tab === kind) && (
            <section className={styles.folder} key={kind} aria-label={kind}>
              <h2>{kind}</h2>
              {campus.status === 'loading' ||
              auth.loading ||
              (kind === '地點' && !uid && nuni.loading) ? (
                <p role="status">正在確認{kind}收藏…</p>
              ) : !campus.schoolId ? (
                <p>請先選擇校園。</p>
              ) : !uid && (kind === '貼文' || !account) ? (
                <SignInPrompt compact>
                  <Link
                    className="btn"
                    href={(kind === '貼文' ? schoolLoginHref : loginHref)(destination)}
                  >
                    登入查看{kind}收藏
                  </Link>
                </SignInPrompt>
              ) : (
                <SavedList
                  key={identity}
                  school={campus.schoolId}
                  search={campus.schoolSearch}
                  kind={kind}
                  uid={uid}
                  account={account}
                />
              )}
            </section>
          ),
      )}
    </div>
  );
}

export default function SavedPage() {
  return (
    <SiteShell title="收藏" showAcademicNavigation={false}>
      <SavedItems />
    </SiteShell>
  );
}
