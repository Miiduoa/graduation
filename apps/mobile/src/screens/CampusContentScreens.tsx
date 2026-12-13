import { EventRegistrationPanel } from '../components/EventRegistrationPanel';
import { useEventRegistrations } from '../hooks/useEventRegistrations';
import { eventRegistrationLabel } from '../services/eventRegistration';
import React, { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import * as Clipboard from 'expo-clipboard';
import {
  AppState,
  Keyboard,
  Linking,
  Pressable,
  Share,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { AIDetailScreen, AICard, AISection, AIRow, AIButton, aiTokens } from '../ui/aiFirst';
import { useAuth } from '../state/auth';
import { useRevokedCampusEventDraftOwner } from '../state/personalImportAuthority';
import { usePersonalImportScope } from '../state/personalImportScope';
import { getCurrentTheme, getThemeVersion, subscribeToTheme } from '../ui/theme';
import { ActionButton, ButtonPair, StatePanel, SummaryCard, kitType } from '../ui/kit';
import { useAppTopBarPresent } from '../components/AppTopBar';
import { useSchool } from '../state/school';
import { useCampusEvents } from '../hooks/useCampusEvents';
import { useCampusEventShortlist } from '../state/campusEventShortlist';
import {
  EventSaveButton, EventShortlistError, EventShortlistTabs, SavedEventList,
} from '../components/CampusEventShortlist';
import type { SavedCampusEvent } from '@campus/shared/src/campusEventShortlist';
import {
  type CampusAnnouncementFeed,
  loadCampusAnnouncementFeed,
  loadCampusAnnouncement,
  loadCampusEvent,
} from '../services/publicCampusContent';
import {
  ANNOUNCEMENT_ALL_VIEW_LABEL,
  ANNOUNCEMENT_EMPTY_CONNECTED_TEXT,
  ANNOUNCEMENT_EMPTY_SCHOOL_TEXT,
  ANNOUNCEMENT_OFFICIAL_SITE_BUTTON,
  ANNOUNCEMENT_READ_FAILURE_TEXT,
  ANNOUNCEMENT_RETRY_TEXT,
  ANNOUNCEMENT_STUDENT_WALL_LABEL,
  announcementEmptyHeading,
  announcementEmptyKind,
  announcementViewPhase,
  formatStaleAnnouncementNotice,
  isAnnouncementSchoolVisibleToPublic,
  listAnnouncementCatalogLinks,
  staleAnnouncementUpdatedAt,
  SUMMARY_NOTICE,
  verifiedOfficialAnnouncementUrl,
} from '@campus/shared/src/campusAnnouncements';
import { parseCampusAnnouncementSource } from '../services/campusAnnouncementSource';
import { toPublicSchoolId } from '@campus/shared/src/schoolIds';
import { getRawAppEnv } from '../services/release';
import { safeNavigate } from '../utils/safeNavigate';
import { exportAndShareICalFile } from '../services/ical';
import { campusEventCalendarDraft } from '../services/campusEventCalendarDraft';
import { campusEventDetailPath } from '@campus/shared/src/campusEventLinks';
import type { AnnouncementCategory } from '../data/types';
import { matchesCampusContent } from '../utils/campusContentList';
import {
  AGENT_PUBLIC_OWNER,
  announcementRowsFromFeed,
  publishAgentAnnouncementReading,
} from '../services/agentPerception/readings';
import {
  campusEventPhase,
  campusEventPhaseLabel,
  compareCampusEventTime,
  type CampusEventTime,
} from '@campus/shared/src/campusEventTime';

type Props = {
  publicBrowse?: boolean;
  navigation?: {
    goBack?: () => void;
    setParams?: (params: { saved?: string }) => void;
    navigate?: (screen: string, params?: Record<string, unknown>) => void;
  };
  route?: { key?: string; params?: { id?: string; announcementId?: string; eventId?: string; source?: string; sourceKind?: string; schoolId?: string; saved?: string } };
};

function useContent<T>(
  loader: (schoolId: string, id: string) => Promise<T>,
  id = '',
  source = '',
  keepOnError = false,
) {
  useSyncExternalStore(subscribeToTheme, getThemeVersion, getThemeVersion);
  const { user } = useAuth();
  const { school } = useSchool();
  const scope = JSON.stringify([user?.uid, school.id, id, source]);
  const activeScope = useRef(scope);
  activeScope.current = scope;
  const generation = useRef(0);
  const mounted = useRef(true);
  const [state, setState] = useState<{
    scope: string;
    value: T | null;
    error: string;
    loading: boolean;
  }>({ scope, value: null, error: '', loading: true });
  const current = () => mounted.current && activeScope.current === scope;
  const reload = useCallback(async () => {
    const request = ++generation.current;
    setState((prev) => ({
      scope,
      value: keepOnError && prev.scope === scope ? prev.value : null,
      error: '',
      loading: !(keepOnError && prev.scope === scope && prev.value),
    }));
    try {
      const value = await loader(school.id, id);
      if (mounted.current && activeScope.current === scope && generation.current === request)
        setState({ scope, value, error: '', loading: false });
    } catch {
      if (mounted.current && activeScope.current === scope && generation.current === request)
        setState((prev) => ({
          scope,
          value: keepOnError && prev.scope === scope ? prev.value : null,
          error: keepOnError
            ? prev.scope === scope && prev.value
              ? 'stale'
              : 'failed'
            : '目前無法讀取，請確認網路連線後重試。',
          loading: false,
        }));
    }
  }, [loader, school.id, id, scope, keepOnError]);
  useEffect(() => {
    mounted.current = true;
    void reload();
    return () => {
      mounted.current = false;
      generation.current += 1;
    };
  }, [reload]);
  return {
    ...(state.scope === scope ? state : { value: null, error: '', loading: true }),
    reload,
    current,
    scope,
  };
}

function hasAnnouncementRows(feed: CampusAnnouncementFeed | null) {
  return Boolean(feed?.announcements.length || feed?.officialAnnouncements?.length);
}

/**
 * Hand the feed this screen just read to "nuni 注意到", so a watch on announcements sees it without
 * reading the network again. Same rules as the engine's own read (loadAgentAnnouncementReading):
 * a feed whose every source is down is not "no announcements", and is not handed over.
 */
function publishAnnouncementReading(schoolId: string, feed: CampusAnnouncementFeed | null) {
  if (!schoolId || schoolId === 'personal' || !feed || !Array.isArray(feed.announcements)) return;
  if (feed.allUnavailable && !feed.announcements.length) return;
  const sources = feed.sources ?? [];
  if (!feed.announcements.length && !sources.length) return;
  publishAgentAnnouncementReading({
    ownerKey: AGENT_PUBLIC_OWNER,
    schoolId,
    checkedAt: Date.now(),
    complete: !feed.allUnavailable && !sources.some((source) => source.status === 'unavailable'),
    value: { rows: announcementRowsFromFeed(feed.announcements) },
  });
}

function useAnnouncementFeed() {
  useSyncExternalStore(subscribeToTheme, getThemeVersion, getThemeVersion);
  const { user } = useAuth();
  const { school } = useSchool();
  const scope = JSON.stringify([user?.uid, school.id]);
  const activeScope = useRef(scope);
  activeScope.current = scope;
  const generation = useRef(0);
  const mounted = useRef(true);
  const [state, setState] = useState<{
    scope: string;
    feed: CampusAnnouncementFeed | null;
    loading: boolean;
    stale: boolean;
    failed: boolean;
  }>({ scope, feed: null, loading: true, stale: false, failed: false });
  const current = () => mounted.current && activeScope.current === scope;
  const reload = useCallback(async () => {
    const request = ++generation.current;
    setState((prev) => ({
      scope,
      feed: prev.scope === scope ? prev.feed : null,
      loading: prev.scope !== scope || !hasAnnouncementRows(prev.feed),
      stale: prev.scope === scope ? prev.stale : false,
      failed: false,
    }));
    try {
      const feed = await loadCampusAnnouncementFeed(school.id);
      if (mounted.current && activeScope.current === scope && generation.current === request) {
        setState({ scope, feed, loading: false, stale: false, failed: false });
        publishAnnouncementReading(school.id, feed);
      }
    } catch {
      if (mounted.current && activeScope.current === scope && generation.current === request) {
        setState((prev) => {
          const cached = prev.scope === scope && hasAnnouncementRows(prev.feed) ? prev.feed : null;
          return {
            scope,
            feed: cached,
            loading: false,
            stale: Boolean(cached),
            failed: !cached,
          };
        });
      }
    }
  }, [school.id, scope]);
  useEffect(() => {
    mounted.current = true;
    void reload();
    return () => {
      mounted.current = false;
      generation.current += 1;
    };
  }, [reload]);
  const scoped = state.scope === scope;
  const feed = scoped ? state.feed : null;
  const failed = scoped && !state.loading && state.failed;
  const loading = !scoped || state.loading || (feed == null && !failed);
  return {
    loading,
    failed,
    stale: scoped ? state.stale : false,
    reload,
    current,
    announcements: loading ? [] : (feed?.announcements ?? []),
    officialAnnouncements: loading ? [] : (feed?.officialAnnouncements ?? []),
    sources: loading ? [] : (feed?.sources ?? []),
  };
}

const categoryNames: Record<AnnouncementCategory, string> = {
  general: '校園',
  academic: '教務',
  event: '活動',
  emergency: '緊急',
  system: '系統',
};

function lectureTime(value: string) {
  return new Date(value).toLocaleString('zh-TW', { timeZone: 'Asia/Taipei', month: 'numeric', day: 'numeric', year: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false });
}

function dateLabel(value?: string) {
  const date = value ? new Date(value) : null;
  return date && Number.isFinite(date.getTime())
    ? date.toLocaleString('zh-TW', {
        timeZone: 'Asia/Taipei',
        month: 'numeric',
        day: 'numeric',
        year: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
        hour12: false,
      })
    : '時間尚未公布';
}

function ReadState({
  loading,
  error,
  empty,
  emptyMessage,
  errorTitle = '無法讀取資料',
  reload,
}: {
  loading: boolean;
  error: string;
  /** Empty / not-found title. */
  empty: string;
  /** One line under the empty title (e.g. why a detail cannot open). */
  emptyMessage?: string;
  errorTitle?: string;
  reload: () => Promise<void>;
}) {
  return (
    <View style={{ marginHorizontal: aiTokens.space.md }}>
      {loading ? (
        <StatePanel kind="loading" title="正在讀取" />
      ) : error ? (
        <StatePanel
          kind="error"
          title={errorTitle}
          message={error}
          primaryAction={{ label: '重新讀取', onPress: () => void reload() }}
        />
      ) : (
        <StatePanel
          kind="empty"
          title={empty}
          message={emptyMessage}
          primaryAction={{ label: '更新資料', onPress: () => void reload() }}
        />
      )}
    </View>
  );
}

function ContentFilter({
  label,
  selected,
  onPress,
}: {
  label: string;
  selected: boolean;
  onPress: () => void;
}) {
  return (
    <Pressable
      accessible
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityHint="篩選此類內容"
      accessibilityState={{ selected }}
      onPress={onPress}
      style={({ pressed }) => ({
        minHeight: 44,
        maxWidth: '100%',
        paddingHorizontal: 14,
        paddingVertical: 10,
        borderRadius: aiTokens.radius.pill,
        borderWidth: 1,
        borderColor: selected ? aiTokens.ai : aiTokens.border,
        backgroundColor: selected ? aiTokens.aiSoft : aiTokens.surface,
        justifyContent: 'center',
        opacity: pressed ? 0.7 : 1,
      })}
    >
      <Text
        accessible={false}
        style={{
          color: selected ? aiTokens.ai : aiTokens.text,
          fontSize: 14,
          fontWeight: selected ? '600' : '400',
        }}
      >
        {label}
      </Text>
    </Pressable>
  );
}

function ContentSearch({
  kind,
  value,
  onChange,
}: {
  kind: '公告' | '活動';
  value: string;
  onChange: (value: string) => void;
}) {
  return (
    <View style={{ gap: 8 }}>
      <Text style={{ color: aiTokens.text, fontSize: 15, fontWeight: '600' }}>搜尋{kind}</Text>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
        <TextInput
          testID={kind === '公告' ? 'announcement-search' : 'event-search'}
          accessibilityLabel={`搜尋${kind}`}
          placeholder={kind === '公告' ? '標題、內容或發布單位' : '名稱、介紹、地點或主辦單位'}
          placeholderTextColor={aiTokens.muted}
          value={value}
          onChangeText={onChange}
          maxLength={160}
          autoCapitalize="none"
          autoCorrect={false}
          returnKeyType="search"
          onSubmitEditing={Keyboard.dismiss}
          style={{
            flex: 1,
            minWidth: 0,
            minHeight: 48,
            padding: 12,
            color: aiTokens.text,
            backgroundColor: aiTokens.surface,
            borderWidth: 1,
            borderColor: aiTokens.border,
            borderRadius: aiTokens.radius.sm,
            fontSize: 16,
          }}
        />
        {value ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`清除${kind}搜尋`}
            onPress={() => {
              Keyboard.dismiss();
              onChange('');
            }}
            style={{
              minHeight: 44,
              minWidth: 44,
              padding: 8,
              alignItems: 'center',
              justifyContent: 'center',
            }}
          >
            <Text style={{ color: aiTokens.ai, fontSize: 14 }}>清除</Text>
          </Pressable>
        ) : null}
      </View>
    </View>
  );
}

