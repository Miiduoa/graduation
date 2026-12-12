import React, { useState } from 'react';
import {
  Keyboard,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
  useWindowDimensions,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { SafeAreaView } from 'react-native-safe-area-context';
import { SchoolBrowsingControl } from '../components/SchoolBrowsingControl';
import { useSchool } from '../state/school';
import { ActionPressable } from '../ui/interactive/ActionPressable';
import { theme } from '../ui/theme';
import { useThemeStyleSheet } from '../ui/useThemeStyleSheet';
import { safeNavigate } from '../utils/safeNavigate';
import type { ServiceScreenProps } from './UnavailableFeatureScreen';
import type { PreAuthStackParamList } from './preAuthTypes';

type Entry = {
  label: string;
  icon: React.ComponentProps<typeof Ionicons>['name'];
  screen: string;
  guest?: keyof PreAuthStackParamList;
  keywords: string;
};

const services: readonly Entry[] = [
  {
    label: '地圖',
    icon: 'map-outline',
    screen: 'MapV2',
    guest: 'Map',
    keywords: '位置 導航 教室 大樓 map',
  },
  {
    label: '公車',
    icon: 'bus-outline',
    screen: 'BusV2',
    guest: 'BusSchedule',
    keywords: '站牌 交通 校車 到站 bus',
  },
  {
    label: '附近餐廳',
    icon: 'restaurant-outline',
    screen: '餐廳總覽',
    keywords: '美食 吃 食堂 菜單 點餐 restaurant',
  },
  {
    label: '圖書館',
    icon: 'book-outline',
    screen: 'Library',
    guest: 'Library',
    keywords: '借書 館藏 自習 library',
  },
  {
    label: '宿舍',
    icon: 'home-outline',
    screen: 'Dormitory',
    guest: 'Dormitory',
    keywords: '住宿 外宿 洗衣 報修 寢室',
  },
  {
    label: '失物招領',
    icon: 'bag-handle-outline',
    screen: 'PlatformLostFound',
    guest: 'PlatformLostFound',
    keywords: '遺失 拾獲 尋物',
  },
  {
    label: '校園活動',
    icon: 'calendar-outline',
    screen: '活動總覽',
    guest: '活動總覽',
    keywords: '講座 報名',
  },
  { label: '社團', icon: 'people-outline', screen: 'Clubs', keywords: '社課 同好' },
  {
    label: '職涯與實習',
    icon: 'briefcase-outline',
    screen: 'Career',
    guest: 'Career',
    keywords: '就業 打工 工讀 求職',
  },
  {
    label: '學校資訊',
    icon: 'school-outline',
    screen: 'SchoolInfo',
    guest: 'SchoolInfo',
    keywords: '總機 電話 地址 官網',
  },
  {
    label: '全部校園服務',
    icon: 'grid-outline',
    screen: 'CampusHome',
    guest: 'Explore',
    keywords: '公告 健康 設施 服務',
  },
  {
    label: '探索',
    icon: 'compass-outline',
    screen: 'Explore',
    guest: 'Explore',
    keywords: '助理 學習 工作',
  },
];

export function CampusDirectoryScreen({
  navigation,
  guest = false,
}: ServiceScreenProps & { guest?: boolean }) {
  const { school } = useSchool();
  const s = useThemeStyleSheet(createStyles);
  const { fontScale, width } = useWindowDimensions();
  const [input, setInput] = useState('');
  const query = input.normalize('NFKC').trim().toLowerCase();
  const matches = services.filter((item) => {
    if (guest && item.screen === 'Explore') return false;
    return query.split(/\s+/).every((part) => (item.label + ' ' + item.keywords).includes(part));
  });
  const open = (item: Entry) => {
    Keyboard.dismiss();
    if (guest && !item.guest) {
      safeNavigate(navigation, 'SchoolConnection', { feature: item.label });
      return;
    }
    safeNavigate(navigation, guest ? item.guest! : item.screen);
  };
  const searchMap = () => {
    if (query)
      safeNavigate(navigation, guest ? 'Map' : 'MapV2', {
        query: input.trim(),
        schoolId: school.id,
      });
  };

  return (
    <SafeAreaView style={s.page} edges={['top', 'left', 'right']}>
      <ScrollView
        testID="campus-directory"
        contentContainerStyle={s.content}
        keyboardShouldPersistTaps="handled"
      >
        <Text accessibilityRole="header" style={s.title}>
          校園
        </Text>
        <SchoolBrowsingControl variant="masthead" />
        <View style={s.search}>
          <Text style={s.fieldLabel}>搜尋</Text>
          <TextInput
            accessibilityLabel="搜尋地點、餐廳與服務"
            placeholder="搜尋地點、餐廳與服務"
            placeholderTextColor={theme.colors.textSecondary}
            value={input}
            maxLength={120}
            onChangeText={setInput}
            onSubmitEditing={() => (matches.length === 1 ? open(matches[0]) : searchMap())}
            returnKeyType="search"
            clearButtonMode="while-editing"
            style={s.field}
          />
        </View>
        {query ? (
          <ActionPressable
            accessibilityRole="button"
            onPress={searchMap}
            style={({ pressed }) => [s.mapSearch, pressed && s.pressed]}
          >
            <Ionicons name="location-outline" size={20} color={theme.colors.accent} />
            <Text style={s.mapLabel}>在地圖搜尋「{input.trim()}」</Text>
          </ActionPressable>
        ) : null}
        <View style={s.grid}>
          {matches.map((item) => (
            <ActionPressable
              key={item.screen}
              accessibilityRole="button"
              accessibilityLabel={item.label}
              accessibilityHint={guest && !item.guest ? '需要連接學校帳號' : undefined}
              onPress={() => open(item)}
              style={({ pressed }) => [
                s.tile,
                (fontScale > 1.4 || width < 330) && s.full,
                pressed && s.pressed,
              ]}
            >
              <Ionicons name={item.icon} size={22} color={theme.colors.accent} />
              <View style={s.row}>
                <Text style={s.label}>{item.label}</Text>
                <Ionicons name="chevron-forward" size={20} color={theme.colors.textSecondary} />
              </View>
            </ActionPressable>
          ))}
        </View>
        {query && !matches.length ? (
          <ActionPressable
            accessibilityRole="button"
            onPress={() => setInput('')}
            style={s.mapSearch}
          >
            <Text style={s.mapLabel}>找不到符合的服務，清除搜尋</Text>
          </ActionPressable>
        ) : null}
      </ScrollView>
    </SafeAreaView>
  );
}

const createStyles = () =>
  StyleSheet.create({
    page: { flex: 1, backgroundColor: theme.colors.bg },
    content: {
      gap: 16,
      paddingHorizontal: 20,
      paddingTop: 16,
      paddingBottom: 30,
      alignSelf: 'center',
      width: '100%',
      maxWidth: 680,
    },
    title: { fontSize: 30, lineHeight: 38, color: theme.colors.text, fontWeight: '700' },
    search: { gap: 8 },
    fieldLabel: { color: theme.colors.text, fontSize: 15, lineHeight: 22, fontWeight: '500' },
    field: {
      minHeight: 56,
      paddingHorizontal: 16,
      borderRadius: 14,
      backgroundColor: theme.colors.surface,
      borderWidth: 1,
      borderColor: theme.colors.border,
      color: theme.colors.text,
      fontSize: 16,
    },
    grid: { flexDirection: 'row', flexWrap: 'wrap', gap: 12 },
    tile: {
      flexBasis: '47%',
      flexGrow: 1,
      padding: 16,
      minHeight: 96,
      borderRadius: 20,
      gap: 16,
      justifyContent: 'space-between',
      backgroundColor: theme.colors.surface,
    },
    full: { flexBasis: '100%' },
    pressed: { backgroundColor: theme.colors.surfaceInteractiveStrong },
    row: { flexDirection: 'row', gap: 4, alignItems: 'center' },
    label: { flex: 1, color: theme.colors.text, fontSize: 16, lineHeight: 24, fontWeight: '500' },
    mapSearch: { flexDirection: 'row', alignItems: 'center', gap: 8, minHeight: 48 },
    mapLabel: { flex: 1, color: theme.colors.accent, fontSize: 16, fontWeight: '600' },
  });
