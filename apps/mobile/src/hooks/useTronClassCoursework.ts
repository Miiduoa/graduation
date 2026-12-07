import { useCallback, useEffect, useReducer, useRef, useState } from 'react';
import { AppState } from 'react-native';
import { useFocusEffect } from '@react-navigation/native';
import { NuniError } from '@campus/shared/src/nuni';
import { useNativeTronClassAccess } from './useNativeTronClassAccess';
import { isTronClassDataFetchEnabled } from '../services/tronClassDataEnabled';
import { nativeTronClassError, type NativeTronClassClient } from '../services/tronClassIntegration';
import {
  claimTronClassAutoSync,
  onTronClassReconnected,
  readTronClassCoursework,
  shareTronClassSync,
  subscribeTronClassCoursework,
  TRONCLASS_SNAPSHOT_MAX_AGE_MS,
} from '../services/tronClassCourseworkStore';
import type { TronClassConnection, TronClassSnapshot } from '../services/tronClassIntegrationTypes';

export type TronClassCourseworkPhase = 'unavailable' | 'checking' | 'reading' | 'ready' | 'disconnected' | 'error';
export type TronClassCourseworkView = {
  phase: TronClassCourseworkPhase;
  owner: string | null;
  connection: TronClassConnection | null;
  snapshot: TronClassSnapshot | null;
  /** True when a binding exists but must be reconnected (expired or rejected by the school). */
  reconnect: boolean;
  error: string;
  /** Manual refresh: always reads the school, unlike the throttled automatic read. */
  refresh: () => Promise<void>;
  /** Read once if nothing current is on the device; for the assistant. */
  ensure: () => Promise<TronClassSnapshot | null>;
};

function live(connection: TronClassConnection | null) {
  return !!connection?.connected && !!connection.revision &&
    (connection.expiresAt === null || Date.parse(connection.expiresAt) > Date.now());
}

/**
 * The student's TronClass connection and all-course coursework, kept current
 * for Today, the calendar and the assistant. Connecting once is the consent to
 * read: with `autoRead`, a focused screen reads at most once per interval per
 * binding and shares any read already in flight. Data stays in memory only.
 */
export function useTronClassCoursework({ autoRead = false }: { autoRead?: boolean } = {}): TronClassCourseworkView {
  const enabled = isTronClassDataFetchEnabled('student-workspace');
  const { access, owner: resolvedOwner } = useNativeTronClassAccess();
  const client: NativeTronClassClient | null = enabled ? access?.client ?? null : null;
  const owner = client ? resolvedOwner : null;
  const [, rerender] = useReducer((value: number) => value + 1, 0);
  const [phase, setPhase] = useState<'idle' | 'checking' | 'reading' | 'error'>('idle');
  const [error, setError] = useState('');
  const [checked, setChecked] = useState(false);
  const request = useRef(0);

  useEffect(() => subscribeTronClassCoursework(rerender), []);
  useEffect(() => {
    request.current += 1;
    setPhase('idle');
    setError('');
    setChecked(false);
  }, [client]);

  const read = useCallback(async (connection: TronClassConnection, run: number) => {
    if (!client || !owner || !connection.revision) return null;
    const revision = connection.revision;
    setPhase('reading');
    try {
      const snapshot = await shareTronClassSync(owner, revision, () => client.sync(revision));
      if (run === request.current) setPhase('idle');
      return snapshot;
    } catch (failure) {
      if (run !== request.current) return null;
      // A rejected school session is reported by the connection state, not as a read error.
      if (failure instanceof NuniError && failure.code === 'TRONCLASS_RECONNECT_REQUIRED') setPhase('idle');
      else {
        setPhase('error');
        setError(nativeTronClassError(failure));
      }
      return null;
    }
  }, [client, owner]);

  const load = useCallback(async (manual: boolean): Promise<TronClassSnapshot | null> => {
    if (!client || !owner || !client.isCurrent()) return null;
    const run = ++request.current;
    setError('');
    setPhase('checking');
    let connection: TronClassConnection;
    try {
      connection = await client.status();
    } catch (failure) {
      if (run !== request.current) return null;
      setPhase('error');
      setError(nativeTronClassError(failure));
      return null;
    }
    if (run !== request.current) return null;
    setChecked(true);
    if (!live(connection)) {
      setPhase('idle');
      return null;
    }
    const current = readTronClassCoursework(owner).snapshot;
    if (!manual && (current || !autoRead || !claimTronClassAutoSync(owner, connection.revision!))) {
      setPhase('idle');
      return current;
    }
    return read(connection, run);
  }, [autoRead, client, owner, read]);

  useFocusEffect(useCallback(() => {
    if (!client) return undefined;
    let foreground = AppState.currentState !== 'background' && AppState.currentState !== 'inactive';
    if (foreground) void load(false);
    const subscription = AppState.addEventListener('change', (state) => {
      const next = state === 'active';
      if (next && !foreground) void load(false);
      foreground = next;
    });
    // Coursework older than the display window is dropped; refresh it while visible.
    const timer = setInterval(() => {
      if (foreground && autoRead && !readTronClassCoursework(owner).snapshot) void load(false);
    }, TRONCLASS_SNAPSHOT_MAX_AGE_MS / 2);
    return () => {
      subscription.remove();
      clearInterval(timer);
      request.current += 1;
    };
  }, [autoRead, client, load, owner]));

  useEffect(() => {
    if (!owner) return undefined;
    // A remembered login reconnected somewhere else: pick up the new binding.
    return onTronClassReconnected(owner, () => { void load(false); });
  }, [load, owner]);

  const { connection, snapshot } = readTronClassCoursework(owner);
  const connected = live(connection);
  const reconnect = !connected && !!connection?.account;
  const view: TronClassCourseworkPhase = !client ? 'unavailable'
    : phase === 'checking' && !connection ? 'checking'
      : phase === 'reading' ? 'reading'
        : phase === 'error' ? 'error'
          : !checked && !connection ? 'checking'
            : connected ? 'ready' : 'disconnected';
  return {
    phase: view,
    owner,
    connection,
    snapshot,
    reconnect,
    error,
    refresh: async () => { await load(true); },
    ensure: async () => readTronClassCoursework(owner).snapshot ?? await load(true),
  };
}
