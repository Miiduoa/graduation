/**
 * 校園分頁首頁（Figma M26）。
 * 標題「校園」、目前學校、搜尋欄與 10 個服務方塊。搜尋時改列完整服務目錄的相符項目
 * （與「搜尋校園服務」同一份目錄），只有搜尋中才顯示筆數。
 * 「可以請 nuni 做的事」已移到助理（頂部列「問 nuni」）；從工作區的「探索更多用法」
 * 帶 workContext 進來時，仍在上方列出該情境的用法（只有名稱），點選後帶入助理草稿。
 */
import React, { useState } from 'react';
import { Keyboard, StyleSheet, Text, View } from 'react-native';
import { filterAssistantExperiences } from '@campus/shared/src/assistantExperiences';
import { ASSISTANT_ROLE_WORKFLOWS, type AssistantWorkContext } from '@campus/shared/src/assistantRoleWorkflows';
import { useOptionalNuniSession } from '../state/nuniSession';
import { useSchool } from '../state/school';
import { mobileWorkspaceExperience, workspaceDraftParams } from '../services/workspaceEntry';
import { SchoolBrowsingControl } from '../components/SchoolBrowsingControl';
import { ServiceTile, ServiceTileGrid } from '../components/campus/ServiceTile';
import { AIScreen } from '../ui/aiFirst';
import { theme } from '../ui/theme';
import { useThemeStyleSheet } from '../ui/useThemeStyleSheet';
import { useTabBarContentBottomPadding } from '../ui/navigationTheme';
import { useAnimateNextLayout } from '../ui/motion';
import { EntryGroup, EntryRow, FieldInput, PageTitle, StatePanel, kitType } from '../ui/kit';
import { canNavigateToMobileService } from '../services/assistantServiceNavigation';
import { isRouteRegistered, safeNavigate } from '../utils/safeNavigate';
import { campusHomeServices } from './guestCampusServices';
import { filterCampusDirectory } from './CampusHubScreen';
import type { ServiceScreenProps } from './UnavailableFeatureScreen';

type ExploreProps = ServiceScreenProps & { nativeHeaderShown?: boolean };
type Navigation = ExploreProps['navigation'];
type IconName = React.ComponentProps<typeof EntryRow>['icon'];

type SearchResult = { key: string; name: string; icon: IconName; route: string; params?: Record<string, unknown>; hint?: string };

export function ExploreScreen(props: ExploreProps) {
  const { school, selectionReady } = useSchool();
  const platform = useOptionalNuniSession();
  const readyPlatform =
    !platform?.loading && !platform?.error && !platform?.pendingLogout ? platform?.session : null;
  const workContext = ASSISTANT_ROLE_WORKFLOWS.find(
    (workflow) => workflow.id === props.route?.params?.workContext,
  )?.id;
  // A school change starts a fresh search.
  return (
    <ExploreContent
      key={JSON.stringify([school.id, selectionReady, readyPlatform?.platformAccountId, readyPlatform?.context])}
      {...props}
      workContext={workContext}
      platform={!!readyPlatform}
    />
  );
}

function firstRoute(navigation: Navigation, routes: readonly string[]) {
  return routes.find((route) => canNavigateToMobileService(navigation, route));
}

function searchServices(navigation: Navigation, terms: string[], schoolId: string): SearchResult[] {
  const results: SearchResult[] = [];
  const seen = new Set<string>();
  const add = (result: SearchResult) => {
    if (seen.has(result.route) || seen.has(result.name)) return;
    seen.add(result.route);
    seen.add(result.name);
    results.push(result);
  };
  for (const service of campusHomeServices) {
    const route = firstRoute(navigation, service.routes);
    const text = `${service.title} ${service.keywords}`.normalize('NFKC').toLocaleLowerCase();
    if (route && terms.every((term) => text.includes(term))) {
      add({ key: service.id, name: service.title, icon: service.icon, route });
    }
  }
  for (const section of filterCampusDirectory(terms.join(' '), schoolId)) {
    for (const item of section.items) {
      if (!canNavigateToMobileService(navigation, item.screen)) continue;
      add({
        key: `${item.screen}:${item.label}`,
        name: item.label,
        icon: item.icon,
        route: item.screen,
        params: item.params,
        hint: [item.description, item.scopeNote].filter(Boolean).join('，') || undefined,
      });
    }
  }
  return results;
}