function ContentRow({
  title,
  subtitle,
  preview,
  labels = [],
  pinned = false,
  first,
  kind,
  onPress,
}: {
  title: string;
  subtitle: string;
  preview?: string;
  labels?: Array<string | undefined>;
  pinned?: boolean;
  first: boolean;
  kind: '公告' | '活動';
  onPress: () => void;
}) {
  const tags = labels.filter((label): label is string => Boolean(label));
  return (
    <Pressable
      accessible
      accessibilityRole="button"
      accessibilityLabel={[title, pinned && '置頂'].filter(Boolean).join('，')}
      accessibilityHint={[...tags, subtitle].filter(Boolean).join('，') || `開啟${kind}詳情`}
      onPress={() => {
        Keyboard.dismiss();
        onPress();
      }}
      style={({ pressed }) => ({
        gap: 8,
        minHeight: 64,
        padding: 16,
        borderTopWidth: first ? 0 : StyleSheet.hairlineWidth,
        borderTopColor: aiTokens.border,
        backgroundColor: pressed ? aiTokens.panel : 'transparent',
      })}
    >
      {pinned ? (
        <View
          style={{
            alignSelf: 'flex-start',
            backgroundColor: aiTokens.aiSoft,
            borderRadius: aiTokens.radius.sm,
            paddingHorizontal: 8,
            paddingVertical: 2,
          }}
        >
          <Text
            accessible={false}
            style={{ color: aiTokens.text, fontSize: 12, lineHeight: 18, fontWeight: '700' }}
          >
            置頂
          </Text>
        </View>
      ) : null}
      {tags.length ? (
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
          {tags.map((label) => (
            <Text
              key={label}
              accessible={false}
              style={{ color: aiTokens.ai, fontSize: 12, lineHeight: 18, fontWeight: '600' }}
            >
              {label}
            </Text>
          ))}
        </View>
      ) : null}
      <Text
        accessible={false}
        style={{ color: aiTokens.text, fontSize: 17, lineHeight: 25, fontWeight: '600' }}
      >
        {title}
      </Text>
      <Text accessible={false} style={{ color: aiTokens.muted, fontSize: 13, lineHeight: 20 }}>
        {subtitle}
      </Text>
      {preview ? (
        <Text
          accessible={false}
          numberOfLines={2}
          style={{ color: aiTokens.textSecondary, fontSize: 14, lineHeight: 22 }}
        >
          {preview}
        </Text>
      ) : null}
    </Pressable>
  );
}

