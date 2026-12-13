import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Text, TextInput, View } from 'react-native';
import { materialFailureMessage } from '@campus/shared/src/materialAccess';
import { useTheme } from '../../state/theme';
import {
  ActionButton,
  FieldInput,
  SectionHeading,
  StatePanel,
  SummaryCard,
  TaskCard,
  kitType,
} from '../../ui/kit';
import { materialMatchesQuery } from './materialDiscovery';
import {
  crossCourseSearchCopy,
  readSearchRound,
  startMaterialSearch,
  type MaterialSearchClient,
  type SearchCourse,
} from './crossCourseMaterials';

export function useCourseSearchState() {
  const [query, setQuery] = useState('');
  const [submitted, setSubmitted] = useState('');
  const [courses, setCourses] = useState<SearchCourse[] | null>(null);
  return { query, setQuery, submitted, setSubmitted, courses, setCourses };
}

export function CrossCourseMaterialSearch({
  classes,
  open,
  active = true,
  state,
  join,
}: {
  active?: boolean;
  state?: ReturnType<typeof useCourseSearchState>;
  join?(): void;
  classes: MaterialSearchClient;
  open(courseId: string, materialId: string): void;
}) {
  const theme = useTheme();
  const localState = useCourseSearchState();
  const { query, setQuery, submitted, setSubmitted, courses, setCourses } = state ?? localState;
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const epoch = useRef(0);
  const locked = useRef(false);
  const input = useRef<TextInput>(null);
  useEffect(
    () => () => {
      epoch.current += 1;
    },
    [],
  );
  const latest = useRef(courses);
  latest.current = courses;
  useLayoutEffect(() => {
    if (active && latest.current) void search(true, undefined, true);
    return () => {
      epoch.current += 1;
      locked.current = false;
      setBusy(false);
    };
    // 搜尋恢復時重新驗權，輸入與進度變動不重啟請求。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active]);
  async function search(more = false, onlyCourseId?: string, validateOnly = false) {
    if (!active || locked.current || (!more && !query.trim())) return;
    locked.current = true;
    const run = ++epoch.current;
    const cancelled = () => run !== epoch.current;
    const publish = (next: SearchCourse[]) => {
      if (!cancelled()) setCourses(next);
    };
    setBusy(true);
    setError('');
    if (!more) {
      setSubmitted(query.trim());
      setCourses(null);
    }
    try {
      const result =
        more && courses
          ? await readSearchRound(classes, courses, cancelled, publish, onlyCourseId, validateOnly)
          : await startMaterialSearch(classes, cancelled, publish);
      if (!cancelled()) setCourses(result);
    } catch (failure) {
      if (!cancelled()) setError(materialFailureMessage(failure));
    } finally {
      if (!cancelled()) {
        setBusy(false);
        locked.current = false;
      }
    }
  }
  function clearSearch() {
    epoch.current += 1;
    locked.current = false;
    setBusy(false);
    setError('');
    setCourses(null);
    setSubmitted('');
    setQuery('');
    input.current?.focus();
  }
  const hits = (active ? courses ?? [] : []).flatMap((course) =>
    course.items
      .filter((item) =>
        materialMatchesQuery({ ...item, body: `${course.title}\n${item.body}` }, submitted),
      )
      .map((item) => ({ course, item })),
  );
  const failed = (courses ?? []).filter((course) => course.error);
  const incomplete = (courses ?? []).some((course) => !course.complete);
  const doneCount = (courses ?? []).filter((course) => course.complete).length;
  const progressRows = courses
    ? [
        { label: '目前搜尋', value: submitted },
        { label: '完成課數', value: `${doneCount}／${courses.length}` },
      ]
    : [];
  const resetQuery = () => {
    setQuery('');
  };
  return (
    <View style={{ gap: 16 }}>
      <SectionHeading title="跨課找教材" />
      <FieldInput
        ref={input}
        label="教材、單元或課名"
        accessibilityLabel="跨課教材關鍵字"
        accessibilityHint="只搜尋你已加入的未封存課程"
        maxLength={120}
        placeholder="例如：期中複習"
        value={query}
        onChangeText={setQuery}
        returnKeyType="search"
        onSubmitEditing={() => void search()}
      />
      <ActionButton
        label="搜尋教材"
        disabled={busy || !query.trim()}
        onPress={() => void search()}
      />
      {query || submitted ? (
        <ActionButton variant="ghost" label="清除關鍵字" onPress={clearSearch} />
      ) : null}
      {submitted ? (
        <Text style={{ ...kitType.small, color: theme.colors.textSecondary }}>目前搜尋：{submitted}</Text>
      ) : null}
      {busy ? (
        <View accessibilityLiveRegion="polite">
          <StatePanel kind="loading" title="正在搜尋，結果還沒搜完…" />
        </View>
      ) : null}
      {error ? (
        <StatePanel
          kind="error"
          title="教材目錄暫時讀不到"
          message={error}
          rows={[
            { label: '搜尋關鍵字', value: submitted || query.trim() },
            { label: '資料狀態', value: '尚未取得' },
          ]}
          primaryAction={{ label: '再次搜尋', onPress: () => void search(Boolean(courses)) }}
        />
      ) : null}
      {courses && !courses.length ? (
        <StatePanel
          kind="empty"
          title="目前沒有可搜尋的課程"
          message="目前沒有可搜尋的課程，請加入未封存的課程。"
          rows={[{ label: '搜尋範圍', value: '已加入的未封存課程' }]}
          primaryAction={join ? { label: '加入課程', onPress: join } : undefined}
        />
      ) : null}
      {courses && courses.length ? (
        <>
          <SummaryCard
            title={
              failed.length === 1
                ? '有一門課尚未搜尋完成'
                : incomplete
                  ? '還有課程尚未搜完'
                  : hits.length
                    ? '跨課教材搜尋結果'
                    : '這次搜尋沒有相符教材'
            }
            rows={[
              ...progressRows,
              { label: '結果', value: crossCourseSearchCopy(courses, hits.length) },
            ]}
          />
          {failed.map((course) => (
            <StatePanel
              key={course.id}
              kind={course.error === CURSOR_STUCK ? 'pending' : 'error'}
              title={course.error === CURSOR_STUCK ? '教材分頁暫時停住' : `${course.title}：尚未搜完`}
              message={course.error ?? undefined}
              rows={[
                { label: '受影響課程', value: course.title },
                { label: '狀態', value: '尚未搜完', tone: 'warning' },
              ]}
              primaryAction={{
                label: `重試${course.title}`,
                onPress: () => void search(true, course.id),
              }}
            />
          ))}
          {hits.length ? (
            <View style={{ gap: 12 }}>
              {hits.map(({ course, item }) => (
                <TaskCard
                  key={`${course.id}:${item.id}`}
                  title={item.title}
                  meta={`${course.title}・${item.unitTitle ?? '尚未分類'}`}
                  accessibilityLabel={`${item.title}，${course.title}，${item.unitTitle ?? '尚未分類'}`}
                  onPress={() => open(course.id, item.id)}
                />
              ))}
            </View>
          ) : null}
          {incomplete ? (
            <ActionButton
              variant="secondary"
              label="繼續搜尋／重試未完成課程"
              disabled={busy}
              onPress={() => void search(true)}
            />
          ) : null}
          <ActionButton
            variant="ghost"
            label={hits.length || incomplete ? '修改關鍵字' : '換個關鍵字'}
            disabled={busy}
            onPress={resetQuery}
          />
        </>
      ) : null}
    </View>
  );
}

const CURSOR_STUCK = '教材分頁暫時卡住了，請重試這門課。';
