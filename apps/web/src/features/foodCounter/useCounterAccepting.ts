'use client';

import { useEffect, useState } from 'react';
import { useFoodCounterEnabled } from '@/components/FoodCounterEnabledProvider';
import { listCounterStores } from './client';

const EMPTY = new Set<string>();

/** 這所學校目前正在接單的店家（location ID）。旗標關閉或讀取失敗時視為沒有。 */
export function useCounterAccepting(schoolId: string): Set<string> {
  const enabled = useFoodCounterEnabled();
  const [accepting, setAccepting] = useState<{ schoolId: string; ids: Set<string> } | null>(null);
  useEffect(() => {
    if (!enabled) {
      setAccepting(null);
      return;
    }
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
  }, [enabled, schoolId]);
  if (!enabled) return EMPTY;
  return accepting?.schoolId === schoolId ? accepting.ids : EMPTY;
}
