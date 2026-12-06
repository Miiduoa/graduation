import { useEffect, useRef, useState } from 'react';
import { AppState } from 'react-native';
import NetInfo from '@react-native-community/netinfo';
import { lectureWatchSchoolId } from '@campus/shared/src/lectureWatch';
import { isSchoolSessionReady, subscribeSchoolSessionReady } from '../app/SchoolSessionBoundary';
import { refreshLectureWatch, subscribeLectureWatchSettings } from '../features/lectureWatches';
import { subscribeTodayTimetableSources } from '../hooks/subscribeTodayTimetableSources';
import { useAuth } from '../state/auth';
import { usePersonalImportScope } from '../state/personalImportScope';

export function LectureWatchSyncBridge() {
  const [sessionReady, setSessionReady] = useState(isSchoolSessionReady);
  useEffect(() => subscribeSchoolSessionReady(setSessionReady), []);
  const imports = usePersonalImportScope();
  const { user } = useAuth();
  const uid = sessionReady ? user?.uid : undefined;
  const schoolId =
    uid && imports?.owner === 'firebase:' + uid && lectureWatchSchoolId(imports.schoolId)
      ? imports.schoolId
      : null;
  const latest = useRef({ uid, schoolId });
  latest.current = { uid, schoolId };
  useEffect(() => {
    if (!schoolId || !uid) return;
    let live = true,
      busy = false,
      revision = 0;
    const current = () =>
      live &&
      AppState.currentState === 'active' &&
      latest.current.uid === uid &&
      latest.current.schoolId === schoolId;
    const sync = async () => {
      revision++;
      if (busy || !current()) return;
      busy = true;
      let started: number;
      try {
        do {
          started = revision;
          const isCurrent = () => current() && started === revision;
          try {
            await refreshLectureWatch({ uid, schoolId, isCurrent });
          } catch {
            /* A new revision retries immediately; reconnect/foreground retries network failures. */
          }
        } while (current() && started !== revision);
      } finally {
        busy = false;
      }
    };
    void sync();
    const unsubscribe = subscribeTodayTimetableSources(
      { owner: 'firebase:' + uid, schoolId },
      sync,
    );
    const settings = subscribeLectureWatchSettings((saved) => {
      if (saved.uid === uid && saved.schoolId === schoolId) void sync();
    });
    const app = AppState.addEventListener('change', (state) => {
      if (state === 'active') void sync();
      else revision++;
    });
    const disconnect = NetInfo.addEventListener((net) => {
      if (net.isConnected && net.isInternetReachable !== false) void sync();
    });
    const daily = setInterval(sync, 24 * 60 * 60 * 1000);
    return () => {
      live = false;
      clearInterval(daily);
      unsubscribe();
      settings();
      app.remove();
      disconnect();
    };
  }, [uid, schoolId]);
  return null;
}
