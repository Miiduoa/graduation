import React, { useEffect, useRef, useState } from 'react';
import { Linking, ScrollView, StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import * as Clipboard from 'expo-clipboard';
import {
  buildPublicSchoolMapsSearchUrl,
  formatPublicSchoolAddress,
  getPublicSchoolInfo,
  getPublicSchoolTelHref,
  getSafePublicSchoolWebsiteUrl,
} from '@campus/shared/src/publicSchoolInfo';
import { resolveSchoolPublicServices } from '@campus/shared/src/schoolPublicServices';
import { schoolEnglishName } from '@campus/shared/src/schools';
import { Screen } from '../ui/components';
import {
  ActionButton,
  EntryGroup,
  EntryRow,
  PageTitle,
  SectionHeading,
  StatePanel,
  StatusPill,
  SummaryCard,
  kitType,
  type SummaryRowProps,
} from '../ui/kit';
import { theme } from '../ui/theme';
import { useThemeStyleSheet } from '../ui/useThemeStyleSheet';
import { useAuth } from '../state/auth';
import { useSchool } from '../state/school';
import { safeNavigate } from '../utils/safeNavigate';

type Navigation = {
  goBack?: () => void;
  navigate?: (screen: string, params?: Record<string, unknown>) => void;
};

/** 「今天 HH:mm」 or 「M 月 D 日 HH:mm」 for the last school data update. */
export function formatSchoolSyncTime(timestamp: number, now = new Date()): string {
  const date = new Date(timestamp);
  const time = `${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`;
  const sameDay =
    date.getFullYear() === now.getFullYear() &&
    date.getMonth() === now.getMonth() &&
    date.getDate() === now.getDate();
  return sameDay ? `今天 ${time}` : `${date.getMonth() + 1} 月 ${date.getDate()} 日 ${time}`;
}

const STAFF_ROLES = new Set(['teacher', 'staff', 'faculty', 'admin', 'editor']);

export default function SchoolInfoScreen({ navigation }: { navigation?: Navigation }) {
  const { user } = useAuth();
  const { school } = useSchool();
  // Include name so a same-ID conflicting rename remounts and invalidates retained actions.
  const scope = JSON.stringify([user?.uid, school.id, school.name]);
  const activeScope = useRef(scope);
  activeScope.current = scope;
  return (
    <SchoolInfoContent
      key={scope}
      scope={scope}
      activeScope={activeScope}
      schoolId={school.id}
      schoolName={school.name}
      navigation={navigation}
    />
  );
}

function SchoolInfoContent({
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
  const styles = useThemeStyleSheet(createStyles);
  const auth = useAuth();
  const info = getPublicSchoolInfo(schoolId, schoolName);
  // Figma SV980: the last URL that failed to open, so 重試 can reopen it.
  const [openFailed, setOpenFailed] = useState<string | null>(null);
  // Figma SV977 / SV978: copy receipt, or the manual-copy fallback.
  const [copyState, setCopyState] = useState<'idle' | 'copied' | 'failed'>('idle');
  const [lastSync, setLastSync] = useState<number | null>(null);
  const mounted = useRef(true);
  const opening = useRef(false);
  const signedIn = !!auth.user;

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  useEffect(() => {
    if (!signedIn) return;
    let active = true;
    void import('../services/puDataCache')
      .then((cache) => cache.getLastSyncTime())
      .then(
        (value) => {
          if (active && typeof value === 'number' && Number.isFinite(value)) setLastSync(value);
        },
        () => undefined,
      );
    return () => {
      active = false;
    };
  }, [signedIn]);

  const isCurrent = () => mounted.current && activeScope.current === scope;

  const open = async (url: string) => {
    if (!isCurrent() || opening.current) return;
    opening.current = true;
    setOpenFailed(null);
    try {
      // Let a school/account switch invalidate this action before leaving the app.
      await Promise.resolve();
      if (!isCurrent()) return;
      await Linking.openURL(url);
    } catch {
      if (isCurrent()) setOpenFailed(url);
    } finally {
      opening.current = false;
    }
  };

  const copyTelephone = async (telephone: string) => {
    if (!isCurrent()) return;
    setOpenFailed(null);
    setCopyState('idle');
    try {
      await Promise.resolve();
      if (!isCurrent()) return;
      const copied = await Clipboard.setStringAsync(telephone);
      if (isCurrent()) setCopyState(copied === false ? 'failed' : 'copied');
    } catch {
      if (isCurrent()) setCopyState('failed');
    }
  };

  const go = (route: string) => () => {
    if (isCurrent()) safeNavigate(navigation, route);
  };

  const websiteUrl = info ? getSafePublicSchoolWebsiteUrl(info.websiteUrl) : null;
  const telHref = info ? getPublicSchoolTelHref(info.telephone) : null;
  const englishName = info ? schoolEnglishName(schoolId) : null;
  const mapsUrl = info ? buildPublicSchoolMapsSearchUrl(info) : null;
  // Official housing and career pages for this school only — never another school's.
  const publicServices = info ? resolveSchoolPublicServices(schoolId) : null;

  const profile = auth.profile;
  const role = profile?.role
    ? STAFF_ROLES.has(String(profile.role))
      ? '教職員'
      : String(profile.role) === 'student'
        ? '學生'
        : null
    : null;
  const identityRows: SummaryRowProps[] = signedIn
    ? [
        ...(role ? [{ label: '目前身分', value: role }] : []),
        ...(profile?.department ? [{ label: '系所', value: profile.department }] : []),
        auth.tokenExpired
          ? { label: '學校帳號', value: '已過期', tone: 'warning' as const }
          : { label: '學校帳號', value: '已登入' },
        ...(lastSync ? [{ label: '資料更新', value: formatSchoolSyncTime(lastSync) }] : []),
      ]
    : [{ label: '學校帳號', value: '尚未連結' }];

  return (
    <Screen noPadding>
      <ScrollView testID="school-info" contentContainerStyle={styles.content}>
        <PageTitle title="學校資訊" />
        {!info ? (
          <StatePanel
            kind="empty"
            testID="school-info-missing"
            title="學校資料尚未提供"
            primaryAction={
              navigation?.goBack
                ? { label: '返回校園', onPress: () => navigation.goBack?.() }
                : undefined
            }
          />
        ) : (
          <SummaryCard testID="school-info-header">
            <View style={styles.headerRow}>
              <View
                style={styles.headerIcon}
                accessible={false}
                importantForAccessibility="no-hide-descendants"
              >
                <Ionicons name="school-outline" size={24} color={theme.colors.accent} />
              </View>
              <View style={styles.headerText}>
                <Text accessibilityRole="header" style={styles.schoolName}>
                  {info.name}
                </Text>
                {englishName ? <Text style={styles.englishName}>{englishName}</Text> : null}
              </View>
            </View>
          </SummaryCard>
        )}

        <SummaryCard testID="school-identity" rows={identityRows}>
          {signedIn ? null : (
            <EntryRow icon="link-outline" name="連結學校帳號" onPress={go('SSOLogin')} />
          )}
        </SummaryCard>

        <SectionHeading title="服務資訊" />
        <EntryGroup>
          <EntryRow icon="book-outline" name="學校課程" onPress={go('CourseCatalog')} />
          <EntryRow icon="grid-outline" name="校園服務" onPress={go('Explore')} />
          <EntryRow
            icon="key-outline"
            name="學校連線與登入"
            accessibilityHint={auth.tokenExpired ? '學校連線已過期，需要重新登入' : undefined}
            onPress={go(signedIn ? 'LoginMethods' : 'SSOLogin')}
          />
          {info && telHref ? (
            <EntryRow
              icon="call-outline"
              name="撥打學校總機"
              accessibilityHint={info.telephone}
              onPress={() => {
                if (!isCurrent()) return;
                void open(telHref);
              }}
            />
          ) : info?.telephone ? (
            <EntryRow
              icon="copy-outline"
              name="複製學校總機"
              accessibilityHint={info.telephone}
              onPress={() => {
                if (!isCurrent()) return;
                void copyTelephone(info.telephone);
              }}
            />
          ) : null}
          {info && mapsUrl ? (
            <EntryRow
              icon="map-outline"
              name="用地圖搜尋校名與地址"
              external
              accessibilityHint={formatPublicSchoolAddress(info)}
              onPress={() => {
                if (!isCurrent()) return;
                void open(mapsUrl);
              }}
            />
          ) : null}
          {publicServices
            ? (['dormitory', 'career'] as const).map((kind) => {
                const link = publicServices.services[kind];
                return (
                  <EntryRow
                    key={kind}
                    icon={kind === 'dormitory' ? 'bed-outline' : 'briefcase-outline'}
                    name={`前往${link.label}`}
                    external
                    accessibilityHint={[
                      link.entryKind === 'student-portal-fallback'
                        ? kind === 'dormitory'
                          ? '請在臺大學生專區查找住宿相關資訊。'
                          : '請在臺大學生專區查找職涯與實習資訊。'
                        : null,
                      `來源：${link.sourceLabel}`,
                    ]
                      .filter(Boolean)
                      .join(' ')}
                    onPress={() => {
                      if (!isCurrent()) return;
                      void open(link.url);
                    }}
                  />
                );
              })
            : null}
        </EntryGroup>
        {copyState === 'copied' ? (
          <View accessibilityLiveRegion="polite" style={styles.pillRow}>
            <StatusPill status="done" label="已複製學校總機號碼。" />
          </View>
        ) : null}
        {copyState === 'failed' && info ? (
          <StatePanel
            kind="error"
            testID="school-info-copy-failed"
            title="請手動複製學校總機"
            message="無法複製號碼，請選取下方總機號碼後複製。"
            primaryAction={{
              label: '重試複製',
              onPress: () => void copyTelephone(info.telephone),
            }}
          >
            <Text selectable style={styles.telephone} accessibilityLabel={`學校總機：${info.telephone}`}>
              {info.telephone}
            </Text>
          </StatePanel>
        ) : null}

        {websiteUrl ? (
          <ActionButton
            variant="secondary"
            label="開啟學校官方網站"
            onPress={() => {
              if (!isCurrent()) return;
              void open(websiteUrl);
            }}
          />
        ) : null}
        {openFailed ? (
          <View testID="school-info-open-failed" style={styles.openFailed}>
            <Text accessibilityRole="alert" style={styles.error}>
              無法開啟連結，請確認裝置設定後重試。
            </Text>
            <ActionButton variant="secondary" label="重試" onPress={() => void open(openFailed)} />
          </View>
        ) : null}
      </ScrollView>
    </Screen>
  );
}

const createStyles = () =>
  StyleSheet.create({
    content: {
      width: '100%',
      maxWidth: 560,
      alignSelf: 'center',
      paddingHorizontal: theme.layout.screenHorizontalPadding,
      paddingTop: theme.space.md,
      paddingBottom: theme.space.xl,
      gap: 20,
    },
    headerRow: { flexDirection: 'row', alignItems: 'center', gap: 12 },
    headerIcon: {
      width: 48,
      height: 48,
      borderRadius: 24,
      alignItems: 'center',
      justifyContent: 'center',
      backgroundColor: theme.colors.accentSoft,
    },
    headerText: { flex: 1, minWidth: 0 },
    schoolName: { ...kitType.heading, color: theme.colors.text },
    englishName: { ...kitType.small, color: theme.colors.textSecondary },
    pillRow: { flexDirection: 'row' },
    openFailed: { gap: 12 },
    error: { ...kitType.small, color: theme.colors.danger },
    telephone: { ...kitType.subheading, color: theme.colors.text, fontVariant: ['tabular-nums'] },
  });
