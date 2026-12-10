import React, { useCallback, useEffect, useReducer, useRef, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { getPublicSchoolInfo } from '@campus/shared/src/publicSchoolInfo';
import { toPublicSchoolId } from '@campus/shared/src/schoolIds';
import { useAuth } from '../state/auth';
import { useSchool } from '../state/school';
import { theme } from '../ui/theme';
import {
  getLastNotificationResponseAsync,
  clearLastNotificationResponseAsync,
} from '../services/notifications';
import { ownsDormAnnouncementTap, isDormTapAccountCurrent } from '../services/dormAnnouncementTap';
import {
  isSchoolLoginEntryAvailable,
  isStudentIdLoginAvailable,
  loadSchoolLoginProviderKinds,
} from '../services/schoolLoginAvailability';
import {
  isDormAnnouncementData,
  parseDormAnnouncementTap,
  type DormAnnouncementTap,
} from '../utils/dormAnnouncementPush';
import { SchoolSessionBoundary, hasReadySchoolSession } from './SchoolSessionBoundary';
import {
  publicNavigateSchoolLogin,
  isPublicNavigationReady,
  subscribePublicNavigationReady,
} from './publicNavigation';
import {
  rootNavigateNested,
  rootNavigateNested2,
  rootNavigationRef,
  isSchoolNavigationReady,
  subscribeSchoolNavigationReady,
} from './rootNavigation';
import {
  getNotificationResponseKey,
  usePushNotifications,
  type NotificationResponseLike,
} from './usePushNotifications';

type Pending = { key: string; data: DormAnnouncementTap };
function Action({ title, onPress }: { title: string; onPress: () => void }) {
  return (
    <Pressable accessibilityRole="button" onPress={onPress} style={styles.action}>
      <Text style={{ color: theme.colors.accent, fontWeight: '600' }}>{title}</Text>
    </Pressable>
  );
}

/** Mounted above both navigation containers so the tap survives profile hydration and school login. */
export function DormNotificationHandoff({
  children,
  publicContent,
}: {
  children: React.ReactNode;
  publicContent: React.ReactNode;
}) {
  const auth = useAuth();
  const { selectionReady, schoolId, school, setSelection } = useSchool();
  const uid = selectionReady && hasReadySchoolSession(auth, schoolId) ? auth.user!.uid : undefined;
  const scope = JSON.stringify([
    uid,
    schoolId,
    auth.user?.uid,
    auth.profile?.uid,
    auth.tokenExpired,
  ]);
  const currentScope = useRef(scope);
  currentScope.current = scope;
  const [pending, setPending] = useState<Pending | null>(null);
  const current = useRef<Pending | null>(null);
  const handled = useRef<string | null>(null);
  const eventEpoch = useRef(0);
  const [readError, setReadError] = useState(false);
  const [, navigationChanged] = useReducer((previous: number) => previous + 1, 0);
  const schoolNavigationReady = isSchoolNavigationReady();
  const [revision, retry] = useReducer((previous: number) => previous + 1, 0);
  const onTap = useCallback((response: NotificationResponseLike | null) => {
    const key = response && getNotificationResponseKey(response);
    const raw = response?.notification?.request?.content?.data;
    if (key && (handled.current === key || current.current?.key === key)) return;
    eventEpoch.current++;
    if (!response && current.current) handled.current = current.current.key;
    const next =
      key && isDormAnnouncementData(raw) ? { key, data: parseDormAnnouncementTap(raw) } : null;
    current.current = next;
    setPending(next);
    setReadError(false);
  }, []);
  usePushNotifications(rootNavigationRef, uid, auth.profile?.role, school.id, onTap);
  useEffect(() => {
    const school = subscribeSchoolNavigationReady(navigationChanged);
    const guest = subscribePublicNavigationReady(navigationChanged);
    return () => {
      school();
      guest();
    };
  }, []);
  const finish = useCallback((item: Pending) => {
    if (current.current !== item) return;
    const epoch = eventEpoch.current;
    handled.current = item.key;
    current.current = null;
    setPending(null);
    // Other notification handlers share this native slot. Never clear a newer or unrelated tap.
    void getLastNotificationResponseAsync()
      .then((last) => {
        if (
          eventEpoch.current === epoch &&
          !current.current &&
          handled.current === item.key &&
          last &&
          getNotificationResponseKey(last) === item.key
        )
          return clearLastNotificationResponseAsync();
      })
      .catch(() => undefined);
  }, []);
  const destinationSchool = toPublicSchoolId(pending?.data.schoolId);
  const wrongSchool = !!destinationSchool && destinationSchool !== toPublicSchoolId(schoolId);
  const loginSchool =
    selectionReady &&
    !auth.loading &&
    !auth.profileLoading &&
    destinationSchool &&
    isStudentIdLoginAvailable(destinationSchool) &&
    !hasReadySchoolSession(auth, destinationSchool)
      ? destinationSchool
      : null;
  const [entry, setEntry] = useState<{ school: string; available: boolean } | null>(null);
  const [providerAttempt, retryProvider] = useReducer((previous: number) => previous + 1, 0);
  useEffect(() => {
    if (!loginSchool || isSchoolLoginEntryAvailable(loginSchool)) return;
    let active = true;
    setEntry(null);
    void loadSchoolLoginProviderKinds(loginSchool, { recheckUnavailable: true }).then(() => {
      if (active)
        setEntry({ school: loginSchool, available: isSchoolLoginEntryAvailable(loginSchool) });
    });
    return () => {
      active = false;
    };
  }, [loginSchool, pending, providerAttempt]);
  const entryAvailable =
    !loginSchool || isSchoolLoginEntryAvailable(loginSchool)
      ? true
      : entry?.school === loginSchool
        ? entry.available
        : null;

  const openInbox = (item: Pending) => {
    if (
      !uid ||
      current.current !== item ||
      !isDormTapAccountCurrent(uid) ||
      !isSchoolNavigationReady()
    )
      return;
    if (rootNavigateNested2('我的', '訊息', 'Notifications')) finish(item);
  };
  useEffect(() => {
    setReadError(false);
    if (!pending || !uid || wrongSchool || !schoolNavigationReady) return;
    let active = true;
    const stillCurrent = () =>
      active && current.current === pending && currentScope.current === scope;
    void ownsDormAnnouncementTap(uid, pending.data)
      .then((owned) => {
        if (!stillCurrent()) return;
        if (!isDormTapAccountCurrent(uid) || !isSchoolNavigationReady()) {
          setReadError(true);
          return;
        }
        const opened = owned
          ? rootNavigateNested2('助理', '校園', 'Dormitory', {
              notificationView: 'announcements',
              sourceSchoolId: pending.data.schoolId,
              dormAnnouncementId: pending.data.dormAnnouncementId,
            })
          : rootNavigateNested2('我的', '訊息', 'Notifications');
        if (opened) finish(pending);
        else setReadError(true);
      })
      .catch(() => {
        if (stillCurrent()) setReadError(true);
      });
    return () => {
      active = false;
    };
  }, [pending, uid, wrongSchool, scope, revision, finish, schoolNavigationReady]);

  let prompt: React.ReactNode = null;
  let dismissLabel = '取消開啟';
  if (pending && selectionReady && !auth.loading && !auth.profileLoading) {
    const source = getPublicSchoolInfo(destinationSchool);
    if ((!destinationSchool && !uid) || (destinationSchool && !source)) {
      prompt = <Text style={styles.copy}>無法確認這則宿舍通知的來源校園。</Text>;
      dismissLabel = '關閉提示';
    } else if (
      source &&
      destinationSchool &&
      !hasReadySchoolSession(auth, destinationSchool) &&
      !isStudentIdLoginAvailable(destinationSchool)
    ) {
      prompt = (
        <Text style={styles.copy}>
          {source.name}目前尚未開放學校帳號登入，暫時無法在 App 查看這則宿舍公告。
        </Text>
      );
      dismissLabel = '關閉提示';
    } else if (source && entryAvailable === null) {
      prompt = <Text style={styles.copy}>正在確認{source.name}的學校登入服務…</Text>;
    } else if (source && !entryAvailable) {
      prompt = (
        <>
          <Text style={styles.copy}>
            {source.name}的學校登入服務目前無法使用，暫時無法在 App 查看這則宿舍公告。
          </Text>
          <Action title="重新確認登入服務" onPress={retryProvider} />
        </>
      );
      dismissLabel = '關閉提示';
    } else if (wrongSchool && source && destinationSchool) {
      const label = schoolId ? '切換至' + source.name : '選擇' + source.name;
      prompt = (
        <>
          <Text style={styles.copy}>
            {schoolId
              ? '這則宿舍通知屬於' + source.name + '。請切換校園後查看。'
              : '尚未選擇校園。這則宿舍通知來自' + source.name + '。'}
          </Text>
          <Action
            title={label}
            onPress={() =>
              setSelection({ schoolId: destinationSchool, code: '', schoolName: source.name })
            }
          />
        </>
      );
    } else if (!uid) {
      prompt = (
        <>
          <Text style={styles.copy}>登入收到通知的學校帳號，即可查看本棟公告。</Text>
          {isPublicNavigationReady() && (
            <Action title="登入學校帳號" onPress={publicNavigateSchoolLogin} />
          )}
        </>
      );
    } else if (readError) {
      prompt = (
        <>
          <Text accessibilityRole="alert" style={styles.copy}>
            暫時無法確認這則宿舍通知，請重新連線後再試。
          </Text>
          <Action title="重試" onPress={retry} />
          <Action title="查看我的通知" onPress={() => openInbox(pending)} />
        </>
      );
    }
  }
  return (
    <>
      <SchoolSessionBoundary publicContent={publicContent}>{children}</SchoolSessionBoundary>
      {prompt && pending && (
        <SafeAreaView edges={['bottom']} style={styles.card}>
          <View style={styles.actions}>
            {prompt}
            <Action title={dismissLabel} onPress={() => finish(pending)} />
          </View>
        </SafeAreaView>
      )}
    </>
  );
}
const styles = StyleSheet.create({
  card: {
    paddingHorizontal: 16,
    paddingTop: 10,
    backgroundColor: theme.colors.surface,
    borderTopColor: theme.colors.border,
    borderTopWidth: StyleSheet.hairlineWidth,
  },
  copy: { flexBasis: '100%', color: theme.colors.text, fontSize: 15 },
  actions: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', columnGap: 16 },
  action: { minHeight: 44, justifyContent: 'center' },
});
