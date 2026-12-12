/**
 * 課務申訴 (Figma M52; record LA285, duplicate LA287, unconfirmed LA525).
 * Past appeals live in 申請進度 (M51); this screen is the form and its receipt.
 */
import React, { useCallback, useMemo, useRef, useState } from 'react';
import { ScrollView } from 'react-native';
import { useFocusEffect } from '@react-navigation/native';
import {
  appealSubmittedCopy,
  courseOfferingId,
  type AppealTeacherMap,
  type CourseAppeal,
  type PersonalCourse,
} from '@campus/shared';
import { theme } from '../ui/theme';
import { useThemeVersion } from '../ui/useThemeStyleSheet';
import { useTabBarContentBottomPadding } from '../ui/navigationTheme';
import {
  ActionButton,
  EntryGroup,
  EntryRow,
  FieldInput,
  FieldPicker,
  FieldTextarea,
  PageTitle,
  StatePanel,
  SummaryCard,
} from '../ui/kit';
import { useAuth } from '../state/auth';
import { useSchool } from '../state/school';
import {
  createCourseAppeal,
  listCourseAppeals,
  loadAppealTeacherStatus,
  loadPersonalTimetable,
  appealOfferingId,
} from '../services/personalTimetable';
import { rootNavigateNested } from '../app/rootNavigation';
import { safeNavigate } from '../utils/safeNavigate';
import { OptionSheet } from './attendance/OptionSheet';

type Category = 'attendance' | 'grade' | 'other';
const CATEGORIES: ReadonlyArray<{ id: Category; label: string }> = [
  { id: 'attendance', label: '出席紀錄' },
  { id: 'grade', label: '成績' },
  { id: 'other', label: '其他' },
];

type Params = {
  courseName?: unknown;
  category?: unknown;
  sessionId?: unknown;
  sessionDate?: unknown;
  recordedStatus?: unknown;
};
type Props = { navigation?: any; route?: { params?: Params } };

type Result =
  | { kind: 'sent'; courseName: string; title: string; offeringId: string }
  | { kind: 'duplicate' }
  | { kind: 'unconfirmed' };

