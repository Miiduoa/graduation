import { useCallback, useEffect, useReducer, useRef, useState } from 'react';
import { AppState } from 'react-native';
import { useFocusEffect } from '@react-navigation/native';
import { NuniError } from '@campus/shared/src/nuni';
import { useNativeTronClassAccess } from './useNativeTronClassAccess';
import { isTronClassDataFetchEnabled } from '../services/tronClassDataEnabled';
import { nativeTronClassError } from '../services/tronClassIntegration';
import {
  claimTronClassAutoAnnouncements,
  readTronClassAnnouncements,
  readTronClassCoursework,
  shareTronClassAnnouncements,
  subscribeTronClassCoursework,
  TRONCLASS_AUTO_ANNOUNCEMENTS_INTERVAL_MS,
} from '../services/tronClassCourseworkStore';
import type { TronClassAnnouncementDigest, TronClassConnection } from '../services/tronClassIntegrationTypes';

export type TronClassAnnouncementsView = {
  owner: string | null;
  /** The fresh digest of the live binding, shared with every screen; null when none. */
  digest: TronClassAnnouncementDigest | null;
  reading: boolean;
  /** The last automatic read failed; it never changes the coursework view. */
  error: string;
};

function liveRevision(connection: TronClassConnection | null): string | null {
  const live = !!connection?.connected && !!connection.revision &&
    (connection.expiresAt === null || Date.parse(connection.expiresAt) > Date.now());
  return live ? connection!.revision : null;
}

function foregroundNow() {
  return AppState.currentState !== 'background' && AppState.currentState !== 'inactive';
}

/**
 * Recent 靜宜玩課雲 announcements across the student's courses. This view never
 * checks the binding itself: it follows the connection that the coursework
 * view (or any other screen) published. With `autoRead`, a focused screen in
 * the foreground reads only for a live binding without a fresh digest, at
 * most once per interval per binding. Data stays in memory only.
 */
export function useTronClassAnnouncements({ autoRead = false }: { autoRead?: boolean } = {}): TronClassAnnouncementsView {
  const enabled = isTronClassDataFetchEnabled('student-workspace');
  const { access, owner: resolvedOwner } = useNativeTronClassAccess();
  const client = enabled ? access?.client ?? null : null;
  const owner = client ? resolvedOwner : null;
  const [, rerender] = useReducer((value: number) => value + 1, 0);
  const [reading, setReading] = useState(false);
  const [error, setError] = useState('');
  const [active, setActive] = useState(false);
  const run = useRef(0);

  useEffect(() => subscribeTronClassCoursework(rerender), []);
  useEffect(() => {
    run.current += 1;
    setReading(false);
    setError('');
  }, [client]);

  const attempt = useCallback(() => {
    if (!autoRead || !client || !owner || !client.isCurrent()) return;
    const revision = liveRevision(readTronClassCoursework(owner).connection);
    if (!revision || readTronClassAnnouncements(owner) || !claimTronClassAutoAnnouncements(owner, revision)) return;
    const current = ++run.current;
    setReading(true);
    setError('');
    shareTronClassAnnouncements(owner, revision, () => client.announcements(revision)).then(() => {
      if (current === run.current) setReading(false);
    }, (failure: unknown) => {
      if (current !== run.current) return;
      setReading(false);
      // A rejected school session is reported by the connection state, not here.
      if (!(failure instanceof NuniError && failure.code === 'TRONCLASS_RECONNECT_REQUIRED')) {
        setError(nativeTronClassError(failure));
      }
    });
  }, [autoRead, client, owner]);

  useFocusEffect(useCallback(() => {
    if (!client) return undefined;
    let foreground = foregroundNow();
    setActive(foreground);
    const subscription = AppState.addEventListener('change', (state) => {
      foreground = state === 'active';
      setActive(foreground);
    });
    // A digest older than its display window is dropped; read again while visible.
    const timer = setInterval(() => {
      if (foreground) attempt();
    }, TRONCLASS_AUTO_ANNOUNCEMENTS_INTERVAL_MS / 2);
    return () => {
      subscription.remove();
      clearInterval(timer);
      setActive(false);
      run.current += 1;
      setReading(false);
    };
  }, [attempt, client]));

  const revision = liveRevision(readTronClassCoursework(owner).connection);
  const digest = readTronClassAnnouncements(owner);
  const missing = !digest;
  // Runs when the screen becomes visible, a live binding is published, or the digest disappears.
  useEffect(() => {
    if (active && revision && missing) attempt();
  }, [active, attempt, missing, revision]);

  return { owner, digest, reading, error };
}
