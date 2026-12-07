import React, { useState } from 'react';
import { Keyboard, Linking, ScrollView, StyleSheet, Text, TextInput, View, useWindowDimensions } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import {
  ASSISTANT_EXPERIENCE_CATEGORIES, filterAssistantExperiences,
  type AssistantExperience, type AssistantExperienceCategory,
} from '@campus/shared/src/assistantExperiences';
import { ASSISTANT_ROLE_WORKFLOWS, type AssistantWorkContext } from '@campus/shared/src/assistantRoleWorkflows';
import { getAssistantService } from '@campus/shared/src/assistantServices';
import { useAuth } from '../state/auth';
import { useOptionalNuniSession } from '../state/nuniSession';
import { useSchool } from '../state/school';
import { SchoolBrowsingControl } from '../components/SchoolBrowsingControl';
import { HeaderAvatarButton } from '../components/HeaderAvatarButton';
import { DisclosureChevron } from '../components/DisclosureChevron';
import { AIScreen } from '../ui/aiFirst';
import { theme } from '../ui/theme';
import { pageTitleFont } from '../ui/styles';
import { useThemeStyleSheet } from '../ui/useThemeStyleSheet';
import { useTabBarContentBottomPadding } from '../ui/navigationTheme';
import { useHaptics } from '../ui/haptics';
import { ActionPressable } from '../ui/interactive/ActionPressable';
import { FadeIn, useAnimateNextLayout, useStagger } from '../ui/motion';
import { resolveDashboardRole } from '../services/dashboardRole';
import { mobileWorkspaceExperience, workspaceContextForRole, workspaceDraftParams } from '../services/workspaceEntry';
import { canNavigateToMobileService, mobileAssistantServiceDestination, type MobileAssistantAudience } from '../services/assistantServiceNavigation';
import { isRouteRegistered, safeNavigate } from '../utils/safeNavigate';
import { exploreCampusServices, guestCampusServices } from './guestCampusServices';
import type { ServiceScreenProps } from './UnavailableFeatureScreen';

type ExploreProps = ServiceScreenProps & { nativeHeaderShown?: boolean };

const ALL_CONTEXTS = { id: 'all' as const, label: '全部情境' };
const ALL_CATEGORIES = { id: 'all' as const, label: '全部用法' };
const CONTEXTS = [ALL_CONTEXTS, ...ASSISTANT_ROLE_WORKFLOWS];
const CATEGORIES = [ALL_CATEGORIES, ...ASSISTANT_EXPERIENCE_CATEGORIES];

export function ExploreScreen(props: ExploreProps) {
  const auth = useAuth();
  const platform = useOptionalNuniSession();
  const { school, selectionReady } = useSchool();
  const readyPlatform = !platform?.loading && !platform?.error && !platform?.pendingLogout ? platform?.session : null;
  const campusReady = !!auth.user && !auth.loading && !auth.profileLoading && auth.profile?.uid === auth.user.uid;
  const audience: MobileAssistantAudience = readyPlatform ? 'platform' : campusReady ? 'campus' : 'guest';
  const routeContext = ASSISTANT_ROLE_WORKFLOWS.find((workflow) => workflow.id === props.route?.params?.workContext)?.id;
  const context = routeContext ?? (campusReady ? workspaceContextForRole(resolveDashboardRole(auth.profile)) : 'student');
  const scope = JSON.stringify([auth.user?.uid, readyPlatform?.platformAccountId, readyPlatform?.context, platform?.pendingLogout, platform?.error, school.id, selectionReady]);
  return <ExploreContent key={JSON.stringify([scope, context])} {...props} audience={audience} initialContext={context} />;
}

type Styles = ReturnType<typeof createStyles>;

/**
 * A filter pill. With `expanded` it is the context picker's trigger: it names the current
 * context and opens the list, so it never looks like a second selected category.
 */
