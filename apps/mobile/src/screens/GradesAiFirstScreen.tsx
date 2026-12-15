import React, { useCallback, useMemo, useRef, useState } from 'react';
import { ScrollView, StyleSheet, Text, View } from 'react-native';
import { useFocusEffect, useNavigation, useRoute } from '@react-navigation/native';
import { useAuth } from '../state/auth';
import { usePermissions } from '../hooks/usePermissions';
import { theme } from '../ui/theme';
import { useThemeVersion } from '../ui/useThemeStyleSheet';
import { useTabBarContentBottomPadding } from '../ui/navigationTheme';
import { ActionPressable } from '../ui/interactive/ActionPressable';
import {
  ActionButton,
  EntryGroup,
  EntryRow,
  PageTitle,
  SegmentedTabs,
  StatePanel,
  kitSize,
  kitType,
} from '../ui/kit';
import { firebaseSource } from '../data/firebaseSource';
import type { Grade } from '../data/types';
import { safeNavigate } from '../utils/safeNavigate';
import { loadFailureOrLoginCopy } from '../utils/loadFailureCopy';

/** Right-hand value: the score as published, a letter/text result verbatim, or 尚未公布. */
export function gradeValue(grade: Grade): { text: string; published: boolean } {
  const score = grade.score ?? grade.finalScore ?? grade.grade;
  if (typeof score === 'number' && Number.isFinite(score)) return { text: String(score), published: true };
  if (grade.letterGrade?.trim()) return { text: grade.letterGrade.trim(), published: true };
  return { text: '尚未公布', published: false };
}

export function isOfficialGrade(grade: Grade): boolean {
  return grade.gradeSource === 'school-official' || grade.gradeSource === 'school-official-offline';
}

/** The semester of the most recently published record is 「本學期」. */
function currentSemesterOf(rows: readonly Grade[]): string | null {
  let latest: Grade | null = null;
  for (const row of rows) {
    if (!latest || Date.parse(row.publishedAt || '') > Date.parse(latest.publishedAt || '')) latest = row;
  }
  return latest?.semester ?? null;
}

