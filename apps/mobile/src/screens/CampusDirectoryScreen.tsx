/**
 * 校園分頁首頁（CampusDirectory 路由，Figma M26 樣式）。
 * 標題「校園」、目前學校（可切換）、搜尋欄與服務方塊。搜尋時列出相符的服務與完整服務目錄，
 * 並提供「在地圖搜尋」；只有搜尋中才顯示筆數。
 *
 * 訪客（`guest`）看得到所有方塊：需要學校帳號的服務（例如附近餐廳、社團）改開
 * 「需要學校連線」頁，條件只放在 accessibilityHint，不在方塊上加說明文字。
 */
import React, { useState } from 'react';
import { Keyboard, StyleSheet, Text, View } from 'react-native';
import { useSchool } from '../state/school';
import { SchoolBrowsingControl } from '../components/SchoolBrowsingControl';
import { ServiceTile, ServiceTileGrid } from '../components/campus/ServiceTile';
import { AIScreen } from '../ui/aiFirst';
import { theme } from '../ui/theme';
import { useThemeStyleSheet } from '../ui/useThemeStyleSheet';
import { useTabBarContentBottomPadding } from '../ui/navigationTheme';
import { useAnimateNextLayout } from '../ui/motion';
import { EntryGroup, EntryRow, FieldInput, PageTitle, StatePanel, kitType } from '../ui/kit';
import { canNavigateToMobileService } from '../services/assistantServiceNavigation';
import { safeNavigate } from '../utils/safeNavigate';
import { campusHomeServices } from './guestCampusServices';
import { filterCampusDirectory } from './CampusHubScreen';
import type { ServiceScreenProps } from './UnavailableFeatureScreen';

type Props = ServiceScreenProps & { guest?: boolean };
type Navigation = Props['navigation'];
type IconName = React.ComponentProps<typeof EntryRow>['icon'];

/** 一個可開啟的入口；`route` 為空代表訪客需先連接學校帳號。 */
type Entry = {
  key: string;
  name: string;
  icon: IconName;
  keywords: string;
  route?: string;
  params?: Record<string, unknown>;
  hint?: string;
};

const SCHOOL_REQUIRED_HINT = '需要連接學校帳號';

export function CampusDirectoryScreen(props: Props) {
  const { school, selectionReady } = useSchool();
  // A school change starts a fresh search.
  return <CampusDirectoryContent key={JSON.stringify([school.id, selectionReady])} {...props} />;
}

function firstRoute(navigation: Navigation, routes: readonly string[]) {
  return routes.find((route) => canNavigateToMobileService(navigation, route));
}

function normalize(text: string) {
  return text.normalize('NFKC').toLocaleLowerCase();
}

/** The tiles, in Figma order. Signed-in stacks hide a tile only when no route is registered. */
function tileEntries(navigation: Navigation, guest: boolean): Entry[] {
  return campusHomeServices.flatMap((service): Entry[] => {
    const route = firstRoute(navigation, service.routes);
    if (!route && !guest) return [];
    return [
      {
        key: service.id,
        name: service.title,
        icon: service.icon,
        keywords: service.keywords,
        route,
        hint: route ? undefined : SCHOOL_REQUIRED_HINT,
      },
    ];
  });
}

/** 「查看所有服務」 and 探索: signed-in opens the full catalog, a guest opens the public exploration page. */
function moreEntries(navigation: Navigation, guest: boolean): Entry[] {
  const entries: Entry[] = [];
  const all = firstRoute(navigation, guest ? ['Explore'] : ['CampusHome', 'Explore']);
  if (all) {
    entries.push({ key: 'all', name: '查看所有服務', icon: 'grid-outline', keywords: '全部校園服務 公告 健康 設施 服務', route: all });
  }
  if (!guest && canNavigateToMobileService(navigation, 'Explore')) {
    entries.push({ key: 'explore', name: '探索', icon: 'compass-outline', keywords: '助理 學習 工作', route: 'Explore' });
  }
  return entries;
}

function searchEntries(navigation: Navigation, guest: boolean, terms: string[], schoolId: string): Entry[] {
  const results: Entry[] = [];
  const seen = new Set<string>();
  const add = (entry: Entry) => {
    const routeKey = entry.route ?? `school:${entry.name}`;
    if (seen.has(routeKey) || seen.has(entry.name)) return;
    seen.add(routeKey);
    seen.add(entry.name);
    results.push(entry);
  };
  const matches = (text: string) => terms.every((term) => normalize(text).includes(term));
  for (const entry of [...tileEntries(navigation, guest), ...moreEntries(navigation, guest)]) {
    if (matches(`${entry.name} ${entry.keywords}`)) add(entry);
  }
  for (const section of filterCampusDirectory(terms.join(' '), schoolId)) {
    for (const item of section.items) {
      if (!canNavigateToMobileService(navigation, item.screen)) continue;
      add({
        key: `${item.screen}:${item.label}`,
        name: item.label,
        icon: item.icon,
        keywords: '',
        route: item.screen,
        params: item.params,
        hint: [item.description, item.scopeNote].filter(Boolean).join('，') || undefined,
      });
    }
  }
  return results;
}

