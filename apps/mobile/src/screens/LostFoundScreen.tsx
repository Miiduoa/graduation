import React, { useCallback, useMemo, useState } from 'react';
import { ScrollView, Text, View, Pressable, RefreshControl, Alert, Image } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { Screen, AnimatedCard, Pill } from '../ui/components';
import { ActionButton, FieldInput, SegmentedTabs, StatePanel, StatusPill, kitSize, kitType } from '../ui/kit';
import { TAB_BAR_CONTENT_BOTTOM_PADDING } from '../ui/navigationTheme';
import { theme } from '../ui/theme';
import { useThemeMode } from '../state/theme';
import type { LostFoundCategory, LostFoundItem } from '../data/types';
import { formatDateTime } from '../utils/format';
import { LoginRequiredLostFoundComments } from '../components/LoginRequiredLostFoundComments';
import { OfficialLostFoundCard } from '../components/OfficialLostFoundCard';
import {
  LOST_FOUND_CATEGORIES,
  statusLabel,
  isOpenItem,
  lostFoundDataSource,
  useLostFoundScope,
  useLostFoundLoad,
} from '../features/lostFound';

type Props = { navigation?: { navigate: (screen: string, params?: object) => void } };
export function LostFoundScreen({ navigation }: Props) {
  useThemeMode();
  const { uid, schoolId, scope, isCurrent } = useLostFoundScope();
  const loader = useCallback(
    () => lostFoundDataSource().listLostFoundItems(schoolId, { limit: 100 }),
    [schoolId],
  );
  const { state, refresh } = useLostFoundLoad(scope, loader, isCurrent, Boolean(uid));
  const [filters, setFilters] = useState<{
    scope: string;
    tab: LostFoundTab;
    search: string;
    category: LostFoundCategory | null;
    open: boolean;
  }>({ scope, tab: 'found', search: '', category: null, open: true });
  const fresh = { scope, tab: 'found' as LostFoundTab, search: '', category: null, open: true };
  const current: typeof filters = filters.scope === scope ? filters : fresh;
  const update = (patch: Partial<typeof filters>) => setFilters({ ...current, ...patch, scope });
  const filtering = Boolean(current.search.trim() || current.category || !current.open);
  const items = useMemo(
    () =>
      (state.data ?? []).filter((item) => {
        if (item.schoolId !== schoolId) return false;
        if (current.tab === 'mine' ? item.reporterId !== uid : item.type !== current.tab) return false;
        if (current.open && !isOpenItem(item)) return false;
        if (current.category && item.category !== current.category) return false;
        const text = current.search.trim().toLowerCase();
        return (
          !text || `${item.title} ${item.description} ${item.location}`.toLowerCase().includes(text)
        );
      }),
    [state.data, schoolId, uid, current.tab, current.open, current.category, current.search],
  );
  const openLogin = () => {
    if (isCurrent()) navigation?.navigate('SSOLogin', { returnTo: '/lost-found' });
  };
  if (!uid || state.status === 'login-required') {
    return (
      <Screen>
        <OfficialLostFoundCard schoolId={schoolId} />
        <AnimatedCard>
          <LoginRequiredLostFoundComments onLogin={openLogin} />
        </AnimatedCard>
      </Screen>
    );
  }
  const post = (type: 'lost' | 'found') => {
    if (!uid) {
      Alert.alert('請先登入', '登入後即可發布失物招領資訊。');
      return;
    }
    if (isCurrent()) navigation?.navigate('LostFoundPost', { type });
  };
  const pad = theme.layout.screenHorizontalPadding;
  return (
    <Screen>
      <ScrollView
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={{ gap: 16, paddingHorizontal: pad, paddingTop: 20, paddingBottom: TAB_BAR_CONTENT_BOTTOM_PADDING }}
        refreshControl={
          <RefreshControl
            refreshing={state.status === 'loading'}
            onRefresh={() => void refresh()}
            tintColor={theme.colors.accent}
          />
        }
      >
        <FieldInput
          label="搜尋"
          accessibilityLabel="搜尋物品"
          placeholder="搜尋物品或地點"
          value={current.search}
          onChangeText={(search) => update({ search })}
          returnKeyType="search"
        />
        <SegmentedTabs
          tabs={[
            { id: 'found', label: '拾獲' },
            { id: 'lost', label: '遺失' },
            { id: 'mine', label: '我的' },
          ]}
          selected={current.tab}
          onSelect={(tab) => update({ tab })}
          accessibilityLabel="失物招領"
          testID="lost-found-tabs"
        />
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={{ gap: 8 }}
          accessibilityLabel="篩選"
        >
          <Pressable
            accessibilityRole="button"
            accessibilityState={{ selected: current.open }}
            onPress={() => update({ open: !current.open })}
          >
            <Pill text="只看尋找中" selected={current.open} />
          </Pressable>
          {[{ id: null, label: '所有類別' }, ...LOST_FOUND_CATEGORIES].map((category) => (
            <Pressable
              key={category.id ?? 'all'}
              accessibilityRole="button"
              accessibilityState={{ selected: current.category === category.id }}
              onPress={() => update({ category: category.id })}
            >
              <Pill text={category.label} selected={current.category === category.id} />
            </Pressable>
          ))}
        </ScrollView>
        {state.status === 'loading' ? (
          <StatePanel kind="loading" title="正在讀取失物招領" />
        ) : state.status === 'error' ? (
          <StatePanel
            kind="error"
            title="暫時無法讀取"
            primaryAction={{ label: '重新讀取', onPress: () => void refresh() }}
          />
        ) : items.length ? (
          <>
            {current.search.trim() ? (
              <Text accessibilityLiveRegion="polite" style={{ ...kitType.small, color: theme.colors.textSecondary }}>
                找到 {items.length} 則
              </Text>
            ) : null}
            {items.map((item) => (
              <LostFoundRow
                key={item.id}
                item={item}
                onPress={() => {
                  if (isCurrent()) navigation?.navigate('LostFoundDetail', { id: item.id });
                }}
              />
            ))}
          </>
        ) : state.data?.length ? (
          <StatePanel
            kind="empty"
            title="沒有符合的失物刊登"
            primaryAction={{ label: '新增刊登', onPress: () => post(current.tab === 'lost' ? 'lost' : 'found') }}
            secondaryAction={
              filtering
                ? { label: '清除篩選', onPress: () => update({ search: '', category: null, open: true }) }
                : undefined
            }
          />
        ) : (
          <StatePanel
            kind="empty"
            title="目前沒有本校刊登資訊"
            primaryAction={{ label: '新增刊登', onPress: () => post(current.tab === 'lost' ? 'lost' : 'found') }}
          />
        )}
        <ActionButton
          label="刊登物品"
          onPress={() => post(current.tab === 'lost' ? 'lost' : 'found')}
        />
      </ScrollView>
    </Screen>
  );
}

