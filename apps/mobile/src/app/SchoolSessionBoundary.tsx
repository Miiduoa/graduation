import React, { useEffect, useState, useSyncExternalStore } from 'react';
import { AccessibilityInfo, Animated, Image, Platform, StyleSheet, Text, View } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { useAuth } from '../state/auth';
import { useSchool } from '../state/school';
import { toPublicSchoolId } from '../data/schoolIds';
import { isStudentIdLoginAvailable } from '../services/schoolLoginAvailability';
import { SchoolProfileUnavailable } from '../components/SchoolProfileUnavailable';
import { theme } from '../ui/theme';
import { useThemeVersion } from '../ui/useThemeStyleSheet';
import { FadeIn, usePresence } from '../ui/motion';
import { ActionPressable } from '../ui/interactive/ActionPressable';

type SchoolSession = Pick<
  ReturnType<typeof useAuth>,
  'user' | 'profile' | 'loading' | 'profileLoading' | 'tokenExpired'
>;

type SchoolProfileState = SchoolSession & { profileError?: string | null };

type SchoolSessionReadyListener = (ready: boolean) => void;

const schoolSessionReadyListeners = new Set<SchoolSessionReadyListener>();
let schoolSessionReady = false;

export function isSchoolSessionReady(): boolean {
  return schoolSessionReady;
}

export function subscribeSchoolSessionReady(listener: SchoolSessionReadyListener): () => void {
  schoolSessionReadyListeners.add(listener);
  listener(schoolSessionReady);
  return () => {
    schoolSessionReadyListeners.delete(listener);
  };
}

export function publishSchoolSessionReady(ready: boolean): void {
  if (schoolSessionReady === ready) return;
  schoolSessionReady = ready;
  schoolSessionReadyListeners.forEach((listener) => listener(ready));
}

export function waitForSchoolSessionReady(timeoutMs: number): Promise<boolean> {
  return new Promise((resolve) => {
    if (schoolSessionReady) {
      resolve(true);
      return;
    }
    const timer = setTimeout(() => {
      unsubscribe();
      resolve(false);
    }, timeoutMs);
    const unsubscribe = subscribeSchoolSessionReady((ready) => {
      if (!ready) return;
      clearTimeout(timer);
      unsubscribe();
      resolve(true);
    });
  });
}

export function hasReadySchoolSession(
  auth: SchoolSession,
  browsingSchoolId: string | null,
): boolean {
  if (
    auth.loading ||
    auth.profileLoading ||
    auth.tokenExpired ||
    !auth.user ||
    !auth.profile ||
    auth.user.uid !== auth.profile.uid
  )
    return false;
  const accountSchoolId = toPublicSchoolId(auth.profile.schoolId);
  if (!accountSchoolId) return false;
  // Browsing another university never grants access to the signed-in school's private data.
  if (toPublicSchoolId(browsingSchoolId) !== accountSchoolId) return false;
  return isStudentIdLoginAvailable(accountSchoolId);
}

/**
 * 已登入學校帳號，卻讀不到個人資料（常見於離線冷啟動）。
 * 這時不知道帳號屬於哪所學校，也不能把使用者當成訪客；要明確說明並提供重試與登出。
 * 重試進行中仍算這個狀態，避免畫面在說明頁與公開入口之間閃動。
 */
export function isSchoolProfileUnavailable(auth: SchoolProfileState): boolean {
  return (
    !auth.loading &&
    !auth.tokenExpired &&
    !!auth.user &&
    !auth.user.isAnonymous &&
    !auth.profile &&
    !!auth.profileError
  );
}

// ── Cold start ───────────────────────────────────────────────────────────────
//
// A returning student must not see the guest landing flash while the stored session
// is restored. The only signal available before authentication answers is a device
// hint written when this device last had a ready school session, and removed once
// authentication resolves signed out. It says nothing about who signed in.
//
// The launch view is a cold-start state only: once the session first resolves (or
// the person chooses to continue to public services) it never returns in this run,
// so signing in, switching schools or signing out swap content as before. Private
// navigation still mounts only after `hasReadySchoolSession`.

