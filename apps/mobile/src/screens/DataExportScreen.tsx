import React, { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { ActivityIndicator, StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { isAvailableAsync, shareAsync } from 'expo-sharing';
import { Paths, File, Directory } from 'expo-file-system';
import { AIDetailScreen, AICard, AIButton, aiTokens } from '../ui/aiFirst';
import { useHaptics } from '../ui/haptics';
import { ActionPressable } from '../ui/interactive/ActionPressable';
import { getThemeVersion, subscribeToTheme, theme } from '../ui/theme';
import { LearnMore, StatusLine } from './detailParts';
import { useSchool } from '../state/school';
import { useAuth } from '../state/auth';
import { exportUserData, isPrivacyAccountCurrent } from '../services/privacy';

type Props = { navigation?: { goBack?: () => void; navigate?: (screen: string) => void } };
const categories = [
  { id: 'profile', name: '個人資料', description: '帳號資料與個人簡介' },
  {
    id: 'schoolRecords',
    name: '校園紀錄',
    description: '目前學校的課程、成績、行事曆、借閱、訂單與錢包紀錄',
  },
  { id: 'favorites', name: '收藏項目', description: '目前學校或帳號原有的收藏' },
  { id: 'groups', name: '群組與貼文', description: '帳號加入的群組與發布的貼文' },
  { id: 'assignments', name: '作業紀錄', description: '帳號的作業繳交內容與評分' },
  { id: 'registrations', name: '活動報名', description: '帳號的活動報名紀錄' },
  {
    id: 'messages',
    name: '對話紀錄',
    description: '目前學校與未指定學校的對話，包含對方傳送的訊息',
  },
  { id: 'notifications', name: '通知資料', description: '通知偏好、裝置推播註冊與收到的通知' },
  { id: 'lostfound', name: '失物招領', description: '在目前學校發布的遺失與拾獲資訊' },
];

export function DataExportScreen({ navigation }: Props) {
  useSyncExternalStore(subscribeToTheme, getThemeVersion, getThemeVersion);
  const { user } = useAuth();
  const { school } = useSchool();
  const scope = JSON.stringify([user?.uid, school.id]);
  const active = useRef(scope);
  active.current = scope;
  return user ? (
    <ExportEditor
      key={scope}
      uid={user.uid}
      schoolId={school.id}
      schoolName={school.name}
      navigation={navigation}
      isScopeCurrent={() => active.current === scope}
    />
  ) : (
    <AIDetailScreen
      title="匯出我的資料"
      onBack={() => navigation?.goBack?.()}
      bottomPadding={theme.space.xl}
    >
      <AICard title="請先登入">
        <View style={{ gap: theme.space.md }}>
          <Text style={{ ...theme.typography.bodySmall, color: aiTokens.muted }}>
            登入後可選擇要保存的帳號資料。
          </Text>
          <AIButton label="學校登入" onPress={() => navigation?.navigate?.('SSOLogin')} />
        </View>
      </AICard>
    </AIDetailScreen>
  );
}

function ExportEditor({
  uid,
  schoolId,
  schoolName,
  navigation,
  isScopeCurrent,
}: Props & {
  uid: string;
  schoolId: string;
  schoolName: string;
  isScopeCurrent: () => boolean;
}) {
  const haptics = useHaptics();
  const [selected, setSelected] = useState(() =>
    categories.filter((item) => item.id !== 'messages').map((item) => item.id),
  );
  const [progress, setProgress] = useState('');
  const [error, setError] = useState('');
  const [result, setResult] = useState<{ truncated: boolean } | null>(null);
  const locked = useRef(false);
  const mounted = useRef(true);
  const current = () => mounted.current && isScopeCurrent() && isPrivacyAccountCurrent(uid);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  const exportData = async () => {
    if (locked.current || !selected.length) return;
    setError('');
    setResult(null);
    if (!current()) {
      setError('登入狀態已變更，請重新登入後再匯出。');
      return;
    }
    locked.current = true;
    setProgress('正在準備匯出…');
    let file: File | null = null;
    let shared = false;
    try {
      const available = await isAvailableAsync();
      if (!current()) return;
      if (!available) {
        setError('這台裝置目前無法開啟分享選單，請使用手機版匯出。');
        return;
      }
      setProgress('正在讀取所選資料…');
      const data = await exportUserData({ expectedUserId: uid, categories: selected, schoolId });
      if (!current()) return;
      if (
        data.userId !== uid ||
        data.schoolId !== schoolId ||
        !data.coverage ||
        data.coverage.scope !== 'selected-categories' ||
        typeof data.coverage.truncated !== 'boolean' ||
        !Array.isArray(data.coverage.truncatedSections) ||
        data.coverage.truncatedSections.some(
          (section) => typeof section !== 'string' || !section.trim(),
        ) ||
        data.coverage.truncated !== data.coverage.truncatedSections.length > 0 ||
        !Array.isArray(data.coverage.categories) ||
        data.coverage.categories.length !== selected.length ||
        selected.some((category) => !data.coverage.categories.includes(category))
      ) {
        throw new Error('Unconfirmed export scope');
      }
      setProgress('正在開啟分享選單…');
      const directory = new Directory(Paths.cache, 'campus-one-exports');
      directory.create({ idempotent: true, intermediates: true });
      // Android may finish the chooser before the receiving app reads the URI.
      // Retain handed-off files and only expire older exports on a later request.
      for (const previous of directory.list()) {
        if (
          previous instanceof File &&
          /^campus-one-export-\d+\.json$/.test(previous.name) &&
          previous.modificationTime !== null &&
          Date.now() - previous.modificationTime > 24 * 60 * 60 * 1000
        ) {
          try {
            previous.delete();
          } catch {
            /* Let the OS expire an inaccessible cache file. */
          }
        }
      }
      file = new File(directory, `campus-one-export-${Date.now()}.json`);
      await file.write(JSON.stringify(data, null, 2));
      if (!current()) return;
      shared = true;
      await shareAsync(file.uri, {
        mimeType: 'application/json',
        dialogTitle: '儲存 nuni 資料',
      });
      if (current()) setResult({ truncated: data.coverage.truncated });
    } catch {
      if (current()) {
        haptics.warning();
        setError('無法完成資料匯出，請再試一次。');
      }
    } finally {
      if (file && !shared) {
        try {
          file.delete();
        } catch {
          /* OS cache cleanup remains available. */
        }
      }
      locked.current = false;
      if (mounted.current && isScopeCurrent()) setProgress('');
    }
  };

  const busy = Boolean(progress);
  return (
    <AIDetailScreen
      testID="data-export-screen"
      title="匯出我的資料"
      onBack={() => navigation?.goBack?.()}
      bottomPadding={theme.space.xl}
    >
      <AICard title="這次匯出的範圍" titleTestID="data-export-scope">
        <Text
          testID="data-export-instructions"
          accessibilityLabel="選擇內容，將資料保存到自己的裝置。"
          style={{ ...theme.typography.body, color: aiTokens.text, marginBottom: theme.space.sm }}
        >
          選擇內容，將資料保存到自己的裝置。
        </Text>
        <Text style={{ ...theme.typography.bodySmall, color: aiTokens.muted }}>
          校園紀錄與失物招領只包含{schoolName}；個人資料、群組與作業等帳號紀錄可能跨越學校。
        </Text>
      </AICard>
      <AICard title={`選擇內容 · ${selected.length} 項`}>
        <View
          style={{
            flexDirection: 'row',
            flexWrap: 'wrap',
            gap: theme.space.sm,
            marginBottom: theme.space.sm,
          }}
        >
          <AIButton
            label="全選"
            variant="ghost"
            disabled={busy}
            onPress={() => {
              if (selected.length !== categories.length) haptics.selection();
              setSelected(categories.map((item) => item.id));
              setResult(null);
            }}
          />
          <AIButton
            label="取消全選"
            variant="ghost"
            disabled={busy}
            onPress={() => {
              if (selected.length) haptics.selection();
              setSelected([]);
              setResult(null);
            }}
          />
        </View>
        {categories.map((item) => {
          const checked = selected.includes(item.id);
          return (
            // Rows change their background when pressed; they never scale.
            <ActionPressable
              key={item.id}
              pressScale={1}
              accessibilityRole="checkbox"
              accessibilityLabel={item.name}
              accessibilityHint={item.description}
              accessibilityState={{ checked, disabled: busy }}
              disabled={busy}
              onPress={() => {
                haptics.selection();
                setSelected((values) =>
                  checked ? values.filter((id) => id !== item.id) : [...values, item.id],
                );
                setResult(null);
              }}
              style={({ pressed }) => ({
                flexDirection: 'row',
                alignItems: 'center',
                gap: theme.space.md,
                minHeight: 56,
                paddingVertical: theme.space.md,
                paddingHorizontal: theme.space.sm,
                marginHorizontal: -theme.space.sm,
                borderRadius: theme.radius.sm,
                borderBottomWidth: StyleSheet.hairlineWidth,
                borderBottomColor: aiTokens.border,
                backgroundColor: pressed ? theme.colors.surfaceInteractive : 'transparent',
              })}
            >
              <Ionicons
                name={checked ? 'checkbox' : 'square-outline'}
                size={24}
                color={checked ? aiTokens.ai : aiTokens.muted}
                accessible={false}
              />
              <View style={{ flex: 1, gap: theme.space.xxs }}>
                <Text style={{ ...theme.typography.body, color: aiTokens.text, fontWeight: '600' }}>
                  {item.name}
                </Text>
                <Text style={{ ...theme.typography.bodySmall, color: aiTokens.muted }}>
                  {item.description}
                </Text>
              </View>
            </ActionPressable>
          );
        })}
      </AICard>
      <AICard title="檔案與保存方式">
        <View style={{ gap: theme.space.xs }}>
          <Text style={{ ...theme.typography.bodySmall, color: aiTokens.muted }}>
            {/* ui-copy-allow: privacy disclosure */}檔案可能包含個人資料與對話內容；關閉分享選單不代表已儲存，請保存在信任的位置。
          </Text>
          <LearnMore topic="匯出檔案">
            <Text style={{ ...theme.typography.bodySmall, color: aiTokens.muted }}>
              匯出為
              JSON，保留伺服器回傳的完整欄位。資料量較大時，單次匯出可能只有部分紀錄，檔案會標記未完整的項目。請在分享選單選擇保存位置。
            </Text>
          </LearnMore>
        </View>
      </AICard>
      <AICard>
        <View style={{ gap: theme.space.md }}>
          {busy ? (
            // Inline progress for the running export; the button keeps its place.
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: theme.space.sm }}>
              <ActivityIndicator color={aiTokens.ai} accessible={false} />
              <Text
                accessibilityLiveRegion="polite"
                style={{ ...theme.typography.bodySmall, color: aiTokens.muted, flex: 1 }}
              >
                {progress}
              </Text>
            </View>
          ) : null}
          {error ? <StatusLine tone="danger">{error}</StatusLine> : null}
          {result ? (
            <StatusLine tone={result.truncated ? 'warning' : 'muted'}>
              {result.truncated
                ? '這次匯出包含部分紀錄，請查看檔案中的未完整項目。'
                : '分享選單已關閉。'}
              請確認已在選擇的位置儲存檔案。
            </StatusLine>
          ) : null}
          <AIButton
            label={busy ? '正在匯出…' : `匯出 ${selected.length} 項資料`}
            disabled={busy || selected.length === 0}
            onPress={() => {
              haptics.commit();
              void exportData();
            }}
          />
        </View>
      </AICard>
    </AIDetailScreen>
  );
}
