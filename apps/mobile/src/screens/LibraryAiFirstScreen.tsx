import React, { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { Linking, Text, View } from 'react-native';
import * as Clipboard from 'expo-clipboard';
import { Ionicons } from '@expo/vector-icons';
import {
  buildOfficialLibraryCatalogUrl,
  getOfficialLibrary,
  getOfficialLibraryCatalogQueryMaxLength,
  hasVerifiedCatalogSearch,
} from '@campus/shared/src/officialLibraries';
import { AIDetailScreen } from '../ui/aiFirst';
import { getCurrentTheme, getThemeVersion, subscribeToTheme } from '../ui/theme';
import {
  ActionButton,
  EntryGroup,
  EntryRow,
  FieldInput,
  SegmentedTabs,
  StatePanel,
  StatusPill,
  SummaryCard,
  kitType,
} from '../ui/kit';
import { SchoolBrowsingControl } from '../components/SchoolBrowsingControl';
import { useAppTopBarPresent } from '../components/AppTopBar';
import { useAuth } from '../state/auth';
import { LibraryWebsiteFallback } from './LibraryWebsiteFallback';
import { LibraryLoanNotice } from './LibraryLoanNotice';
import { safeNavigate } from '../utils/safeNavigate';
import { useSchool } from '../state/school';

type Navigation = {
  goBack?: () => void;
  navigate?: (screen: string, params?: { initialQuery: string; autoSearch: boolean }) => void;
};

export default function LibraryAiFirstScreen({ navigation, route }: {
  navigation?: Navigation;
  route?: { params?: { loanId?: string; sourceSchoolId?: string } };
}) {
  useSyncExternalStore(subscribeToTheme, getThemeVersion, getThemeVersion);
  const { user } = useAuth();
  const { school, selection, selectionReady } = useSchool();
  const schoolId = selectionReady ? selection.schoolId ?? '' : '';
  const scope = JSON.stringify([user?.uid, schoolId, school.name]);
  const activeScope = useRef(scope);
  activeScope.current = scope;
  const topBarPresent = useAppTopBarPresent();
  if (route?.params?.loanId) {
    const { loanId, sourceSchoolId } = route.params;
    return <AIDetailScreen title="圖書館" onBack={topBarPresent ? undefined : () => navigation?.goBack?.()}>
      <LibraryLoanNotice key={JSON.stringify([scope, sourceSchoolId, loanId])}
        uid={user?.uid} schoolId={schoolId} sourceSchoolId={sourceSchoolId} loanId={loanId}
        onBack={() => safeNavigate(navigation as never, 'MeHome')} />
    </AIDetailScreen>;
  }
  return (
    <LibraryContent
      key={scope}
      scope={scope}
      activeScope={activeScope}
      schoolId={schoolId}
      schoolName={school.name}
      navigation={navigation}
    />
  );
}

function LibraryContent({
  scope,
  activeScope,
  schoolId,
  schoolName,
  navigation,
}: {
  scope: string;
  activeScope: React.MutableRefObject<string>;
  schoolId: string;
  schoolName: string;
  navigation?: Navigation;
}) {
  const library = getOfficialLibrary(schoolId, schoolName);
  const verifiedSearch = hasVerifiedCatalogSearch(library);
  const canSubmitSearch = library?.catalogSearch === 'pu-webpac' || verifiedSearch;
  const queryMaxLength = getOfficialLibraryCatalogQueryMaxLength(library);
  const [keyword, setKeyword] = useState('');
  const [error, setError] = useState('');
  const [failedUrl, setFailedUrl] = useState<string | null>(null);
  /** SV147 copied / SV148 clipboard unavailable: the query must be copied by hand. */
  const [copyState, setCopyState] = useState<'idle' | 'copied' | 'failed'>('idle');
  const [tab, setTab] = useState<'catalog' | 'account'>('catalog');
  const topBarPresent = useAppTopBarPresent();
  const theme = getCurrentTheme();
  const mounted = useRef(true);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  const isCurrent = () => mounted.current && activeScope.current === scope;

  const open = async (url: string) => {
    if (!isCurrent() || !library) return;
    setError('');
    setFailedUrl(null);
    try {
      await Linking.openURL(url);
    } catch {
      if (isCurrent()) {
        setError('無法開啟圖書館網頁，請確認網路連線後重試。');
        setFailedUrl(url);
      }
    }
  };

  const searchOfficialCatalog = async () => {
    if (!isCurrent() || !library || !keyword.trim()) return;
    if (library.catalogSearch === 'pu-webpac') {
      if (navigation?.navigate) {
        navigation.navigate('LibraryCatalog', { initialQuery: keyword.trim(), autoSearch: true });
      } else {
        const url = buildOfficialLibraryCatalogUrl(schoolId, keyword, 'FullText', schoolName);
        if (url) await open(url);
      }
      return;
    }
    if (verifiedSearch) {
      const url = buildOfficialLibraryCatalogUrl(schoolId, keyword, 'FullText', schoolName);
      if (url) await open(url);
      return;
    }
    try {
      await Clipboard.setStringAsync(keyword.trim());
      if (isCurrent()) setCopyState('copied');
    } catch {
      if (isCurrent()) setCopyState('failed');
    }
    await open(library.catalogUrl);
  };

  const copyQuery = async () => {
    const query = keyword.trim();
    if (!isCurrent() || !query) return;
    try {
      await Clipboard.setStringAsync(query);
      if (isCurrent()) setCopyState('copied');
    } catch {
      if (isCurrent()) setCopyState('failed');
    }
  };

  const searchLabel = library?.catalogSearch === 'pu-webpac'
    ? '查詢館藏'
    : verifiedSearch
      ? '開啟官方館藏結果'
      : '複製關鍵字並開啟館藏網站';
  return (
    <AIDetailScreen title="圖書館" onBack={topBarPresent ? undefined : () => navigation?.goBack?.()}>
      <View style={{ paddingHorizontal: theme.layout.screenHorizontalPadding, gap: 16 }}>
        {!schoolId ? (
          <StatePanel kind="empty" title="選擇圖書館所屬學校" testID="library-school-required">
            <SchoolBrowsingControl variant="scope" />
          </StatePanel>
        ) : !library ? (
          <StatePanel kind="unavailable" title="館藏入口尚未提供" testID="library-not-configured">
            <LibraryWebsiteFallback schoolId={schoolId} schoolName={schoolName} />
            <SchoolBrowsingControl variant="scope" />
          </StatePanel>
        ) : (
          <>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
              <Ionicons name="library-outline" size={20} color={theme.colors.accent} accessible={false} />
              <Text style={{ ...kitType.label, color: theme.colors.text, flexShrink: 1 }}>{library.name}</Text>
            </View>
            <FieldInput
              label="搜尋館藏"
              accessibilityLabel="館藏關鍵字"
              accessibilityHint={[
                verifiedSearch || library.catalogSearch === 'pu-webpac'
                  ? '依書名、作者或 ISBN 查詢'
                  : '館藏網站不會自動帶入關鍵字，送出時會先複製關鍵字', // ui-copy-allow: external catalog limitation the student must act on
                library.catalogQueryMaxLength ? `上限 ${library.catalogQueryMaxLength} 字` : '',
              ].filter(Boolean).join('，')}
              placeholder="書名、作者或 ISBN"
              value={keyword}
              returnKeyType={canSubmitSearch ? 'search' : 'done'}
              onSubmitEditing={canSubmitSearch ? () => void searchOfficialCatalog() : undefined}
              maxLength={queryMaxLength}
              onChangeText={(value) => { setKeyword(value); setCopyState('idle'); }}
              testID="library-search"
            />
            <SegmentedTabs
              tabs={[
                { id: 'catalog', label: '館藏' },
                { id: 'account', label: '借閱帳號' },
              ]}
              selected={tab}
              onSelect={(id) => setTab(id === 'account' ? 'account' : 'catalog')}
              accessibilityLabel="圖書館"
              testID="library-tabs"
            />
            {tab === 'catalog' ? (
              <View style={{ gap: 12 }}>
                {library.catalogQueryMaxLength && keyword.length >= library.catalogQueryMaxLength ? (
                  <Text style={{ ...kitType.small, color: theme.colors.danger }}>
                    此校官方館藏關鍵字上限為 {library.catalogQueryMaxLength} 字。
                  </Text>
                ) : null}
                <ActionButton
                  label={searchLabel}
                  disabled={!keyword.trim()}
                  onPress={() => void searchOfficialCatalog()}
                />
                {library.catalogSearch === 'pu-webpac' || !verifiedSearch ? (
                  <ActionButton
                    label={library.catalogSearch === 'pu-webpac' ? '開啟官方館藏結果' : '開啟館藏網站'}
                    variant="ghost"
                    icon="open-outline"
                    disabled={library.catalogSearch === 'pu-webpac' && !keyword.trim()}
                    onPress={() => {
                      const url = library.catalogSearch === 'pu-webpac'
                        ? buildOfficialLibraryCatalogUrl(schoolId, keyword, 'FullText', schoolName)
                        : library.catalogUrl;
                      if (url) void open(url);
                    }}
                  />
                ) : null}
                {copyState === 'copied' ? (
                  <View style={{ flexDirection: 'row' }}>
                    <StatusPill status="done" label="查詢字詞已複製" testID="library-copied" />
                  </View>
                ) : null}
                {copyState === 'failed' ? (
                  <StatePanel
                    kind="unavailable"
                    title="手動複製查詢字詞"
                    message="請在學校圖書館網站自行輸入關鍵字。"
                    testID="library-manual-copy"
                  >
                    <Text
                      selectable
                      accessibilityLabel={`查詢字詞：${keyword.trim()}`}
                      style={{ ...kitType.label, color: theme.colors.text }}
                    >
                      {keyword.trim()}
                    </Text>
                  </StatePanel>
                ) : null}
              </View>
            ) : library.accountUrl ? (
              <SummaryCard
                title="借閱與續借"
                rows={[
                  { label: '學校', value: schoolName },
                  { label: '入口', value: '圖書館讀者帳戶' },
                ]}
              >
                <ActionButton
                  label="開啟我的借閱紀錄"
                  icon="open-outline"
                  accessibilityHint="續借結果以館方系統為準"
                  onPress={() => void open(library.accountUrl!)}
                />
              </SummaryCard>
            ) : (
              <StatePanel
                kind="unavailable"
                title="借閱帳戶入口尚未提供"
                secondaryAction={{ label: '前往圖書館官網登入', onPress: () => void open(library.websiteUrl) }}
              />
            )}
            <EntryGroup>
              <EntryRow icon="book-outline" name="借閱與續借" onPress={() => setTab('account')} />
              <EntryRow
                icon="time-outline"
                name="開館時間"
                external
                onPress={() => void open(library.hoursUrl ?? library.websiteUrl)}
              />
              {library.spacesUrl ? (
                <EntryRow icon="grid-outline" name="空間與座位" external onPress={() => void open(library.spacesUrl!)} />
              ) : null}
              {library.electronicResourcesUrl ? (
                <EntryRow
                  icon="globe-outline"
                  name="電子資源"
                  external
                  onPress={() => void open(library.electronicResourcesUrl!)}
                />
              ) : null}
              <EntryRow icon="library-outline" name="圖書館官網" external onPress={() => void open(library.websiteUrl)} />
            </EntryGroup>
            {error ? (
              <StatePanel
                kind="error"
                title="無法開啟館藏查詢"
                message={error}
                testID="library-open-failed"
                primaryAction={failedUrl ? { label: '重新開啟', onPress: () => void open(failedUrl) } : undefined}
                secondaryAction={keyword.trim() && !verifiedSearch && library.catalogSearch !== 'pu-webpac'
                  ? { label: '複製字詞', onPress: () => void copyQuery() }
                  : undefined}
              />
            ) : null}
          </>
        )}
      </View>
    </AIDetailScreen>
  );
}