const ANNOUNCEMENTS_PER_PAGE = 30;

export function CampusAnnouncementsScreen(props: Props) {
  const { school } = useSchool();
  const { user } = useAuth();
  return <CampusAnnouncementsContent key={JSON.stringify([user?.uid, school.id])} {...props} />;
}

function CampusAnnouncementsContent({ navigation }: Props) {
  const { school } = useSchool();
  const schoolVisible = isAnnouncementSchoolVisibleToPublic(
    { schoolId: school.id },
    getRawAppEnv(),
  );
  const content = useAnnouncementFeed();
  const [category, setCategory] = useState<AnnouncementCategory | 'all'>('all');
  const [pinnedOnly, setPinnedOnly] = useState(false);
  const [listView, setListView] = useState<'student' | 'all'>('student');
  const [search, setSearch] = useState('');
  const [displayLimit, setDisplayLimit] = useState(ANNOUNCEMENTS_PER_PAGE);
  const [linkError, setLinkError] = useState('');
  const openOfficial = async (url: string) => {
    if (!content.current()) return;
    setLinkError('');
    try {
      await Linking.openURL(url);
    } catch {
      if (content.current()) setLinkError('無法開啟校方公告，請稍後再試。');
    }
  };
  const student = content.announcements;
  const official = content.officialAnnouncements;
  const rows = listView === 'all' ? official : student;
  const sources = content.sources;
  const showFeed = official.length > 0 || student.length > 0;
  const matching = rows.filter(
    (row) =>
      (category === 'all' || row.category === category) &&
      matchesCampusContent(search, [row.title, row.summary, row.body, row.source, row.office]),
  );
  const pinned = matching.filter((row) => row.pinned);
  const visible = pinnedOnly ? pinned : matching;
  const shown = visible.slice(0, displayLimit);
  const resetFilters = () => {
    setSearch('');
    setCategory('all');
    setPinnedOnly(false);
    setDisplayLimit(ANNOUNCEMENTS_PER_PAGE);
  };
  const changeView = (nextView: 'student' | 'all') => {
    if (listView === nextView) return;
    setListView(nextView);
    setCategory('all');
    setPinnedOnly(false);
    setDisplayLimit(ANNOUNCEMENTS_PER_PAGE);
  };
  const filtered = Boolean(search.trim()) || category !== 'all' || pinnedOnly;
  const down = sources.filter((item) => item.status === 'unavailable');
  const downLinks = down.filter((item) => item.listUrl);
  const officialUrl = verifiedOfficialAnnouncementUrl(school.id);
  const catalogLinks = officialUrl ? listAnnouncementCatalogLinks(school.id) : [];
  const phase = announcementViewPhase(content.loading, student, sources, content.failed);
  const staleRows = rows.length ? rows : official;
  const showStaleNotice = staleRows.length > 0 && (content.stale || down.length > 0);
  const staleSources =
    content.stale && !down.length
      ? [{ status: 'unavailable' as const, lastSuccessAt: undefined }]
      : sources;
  if (!schoolVisible) {
    return (
      <AIDetailScreen
        title="公告"
        subtitle="公開處室公告的摘要與原文連結。一般帳號即可查看。"
        onBack={() => navigation?.goBack?.()}
      >
        {/* LA1353: this campus has no public announcement feed to show. */}
        <View style={{ margin: aiTokens.space.md }}>
          <StatePanel
            kind="unavailable"
            title="先選擇要查看的校園"
            rows={[{ label: '目前校園', value: school.name || '尚未選擇' }]}
            primaryAction={{ label: '返回校園', onPress: () => navigation?.goBack?.() }}
            testID="announcements-school-unselected"
          />
        </View>
      </AIDetailScreen>
    );
  }
  return (
    <AIDetailScreen
      title="公告"
      subtitle="公開處室公告的摘要與原文連結。一般帳號即可查看。"
      onBack={() => navigation?.goBack?.()}
      keyboardShouldPersistTaps="handled"
      keyboardDismissMode="on-drag"
    >
      {phase === 'loading' ? (
        <ReadState loading error="" empty="目前沒有公告" reload={content.reload} />
      ) : phase === 'failed' ? (
        <AICard title={ANNOUNCEMENT_READ_FAILURE_TEXT}>
          <AIButton label={ANNOUNCEMENT_RETRY_TEXT} onPress={() => void content.reload()} />
        </AICard>
      ) : !showFeed && phase === 'source_down' ? (
        <AICard title={ANNOUNCEMENT_READ_FAILURE_TEXT}>
          <View style={{ gap: 12 }}>
            <AIButton label={ANNOUNCEMENT_RETRY_TEXT} onPress={() => void content.reload()} />
            {officialUrl ? (
              <AIButton
                label={ANNOUNCEMENT_OFFICIAL_SITE_BUTTON}
                variant="ghost"
                onPress={() => void openOfficial(officialUrl)}
              />
            ) : null}
            {(downLinks.length ? downLinks : catalogLinks).map((item) => (
              <AIButton
                key={item.sourceId}
                label={item.office}
                variant="ghost"
                onPress={() => void openOfficial(item.listUrl!)}
              />
            ))}
          </View>
        </AICard>
      ) : !showFeed ? (
        <AICard
          title={
            announcementEmptyHeading(announcementEmptyKind(student, sources)) ??
            ANNOUNCEMENT_EMPTY_SCHOOL_TEXT
          }
        >
          <View style={{ gap: 12 }}>
            {officialUrl ? (
              <AIButton
                label={ANNOUNCEMENT_OFFICIAL_SITE_BUTTON}
                onPress={() => void openOfficial(officialUrl)}
              />
            ) : null}
            {catalogLinks.map((item) => (
              <AIButton
                key={item.sourceId}
                label={item.office}
                onPress={() => void openOfficial(item.listUrl)}
              />
            ))}
            <AIButton label="更新公告" variant="ghost" onPress={() => void content.reload()} />
          </View>
        </AICard>
      ) : (
        <>
          {showStaleNotice ? (
            <AICard
              title={formatStaleAnnouncementNotice(
                staleAnnouncementUpdatedAt(staleSources, staleRows),
                content.stale ? 'firestore' : 'source_down',
              )}
            >
              {null}
            </AICard>
          ) : null}
          <View style={{ gap: 16, margin: aiTokens.space.md }}>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
              <ContentFilter
                label={ANNOUNCEMENT_STUDENT_WALL_LABEL}
                selected={listView === 'student'}
                onPress={() => changeView('student')}
              />
              <ContentFilter
                label={ANNOUNCEMENT_ALL_VIEW_LABEL}
                selected={listView === 'all'}
                onPress={() => changeView('all')}
              />
            </View>
            <ContentSearch
              kind="公告"
              value={search}
              onChange={(value) => {
                setSearch(value);
                setDisplayLimit(ANNOUNCEMENTS_PER_PAGE);
              }}
            />
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
              <ContentFilter
                label={`全部 ${rows.length}`}
                selected={category === 'all'}
                onPress={() => {
                  setCategory('all');
                  setDisplayLimit(ANNOUNCEMENTS_PER_PAGE);
                }}
              />
              {(Object.keys(categoryNames) as AnnouncementCategory[])
                .filter((key) => rows.some((row) => row.category === key))
                .map((key) => (
                  <ContentFilter
                    key={key}
                    label={categoryNames[key]}
                    selected={category === key}
                    onPress={() => {
                      setCategory(key);
                      setDisplayLimit(ANNOUNCEMENTS_PER_PAGE);
                    }}
                  />
                ))}
            </View>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 8 }}>
              {pinned.length > 0 || pinnedOnly ? (
                <ContentFilter
                  label={`只看置頂（${pinned.length}）`}
                  selected={pinnedOnly}
                  onPress={() => {
                    setPinnedOnly(!pinnedOnly);
                    setDisplayLimit(ANNOUNCEMENTS_PER_PAGE);
                  }}
                />
              ) : null}
              <Text
                accessibilityLiveRegion="polite"
                style={{ color: aiTokens.muted, flex: 1, minWidth: 160, lineHeight: 21 }}
              >
                {filtered ? `找到 ${visible.length} 則` : `${visible.length} 則公告`}
                {visible.length > shown.length ? `，顯示前 ${shown.length} 則` : ''}
                。搜尋與篩選適用已載入的公告。
              </Text>
              {filtered ? (
                <AIButton label="清除公告篩選" variant="ghost" onPress={resetFilters} />
              ) : null}
            </View>
          </View>
          <AISection
            title={listView === 'all' ? ANNOUNCEMENT_ALL_VIEW_LABEL : '學校公告'}
            subtitle={listView === 'all' ? '含教師向與資安轉知等正式公告' : '各處室公開公告'}
          >
            {visible.length ? (
              shown.map((row, index) => (
                <ContentRow
                  key={row.id}
                  first={index === 0}
                  kind="公告"
                  title={row.title}
                  subtitle={[
                    categoryNames[row.category],
                    row.source || row.office,
                    dateLabel(row.publishedAt),
                  ]
                    .filter(Boolean)
                    .join(' · ')}
                  preview={row.summary || row.body}
                  pinned={row.pinned}
                  onPress={() => {
                    if (content.current()) safeNavigate(navigation, '公告詳情', { id: row.id });
                  }}
                />
              ))
            ) : listView === 'student' && student.length === 0 ? (
              <AICard title={ANNOUNCEMENT_EMPTY_CONNECTED_TEXT}>
                <Text style={{ color: aiTokens.textSecondary, lineHeight: 22 }}>
                  教師向、資安轉知等正式公告收錄在「{ANNOUNCEMENT_ALL_VIEW_LABEL}」。
                </Text>
                <AIButton label="查看全部公告" variant="ghost" onPress={() => changeView('all')} />
              </AICard>
            ) : (
              <AICard
                title={search.trim() || pinnedOnly ? '找不到符合的公告' : '這個分類目前沒有公告'}
              >
                <Text style={{ color: aiTokens.muted, lineHeight: 22 }}>
                  試著改用其他關鍵字，或清除篩選查看目前的公告。
                </Text>
              </AICard>
            )}
          </AISection>
          {shown.length < visible.length ? (
            <AIButton
              label={`顯示更多公告（還有 ${visible.length - shown.length} 則）`}
              variant="ghost"
              style={{ margin: aiTokens.space.md }}
              onPress={() => setDisplayLimit((value) => value + ANNOUNCEMENTS_PER_PAGE)}
            />
          ) : null}
          <AIButton
            label="更新公告"
            variant="ghost"
            style={{ margin: aiTokens.space.md }}
            onPress={() => void content.reload()}
          />
        </>
      )}
      {linkError ? (
        <AICard>
          <Text accessibilityRole="alert" style={{ color: aiTokens.danger }}>
            {linkError}
          </Text>
        </AICard>
      ) : null}
    </AIDetailScreen>
  );
}

