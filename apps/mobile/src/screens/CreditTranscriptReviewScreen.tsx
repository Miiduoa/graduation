/**
 * 學分採計核對 (Figma M68; list LA258, diff LA260).
 *
 * Reads this account's grades, lets the student pick and classify passed courses,
 * then previews the change before one confirmed local write to the personal plan.
 */
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Alert, Pressable, ScrollView, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import {
  applyTranscriptReview, reviewTranscript, reviewedCreditTotals,
  suggestedTranscriptSelection, transcriptPlanOverlaps,
  type TranscriptInput, type TranscriptReviewRow, type TranscriptSelection,
  type TranscriptPlanChange,
} from '@campus/shared/src/creditTranscriptReview';
import { PLANNER_CATEGORIES, formatCredits, type CreditPlan, type PlannerCategory } from '@campus/shared/src/creditPlanner';
import { theme } from '../ui/theme';
import { useThemeMode } from '../state/theme';
import { useAuth } from '../state/auth';
import { useSchool } from '../state/school';
import { TAB_BAR_CONTENT_BOTTOM_PADDING } from '../ui/navigationTheme';
import {
  ActionButton,
  ButtonPair,
  EntryGroup,
  EntryRow,
  FieldInput,
  FieldPicker,
  PageTitle,
  SectionHeading,
  SegmentedTabs,
  StatePanel,
  StatusPill,
  SummaryCard,
  kitSize,
  kitType,
} from '../ui/kit';
import { loadCreditRecords } from './creditAudit/loadCreditRecords';
import { mobileCreditPlanKey, readMobileCreditPlan, replaceReviewedCreditPlan } from '../features/academics/creditPlanRepository';
import { OptionSheet } from './attendance/OptionSheet';

const MAX_REVIEW_AGE_MS = 10 * 60 * 1000;
const STALE_ERROR = '成績讀取已超過 10 分鐘，請重新讀取';
type Props = {
  navigation?: {
    goBack?: () => void;
    replace?: (name: string) => void;
    navigate?: (name: string) => void;
  };
};
type Snapshot = { rows: TranscriptInput[]; readAt: number; offline: boolean };
type Preview = { plan: CreditPlan; choices: Record<string, 'remove' | 'keep'> };
type Filter = 'all' | 'review' | 'selected';
const FILTERS: Array<{ id: Filter; label: string }> = [
  { id: 'all', label: '全部' },
  { id: 'review', label: '需核對' },
  { id: 'selected', label: '已選' },
];
const PASS_MARKS: Array<{ id: '60' | '70'; label: string }> = [
  { id: '60', label: '60 分' },
  { id: '70', label: '70 分' },
];
const TITLE = '學分採計核對';

function needsReview(row: TranscriptReviewRow): boolean {
  return row.duplicateCount > 1 || !row.eligible || row.category === 'other' || row.source === 'course';
}

function Page({ children }: { children: React.ReactNode }) {
  return (
    <ScrollView
      testID="credit-transcript-review"
      keyboardShouldPersistTaps="handled"
      style={{ flex: 1, backgroundColor: theme.colors.bg }}
      contentContainerStyle={{
        paddingHorizontal: theme.layout.screenHorizontalPadding,
        paddingTop: 20,
        paddingBottom: TAB_BAR_CONTENT_BOTTOM_PADDING + 24,
        gap: 16,
      }}
    >
      <PageTitle title={TITLE} />
      {children}
    </ScrollView>
  );
}

export default function CreditTranscriptReviewScreen({ navigation }: Props = {}) {
  useThemeMode();
  const { user, loading } = useAuth();
  const { school } = useSchool();
  if (loading || !school?.id) return <Page><StatePanel kind="loading" title="正在讀取成績…" /></Page>;
  if (!user?.uid) return <Page>
    <StatePanel
      kind="unavailable"
      title="請先登入校園帳號"
      primaryAction={navigation?.goBack ? { label: '返回', onPress: () => navigation.goBack?.() } : undefined}
    />
  </Page>;
  const scope = mobileCreditPlanKey(user.uid, school.id);
  return <Review key={scope} scope={scope} uid={user.uid} schoolId={school.id} navigation={navigation} />;
}