type LostFoundTab = 'found' | 'lost' | 'mine';

const CATEGORY_ICONS: Partial<Record<LostFoundCategory, React.ComponentProps<typeof Ionicons>['name']>> = {
  electronics: 'phone-portrait-outline',
  books: 'book-outline',
  clothing: 'shirt-outline',
  keys: 'key-outline',
  wallet: 'wallet-outline',
  cards: 'card-outline',
  documents: 'document-text-outline',
  accessories: 'watch-outline',
};

/** M37 失物列：類別圖示（或照片）、名稱、地點與時間；非開放狀態才顯示狀態標籤。 */
function LostFoundRow({ item, onPress }: { item: LostFoundItem; onPress: () => void }) {
  const photo = item.imageUrls?.[0] ?? item.imageUrl;
  const open = isOpenItem(item);
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`查看${item.title}`}
      onPress={onPress}
      style={({ pressed }) => ({
        minHeight: 116,
        flexDirection: 'row',
        alignItems: 'center',
        gap: 16,
        padding: 16,
        borderRadius: kitSize.cardRadius,
        backgroundColor: pressed ? theme.colors.surfaceInteractive : theme.colors.surface,
      })}
    >
      <View
        style={{
          width: 70,
          height: 70,
          borderRadius: 16,
          overflow: 'hidden',
          alignItems: 'center',
          justifyContent: 'center',
          backgroundColor: theme.colors.accentSoft,
        }}
      >
        {photo ? (
          <Image source={{ uri: photo }} style={{ width: 70, height: 70 }} accessible={false} />
        ) : (
          <Ionicons
            name={CATEGORY_ICONS[item.category] ?? 'cube-outline'}
            size={28}
            color={theme.colors.accent}
            accessible={false}
          />
        )}
      </View>
      <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
        <Text numberOfLines={2} style={{ ...kitType.subheading, color: theme.colors.text }}>
          {item.title}
        </Text>
        <Text style={{ ...kitType.small, color: theme.colors.textSecondary }}>{item.location}</Text>
        <Text style={{ ...kitType.small, color: theme.colors.textSecondary }}>{formatDateTime(item.date)}</Text>
      </View>
      {open ? null : <StatusPill label={statusLabel(item.status)} tone="neutral" icon={null} />}
    </Pressable>
  );
}
