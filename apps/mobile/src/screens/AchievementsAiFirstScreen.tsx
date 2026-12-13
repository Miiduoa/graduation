import React, { useCallback, useRef, useState, useSyncExternalStore } from 'react';
import { ActivityIndicator, View } from 'react-native';
import { useFocusEffect, useNavigation } from '@react-navigation/native';
import { AIDetailScreen, AISection, AIRow, AIButton, aiTokens } from '../ui/aiFirst';
import { useAuth } from '../state/auth';
import { getThemeVersion, subscribeToTheme } from '../ui/theme';
import { firebaseSource } from '../data/firebaseSource';
import { safeNavigate } from '../utils/safeNavigate';
import { StateCard } from '../ui/StateCard';

type AchievementRecord = { id: string; name: string; description?: string; completed: boolean };

export default function AchievementsAiFirstScreen() {
  useSyncExternalStore(subscribeToTheme, getThemeVersion, getThemeVersion);
  const navigation = useNavigation();
  const auth = useAuth();
  const uid = auth.user?.uid;
  const schoolId = auth.profile?.uid === uid ? auth.profile?.schoolId : null;
  const scope = JSON.stringify([uid, schoolId]);
  const currentScope = useRef(scope);
  currentScope.current = scope;
  const generation = useRef(0);
  const [state, setState] = useState<{
    scope: string;
    rows: AchievementRecord[];
    loading: boolean;
    error: boolean;
  } | null>(null);
  const visible = state?.scope === scope ? state : null;
  const load = useCallback(async () => {
    const request = ++generation.current;
    setState({ scope, rows: [], loading: true, error: false });
    try {
      if (!uid || !schoolId || uid.startsWith('demo_')) throw new Error('missing-account');
      const [records, catalog] = await Promise.all([
        firebaseSource.getUserAchievements(uid, schoolId),
        firebaseSource.listAchievements(),
      ]);
      const rows: AchievementRecord[] = [];
      for (const record of records) {
        if ((record.userId && record.userId !== uid) || record.schoolId !== schoolId) continue;
        const definition = catalog.find((item) => item.id === (record.achievementId || record.id));
        const name =
          record.achievement?.name ||
          record.name ||
          definition?.name ||
          definition?.achievement?.name;
        if (!name?.trim()) continue;
        const unlocked = record.unlockedAt ? Date.parse(record.unlockedAt) : Number.NaN;
        rows.push({
          id: record.id,
          name,
          description:
            record.achievement?.description || record.description || definition?.description,
          completed:
            record.completed === true || (Number.isFinite(unlocked) && unlocked <= Date.now()),
        });
      }
      if (currentScope.current === scope && generation.current === request) {
        setState({ scope, rows, loading: false, error: false });
      }
    } catch {
      if (currentScope.current === scope && generation.current === request) {
        setState({ scope, rows: [], loading: false, error: true });
      }
    }
  }, [uid, schoolId, scope]);
  useFocusEffect(
    useCallback(() => {
      void load();
      return () => {
        generation.current += 1;
      };
    }, [load]),
  );

  const accountReady = Boolean(uid && schoolId && !uid.startsWith('demo_'));
  const goCourses = () => safeNavigate(navigation, 'LearnHome');
  const goBack = () => navigation.goBack();

  let body: React.ReactNode;
  if (!accountReady) {
    // LA1165: no account or school yet. Nothing private is read.
    body = (
      <StateCard
        title={uid && !uid.startsWith('demo_') ? '確認學校後查看個人成就' : '登入後查看個人成就'}
        rows={[['目前帳號與學校', uid && !uid.startsWith('demo_') ? '尚未確認學校' : '尚未登入']]}
        primary={
          uid && !uid.startsWith('demo_')
            ? { label: '返回個人頁面', onPress: goBack }
            : {
                label: '登入 nuni',
                onPress: () => safeNavigate(navigation, 'SSOLogin', { returnTo: '/achievements' }),
              }
        }
        secondary={{ label: '繼續公開瀏覽', onPress: goBack }}
      />
    );
  } else if (!visible || visible.loading) {
    body = (
      <StateCard kind="loading" title="正在讀取成就紀錄" rows={[['範圍', '目前帳號與學校']]}>
        <ActivityIndicator accessibilityLabel="讀取成就" color={aiTokens.ai} />
      </StateCard>
    );
  } else if (visible.error) {
    body = (
      <StateCard
        kind="error"
        title="成就紀錄暫時無法讀取"
        primary={{ label: '重新讀取', onPress: () => void load() }}
        secondary={{ label: '繼續課程與待辦', onPress: goCourses }}
      />
    );
  } else if (!visible.rows.length) {
    body = (
      <StateCard
        title="目前沒有可顯示的成就紀錄"
        primary={{ label: '繼續課程與待辦', onPress: goCourses }}
        secondary={{ label: '返回個人頁面', onPress: goBack }}
      />
    );
  } else {
    body = (
      <>
        <AISection title="我的成就紀錄">
          {visible.rows.map((record) => (
            <AIRow
              static
              key={record.id}
              title={record.name}
              subtitle={record.description}
              tag={record.completed ? '已完成' : '已記錄'}
              tagTone={record.completed ? 'success' : 'muted'}
            />
          ))}
        </AISection>
        <View style={{ gap: 12 }}>
          <AIButton label="繼續課程與待辦" onPress={goCourses} />
          <AIButton label="返回個人頁面" variant="ghost" onPress={goBack} />
        </View>
      </>
    );
  }

  return (
    <AIDetailScreen testID="achievements-screen" title="成就紀錄" onBack={goBack}>
      {body}
    </AIDetailScreen>
  );
}