export const LAUNCH_HINT_STORAGE_KEY = 'campus.launch.returningSchoolSession.v1';
/** Show the honest status line only when the restore takes noticeably long. */
export const LAUNCH_STATUS_DELAY_MS = 600;
/** After this long, offer the public services instead of waiting indefinitely. */
export const LAUNCH_FALLBACK_DELAY_MS = 8000;

type LaunchHint = 'unknown' | 'returning' | 'none';
const coldLaunch: { hint: LaunchHint; settled: boolean; version: number } = {
  hint: 'unknown',
  settled: false,
  version: 0,
};
const coldLaunchListeners = new Set<() => void>();

function changeColdLaunch(update: Partial<Pick<typeof coldLaunch, 'hint' | 'settled'>>) {
  Object.assign(coldLaunch, update);
  coldLaunch.version += 1;
  coldLaunchListeners.forEach((listener) => listener());
}

function readLaunchHint() {
  // Started at import so the answer is usually back before the first frame.
  Promise.resolve()
    .then(() => AsyncStorage.getItem(LAUNCH_HINT_STORAGE_KEY))
    .then(
      (value) => {
        if (coldLaunch.hint === 'unknown')
          changeColdLaunch({ hint: value === '1' ? 'returning' : 'none' });
      },
      () => {
        if (coldLaunch.hint === 'unknown') changeColdLaunch({ hint: 'none' });
      },
    );
}
readLaunchHint();

function subscribeColdLaunch(listener: () => void) {
  coldLaunchListeners.add(listener);
  return () => {
    coldLaunchListeners.delete(listener);
  };
}
const coldLaunchVersion = () => coldLaunch.version;

function settleColdLaunch() {
  if (!coldLaunch.settled) changeColdLaunch({ settled: true });
}

function writeLaunchHint(returning: boolean) {
  try {
    const request = returning
      ? AsyncStorage.setItem(LAUNCH_HINT_STORAGE_KEY, '1')
      : AsyncStorage.removeItem(LAUNCH_HINT_STORAGE_KEY);
    void Promise.resolve(request).catch(() => undefined);
  } catch {
    // The hint only shortens the next cold start; losing it must never block the app.
  }
}

/** Test-only: start a new cold launch with the given stored hint. */
export function resetColdLaunchForTests(hint: LaunchHint = 'unknown'): void {
  changeColdLaunch({ hint, settled: false });
}

function isMaestroHarnessBuild(): boolean {
  return process.env.EXPO_PUBLIC_MAESTRO === '1';
}

function useColdLaunchHold({ ready, resolving }: { ready: boolean; resolving: boolean }) {
  useSyncExternalStore(subscribeColdLaunch, coldLaunchVersion, coldLaunchVersion);
  // The Maestro overlay needs the public landing (and its school picker) immediately.
  // A returning-session launch view would hide login-landing until auth resolves.
  const holding =
    !isMaestroHarnessBuild() &&
    !coldLaunch.settled &&
    !ready &&
    resolving &&
    coldLaunch.hint !== 'none';
  useEffect(() => {
    if (ready || !resolving) settleColdLaunch();
  }, [ready, resolving]);
  return holding;
}

const LAUNCH_STATUS_TEXT = '正在確認登入狀態…';