export default function GradesAiFirstScreen() {
  useThemeVersion();
  const navigation = useNavigation();
  const route = useRoute();
  const requestedTab =
    route.params && typeof route.params === 'object' && 'tab' in route.params
      ? String((route.params as { tab?: unknown }).tab ?? '')
      : '';
  const bottomPadding = useTabBarContentBottomPadding();
  const auth = useAuth();
  const { isStudent } = usePermissions();
  const uid = auth.user?.uid;
  const schoolId = auth.profile?.uid === uid ? auth.profile?.schoolId : null;
  const scope = JSON.stringify([uid, schoolId]);
  const currentScope = useRef(scope);
  currentScope.current = scope;
  const generation = useRef(0);
  const [showAll, setShowAll] = useState(false);
  const [state, setState] = useState<{
    scope: string;
    rows: Grade[];
    loading: boolean;
    error: unknown | null;
  } | null>(null);
  const visible = state?.scope === scope ? state : null;
  const nonStudent = !!uid && !!auth.profile && !isStudent;
  const load = useCallback(async () => {
    const request = ++generation.current;
    setState({ scope, rows: [], loading: true, error: null });
    try {
      if (!uid || !schoolId || uid.startsWith('demo_')) throw new Error('missing-account');
      const rows = (await firebaseSource.listGrades(uid, undefined, schoolId)).filter(
        (grade) =>
          grade.userId === uid &&
          grade.schoolId === schoolId &&
          grade.publishedAt &&
          Number.isFinite(Date.parse(grade.publishedAt)) &&
          Date.parse(grade.publishedAt) <= Date.now(),
      );
      if (currentScope.current === scope && generation.current === request) {
        setState({ scope, rows, loading: false, error: null });
      }
    } catch (error) {
      if (currentScope.current === scope && generation.current === request) {
        setState({ scope, rows: [], loading: false, error });
      }
    }
  }, [uid, schoolId, scope]);
  useFocusEffect(
    useCallback(() => {
      if (requestedTab === 'feedback') {
        (
          navigation as { setParams?: (params: { tab?: string }) => void }
        ).setParams?.({ tab: undefined });
        safeNavigate(navigation, 'GradeFeedback');
        return undefined;
      }
      if (nonStudent) return undefined;
      void load();
      return () => {
        generation.current += 1;
      };
    }, [load, navigation, nonStudent, requestedTab]),
  );

  const semester = useMemo(() => currentSemesterOf(visible?.rows ?? []), [visible]);
  const semesterRows = (visible?.rows ?? []).filter(
    (row) => showAll || (row.semester ?? null) === semester,
  );
  const hasOtherSemesters = (visible?.rows ?? []).some((row) => (row.semester ?? null) !== semester);

  const openCreditPlanning = (screen?: string) =>
    safeNavigate(navigation, 'CreditAuditStack', screen ? { screen } : undefined);

  let body: React.ReactNode;
  if (nonStudent) {
    body = <StatePanel kind="unavailable" title="目前角色不顯示私人成績" />;
  } else if (!visible || visible.loading) {
    body = (
      <View
        accessible
        accessibilityRole="progressbar"
        accessibilityLabel="正在讀取成績"
        accessibilityState={{ busy: true }}
        style={styles(0).card}
      >
        {[0, 1, 2].map((index) => (
          <View key={index} style={styles(index).skeletonRow}>
            <View style={[styles(index).skeletonBar, { width: '46%' }]} />
            <View style={[styles(index).skeletonBar, { width: 36 }]} />
          </View>
        ))}
      </View>
    );
  } else if (visible.error) {
    body = (
      <StatePanel
        kind="error"
        title="成績讀取失敗"
        message={loadFailureOrLoginCopy(visible.error, '無法讀取成績，請確認登入狀態與網路後重試。')}
        secondaryAction={{ label: '重新讀取', onPress: () => void load() }}
      />
    );
  } else if (!semesterRows.length) {
    body = <StatePanel kind="empty" title="本學期還沒有已公布的成績" />;
  } else {
    body = (
      <View style={{ gap: 12 }}>
        <View style={styles(0).card} accessibilityLabel={showAll ? '全部學期成績' : `${semester ?? ''} 成績`}>
          {semesterRows.map((grade, index) => {
            const value = gradeValue(grade);
            const name = grade.courseName || '課程成績';
            return (
              <ActionPressable
                key={grade.id}
                pressScale={1}
                accessibilityRole="button"
                accessibilityLabel={`${name}，${value.text}`}
                accessibilityHint="開啟成績原始紀錄"
                onPress={() => safeNavigate(navigation, 'GradeRecordDetail', { grade })}
                style={({ pressed }) => [
                  styles(index).row,
                  pressed ? { backgroundColor: theme.colors.surface2 } : null,
                ]}
              >
                <Text numberOfLines={2} style={{ ...kitType.label, flex: 1, color: theme.colors.text }}>
                  {name}
                </Text>
                <Text
                  style={{
                    ...(value.published ? kitType.label : kitType.small),
                    fontWeight: value.published ? '700' : '400',
                    color: value.published ? theme.colors.text : theme.colors.textSecondary,
                    fontVariant: ['tabular-nums'],
                  }}
                >
                  {value.text}
                </Text>
              </ActionPressable>
            );
          })}
        </View>
        {hasOtherSemesters ? (
          <ActionButton
            label={showAll ? '只看本學期' : '全部學期'}
            variant="ghost"
            onPress={() => setShowAll((current) => !current)}
          />
        ) : null}
      </View>
    );
  }

  return (
    <ScrollView
      style={{ flex: 1, backgroundColor: theme.colors.bg }}
      contentContainerStyle={{
        paddingHorizontal: theme.layout.screenHorizontalPadding,
        paddingTop: 12,
        paddingBottom: bottomPadding,
        gap: 20,
      }}
    >
      <PageTitle title="成績" />
      <SegmentedTabs<'semester' | 'credits'>
        accessibilityLabel="成績檢視"
        tabs={[
          { id: 'semester', label: '本學期' },
          { id: 'credits', label: '學分規劃' },
        ]}
        selected="semester"
        onSelect={(id) => {
          if (id === 'credits') openCreditPlanning();
        }}
      />
      {body}
      <EntryGroup>
        <EntryRow
          icon="chatbox-ellipses-outline"
          name="作業評分與回饋"
          onPress={() => safeNavigate(navigation, 'GradeFeedback')}
        />
        <EntryRow icon="school-outline" name="學分規劃" onPress={() => openCreditPlanning()} />
        <EntryRow
          icon="checkmark-done-outline"
          name="學分採計核對"
          onPress={() => openCreditPlanning('CreditTranscriptReview')}
        />
        <EntryRow
          icon="flag-outline"
          name="提出課務申訴"
          onPress={() => safeNavigate(navigation, 'CourseAppeals')}
        />
      </EntryGroup>
    </ScrollView>
  );
}

function styles(index: number) {
  return {
    card: {
      borderRadius: kitSize.cardRadius,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: theme.colors.border,
      backgroundColor: theme.colors.surface,
      overflow: 'hidden' as const,
    },
    row: {
      minHeight: kitSize.entryRow,
      flexDirection: 'row' as const,
      alignItems: 'center' as const,
      gap: 12,
      paddingHorizontal: kitSize.cardPadding,
      paddingVertical: 12,
      borderTopWidth: index ? StyleSheet.hairlineWidth : 0,
      borderTopColor: theme.colors.separator,
    },
    skeletonRow: {
      minHeight: kitSize.entryRow,
      flexDirection: 'row' as const,
      alignItems: 'center' as const,
      justifyContent: 'space-between' as const,
      paddingHorizontal: kitSize.cardPadding,
      borderTopWidth: index ? StyleSheet.hairlineWidth : 0,
      borderTopColor: theme.colors.separator,
    },
    skeletonBar: { height: 14, borderRadius: 7, backgroundColor: theme.colors.surface2 },
  };
}