export function CampusAnnouncementDetailScreen({ navigation, route }: Props) {
  const id = route?.params?.id ?? route?.params?.announcementId ?? '';
  const { sourceKind, schoolId } = route?.params ?? {};
  const exact = sourceKind !== undefined;
  const load = useCallback(async (currentSchool: string, itemId: string) => {
    if (schoolId !== undefined && toPublicSchoolId(schoolId) !== toPublicSchoolId(currentSchool)) return null;
    if (!exact) return loadCampusAnnouncement(currentSchool, itemId);
    const source = parseCampusAnnouncementSource({ kind: sourceKind, id: itemId });
    if (!source || schoolId === undefined) return null;
    return loadCampusAnnouncement(schoolId, itemId, source.kind);
  }, [exact, sourceKind, schoolId]);
  const content = useContent(load, id, JSON.stringify([sourceKind, schoolId]), !exact);
  const announcement = content.value;
  const [actionError, setActionError] = useState<{ scope: string; text: string } | null>(null);
  // LA1356 / LA1357: the copy result is shown only after the clipboard answered.
  const [copyState, setCopyState] = useState<{ scope: string; ok: boolean; url: string } | null>(
    null,
  );
  const copyLink = async (url: string) => {
    if (!content.current()) return;
    setCopyState(null);
    let ok = false;
    try {
      ok = (await Clipboard.setStringAsync(url)) !== false;
    } catch {
      ok = false;
    }
    if (content.current()) setCopyState({ scope: content.scope, ok, url });
  };
  const openAttachment = async (url: string) => {
    if (!content.current()) return;
    setActionError(null);
    try {
      await Linking.openURL(url);
    } catch {
      if (content.current())
        setActionError({ scope: content.scope, text: '無法開啟附件，請稍後重試。' });
    }
  };
  return (
    <AIDetailScreen title="公告詳情" onBack={() => navigation?.goBack?.()}>
      {content.loading ? (
        <ReadState {...content} empty="找不到這則公告，可能已移除或不屬於目前學校。" />
      ) : content.error === 'failed' ||
        (content.error && content.error !== 'stale' && !announcement) ? (
        <AICard title={ANNOUNCEMENT_READ_FAILURE_TEXT}>
          <AIButton label={ANNOUNCEMENT_RETRY_TEXT} onPress={() => void content.reload()} />
        </AICard>
      ) : !announcement ? (
        <ReadState {...content} empty="找不到這則公告，可能已移除或不屬於目前學校。" />
      ) : (
        <>
          {content.error === 'stale' ? (
            <AICard
              title={formatStaleAnnouncementNotice(
                staleAnnouncementUpdatedAt(
                  [{ status: 'unavailable', lastSuccessAt: announcement.publishedAt }],
                  [announcement],
                ),
                'firestore',
              )}
            >
              {null}
            </AICard>
          ) : null}
          <AICard title={announcement.title}>
            <Text style={{ color: aiTokens.muted, lineHeight: 22 }}>
              {[announcement.source, dateLabel(announcement.publishedAt)]
                .filter(Boolean)
                .join(' · ')}
            </Text>
          </AICard>
          {announcement.startsAt && announcement.endsAt && (
            <AICard title="講座時間（台灣時間）">
              <Text style={{ color: aiTokens.text }}>{lectureTime(announcement.startsAt)} 至 {lectureTime(announcement.endsAt)}</Text>
            </AICard>
          )}
          <AICard title="公告內容">
            <Text selectable style={{ color: aiTokens.text, lineHeight: 25 }}>
              {announcement.body?.trim() || announcement.summary?.trim() || '此公告沒有提供內文。'}
            </Text>
            {announcement.originalUrl ||
            (!announcement.body?.trim() && announcement.summary?.trim()) ? (
              <Text style={{ color: aiTokens.muted, lineHeight: 22, marginTop: 8 }}>
                {announcement.originalUrl ? SUMMARY_NOTICE : '目前僅提供摘要。'}
              </Text>
            ) : null}
          </AICard>
          {announcement.originalUrl ? (
            <AIButton
              label="看原文"
              onPress={() => void openAttachment(announcement.originalUrl!)}
            />
          ) : null}
          {announcement.originalUrl ? (
            <AIButton
              label="複製公告連結"
              variant="ghost"
              onPress={() => void copyLink(announcement.originalUrl!)}
            />
          ) : null}
          {copyState?.scope === content.scope ? (
            <View style={{ margin: aiTokens.space.md }}>
              {copyState.ok ? (
                <StatePanel
                  kind="done"
                  title="公告連結已複製"
                  rows={[{ label: '連結內容', value: copyState.url }]}
                  testID="announcement-link-copied"
                />
              ) : (
                <StatePanel
                  kind="error"
                  title="無法複製公告連結"
                  rows={[{ label: '替代方式', value: '開啟原文後從瀏覽器分享' }]}
                  primaryAction={{
                    label: '再次複製',
                    onPress: () => void copyLink(copyState.url),
                  }}
                  testID="announcement-link-copy-failed"
                />
              )}
            </View>
          ) : null}
          {announcement.attachments?.length ? (
            <AISection title="附件">
              {announcement.attachments.map((attachment) => (
                <AIRow
                  key={attachment.id}
                  title={attachment.name}
                  onPress={() => void openAttachment(attachment.url)}
                />
              ))}
            </AISection>
          ) : null}
          {actionError?.scope === content.scope ? (
            <AICard>
              <Text accessibilityRole="alert" style={{ color: aiTokens.danger }}>
                {actionError.text}
              </Text>
            </AICard>
          ) : null}
        </>
      )}
    </AIDetailScreen>
  );
}