function Pill({
  label,
  accessibilityLabel,
  selected = false,
  expanded,
  onPress,
  styles: s,
}: {
  label: string;
  accessibilityLabel?: string;
  selected?: boolean;
  expanded?: boolean;
  onPress: () => void;
  styles: Styles;
}) {
  const disclosure = expanded !== undefined;
  return (
    <ActionPressable
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel ?? label}
      accessibilityState={disclosure ? { expanded } : { selected }}
      onPress={onPress}
      hitSlop={{ top: 4, bottom: 4 }}
      style={({ pressed }) => [
        s.pill,
        selected && s.pillSelected,
        disclosure && expanded && s.pillOpen,
        pressed && !selected && s.pillPressed,
      ]}
    >
      <Text
        numberOfLines={1}
        style={[s.pillLabel, disclosure && s.pillLabelDisclosure, selected && s.pillLabelSelected]}
      >
        {label}
      </Text>
      {disclosure ? (
        <DisclosureChevron expanded={expanded} color={theme.colors.textSecondary} />
      ) : null}
    </ActionPressable>
  );
}

function ExploreContent({ navigation, audience, initialContext, nativeHeaderShown }: ExploreProps & {
  audience: MobileAssistantAudience;
  initialContext: AssistantWorkContext;
}) {
  const s = useThemeStyleSheet(createStyles);
  const bottomPadding = useTabBarContentBottomPadding() + theme.space.xl;
  const haptics = useHaptics();
  const animateNext = useAnimateNextLayout();
  // The first paint of the tab settles in once; filtering and returning never replay it.
  const stagger = useStagger();
  const { school } = useSchool();
  const [workContext, setWorkContext] = useState<AssistantWorkContext | 'all'>(initialContext);
  const [contextOpen, setContextOpen] = useState(false);
  const [category, setCategory] = useState<AssistantExperienceCategory | 'all'>('all');
  const [query, setQuery] = useState('');
  const [showAllServices, setShowAllServices] = useState(false);
  const { width, fontScale } = useWindowDimensions();
  const [openError, setOpenError] = useState('');
  const terms = query.normalize('NFKC').trim().toLocaleLowerCase().split(/\s+/u).filter(Boolean);
  const hasDirectory = isRouteRegistered(navigation, 'CampusHome');
  const services = (showAllServices || terms.length ? exploreCampusServices : guestCampusServices)
    .filter((service) => canNavigateToMobileService(navigation, service.route))
    .filter((service) => terms.every((term) => (service.title + ' ' + service.keywords).includes(term)));
  const results = filterAssistantExperiences({ workContext, category })
    .map((experience) => mobileWorkspaceExperience(experience, audience === 'platform'))
    .filter((experience) => {
      const text = `${experience.title} ${experience.description} ${experience.prompt} ${experience.keywords}`.normalize('NFKC').toLocaleLowerCase();
      return terms.every((term) => text.includes(term));
    });
  const groups = ASSISTANT_EXPERIENCE_CATEGORIES.map((group) => ({ ...group, items: results.filter((experience) => experience.category === group.id) })).filter((group) => group.items.length);
  const assistantRoute = audience === 'platform' ? 'NuniTimetableAssistant' : 'AIChat';
  const contextLabel = CONTEXTS.find((item) => item.id === workContext)?.label ?? ALL_CONTEXTS.label;
  const start = (experience: AssistantExperience) => {
    const context = experience.workContext === 'all' ? workContext === 'all' ? 'student' : workContext : experience.workContext;
    safeNavigate(navigation, assistantRoute, workspaceDraftParams(experience.prompt, context));
  };
  const openService = async (experience: AssistantExperience) => {
    setOpenError('');
    const destination = mobileAssistantServiceDestination(experience.serviceId, audience, navigation, undefined, school.id);
    if (!destination) { setOpenError('現在無法開啟這項服務，請稍後再試。'); return; }
    if (destination.kind === 'native') {
      safeNavigate(navigation, destination.route, destination.params);
      return;
    }
    try { await Linking.openURL(destination.url); }
    catch { setOpenError('無法開啟網頁，請確認連線後再試。'); }
  };
  const chooseCategory = (next: AssistantExperienceCategory | 'all') => {
    if (next === category) return;
    haptics.selection();
    animateNext();
    setCategory(next);
  };
  const chooseContext = (next: AssistantWorkContext | 'all') => {
    animateNext();
    setContextOpen(false);
    setOpenError('');
    if (next === workContext) return;
    haptics.selection();
    setWorkContext(next);
  };
  const toggleContexts = () => {
    animateNext();
    setContextOpen((open) => !open);
  };
  const toggleAllServices = () => {
    animateNext();
    setShowAllServices((shown) => !shown);
  };
  const resetFilters = () => {
    animateNext();
    setQuery('');
    setCategory('all');
    setWorkContext('all');
    setContextOpen(false);
  };
  return (
    <AIScreen
      contentContainerStyle={[s.content, nativeHeaderShown && s.belowNativeHeader]}
      bottomPadding={bottomPadding}
      testID="explore-screen"
    >
      <View style={[s.masthead, nativeHeaderShown && s.compactMasthead]}>
        <View style={s.titleRow}>
          <View style={s.titleBlock}>
            {nativeHeaderShown
              ? <SchoolBrowsingControl compact />
              : <Text accessibilityRole="header" style={s.title}>探索</Text>}
          </View>
          <HeaderAvatarButton />
        </View>
        {!nativeHeaderShown && <SchoolBrowsingControl compact />}
      </View>
      {/* One search for both services and nuni examples; the full directory receives it too. */}
      <View style={s.search}>
        <Ionicons name="search-outline" size={18} color={theme.colors.muted} accessible={false} />
        <TextInput accessibilityLabel="搜尋校園服務與 nuni 用法" placeholder="搜尋地圖、失物招領、課務…"
          placeholderTextColor={theme.colors.muted} value={query} onChangeText={setQuery}
          maxLength={120} returnKeyType="search" onSubmitEditing={Keyboard.dismiss} style={s.searchInput} />
        {query ? (
          <ActionPressable accessibilityRole="button" accessibilityLabel="清除搜尋"
            onPress={() => setQuery('')} style={({ pressed }) => [s.clear, pressed && s.clearPressed]}>
            <Ionicons name="close-circle" size={18} color={theme.colors.muted} accessible={false} />
          </ActionPressable>
        ) : null}
      </View>
      {(services.length > 0 || hasDirectory) && (
        <FadeIn {...stagger(0)} style={s.section}>
          <Text accessibilityRole="header" style={s.sectionTitle}>校園服務</Text>
          {services.length > 0 && (
            <View style={s.serviceGrid}>
              {services.map((service) => (
                <ActionPressable key={service.route} accessibilityRole="button" accessibilityLabel={`開啟${service.title}`}
                  onPress={() => { Keyboard.dismiss(); safeNavigate(navigation, service.route); }}
                  style={({ pressed }) => [s.shortcut, (width < 350 || fontScale >= 1.3) && s.wideShortcut, pressed && s.shortcutPressed]}>
                  <Ionicons name={service.icon} size={20} color={theme.colors.accent} accessible={false} />
                  <Text style={s.shortcutText}>{service.title}</Text>
                </ActionPressable>
              ))}
            </View>
          )}
          {hasDirectory ? (
            <ActionPressable accessibilityRole="button" pressScale={1} onPress={() => {
              Keyboard.dismiss();
              safeNavigate(navigation, 'CampusHome', terms.length ? { query: query.trim(), schoolId: school.id } : undefined);
            }} style={({ pressed }) => [s.link, pressed && s.linkPressed]}>
              <Text style={s.linkText}>{terms.length ? `在完整服務目錄搜尋「${query.trim()}」` : '查看全部校園服務'}</Text>
              <Ionicons name="arrow-forward" size={16} color={theme.colors.accent} accessible={false} />
            </ActionPressable>
          ) : terms.length === 0 && (
            <ActionPressable accessibilityRole="button" pressScale={1} accessibilityState={{ expanded: showAllServices }}
              onPress={toggleAllServices} style={({ pressed }) => [s.link, pressed && s.linkPressed]}>
              <Text style={s.linkText}>{showAllServices ? '收合服務' : '查看全部校園服務'}</Text>
              <DisclosureChevron expanded={showAllServices} color={theme.colors.accent} size={16} />
            </ActionPressable>
          )}
        </FadeIn>
      )}
      <FadeIn {...stagger(1)} style={s.section}>
        <Text accessibilityRole="header" style={s.sectionTitle}>可以請 nuni 做的事</Text>
        {/* One row of filters: who you are asking as (a disclosure), then what you want to do. */}
        <ScrollView horizontal showsHorizontalScrollIndicator={false} style={s.pillScroller}
          contentContainerStyle={s.pillRow} accessibilityLabel="篩選 nuni 用法">
          <Pill label={contextLabel} accessibilityLabel={`選擇用法情境：${contextLabel}`}
            expanded={contextOpen} onPress={toggleContexts} styles={s} />
          <View style={s.pillDivider} />
          {CATEGORIES.map((item) => (
            <Pill key={item.id} label={item.label} selected={category === item.id}
              onPress={() => chooseCategory(item.id)} styles={s} />
          ))}
        </ScrollView>
        {contextOpen ? (
          <View style={s.picker}>
            {CONTEXTS.map((context) => (
              <Pill key={context.id} label={context.label} accessibilityLabel={`用法情境：${context.label}`}
                selected={workContext === context.id} onPress={() => chooseContext(context.id)} styles={s} />
            ))}
          </View>
        ) : null}
        {openError ? <Text accessibilityRole="alert" style={s.error}>{openError}</Text> : null}
        {!results.length && services.length > 0 ? (
          <Text style={s.description}>目前的篩選沒有相符的助理用法。</Text>
        ) : !results.length ? (
          <View style={s.empty}>
            <Text style={s.emptyTitle}>還沒有符合的用法</Text>
            <Text style={s.description}>換個關鍵字，或看看其他情境。</Text>
            <ActionPressable accessibilityRole="button" pressScale={1} onPress={resetFilters}
              style={({ pressed }) => [s.link, pressed && s.linkPressed]}>
              <Text style={s.linkText}>顯示全部用法</Text>
            </ActionPressable>
          </View>
        ) : groups.map((group) => (
          <View key={group.id} style={s.group}>
            <Text accessibilityRole="header" style={s.groupTitle}>{group.label}</Text>
            {group.items.map((experience, index) => {
              const service = getAssistantService(experience.serviceId);
              const destination = mobileAssistantServiceDestination(experience.serviceId, audience, navigation, undefined, school.id);
              const web = destination?.kind === 'web';
              return (
                <View key={experience.id} style={[s.experience, index > 0 && s.experienceBorder]}>
                  <ActionPressable accessibilityRole="button" accessibilityLabel={`試著問 nuni：${experience.title}`}
                    accessibilityHint={experience.description} pressScale={1}
                    onPress={() => start(experience)} style={({ pressed }) => [s.startAction, pressed && s.rowPressed]}>
                    <Text style={s.experienceTitle}>{experience.title}</Text>
                    <Ionicons accessible={false} name="arrow-forward" size={16} color={theme.colors.accent} />
                  </ActionPressable>
                  {service && destination ? (
                    <ActionPressable accessibilityRole={web ? 'link' : 'button'}
                      accessibilityLabel={`開啟${service.label}${web ? '網頁' : ''}，${experience.title}`}
                      accessibilityHint={web ? '在瀏覽器開啟' : undefined} pressScale={1} hitSlop={{ bottom: 4 }}
                      onPress={() => void openService(experience)} style={({ pressed }) => [s.serviceAction, pressed && s.linkPressed]}>
                      <Text style={s.serviceMeta}>相關服務</Text>
                      <Text style={s.serviceLink}>{service.label}</Text>
                      {web ? <Text accessible={false} style={s.serviceLink}>↗</Text> : null}
                    </ActionPressable>
                  ) : null}
                </View>
              );
            })}
          </View>
        ))}
      </FadeIn>
    </AIScreen>
  );
}

