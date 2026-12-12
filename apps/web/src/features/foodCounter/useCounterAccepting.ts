'use client';

import { useEffect, useState } from 'react';
import { listCounterStores } from './client';

const EMPTY = new Set<string>();

/** 這所學校目前正在接單的店家（location ID）。讀取失敗時視為沒有。 */
export function useCounterAccepting(schoolId: string): Set<string> {
  const [accepting, setAccepting] = useState<{ schoolId: string; ids: Set<string> } | null>(null);
  useEffect(() => {
    let active = true;
    listCounterStores(schoolId).then(
      (stores) => {
        if (active)
          setAccepting({ schoolId, ids: new Set(stores.filter((store) => store.accepting).map((store) => store.locationId)) });
      },
      () => {
        if (active) setAccepting({ schoolId, ids: EMPTY });
      },
    );
    return () => {
      active = false;
    };
  }, [schoolId]);
  return accepting?.schoolId === schoolId ? accepting.ids : EMPTY;
}