function CampusDirectoryContent({ navigation, guest = false }: Props) {
  const s = useThemeStyleSheet(createStyles);
  const bottomPadding = useTabBarContentBottomPadding() + theme.space.xl;
  const animateNext = useAnimateNextLayout();
  const { school } = useSchool();
  const [query, setQuery] = useState('');
  const terms = normalize(query).trim().split(/\s+/u).filter(Boolean);
  const searching = terms.length > 0;
  const tiles = tileEntries(navigation, guest);
  const more = moreEntries(navigation, guest);
  const results = searching ? searchEntries(navigation, guest, terms, school.id) : [];
  const mapRoute = searching ? firstRoute(navigation, guest ? ['Map'] : ['MapV2', 'Map']) : undefined;

  const open = (entry: Entry) => {
    Keyboard.dismiss();
    if (!entry.route) {
      safeNavigate(navigation, 'SchoolConnection', { feature: entry.name });
      return;
    }
    safeNavigate(navigation, entry.route, entry.params);
  };
  const searchMap = () => {
    if (!mapRoute) return;
    Keyboard.dismiss();
    safeNavigate(navigation, mapRoute, { query: query.trim(), schoolId: school.id });
  };
  const changeQuery = (next: string) => {
    animateNext();
    setQuery(next);
  };
  const allServices = more.find((entry) => entry.key === 'all');

  return (
    <AIScreen
      keyboardShouldPersistTaps="handled"
      contentContainerStyle={s.content}
      bottomPadding={bottomPadding}
      testID="campus-directory"
    >
      {/* With the content gap this leaves 20px above the title. */}
      <View />
      <PageTitle title="校園" />
      <SchoolBrowsingControl variant="scope" />
      <FieldInput
        label="搜尋"
        accessibilityLabel="搜尋地點、餐廳與服務"
        placeholder="搜尋地點、餐廳與服務"
        value={query}
        onChangeText={changeQuery}
        maxLength={120}
        returnKeyType="search"
        onSubmitEditing={() => (results.length === 1 ? open(results[0]) : searchMap())}
        autoCorrect={false}
        autoCapitalize="none"
        clearButtonMode="while-editing"
        testID="campus-search"
      />
      {searching && mapRoute ? (
        <EntryGroup>
          <EntryRow
            icon="location-outline"
            name={`在地圖搜尋「${query.trim()}」`}
            onPress={searchMap}
            testID="campus-map-search"
          />
        </EntryGroup>
      ) : null}
      {searching ? (
        results.length ? (
          <View style={s.section}>
            <Text accessibilityLiveRegion="polite" style={s.count}>找到 {results.length} 項</Text>
            <EntryGroup testID="campus-search-results">
              {results.map((entry) => (
                <EntryRow
                  key={entry.key}
                  icon={entry.icon}
                  name={entry.name}
                  accessibilityLabel={`開啟${entry.name}`}
                  accessibilityHint={entry.hint}
                  onPress={() => open(entry)}
                />
              ))}
            </EntryGroup>
          </View>
        ) : (
          <StatePanel
            kind="empty"
            title="找不到相關服務"
            message="試試「圖書館」、「公車」或「公告」。"
            primaryAction={{ label: '清除搜尋', onPress: () => changeQuery('') }}
            secondaryAction={allServices ? { label: '查看所有服務', onPress: () => open(allServices) } : undefined}
            testID="campus-search-empty"
          />
        )
      ) : (
        <View style={s.section}>
          <ServiceTileGrid testID="campus-service-grid">
            {tiles.map((entry) => (
              <ServiceTile
                key={entry.key}
                name={entry.name}
                icon={entry.icon as React.ComponentProps<typeof ServiceTile>['icon']}
                accessibilityHint={entry.hint}
                onPress={() => open(entry)}
                testID={`campus-tile-${entry.key}`}
              />
            ))}
          </ServiceTileGrid>
          {more.length ? (
            <EntryGroup testID="campus-directory-more">
              {more.map((entry) => (
                <EntryRow
                  key={entry.key}
                  icon={entry.icon}
                  name={entry.name}
                  onPress={() => open(entry)}
                  testID={`campus-directory-${entry.key}`}
                />
              ))}
            </EntryGroup>
          ) : null}
        </View>
      )}
    </AIScreen>
  );
}

const createStyles = () =>
  StyleSheet.create({
    content: { paddingHorizontal: theme.layout.screenHorizontalPadding, gap: 20 },
    section: { gap: 12 },
    count: { ...kitType.small, color: theme.colors.textSecondary },
  });