const createStyles = () => {
  const pad = theme.layout.screenHorizontalPadding;
  const hairline = StyleSheet.hairlineWidth;
  return StyleSheet.create({
    content: { paddingHorizontal: pad, gap: 24 },
    belowNativeHeader: { paddingTop: 0 },
    masthead: { paddingTop: 18, gap: 12 },
    compactMasthead: { paddingTop: 12 },
    titleRow: { flexDirection: 'row', alignItems: 'center', gap: 12 },
    titleBlock: { flex: 1, minWidth: 0 },
    title: { fontFamily: pageTitleFont, color: theme.colors.text, fontSize: 32, lineHeight: 40, fontWeight: '700', letterSpacing: 0 },
    search: {
      flexDirection: 'row', alignItems: 'center', minHeight: 48, gap: 8, paddingLeft: 14, paddingRight: 4,
      marginTop: -8, borderRadius: theme.radius.md, backgroundColor: theme.colors.surfaceInteractive,
    },
    searchInput: { flex: 1, minWidth: 0, minHeight: 46, paddingVertical: 10, color: theme.colors.text, fontSize: 16 },
    clear: { minWidth: 44, minHeight: 44, justifyContent: 'center', alignItems: 'center', borderRadius: theme.radius.sm },
    clearPressed: { backgroundColor: theme.colors.surfaceInteractiveStrong },
    section: { gap: 10 },
    sectionTitle: { color: theme.colors.text, fontSize: 19, lineHeight: 26, fontWeight: '700' },
    serviceGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
    shortcut: {
      minHeight: 64, minWidth: '30%', flexGrow: 1, flexBasis: '30%', paddingHorizontal: 8, paddingVertical: 10,
      alignItems: 'center', justifyContent: 'center', gap: 6, borderRadius: theme.radius.md,
      backgroundColor: theme.colors.surfaceInteractive,
    },
    shortcutPressed: { backgroundColor: theme.colors.surfaceInteractiveStrong },
    wideShortcut: { flexBasis: '46%' },
    shortcutText: { color: theme.colors.text, fontSize: 14, lineHeight: 20, fontWeight: '600', textAlign: 'center' },
    link: {
      maxWidth: '100%', minHeight: 44, flexDirection: 'row', gap: 6, alignItems: 'center', alignSelf: 'flex-start',
      marginHorizontal: -8, paddingHorizontal: 8, borderRadius: theme.radius.sm,
    },
    linkPressed: { opacity: 0.6 },
    linkText: { flexShrink: 1, color: theme.colors.accent, fontSize: 15, lineHeight: 22, fontWeight: '600' },
    pillScroller: { flexGrow: 0, marginHorizontal: -pad },
    pillRow: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: pad, paddingVertical: 4 },
    pill: {
      minHeight: 36, maxWidth: 220, flexDirection: 'row', alignItems: 'center', gap: 4, paddingHorizontal: 14,
      borderRadius: theme.radius.full, borderWidth: hairline, borderColor: theme.colors.border,
      backgroundColor: theme.colors.surface,
    },
    pillSelected: { borderColor: theme.colors.accent, backgroundColor: theme.colors.accentSoft },
    pillPressed: { backgroundColor: theme.colors.surfaceInteractive },
    pillOpen: { backgroundColor: theme.colors.surfaceInteractive },
    pillLabel: { flexShrink: 1, color: theme.colors.textSecondary, fontSize: 14, lineHeight: 20, fontWeight: '500' },
    pillLabelDisclosure: { color: theme.colors.text, fontWeight: '600' },
    pillLabelSelected: { color: theme.colors.accent, fontWeight: '700' },
    pillDivider: { width: hairline, height: 20, backgroundColor: theme.colors.border },
    picker: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
    group: { marginTop: 8 },
    groupTitle: { color: theme.colors.textSecondary, fontSize: 13, lineHeight: 20, fontWeight: '700', marginBottom: 2 },
    description: { color: theme.colors.textSecondary, fontSize: 14, lineHeight: 22 },
    experience: { paddingVertical: 4 },
    experienceBorder: { borderTopWidth: hairline, borderTopColor: theme.colors.border },
    startAction: {
      minHeight: 44, paddingVertical: 8, flexDirection: 'row', alignItems: 'center', gap: 8,
      marginHorizontal: -8, paddingHorizontal: 8, borderRadius: theme.radius.sm,
    },
    rowPressed: { backgroundColor: theme.colors.surfaceInteractive },
    experienceTitle: { flex: 1, minWidth: 0, color: theme.colors.text, fontSize: 16, lineHeight: 24, fontWeight: '600' },
    serviceAction: {
      minHeight: 40, flexDirection: 'row', alignItems: 'center', alignSelf: 'flex-start', gap: 6,
      marginBottom: 4, marginHorizontal: -8, paddingHorizontal: 8, borderRadius: theme.radius.sm,
    },
    serviceMeta: { color: theme.colors.muted, fontSize: 13, lineHeight: 20 },
    serviceLink: { flexShrink: 1, color: theme.colors.accent, fontSize: 13, lineHeight: 20, fontWeight: '600' },
    error: { color: theme.colors.danger, fontSize: 14, lineHeight: 22 },
    empty: { paddingVertical: 24, gap: 8 },
    emptyTitle: { color: theme.colors.text, fontSize: 17, lineHeight: 24, fontWeight: '600' },
  });
};