export function CampusEventsScreen(props: Props) {
  const { school } = useSchool();
  const { user } = useAuth();
  return <CampusEventsContent key={JSON.stringify([user?.uid, school.id])} {...props} />;
}

function useCampusEventClock(eventTime?: CampusEventTime) {
  const [now, setNow] = useState(Date.now);
  const startsAt = eventTime?.startsAt;
  const endsAt = eventTime?.endsAt;
  useEffect(() => {
    const boundaries = [Date.parse(startsAt ?? ''), Date.parse(endsAt ?? '')];
    let timer: ReturnType<typeof setTimeout>;
    const updateTime = () => {
      clearTimeout(timer);
      const current = Date.now();
      setNow(current);
      const remaining = boundaries.filter((at) => at > current).map((at) => at - current);
      timer = setTimeout(updateTime, Math.min(60_000, ...remaining));
    };
    updateTime();
    const subscription = AppState.addEventListener('change', (state) => {
      if (state === 'active') updateTime();
    });
    return () => {
      clearTimeout(timer);
      subscription.remove();
    };
  }, [startsAt, endsAt]);
  return now;
}

function CampusEventsContent({ navigation, route, publicBrowse }: Props) {
  const { school } = useSchool();
  const shortlist = useCampusEventShortlist();
  const requestedSaved = route?.params?.saved === '1';
  const [savedView, setSavedView] = useState(requestedSaved);
  const [browseOpened, setBrowseOpened] = useState(!requestedSaved);
  const content = useCampusEvents(browseOpened);
  const selectView = (saved: boolean) => {
    Keyboard.dismiss();
    if (!saved) setBrowseOpened(true);
    setSavedView(saved);
  };
  useEffect(() => {
    if (requestedSaved) {
      setSavedView(true);
      navigation?.setParams?.({ saved: undefined });
    }
  }, [requestedSaved, navigation]);
  const openEvent = ({ id, source, schoolId }: SavedCampusEvent) => {
    if (content.current()) safeNavigate(navigation, '活動詳情', { id, source, schoolId });
  };
  const registrations = useEventRegistrations(
    publicBrowse
      ? []
      : content.items
          .filter(
            (event) => event.source === 'school-club-events' && event.appRegistrationConfigured,
          )
          .map((event) => event.id),
  );
  const [period, setPeriod] = useState<'all' | 'ongoing' | 'upcoming' | 'past' | 'undated'>('all');
  const [search, setSearch] = useState('');
  const now = useCampusEventClock();
  const filtered = period !== 'all' || Boolean(search.trim());
  const topBarPresent = useAppTopBarPresent();
  const resetFilters = () => {
    setPeriod('all');
    setSearch('');
  };
  const visible = content.items
    .filter((row) => {
      if (!matchesCampusContent(search, [row.title, row.description, row.location, row.organizer]))
        return false;
      const phase = campusEventPhase(row, now);
      if (period === 'all') return true;
      if (period === 'undated') return phase === 'unscheduled';
      if (period === 'past') return phase === 'started' || phase === 'ended';
      return phase === period;
    })
    .sort(
      (a, b) =>
        compareCampusEventTime(a, b, now) ||
        `${a.source}:${a.id}`.localeCompare(`${b.source}:${b.id}`),
    );
  return (
    <AIDetailScreen
      title="活動"
      onBack={topBarPresent ? undefined : () => navigation?.goBack?.()}
      keyboardShouldPersistTaps="handled"
      keyboardDismissMode="on-drag"
    >
      <EventShortlistTabs
        saved={savedView}
        count={shortlist.items.length}
        onChange={selectView}
      />
      <EventShortlistError shortlist={shortlist} />
      {savedView ? (
        <SavedEventList
          shortlist={shortlist}
          onOpen={openEvent}
          onExplore={() => selectView(false)}
        />
      ) : !content.loaded && !content.items.length ? (
        <ReadState
          loading={content.loading}
          error={content.error}
          reload={content.reload}
          errorTitle="活動讀取失敗"
          empty="目前沒有活動資訊"
        />
      ) : (
        <>
          <View style={{ gap: 16, margin: aiTokens.space.md }}>
            <ContentSearch kind="活動" value={search} onChange={setSearch} />
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
              <ContentFilter
                label="全部"
                selected={period === 'all'}
                onPress={() => setPeriod('all')}
              />
              <ContentFilter
                label="進行中"
                selected={period === 'ongoing'}
                onPress={() => setPeriod('ongoing')}
              />
              <ContentFilter
                label="未來活動"
                selected={period === 'upcoming'}
                onPress={() => setPeriod('upcoming')}
              />
              <ContentFilter
                label="已開始／過往"
                selected={period === 'past'}
                onPress={() => setPeriod('past')}
              />
              <ContentFilter
                label="時間待公告"
                selected={period === 'undated'}
                onPress={() => setPeriod('undated')}
              />
            </View>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 8 }}>
              {filtered ? (
                <Text
                  accessibilityLiveRegion="polite"
                  style={{ flex: 1, minWidth: 160, color: aiTokens.muted, lineHeight: 21 }}
                >
                  找到 {visible.length} 場
                </Text>
              ) : null}
              {filtered ? (
                <AIButton label="清除活動篩選" variant="ghost" onPress={resetFilters} />
              ) : null}
            </View>
          </View>
          <AISection title="學校活動">
            {visible.length ? (
              visible.map((row, index) => {
                const entry = {
                  schoolId: school.id,
                  id: row.id,
                  source: row.source,
                  title: row.title,
                };
                return (
                  <View
                    key={`${row.source}:${row.id}`}
                    style={{
                      flexDirection: 'row',
                      alignItems: 'flex-start',
                      paddingRight: 8,
                      borderTopWidth: index ? StyleSheet.hairlineWidth : 0,
                      borderTopColor: aiTokens.border,
                    }}
                  >
                    <View style={{ flex: 1, minWidth: 0 }}>
                      <ContentRow
                        first
                        kind="活動"
                        labels={[
                          campusEventPhaseLabel(campusEventPhase(row, now)),
                          row.source === 'school-club-events' && row.appRegistrationConfigured
                            ? !publicBrowse && registrations.uid
                              ? eventRegistrationLabel(
                                  registrations.states.find((state) => state.eventId === row.id),
                                )
                              : '登入確認報名'
                            : undefined,
                        ]}
                        title={row.title}
                        subtitle={[dateLabel(row.startsAt), row.location, row.organizer]
                          .filter(Boolean)
                          .join(' · ')}
                        preview={row.description}
                        onPress={() => openEvent(entry)}
                      />
                    </View>
                    <View style={{ paddingTop: 4 }}>
                      <EventSaveButton event={entry} shortlist={shortlist} />
                    </View>
                  </View>
                );
              })
            ) : (
              <StatePanel
                kind="empty"
                title={content.items.length ? '目前沒有符合的活動' : '目前沒有活動資訊'}
                secondaryAction={filtered ? { label: '清除篩選', onPress: resetFilters } : undefined}
              />
            )}
          </AISection>
          {content.error ? (
            <AICard>
              <View style={{ gap: 12 }}>
                <Text accessibilityRole="alert" style={{ color: aiTokens.danger }}>
                  {content.error}
                </Text>
                <AIButton
                  label="重試載入"
                  disabled={content.loading}
                  onPress={() => void content.retry()}
                />
              </View>
            </AICard>
          ) : null}
          {registrations.error ? (
            <AICard>
              <Text style={{ color: aiTokens.danger }}>無法確認目前的報名狀態。</Text>
              <AIButton label="重試報名狀態" onPress={() => void registrations.reload()} />
            </AICard>
          ) : null}
          <View style={{ gap: 12, margin: aiTokens.space.md }}>
            {content.cursor ? (
              <AIButton
                label={content.loading ? '正在載入…' : '載入更多活動'}
                disabled={content.loading}
                onPress={() => void content.loadMore()}
              />
            ) : null}
            <AIButton
              label={content.loading && !content.cursor ? '正在更新…' : '更新活動'}
              variant="ghost"
              disabled={content.loading}
              onPress={() => void content.reload()}
            />
          </View>
        </>
      )}
    </AIDetailScreen>
  );
}