function Review({ scope, uid, schoolId, navigation }: {
  scope: string; uid: string; schoolId: string; navigation?: Props['navigation'];
}) {
  const t = theme.colors;
  const epoch = useRef(0);
  const lock = useRef(false);
  const [source, setSource] = useState<Snapshot | null>(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [passMark, setPassMark] = useState<number | null>(null);
  const [passSheet, setPassSheet] = useState(false);
  const [selected, setSelected] = useState<TranscriptSelection[]>([]);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [acknowledged, setAcknowledged] = useState(false);
  const [receipt, setReceipt] = useState<TranscriptPlanChange | null>(null);
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<Filter>('all');
  const [limit, setLimit] = useState(25);

  const reload = useCallback(async () => {
    const token = ++epoch.current;
    lock.current = false;
    setBusy(false); setLoading(true); setSource(null); setPreview(null); setError('');
    setSelected([]); setPassMark(null); setAcknowledged(false); setReceipt(null);
    try {
      const result = await loadCreditRecords({ uid, schoolId });
      if (token !== epoch.current) return;
      if (result.ok === false) throw new Error(result.errorMessage);
      if (result.grades.length > 2_000) throw new Error('成績筆數超出核對範圍，請先確認資料來源。');
      const rows: TranscriptInput[] = result.grades.map((grade) => ({
        id: grade.id, courseName: grade.courseName ?? '', courseCode: grade.courseCode,
        semester: grade.semester, courseType: grade.courseType, credits: grade.credits,
        score: grade.grade ?? grade.score, letterGrade: grade.letterGrade,
        source: grade.gradeSource === 'school-official' ? 'school' :
          grade.gradeSource === 'school-official-offline' ? 'school-cache' : 'course',
      }));
      setSource({ rows, readAt: result.readAt, offline: result.fromOfflineSchoolCache });
    } catch (failure) {
      if (token === epoch.current) setError(failure instanceof Error ? failure.message : '成績讀取失敗');
    } finally { if (token === epoch.current) setLoading(false); }
  }, [uid, schoolId]);
  useEffect(() => { void reload(); return () => { epoch.current += 1; }; }, [reload]);

  const review = useMemo(() => source && passMark !== null ? reviewTranscript(source.rows, passMark) : null, [source, passMark]);
  const totals = useMemo(() => {
    if (!review || !selected.length) return null;
    try { return reviewedCreditTotals(review, selected); } catch { return null; }
  }, [review, selected]);
  const overlaps = useMemo(() => preview && totals ? transcriptPlanOverlaps(preview.plan, totals) : [], [preview, totals]);
  const trimmedQuery = query.trim().toLocaleLowerCase();
  const visible = review?.rows.filter((row) => {
    const matched = `${row.name} ${row.code} ${row.semester}`.toLocaleLowerCase().includes(trimmedQuery);
    return matched && (filter === 'all' || (filter === 'selected' ? selected.some((item) => item.key === row.key) :
      needsReview(row)));
  }) ?? [];
  const pendingCount = review?.rows.filter(needsReview).length ?? 0;
  const fresh = () => Boolean(source && Date.now() >= source.readAt && Date.now() - source.readAt <= MAX_REVIEW_AGE_MS);
  function assertFresh() {
    if (fresh()) return true;
    setPreview(null); setAcknowledged(false);
    setError(STALE_ERROR);
    return false;
  }
  function toggle(row: TranscriptReviewRow) {
    if (busy || lock.current || !review || !row.eligible) return;
    if (selected.some((item) => item.key === row.key)) {
      setSelected((old) => old.filter((item) => item.key !== row.key)); return;
    }
    const duplicate = selected.find((item) => review.rows.find((entry) => entry.key === item.key)?.group === row.group);
    if (duplicate) {
      Alert.alert('請先核對重複課程', '這組同名或同課號紀錄已有選取項目。請先取消原項目，再選取這一筆。'); return;
    }
    setSelected((old) => [...old, { key: row.key, category: row.category }]);
  }
  async function preparePreview() {
    if (!review || !totals || busy || lock.current || !assertFresh()) return;
    const token = epoch.current;
    lock.current = true; setBusy(true); setError('');
    try {
      const plan = await readMobileCreditPlan(scope);
      if (token !== epoch.current || !assertFresh()) return;
      setPreview({ plan, choices: {} }); setAcknowledged(false);
    } catch (failure) {
      if (token === epoch.current) setError(failure instanceof Error ? failure.message : '無法讀取原規劃，沒有套用。');
    } finally { if (token === epoch.current) { lock.current = false; setBusy(false); } }
  }
  async function apply() {
    if (!review || !preview || !acknowledged || busy || lock.current || !assertFresh()) return;
    const token = epoch.current;
    lock.current = true; setBusy(true); setError('');
    try {
      const change = applyTranscriptReview(preview.plan, review, selected, preview.choices);
      await replaceReviewedCreditPlan(scope, preview.plan, change.next,
        () => token === epoch.current && fresh());
      if (token !== epoch.current) return;
      setReceipt(change); setPreview(null);
    } catch (failure) {
      if (token === epoch.current) setError(failure instanceof Error ? failure.message : '儲存失敗，原規劃仍保留。');
    } finally { if (token === epoch.current) { lock.current = false; setBusy(false); } }
  }

  if (loading) return <Page><StatePanel kind="loading" title="正在讀取成績…" /></Page>;
  if (receipt) return <Page>
    <StatePanel
      kind="done"
      title="已更新個人規劃"
      rows={[
        { label: '已確認合計', value: `${formatCredits(receipt.totals.credits)} 學分` },
        { label: '採計課程', value: `${receipt.totals.selectedCount} 門` },
        ...(receipt.removedCourseIds.length ? [{ label: '移除未來安排', value: `${receipt.removedCourseIds.length} 門` }] : []),
      ]}
      primaryAction={navigation?.replace ? { label: '查看學分規劃', onPress: () => navigation.replace?.('CreditPlanning') } : undefined}
    />
  </Page>;

  const errorPanel = error ? (
    <StatePanel
      kind="error"
      title={!source ? '成績讀取失敗' : error === STALE_ERROR ? '成績需要重新讀取' : '儲存失敗，原規劃仍保留。'}
      message={error}
      primaryAction={busy ? undefined : { label: '重新讀取成績', onPress: () => void reload() }}
      testID="credit-review-error"
    />
  ) : null;

  if (!source) return <Page>{errorPanel}</Page>;
  if (!source.rows.length) return <Page>
    {errorPanel}
    <StatePanel
      kind="empty"
      title="目前沒有可核對的成績"
      secondaryAction={{ label: '重新讀取成績', onPress: () => void reload() }}
    />
  </Page>;

  if (preview && totals) {
    const ready = !busy && acknowledged && !overlaps.some((course) => !preview.choices[course.id]);
    return <Page>
      {errorPanel}
      <SummaryCard
        title="核對採計更新"
        rows={[
          { label: '已確認合計', value: `${preview.plan.recognized || '未設定'} → ${formatCredits(totals.credits)} 學分` },
          ...PLANNER_CATEGORIES.map(({ key, label }) => ({
            label,
            value: `${preview.plan.categoryGoals[key].recognized || '未設定'} → ${formatCredits(totals.byCategory[key])}`,
          })),
        ]}
        testID="credit-review-diff"
      />
      {overlaps.length ? <>
        <SectionHeading title="未來規劃中相同課程" />
        {overlaps.map((course) => <SummaryCard key={course.id} title={course.name}
          rows={[{ label: '未來安排', value: `第 ${course.term} 學期・${course.credits} 學分` }]}>
          <EntryGroup>
            {([['remove', '移除這門已修課程的未來安排'], ['keep', '不同課程，保留未來安排']] as const).map(([choice, label]) =>
              <EntryRow key={choice} name={label} selected={preview.choices[course.id] === choice}
                disabled={busy} accessibilityLabel={`${label}：${course.name}`}
                onPress={() => setPreview({ ...preview, choices: { ...preview.choices, [course.id]: choice } })} />)}
          </EntryGroup>
        </SummaryCard>)}
      </> : null}
      <Pressable accessibilityRole="checkbox" accessibilityLabel="已核對來源、採計與重修規則，使用本次合計取代個人規劃"
        accessibilityState={{ checked: acknowledged, disabled: busy }} disabled={busy}
        onPress={() => setAcknowledged((value) => !value)}
        style={{ minHeight: 48, flexDirection: 'row', gap: 12, alignItems: 'center' }}>
        <Ionicons name={acknowledged ? 'checkbox' : 'square-outline'} color={t.accent} size={24} />
        <Text style={{ ...kitType.label, color: t.text, flex: 1 }}>已核對來源、採計與重修規則，使用本次合計取代個人規劃</Text>
      </Pressable>
      <ButtonPair>
        <ActionButton label="返回選取與分類" variant="secondary" disabled={busy}
          onPress={() => { setPreview(null); setAcknowledged(false); }} />
        <ActionButton label="確認套用" accessibilityLabel="確認套用" loading={busy}
          disabled={!ready} onPress={() => void apply()} testID="credit-review-apply" />
      </ButtonPair>
    </Page>;
  }

  const ambiguousPicked = review
    ? selected
      .map((item) => ({ item, row: review.rows.find((row) => row.key === item.key) }))
      .filter(({ item, row }) => row && (item.category === 'other' || row.duplicateCount > 1))
    : [];

  return <Page>
    {errorPanel}
    <SummaryCard
      title={review ? (pendingCount ? `${pendingCount} 門課待核對` : '成績已核對') : '選擇及格標準'}
      titleAccessory={source.offline ? <StatusPill label="離線副本" tone="warning" /> : undefined}
      testID="credit-review-summary"
    >
      <FieldPicker
        label="及格標準"
        value={passMark !== null ? `${passMark} 分` : undefined}
        placeholder="請選擇"
        disabled={busy}
        onPress={() => setPassSheet(true)}
        accessibilityHint="改變標準會清空目前選取"
        testID="credit-pass-mark"
      />
    </SummaryCard>
    {review ? <>
      <FieldInput
        label="搜尋課程或學期"
        accessibilityLabel="搜尋課程或學期"
        placeholder="課名、課號或學期"
        value={query}
        editable={!busy}
        onChangeText={(value) => { setQuery(value); setLimit(25); }}
      />
      <SegmentedTabs<Filter>
        tabs={FILTERS}
        selected={filter}
        onSelect={(id) => { setFilter(id); setLimit(25); }}
        accessibilityLabel="篩選核對課程"
      />
      {trimmedQuery ? <Text style={{ ...kitType.small, color: t.textSecondary }}>{visible.length} 筆結果</Text> : null}
      <ButtonPair>
        <ActionButton label="選取建議課程" variant="secondary" disabled={busy}
          accessibilityHint="只選校務來源、明確通過且沒有重複疑義的紀錄"
          onPress={() => setSelected((old) => [...old, ...suggestedTranscriptSelection(review).filter((item) => !old.some((current) => current.key === item.key))])} />
        <ActionButton label="取消全部選取" variant="ghost" disabled={busy || !selected.length} onPress={() => setSelected([])} />
      </ButtonPair>
      {visible.length ? <View style={{ backgroundColor: t.surface, borderRadius: kitSize.cardRadius, paddingHorizontal: 20, paddingVertical: 8 }}>
        {visible.slice(0, limit).map((row, index) => {
          const picked = selected.find((item) => item.key === row.key);
          return <View key={row.key} style={{ paddingVertical: 12, gap: 8,
            borderTopWidth: index ? 1 : 0, borderTopColor: t.separator }}>
            <Pressable accessibilityRole="checkbox" accessibilityLabel={`選取${row.name} ${row.semester}`}
              accessibilityHint={row.eligible ? undefined : row.reason}
              accessibilityState={{ checked: Boolean(picked), disabled: busy || !row.eligible }} disabled={busy || !row.eligible}
              onPress={() => toggle(row)} style={{ minHeight: 48, flexDirection: 'row', alignItems: 'center', gap: 12 }}>
              <Ionicons name={picked ? 'checkmark-circle' : 'ellipse-outline'} size={24} color={row.eligible ? t.accent : t.muted} />
              <View style={{ flex: 1, gap: 2 }}>
                <Text style={{ ...kitType.label, color: t.text }}>{row.name || '缺少名稱'}</Text>
                <Text style={{ ...kitType.small, color: t.textSecondary }}>{row.scoreLabel}</Text>
              </View>
              {row.duplicateCount > 1 ? <StatusPill label="同名重修" tone="warning" icon={null} /> :
                !row.eligible ? <StatusPill label="不可採計" tone="neutral" icon={null} /> : null}
              <Text style={{ ...kitType.label, color: t.text }}>{row.credits ?? '—'} 學分</Text>
            </Pressable>
            {picked ? <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
              {PLANNER_CATEGORIES.map(({ key, label }) => <Pressable key={key} accessibilityRole="radio"
                accessibilityLabel={`${row.name}分類${label}`} accessibilityState={{ checked: picked.category === key, disabled: busy }}
                disabled={busy} onPress={() => setSelected((old) => old.map((item) => item.key === row.key ? { ...item, category: key as PlannerCategory } : item))}
                style={{ paddingHorizontal: 16, minHeight: 44, justifyContent: 'center', borderRadius: kitSize.controlRadius,
                  backgroundColor: picked.category === key ? t.accentSoft : t.surface2 }}>
                <Text style={{ ...kitType.small, color: picked.category === key ? t.accent : t.text }}>{label}</Text>
              </Pressable>)}
            </View> : null}
          </View>;
        })}
      </View> : <StatePanel kind="empty" title="目前篩選沒有符合的紀錄" variant="plain" />}
      {visible.length > limit ? <ActionButton variant="ghost" label={`再顯示 ${Math.min(25, visible.length - limit)} 筆`} onPress={() => setLimit((value) => value + 25)} /> : null}
      {ambiguousPicked.map(({ row }) => row ? <StatePanel key={row.key} kind="pending" title={`${row.name}的分類待核對`} /> : null)}
      <ActionButton
        label={`採計已核對的 ${totals ? formatCredits(totals.credits) : '0'} 學分`}
        disabled={!totals || busy}
        loading={busy}
        onPress={() => void preparePreview()}
        testID="credit-review-preview"
      />
    </> : null}
    <ActionButton label="回到來源資料" variant="secondary" disabled={busy}
      onPress={() => navigation?.navigate ? navigation.navigate('CreditAuditInput') : navigation?.goBack?.()} />
    <OptionSheet
      visible={passSheet}
      title="及格標準"
      options={PASS_MARKS}
      selected={passMark !== null ? (String(passMark) as '60' | '70') : null}
      onSelect={(id) => { setPassMark(Number(id)); setSelected([]); setLimit(25); }}
      onClose={() => setPassSheet(false)}
      testID="credit-pass-mark-sheet"
    />
  </Page>;
}
