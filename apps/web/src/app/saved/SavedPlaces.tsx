'use client';

import { useEffect, useState } from 'react';
import { toPublicSchoolId } from '@campus/shared/src/schoolIds';
import { useAuth } from '@/components/AuthGuard';
import { CampusIcon } from '@/components/CampusIcon';
import { EntryGroup, EntryRow } from '@/components/ui/EntryRow';
import { StatusView } from '@/components/ui/StatusView';
import { useNuniSession } from '@/features/nuni/Session';
import { campusServiceHref } from '@/lib/campusNavigationLinks';
import { loginHref } from '@/lib/navigation';
import { readDeviceMapFavorites } from '../map/deviceMapFavorites';
import { loadMapFavorites, loadMapLocations } from '../map/mapService';
import { withProvidenceCampusPlaces } from '../map/providenceCampus';

type Scope = { schoolId: string; uid: string; account: string };

async function loadPlaces({ schoolId, uid, account }: Scope) {
  // Match the map's precedence. A failed school read must not switch identities.
  const favorites = uid
    ? await loadMapFavorites(uid, schoolId)
    : readDeviceMapFavorites(account, schoolId);
  const ids = [...new Set(favorites)];
  if (!ids.length) return { rows: [], incomplete: false };

  const remote = await loadMapLocations(schoolId).catch(() => null);
  const places = withProvidenceCampusPlaces(toPublicSchoolId(schoolId) ?? schoolId, remote ?? []);
  const rows = ids.flatMap((id) => {
    const matches = places.filter((place) => place.id === id);
    return matches.length === 1 ? matches : [];
  });
  return { rows, incomplete: !remote || rows.length !== ids.length };
}

function PlaceList({ schoolId, uid, account, search }: Scope & { search: string }) {
  const [result, setResult] = useState<Awaited<ReturnType<typeof loadPlaces>> | 'error' | null>(
    null,
  );
  const [revision, setRevision] = useState(0);
  useEffect(() => {
    let active = true;
    void loadPlaces({ schoolId, uid, account }).then(
      (data) => {
        if (active) setResult(data);
      },
      () => {
        if (active) setResult('error');
      },
    );
    return () => {
      active = false;
    };
  }, [schoolId, uid, account, revision]);

  if (!result) return <StatusView kind="loading" size="compact" title="正在讀取收藏的地點" />;
  const rows = result === 'error' ? [] : result.rows;
  if (result !== 'error' && !result.incomplete && !rows.length) {
    return (
      <StatusView
        kind="empty"
        size="compact"
        title="還沒有收藏的地點"
        action={{ label: '前往地圖', href: campusServiceHref('/map', search) }}
      />
    );
  }
  return (
    <>
      {rows.length > 0 && (
        <EntryGroup label="地點">
          {rows.map(({ id, name }) => (
            <EntryRow
              key={id}
              name={name}
              icon={<CampusIcon name="map" />}
              href={campusServiceHref(`/map?focus=${encodeURIComponent(id)}`, search)}
            />
          ))}
        </EntryGroup>
      )}
      {(result === 'error' || result.incomplete) && (
        <StatusView
          kind="error"
          size="compact"
          title={result === 'error' ? '目前無法讀取地點收藏' : '部分地點暫時無法核對'}
          retryLabel="重新讀取地點"
          onRetry={() => {
            setResult(null);
            setRevision((value) => value + 1);
          }}
        />
      )}
    </>
  );
}

export function SavedPlaces({ schoolId, search }: { schoolId: string; search: string }) {
  const auth = useAuth();
  const nuni = useNuniSession();
  const uid = !auth.error ? (auth.user?.uid ?? '') : '';
  const session = !nuni.error && !nuni.pendingLogout ? nuni.session : null;
  const account = session?.platformAccountId ?? '';
  if (auth.loading || (!uid && nuni.loading)) {
    return <StatusView kind="loading" size="compact" title="正在確認地點收藏" />;
  }
  if (!uid && !account) {
    return (
      <StatusView
        kind="empty"
        size="compact"
        title="登入後查看收藏的地點"
        action={{ label: '登入', href: loginHref(campusServiceHref('/saved?tab=places', search)) }}
        secondaryAction={{ label: '前往地圖', href: campusServiceHref('/map', search) }}
      />
    );
  }
  return (
    <PlaceList
      key={JSON.stringify([schoolId, uid, account, session?.context])}
      schoolId={schoolId}
      uid={uid}
      account={account}
      search={search}
    />
  );
}