export function CampusEventDetailScreen(props: Props) {
  const { route } = props;
  const params = route?.params;
  return (
    <ScopedCampusEventDetail
      key={JSON.stringify([
        route?.key,
        params?.id ?? params?.eventId,
        params?.source,
        params?.schoolId,
      ])}
      {...props}
    />
  );
}

function ScopedCampusEventDetail({ navigation, route, publicBrowse }: Props) {
  const scope = usePersonalImportScope();
  const revokedOwner = useRevokedCampusEventDraftOwner();
  const calendarScope = scope?.owner === revokedOwner ? null : scope;
  const { school, selectionReady } = useSchool();
  const routeSchoolId = route?.params?.schoolId || '';
  const [boundSchool, setBoundSchool] = useState(
    () => routeSchoolId || (selectionReady ? school.id : ''),
  );
  useEffect(() => {
    if (routeSchoolId) {
      setBoundSchool(routeSchoolId);
      return;
    }
    if (selectionReady) setBoundSchool(school.id);
  }, [routeSchoolId, school.id, selectionReady]);
  const id = route?.params?.id ?? route?.params?.eventId ?? '';
  const source = route?.params?.source;
  const shortlist = useCampusEventShortlist();
  const topBarPresent = useAppTopBarPresent();
  const loader = useCallback(
    (schoolId: string, eventId: string) =>
      !boundSchool || toPublicSchoolId(boundSchool) !== toPublicSchoolId(schoolId)
        ? Promise.resolve(null)
        : loadCampusEvent(schoolId, eventId, source),
    [source, boundSchool],
  );
  const content = useContent(
    loader,
    id,
    JSON.stringify([source, boundSchool]),
  );
  const event = content.value;
  const now = useCampusEventClock(event?.calendarTime);
  const suggestion = event && campusEventCalendarDraft(event, calendarScope, now);
  const actionLock = useRef(false);
  const [busyScope, setBusyScope] = useState<string | null>(null);
  const [actionError, setActionError] = useState<{ scope: string; text: string } | null>(null);
  const run = async (action: 'share' | 'calendar') => {
    if (!event || !content.current() || actionLock.current) return;
    actionLock.current = true;
    setBusyScope(content.scope);
    setActionError(null);
    try {
      const detailUrl = `https://nuni.tw${campusEventDetailPath(event)}`;
      if (action === 'share') {
        await Share.share({
          title: event.title,
          message: [
            event.title,
            dateLabel(event.startsAt),
            event.location,
            event.organizer,
            event.description,
            detailUrl,
          ]
            .filter(Boolean)
            .join('\n'),
        });
      } else {
        if (!content.current() || !event.startsAt) return;
        const startDate = new Date(event.startsAt);
        const endDate = event.endsAt ? new Date(event.endsAt) : undefined;
        if (!Number.isFinite(startDate.getTime())) return;
        await exportAndShareICalFile(
          [
            {
              id: `campus-event-${event.schoolId}-${event.source}-${event.id}`,
              title: event.title,
              description: [
                event.description,
                '這是匯出當下的活動資訊；報名與時間異動請回到活動頁確認。',
                detailUrl,
              ]
                .filter(Boolean)
                .join('\n\n'),
              url: detailUrl,
              location: event.location,
              startDate,
              endDate: endDate && endDate > startDate ? endDate : undefined,
            },
          ],
          'campus-event.ics',
          'nuni 活動',
        );
      }
    } catch {
      if (content.current())
        setActionError({
          scope: content.scope,
          text:
            action === 'share'
              ? '無法開啟分享，請稍後重試。'
              : '無法匯出行事曆，請確認裝置支援檔案分享後重試。',
        });
    } finally {
      actionLock.current = false;
      setBusyScope(null);
    }
  };
  return (
    <AIDetailScreen title="活動詳情" onBack={topBarPresent ? undefined : () => navigation?.goBack?.()}>
      {!boundSchool ? (
        <Text style={{ color: aiTokens.muted }}>正在確認校園…</Text>
      ) : content.loading || content.error || !event ? (
        <ReadState
          {...content}
          errorTitle="活動讀取失敗"
          empty="這場活動無法開啟"
          emptyMessage="活動已移除，或不屬於目前學校。"
        />
      ) : (
        <>
          <View style={{ marginHorizontal: aiTokens.space.md, gap: 12 }}>
            <SummaryCard variant="soft" testID="event-heading">
              <Text accessibilityRole="header" style={{ ...kitType.heading, color: getCurrentTheme().colors.text }}>
                {event.title}
              </Text>
              {event.organizer ? (
                <Text style={{ ...kitType.body, color: getCurrentTheme().colors.text }}>{event.organizer}</Text>
              ) : null}
            </SummaryCard>
            <SummaryCard
              testID="event-details"
              rows={[
                { label: '日期', value: eventDayLabel(event.startsAt) ?? '尚未公布' },
                ...(eventTimeRange(event.startsAt, event.endsAt)
                  ? [{ label: '時間', value: eventTimeRange(event.startsAt, event.endsAt)! }]
                  : []),
                { label: '地點', value: event.location || '尚未公布' },
                ...(event.registrationDeadline
                  ? [{ label: '報名截止', value: dateLabel(event.registrationDeadline) }]
                  : []),
                ...(event.fee != null && event.fee !== 0 ? [{ label: '費用', value: `NT$ ${event.fee}` }] : []),
              ]}
            />
            <EventSaveButton
              event={{
                schoolId: school.id,
                id: event.id,
                source: event.source,
                title: event.title,
              }}
              shortlist={shortlist}
              showLabel
            />
          </View>
          <EventShortlistError shortlist={shortlist} />
          {event.description ? (
            <AICard title="活動介紹">
              <Text selectable style={{ color: aiTokens.text, lineHeight: 26, fontSize: 16 }}>
                {event.description}
              </Text>
            </AICard>
          ) : null}
          {event.source === 'school-club-events' && event.appRegistrationConfigured ? (
            publicBrowse ? (
              <View style={{ marginHorizontal: aiTokens.space.md }}>
                <StatePanel kind="unavailable" title="登入以確認活動資格" />
              </View>
            ) : (
              <EventRegistrationPanel eventId={event.id} />
            )
          ) : null}
          <View style={{ marginHorizontal: aiTokens.space.md, gap: 12 }}>
            {suggestion ? (
              <ActionButton
                label="開啟行程草稿"
                variant="secondary"
                icon="calendar-outline"
                onPress={() => {
                  if (!content.current()) return;
                  const current = campusEventCalendarDraft(event, calendarScope, Date.now());
                  if (current)
                    safeNavigate(navigation, 'CampusEventCalendarDraft', {
                      campusEvent: current,
                    });
                }}
              />
            ) : null}
            <ButtonPair>
              <ActionButton
                label="分享活動"
                variant="ghost"
                fullWidth={false}
                disabled={busyScope === content.scope}
                onPress={() => void run('share')}
              />
              <ActionButton
                label="匯出行事曆"
                variant="ghost"
                fullWidth={false}
                accessibilityHint="匯出活動檔案，加入自己的行事曆；報名仍需另外完成"
                disabled={
                  busyScope === content.scope ||
                  !Number.isFinite(Date.parse(event.startsAt ?? ''))
                }
                onPress={() => void run('calendar')}
              />
            </ButtonPair>
          </View>
          {actionError?.scope === content.scope ? (
            <AICard>
              <Text accessibilityRole="alert" style={{ color: aiTokens.danger }}>
                {actionError.text}
              </Text>
            </AICard>
          ) : null}
        </>
      )}
    </AIDetailScreen>
  );
}