/** Neutral launch view: the splash mark on the app background, then an honest status. */
function LaunchView({ exiting }: { exiting: boolean }) {
  useThemeVersion();
  const [phase, setPhase] = useState<'mark' | 'status' | 'fallback'>('mark');
  useEffect(() => {
    const status = setTimeout(() => setPhase('status'), LAUNCH_STATUS_DELAY_MS);
    const fallback = setTimeout(() => setPhase('fallback'), LAUNCH_FALLBACK_DELAY_MS);
    return () => {
      clearTimeout(status);
      clearTimeout(fallback);
    };
  }, []);
  // Android reads the status through its live region; iOS has none, so VoiceOver is
  // told once when the line appears (not while the view is already leaving).
  useEffect(() => {
    if (phase !== 'status' || exiting || Platform.OS !== 'ios') return;
    AccessibilityInfo.announceForAccessibility?.(LAUNCH_STATUS_TEXT);
  }, [phase, exiting]);
  const dark = theme.mode === 'dark';
  return (
    <View
      testID="app-launch"
      style={[styles.launch, { backgroundColor: theme.colors.bg }]}
      accessibilityElementsHidden={exiting}
      importantForAccessibility={exiting ? 'no-hide-descendants' : 'auto'}
    >
      <Image
        accessibilityIgnoresInvertColors
        accessible
        accessibilityLabel="nuni"
        source={
          dark
            ? require('../../assets/splash-icon-dark.png')
            : require('../../assets/splash-icon.png')
        }
        style={styles.mark}
      />
      {/* Below the centred mark, out of flow: the mark stays where the splash put it. */}
      <View style={styles.status}>
        {phase !== 'mark' ? (
          <FadeIn distance={0}>
            <Text
              accessibilityRole="text"
              accessibilityLiveRegion="polite"
              style={[styles.statusText, { color: theme.colors.textSecondary }]}
            >
              {LAUNCH_STATUS_TEXT}
            </Text>
          </FadeIn>
        ) : null}
        {phase === 'fallback' ? (
          <FadeIn distance={0}>
            <ActionPressable
              testID="app-launch-continue"
              accessibilityRole="button"
              onPress={settleColdLaunch}
              pressScale={1}
              style={({ pressed }) => [styles.continue, pressed && styles.continuePressed]}
            >
              <Text style={[styles.continueText, { color: theme.colors.accent }]}>
                先瀏覽公開服務
              </Text>
            </ActionPressable>
          </FadeIn>
        ) : null}
      </View>
    </View>
  );
}

/** Public and platform flows never wait for the independent school profile request. */
export function SchoolSessionBoundary({
  children,
  publicContent,
}: {
  children: React.ReactNode;
  publicContent: React.ReactNode;
}) {
  const auth = useAuth();
  const { schoolId, selectionReady } = useSchool();
  const ready = selectionReady && hasReadySchoolSession(auth, schoolId);
  const resolving = !selectionReady || auth.loading || auth.profileLoading;
  const signedOut = !auth.loading && !auth.profileLoading && !auth.user;
  // Cold start only: a returning device waits on a neutral launch view, never the guest landing.
  const holding = useColdLaunchHold({ ready, resolving });
  const launch = usePresence(holding, { initial: false, distance: 0 });

  useEffect(() => {
    if (ready) writeLaunchHint(true);
  }, [ready]);
  useEffect(() => {
    if (signedOut) writeLaunchHint(false);
  }, [signedOut]);

  return (
    <>
      {ready ? (
        <React.Fragment key={`${auth.user!.uid}:${schoolId}`}>{children}</React.Fragment>
      ) : isSchoolProfileUnavailable(auth) ? (
        <SchoolProfileUnavailable />
      ) : holding ? null : (
        <>{publicContent}</>
      )}
      {launch.isPresent ? (
        <Animated.View
          pointerEvents={holding ? 'auto' : 'none'}
          style={[StyleSheet.absoluteFill, { opacity: launch.progress }]}
        >
          <LaunchView exiting={!holding} />
        </Animated.View>
      ) : null}
    </>
  );
}

/** The native splash draws the same mark centred at 96pt (ios/mobile/SplashScreen.storyboard). */
const MARK_SIZE = 96;

const styles = StyleSheet.create({
  launch: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  mark: { width: MARK_SIZE, height: MARK_SIZE },
  status: {
    position: 'absolute',
    top: '50%',
    left: 32,
    right: 32,
    marginTop: MARK_SIZE / 2 + 16,
    alignItems: 'center',
    gap: 8,
  },
  statusText: { fontSize: 15, lineHeight: 22, textAlign: 'center' },
  continue: { minHeight: 44, paddingHorizontal: 16, justifyContent: 'center', borderRadius: 8 },
  continuePressed: { opacity: 0.6 },
  continueText: { fontSize: 15, lineHeight: 22, fontWeight: '600' },
});
