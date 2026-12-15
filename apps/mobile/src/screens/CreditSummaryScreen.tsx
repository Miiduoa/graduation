/**
 * M25 學分規劃：已取得學分、各分類還需要的學分與規劃入口。
 * 數字只來自這個帳號／學校的修課紀錄與使用者自己儲存的學分規劃；
 * 不把參考模型當成使用者的畢業門檻。
 */
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ScrollView, StyleSheet, Text, View } from 'react-native';
import { useFocusEffect } from '@react-navigation/native';
import {
  PLANNER_CATEGORIES,
  formatCredits,
  parseCredits,
  type CreditPlan,
} from '@campus/shared/src/creditPlanner';
import { useAuth } from '../state/auth';
import { useSchool } from '../state/school';
import type { Grade } from '../data/types';
import { theme } from '../ui/theme';
import { useThemeVersion } from '../ui/useThemeStyleSheet';
import { useTabBarContentBottomPadding } from '../ui/navigationTheme';
import { ContextActions } from '../ui/ContextActions';
import {
  ActionButton,
  EntryGroup,
  EntryRow,
  PageTitle,
  SectionHeading,
  StatePanel,
  kitSize,
  kitType,
} from '../ui/kit';
import { computeCreditTotals } from './creditAudit/creditMath';
import { loadCreditRecords } from './creditAudit/loadCreditRecords';
import {
  mobileCreditPlanKey,
  readMobileCreditPlan,
} from '../features/academics/creditPlanRepository';

type NavigationLike = {
  navigate?: (name: string, params?: unknown) => void;
  goBack?: () => void;
};

type Props = {
  navigation?: NavigationLike;
};