/** 「12/18 星期五」 in Asia/Taipei. */
function eventDayLabel(value?: string | null) {
  const date = value ? new Date(value) : null;
  if (!date || !Number.isFinite(date.getTime())) return null;
  const opts = { timeZone: 'Asia/Taipei' } as const;
  return `${date.toLocaleString('zh-TW', { ...opts, month: 'numeric', day: 'numeric' })} ${date.toLocaleString('zh-TW', { ...opts, weekday: 'long' })}`;
}

/**
 * 「14:00–16:00」 in Asia/Taipei; only the start when no end is published. An event that ends on
 * another day keeps the end date so a multi-day event is not shown as a same-day slot.
 */
function eventTimeRange(start?: string | null, end?: string | null) {
  const parse = (value?: string | null) => {
    const date = value ? new Date(value) : null;
    return date && Number.isFinite(date.getTime()) ? date : null;
  };
  const hm = (date: Date) =>
    date.toLocaleString('zh-TW', { timeZone: 'Asia/Taipei', hour: '2-digit', minute: '2-digit', hour12: false });
  const day = (date: Date) => date.toLocaleDateString('zh-TW', { timeZone: 'Asia/Taipei' });
  const from = parse(start);
  if (!from) return null;
  const to = parse(end);
  if (!to) return hm(from);
  return day(to) === day(from) ? `${hm(from)}–${hm(to)}` : `${hm(from)} 至 ${dateLabel(end ?? undefined)}`;
}