/** Name-only examples for the workspace that opened Explore; each only prefills a draft. */
function WorkContextExamples({
  navigation,
  workContext,
  platform,
}: {
  navigation: Navigation;
  workContext: AssistantWorkContext;
  platform: boolean;
}) {
  // The public shell keeps its own 問 nuni page. Signed in, the examples open the
  // same conversation as the top bar's 問 nuni (the assistant tab), not a second
  // assistant page under 我的.
  const assistantRoute =
    platform && isRouteRegistered(navigation, 'NuniTimetableAssistant') ? 'NuniTimetableAssistant' : 'AIChat';
  const examples = filterAssistantExperiences({ workContext }).map((experience) =>
    mobileWorkspaceExperience(experience, platform),
  );
  if (!examples.length) return null;
  return (
    <EntryGroup testID="explore-work-examples">
      {examples.map((experience) => (
        <EntryRow
          key={experience.id}
          icon="chatbubble-ellipses-outline"
          name={experience.title}
          accessibilityLabel={`試著問 nuni：${experience.title}`}
          accessibilityHint={experience.description}
          onPress={() => {
            Keyboard.dismiss();
            const context = experience.workContext === 'all' ? workContext : experience.workContext;
            safeNavigate(navigation, assistantRoute, workspaceDraftParams(experience.prompt, context));
          }}
        />
      ))}
    </EntryGroup>
  );
}

function ExploreContent({
  navigation,
  nativeHeaderShown,
  workContext,
  platform,
}: ExploreProps & { workContext?: AssistantWorkContext; platform: boolean }) {
  const s = useThemeStyleSheet(createStyles);
  const bottomPadding = useTabBarContentBottomPadding() + theme.space.xl;
  const animateNext = useAnimateNextLayout();
  const { school } = useSchool();
  const [query, setQuery] = useState('');
  const terms = query.normalize('NFKC').trim().toLocaleLowerCase().split(/\s+/u).filter(Boolean);
  const searching = terms.length > 0;
  const hasDirectory = isRouteRegistered(navigation, 'CampusHome');
  const tiles = campusHomeServices
    .map((service) => ({ service, route: firstRoute(navigation, service.routes) }))
    .filter((tile): tile is { service: (typeof campusHomeServices)[number]; route: string } => !!tile.route);
  const results = searching ? searchServices(navigation, terms, school.id) : [];
  const mapRoute = searching ? firstRoute(navigation, ['MapV2', 'Map']) : undefined;
  const searchMap = () => {
    if (mapRoute) open(mapRoute, { query: query.trim(), schoolId: school.id });
  };
  const open = (route: string, params?: Record<string, unknown>) => {
    Keyboard.dismiss();
    safeNavigate(navigation, route, params);
  };
  const changeQuery = (next: string) => {
    animateNext();
    setQuery(next);
  };
  const showAll = () => {
    if (hasDirectory) {
      open('CampusHome');
      return;
    }
    changeQuery('');
  };

  return (
    <AIScreen
      keyboardShouldPersistTaps="handled"
      contentContainerStyle={[s.content, nativeHeaderShown && s.belowNativeHeader]}
      bottomPadding={bottomPadding}
      testID="explore-screen"
    >
      {/* With the content gap this leaves 20px above the title. */}
      <View />
      {nativeHeaderShown ? null : <PageTitle title="校園" />}
      <SchoolBrowsingControl variant="scope" />
      <FieldInput
        label="搜尋"
        placeholder="搜尋地點、餐廳與服務"
        value={query}
        onChangeText={changeQuery}
        maxLength={120}
        returnKeyType="search"
        onSubmitEditing={() => (results.length === 1 ? open(results[0].route, results[0].params) : searchMap())}
        autoCorrect={false}
        autoCapitalize="none"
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
              {results.map((result) => (
                <EntryRow
                  key={result.key}
                  icon={result.icon}
                  name={result.name}
                  accessibilityLabel={`開啟${result.name}`}
                  accessibilityHint={result.hint}
                  onPress={() => open(result.route, result.params)}
                />
              ))}
            </EntryGroup>
          </View>
        ) : (
          <StatePanel
            kind="empty"
            title="找不到相關服務"
            message="試試「圖書館」、「公車」或「公告」。"
            secondaryAction={{ label: '查看所有服務', onPress: showAll }}
            testID="campus-search-empty"
          />
        )
      ) : (
        <View style={s.section}>
          {workContext ? (
            <WorkContextExamples navigation={navigation} workContext={workContext} platform={platform} />
          ) : null}
          <ServiceTileGrid testID="campus-service-grid">
            {tiles.map(({ service, route }) => (
              <ServiceTile
                key={service.id}
                name={service.title}
                icon={service.icon}
                onPress={() => open(route)}
                testID={`campus-tile-${service.id}`}
              />
            ))}
          </ServiceTileGrid>
          {hasDirectory ? (
            <EntryRow icon="grid-outline" name="查看所有服務" onPress={() => open('CampusHome')} />
          ) : null}
        </View>
      )}
    </AIScreen>
  );
}

const createStyles = () =>
  StyleSheet.create({
    content: { paddingHorizontal: theme.layout.screenHorizontalPadding, gap: 20 },
    belowNativeHeader: { paddingTop: 0 },
    section: { gap: 12 },
    count: { ...kitType.small, color: theme.colors.textSecondary },
  });