export default function CreditSummaryScreen(props: Props) {
  useThemeVersion();
  const navigation = props.navigation;
  const bottomPadding = useTabBarContentBottomPadding();
  const auth = useAuth();
  const { school } = useSchool();
  const uid = auth.user?.uid ?? null;
  const schoolId = school.id;

  const [grades, setGrades] = useState<Grade[] | null>(null);
  const [plan, setPlan] = useState<CreditPlan | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  const requestGen = useRef(0);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      requestGen.current += 1;
    };
  }, []);

  const load = useCallback(async () => {
    const gen = ++requestGen.current;
    setLoading(true);

    const [result, savedPlan] = await Promise.all([
      loadCreditRecords({ uid, schoolId }),
      // A missing or unreadable plan only hides the goal-based parts.
      readMobileCreditPlan(mobileCreditPlanKey(uid, schoolId)).catch(() => null),
    ]);

    if (!mountedRef.current || gen !== requestGen.current) return;

    setPlan(savedPlan);
    if (result.ok === false) {
      setError(result.errorMessage);
      setGrades([]);
      setLoading(false);
      return;
    }

    setGrades(result.grades);
    setError(null);
    setLoading(false);
  }, [uid, schoolId]);

  useFocusEffect(
    useCallback(() => {
      setGrades(null);
      setError(null);
      void load();
      return () => {
        requestGen.current += 1;
      };
    }, [load]),
  );

  // 學校／帳號切換時立即清掉上一份私人資料（即使尚未 focus 回調）
  useEffect(() => {
    setGrades(null);
    setPlan(null);
    setError(null);
    setLoading(true);
  }, [uid, schoolId]);

  const transcriptTotal = useMemo(
    () => computeCreditTotals(grades || [], null).totalEarned,
    [grades],
  );
  const planRecognized = plan ? parseCredits(plan.recognized) : null;
  const target = plan ? parseCredits(plan.target) : null;
  // Confirmed-acceptable credits from the plan; otherwise passed credits from the transcript.
  const earned = planRecognized ?? transcriptTotal;
  const remainingRows = plan
    ? PLANNER_CATEGORIES.flatMap(({ key, label }) => {
        const goal = plan.categoryGoals[key];
        const goalTarget = parseCredits(goal.target);
        if (goalTarget === null) return [];
        const confirmed = parseCredits(goal.recognized) ?? 0;
        const remaining = Number(Math.max(0, goalTarget - confirmed).toFixed(2));
        return remaining > 0 ? [{ key, label, remaining }] : [];
      })
    : [];
  const hasCategoryGoals = !!plan && PLANNER_CATEGORIES.some(
    ({ key }) => parseCredits(plan.categoryGoals[key].target) !== null,
  );
  const hasRecords = (grades?.length || 0) > 0 || planRecognized !== null;
  const showLoading = loading || grades === null;
  const go = (name: string) => navigation?.navigate?.(name);

  let body: React.ReactNode;
  if (showLoading) {
    body = (
      <View
        accessible
        accessibilityRole="progressbar"
        accessibilityLabel="正在讀取學分"
        accessibilityState={{ busy: true }}
        style={[cardStyle(), { gap: 12 }]}
      >
        <View style={[skeleton(), { width: 88 }]} />
        <View style={[skeleton(), { width: 140, height: 36 }]} />
        <View style={[skeleton(), { width: '100%', height: 8 }]} />
      </View>
    );
  } else if (error) {
    body = (
      <StatePanel
        kind="error"
        title="學分讀取失敗"
        message={error}
        secondaryAction={{ label: '重新讀取', onPress: () => void load() }}
      />
    );
  } else if (!hasRecords) {
    body = (
      <StatePanel
        kind="empty"
        title="尚無修課紀錄"
        primaryAction={{
          label: '從成績帶入',
          onPress: () => go('CreditTranscriptReview'),
        }}
        secondaryAction={{ label: '新增第一門課程', onPress: () => go('CreditAuditInput') }}
      />
    );
  } else {
    const ratio = target && target > 0 ? Math.min(1, earned / target) : 0;
    body = (
      <>
        <View
          style={[cardStyle(), { gap: 8 }]}
          accessible
          accessibilityLabel={
            target !== null
              ? `已取得學分，${formatCredits(earned)} / ${formatCredits(target)}`
              : `已取得學分，${formatCredits(earned)}`
          }
        >
          <Text style={{ ...kitType.small, color: theme.colors.textSecondary }}>已取得學分</Text>
          <Text
            style={{
              fontSize: 40,
              lineHeight: 50,
              fontWeight: '700',
              color: theme.colors.text,
              fontVariant: ['tabular-nums'],
            }}
          >
            {target !== null ? `${formatCredits(earned)} / ${formatCredits(target)}` : formatCredits(earned)}
          </Text>
          {target !== null ? (
            <View
              style={{
                height: 8,
                borderRadius: 4,
                backgroundColor: theme.colors.surface2,
                overflow: 'hidden',
              }}
            >
              <View
                style={{
                  width: `${Math.round(ratio * 100)}%`,
                  height: '100%',
                  backgroundColor: theme.colors.accent,
                }}
              />
            </View>
          ) : (
            <ActionButton label="設定目標" variant="ghost" onPress={() => go('CreditPlanning')} />
          )}
        </View>
        {hasCategoryGoals ? (
          remainingRows.length ? (
            <View style={{ gap: 8 }}>
              <SectionHeading title="還需要" />
              <View style={cardStyle(0)}>
                {remainingRows.map((row, index) => (
                  <View
                    key={row.key}
                    accessible
                    accessibilityLabel={`${row.label}，還需要 ${formatCredits(row.remaining)} 學分`}
                    style={{
                      minHeight: kitSize.entryRow,
                      flexDirection: 'row',
                      alignItems: 'center',
                      paddingHorizontal: kitSize.cardPadding,
                      borderTopWidth: index ? StyleSheet.hairlineWidth : 0,
                      borderTopColor: theme.colors.separator,
                    }}
                  >
                    <Text style={{ ...kitType.label, flex: 1, color: theme.colors.text }}>{row.label}</Text>
                    <Text style={{ ...kitType.small, color: theme.colors.textSecondary }}>
                      {formatCredits(row.remaining)} 學分
                    </Text>
                  </View>
                ))}
              </View>
            </View>
          ) : null
        ) : (
          <EntryGroup>
            <EntryRow icon="options-outline" name="設定分類門檻" onPress={() => go('CreditPlanning')} />
          </EntryGroup>
        )}
      </>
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
      <PageTitle title="學分規劃" />
      <ContextActions screen="credits" />
      {body}
      <EntryGroup>
        <EntryRow
          icon="checkmark-done-outline"
          name="逐科核對採計"
          disabled={!uid || auth.loading}
          accessibilityHint={!uid ? '登入後才能核對自己的成績' : undefined}
          onPress={() => go('CreditTranscriptReview')}
        />
        <EntryRow icon="calendar-outline" name="下一學期規劃" onPress={() => go('CreditPlanning')} />
        <EntryRow icon="list-outline" name="各學期明細" onPress={() => go('CreditAuditLegacy')} />
      </EntryGroup>
    </ScrollView>
  );
}

function cardStyle(padding: number = kitSize.cardPadding) {
  return {
    padding,
    borderRadius: kitSize.cardRadius,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: theme.colors.border,
    backgroundColor: theme.colors.surface,
    overflow: 'hidden' as const,
  };
}

function skeleton() {
  return { height: 14, borderRadius: 7, backgroundColor: theme.colors.surface2 };
}
