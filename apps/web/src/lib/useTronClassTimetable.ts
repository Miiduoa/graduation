'use client';

import { useEffect, useLayoutEffect, useMemo, useRef, useSyncExternalStore } from 'react';
import { isProvidenceSchoolId } from '@campus/shared/src/schoolIds';
import {
  DISABLED_TRONCLASS_TIMETABLE,
  getTronClassTimetableStore,
  retireTronClassTimetableLogin,
  type TronClassTimetableStore,
} from './tronClassTimetableSnapshot';

const subscribeDisabled = () => () => {};
const disabled = () => DISABLED_TRONCLASS_TIMETABLE;
const noLoad = async () => {};

export function useTronClassTimetable(options: {
  session: { accountId: string; context: string } | null;
  schoolId: string | null | undefined;
  loginRevision?: string;
  paused?: boolean;
}) {
  const accountId = options.session?.accountId;
  const context = options.session?.context;
  const loginRevision = options.loginRevision;
  const active =
    !options.paused && isProvidenceSchoolId(options.schoolId) && !!accountId && !!context;
  const store = useMemo(
    () =>
      active
        ? getTronClassTimetableStore({
            accountId,
            context,
            schoolId: 'pu',
            ...(loginRevision ? { loginRevision } : {}),
          })
        : null,
    [active, accountId, context, loginRevision],
  );
  const view = useSyncExternalStore(
    store?.subscribe ?? subscribeDisabled,
    store?.getSnapshot ?? disabled,
    store?.getServerSnapshot ?? disabled,
  );
  const previous = useRef<{
    accountId: string;
    context: string;
    store: TronClassTimetableStore;
  } | null>(null);
  useLayoutEffect(() => {
    if (options.paused) return;
    const prior = previous.current;
    if (prior && (prior.accountId !== accountId || prior.context !== context)) {
      retireTronClassTimetableLogin(prior.store.scope);
      previous.current = null;
    }
    if (store && accountId && context) previous.current = { accountId, context, store };
    // Unmount alone is navigation, not an authentication change.
  }, [accountId, context, options.paused, store]);
  useEffect(() => {
    if (store) void store.load(false);
  }, [store, loginRevision]);
  return { view, load: store?.load ?? noLoad };
}