function newRequestId() {
  return `appeal-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

function str(value: unknown, max = 120): string {
  return typeof value === 'string' ? value.trim().slice(0, max) : '';
}

function monthDay(iso: string): string {
  const millis = Date.parse(iso);
  if (!Number.isFinite(millis)) return '';
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: 'Asia/Taipei',
    month: 'numeric',
    day: 'numeric',
  }).formatToParts(new Date(millis));
  const get = (type: string) => parts.find((part) => part.type === type)?.value ?? '';
  return `${get('month')}/${get('day')}`;
}

export default function CourseAppealsScreen({ navigation, route }: Props = {}) {
  useThemeVersion();
  const bottomPadding = useTabBarContentBottomPadding();
  const auth = useAuth();
  const { school } = useSchool();
  const uid = auth.user?.uid;
  const schoolId = school?.id || 'pu';
  const params = route?.params ?? {};
  const presetCourse = str(params.courseName);
  const presetCategory = CATEGORIES.some((item) => item.id === params.category)
    ? (params.category as Category)
    : null;
  const sessionDay = monthDay(str(params.sessionDate, 40));
  const recordedStatus = str(params.recordedStatus, 20);
  const hasSession = !!str(params.sessionId, 256);

  const [items, setItems] = useState<CourseAppeal[]>([]);
  const [courses, setCourses] = useState<PersonalCourse[] | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);
  const [courseId, setCourseId] = useState('');
  const [category, setCategory] = useState<Category | null>(presetCategory);
  const [assigned, setAssigned] = useState<AppealTeacherMap>({});
  const [subject, setSubject] = useState('');
  const [body, setBody] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [sheet, setSheet] = useState<'course' | 'category' | null>(null);
  const [result, setResult] = useState<Result | null>(null);
  const requestId = useRef(newRequestId());

  const load = useCallback(async () => {
    if (!uid) return;
    const [rows, timetable] = await Promise.all([
      listCourseAppeals(schoolId, uid),
      loadPersonalTimetable(uid, schoolId),
    ]);
    const list = rows as CourseAppeal[];
    const usable = timetable.courses.filter((course) => course.name.trim());
    const offeringIds = [
      ...new Set([
        ...usable.map((course) => courseOfferingId(course)),
        ...list.map((item) => item.offeringId || '').filter(Boolean),
      ]),
    ];
    const status = await loadAppealTeacherStatus(schoolId, offeringIds);
    setItems(list);
    setCourses(usable);
    setAssigned(status);
    setLoadFailed(false);
    setCourseId(
      (current) => current || usable.find((course) => course.name === presetCourse)?.id || '',
    );
    return status;
  }, [uid, schoolId, presetCourse]);

  useFocusEffect(
    useCallback(() => {
      void load().catch(() => setLoadFailed(true));
    }, [load]),
  );

  const noCourses = courses !== null && courses.length === 0;
  const picked = courses?.find((course) => course.id === courseId);
  const composedTitle = useMemo(() => {
    if (category === 'other') return subject.trim();
    if (category === 'attendance') return `${sessionDay ? sessionDay + ' ' : ''}出席紀錄核對`;
    if (category === 'grade') return '成績核對';
    return '';
  }, [category, subject, sessionDay]);
  const teacherBound = picked ? assigned[appealOfferingId(picked)] === true : false;

  const submit = async () => {
    if (busy || !uid) return;
    if (!picked) {
      setError('請先選要申訴的課');
      return;
    }
    if (!category) {
      setError('請選擇申訴項目');
      return;
    }
    if (composedTitle.length < 4 || body.trim().length < 8) {
      setError('主旨至少四個字、說明至少八個字。');
      return;
    }
    const duplicate = items.some(
      (item) =>
        item.courseId === picked.id &&
        item.title.trim() === composedTitle &&
        (item.status === 'pending' || item.status === 'reviewing'),
    );
    if (duplicate) {
      setResult({ kind: 'duplicate' });
      return;
    }
    setError('');
    setBusy(true);
    try {
      await createCourseAppeal(
        {
          schoolId,
          studentUid: uid,
          courseId: picked.id,
          courseName: picked.name,
          offeringId: appealOfferingId(picked),
          title: composedTitle,
          body: body.trim(),
        },
        requestId.current,
        courses || undefined,
      );
    } catch {
      setBusy(false);
      setResult({ kind: 'unconfirmed' });
      return;
    }
    requestId.current = newRequestId();
    const offeringId = appealOfferingId(picked);
    const latest = await load().catch(() => null);
    if (latest) setAssigned(latest);
    setResult({ kind: 'sent', courseName: picked.name, title: composedTitle, offeringId });
    setSubject('');
    setBody('');
    setBusy(false);
  };

  const openProgress = () =>
    navigation ? safeNavigate(navigation, 'RequestProgress') : rootNavigateNested('學習', 'RequestProgress');
  const goBack = () => navigation?.goBack?.();

  const container = (children: React.ReactNode) => (
    <ScrollView
      testID="course-appeals-screen"
      keyboardShouldPersistTaps="handled"
      style={{ flex: 1, backgroundColor: theme.colors.bg }}
      contentContainerStyle={{
        paddingHorizontal: theme.layout.screenHorizontalPadding,
        paddingTop: 20,
        paddingBottom: bottomPadding,
        gap: 16,
      }}
    >
      <PageTitle title="課務申訴" />
      {children}
    </ScrollView>
  );

  if (!uid) {
    return container(<StatePanel kind="unavailable" title="請先登入校園帳號" />);
  }
  if (result?.kind === 'sent') {
    return container(
      <StatePanel
        kind="done"
        title="課務申訴紀錄"
        message={appealSubmittedCopy(result.offeringId, assigned)}
        rows={[
          { label: '課程', value: result.courseName },
          { label: '主旨', value: result.title },
          { label: '狀態', value: '待處理' },
        ]}
        primaryAction={{ label: '申請進度', onPress: openProgress }}
        secondaryAction={{ label: '新增申訴', onPress: () => setResult(null) }}
        testID="appeal-receipt"
      />,
    );
  }
  if (result?.kind === 'duplicate') {
    return container(
      <StatePanel
        kind="error"
        title="已有相同申訴"
        message="這門課有相同主旨的申訴尚未處理完成"
        primaryAction={{ label: '修改內容', onPress: () => setResult(null) }}
        secondaryAction={{ label: '查看原申訴', onPress: openProgress }}
      />,
    );
  }
  if (result?.kind === 'unconfirmed') {
    return container(
      <StatePanel
        kind="pending"
        title="申訴結果尚未確認"
        message="這次操作尚未確認完成"
        primaryAction={{ label: '重新讀取申訴', onPress: openProgress }}
        secondaryAction={{ label: '返回草稿', onPress: () => setResult(null) }}
      />,
    );
  }
  if (loadFailed && courses === null) {
    return container(
      <StatePanel
        kind="error"
        title="現在讀不到申訴"
        primaryAction={{
          label: '重新讀取',
          onPress: () => void load().catch(() => setLoadFailed(true)),
        }}
      />,
    );
  }
  if (noCourses) {
    return container(
      <StatePanel
        kind="empty"
        title="目前沒有可選的課程"
        primaryAction={{
          label: '去我的課表',
          onPress: () => rootNavigateNested('學習', 'PersonalTimetable'),
        }}
      />,
    );
  }

  return container(
    <>
      <FieldPicker
        label="課程"
        value={picked?.name}
        placeholder="請選擇課程"
        onPress={() => setSheet('course')}
        disabled={courses === null}
        testID="appeal-course"
      />
      <FieldPicker
        label="申訴項目"
        value={CATEGORIES.find((item) => item.id === category)?.label}
        placeholder="請選擇申訴項目"
        onPress={() => setSheet('category')}
        testID="appeal-category"
      />
      {category === 'attendance' && hasSession ? (
        <SummaryCard
          title={`${sessionDay ? sessionDay + ' ' : ''}課堂點名`}
          rows={[{ label: '目前紀錄', value: recordedStatus || '尚未確認' }]}
          testID="appeal-record"
        />
      ) : null}
      {category === 'other' ? (
        <FieldInput label="主旨" value={subject} onChangeText={setSubject} placeholder="主旨" />
      ) : null}
      <FieldTextarea
        label="申訴說明"
        value={body}
        onChangeText={setBody}
        placeholder="申訴說明"
        error={error || undefined}
        testID="appeal-body"
      />
      <SummaryCard
        rows={[
          {
            label: '處理對象',
            value: picked ? (teacherBound ? '此課程老師' : '學校') : '尚未選擇課程',
          },
          { label: '申請狀態', value: '尚未送出' },
        ]}
        testID="appeal-destination"
      />
      <ActionButton
        label={busy ? '送出中…' : '確認送出申訴'}
        onPress={() => void submit()}
        disabled={busy || !courseId || !category}
        loading={busy}
        testID="appeal-submit"
      />
      <ActionButton label="回到課程" variant="secondary" onPress={goBack} />
      <EntryGroup>
        <EntryRow name="申請進度" icon="document-text-outline" onPress={openProgress} />
      </EntryGroup>
      <OptionSheet
        visible={sheet === 'course'}
        title="課程"
        options={(courses ?? []).map((course) => ({ id: course.id, label: course.name }))}
        selected={courseId}
        onSelect={setCourseId}
        onClose={() => setSheet(null)}
        testID="appeal-course-sheet"
      />
      <OptionSheet<Category>
        visible={sheet === 'category'}
        title="申訴項目"
        options={CATEGORIES}
        selected={category}
        onSelect={setCategory}
        onClose={() => setSheet(null)}
        testID="appeal-category-sheet"
      />
    </>,
  );
}
