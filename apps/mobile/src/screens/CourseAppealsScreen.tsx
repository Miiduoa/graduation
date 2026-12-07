import React, { useCallback, useRef, useState } from 'react';
import { Alert, ScrollView, Text, TextInput, View } from 'react-native';
import { useFocusEffect } from '@react-navigation/native';
import {
  APPEAL_NEED_COURSE_COPY,
  APPEAL_STATUS_COPY,
  appealStatusDetail,
  appealSubmittedCopy,
  appealTimeValue,
  appealTopCard,
  courseOfferingId,
  type AppealTeacherMap,
  type AppealStatus,
  type CourseAppeal,
  type PersonalCourse,
} from '@campus/shared';
import { Screen, Button } from '../ui/components';
import { theme } from '../ui/theme';
import { useThemeVersion } from '../ui/useThemeStyleSheet';
import { ActionPressable } from '../ui/interactive/ActionPressable';
import { useHaptics } from '../ui/haptics';
import { RowsSkeleton } from './campusServices/ServiceSkeletons';
import { StatusLine, type StatusTone } from './detailParts';
import { useAuth } from '../state/auth';
import { useSchool } from '../state/school';
import {
  createCourseAppeal,
  listCourseAppeals,
  loadAppealTeacherStatus,
  loadPersonalTimetable,
  withdrawCourseAppeal,
  appealOfferingId,
} from '../services/personalTimetable';
import { rootNavigateNested } from '../app/rootNavigation';

function newRequestId() {
  return `appeal-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

type Notice = { text: string; tone: StatusTone };

export default function CourseAppealsScreen() {
  useThemeVersion();
  const haptics = useHaptics();
  const auth = useAuth();
  const { school } = useSchool();
  const uid = auth.user?.uid;
  const schoolId = school?.id || 'pu';
  const [items, setItems] = useState<CourseAppeal[]>([]);
  const [courses, setCourses] = useState<PersonalCourse[] | null>(null);
  const [courseId, setCourseId] = useState('');
  const [assigned, setAssigned] = useState<AppealTeacherMap>({});
  const [title, setTitle] = useState('');
  const [body, setBody] = useState('');
  const [notice, setNotice] = useState<Notice | null>(null);
  // A failed first read is an error with a retry, never an empty course list.
  const [loadFailed, setLoadFailed] = useState(false);
  const [busy, setBusy] = useState(false);
  const requestId = useRef(newRequestId());

  const load = useCallback(async () => {
    if (!uid) return;
    const [rows, timetable] = await Promise.all([
      listCourseAppeals(schoolId, uid),
      loadPersonalTimetable(uid, schoolId),
    ]);
    const list = rows as CourseAppeal[];
    list.sort(
      (a, b) =>
        appealTimeValue(b.updatedAt || b.createdAt) - appealTimeValue(a.updatedAt || a.createdAt),
    );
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
    return status;
  }, [uid, schoolId]);

  const reload = useCallback(() => {
    void load().catch(() => setLoadFailed(true));
  }, [load]);

  useFocusEffect(reload);

  // Until the first read lands there is no list to sum up: "目前沒有申訴" would
  // claim an empty list while it is loading or after it failed.
  const top = courses !== null ? appealTopCard(items, assigned) : null;
  const noCourses = courses !== null && courses.length === 0;
  const picked = courses?.find((course) => course.id === courseId);

  const submit = async () => {
    if (busy || !uid) return;
    if (!picked) {
      setNotice({
        tone: 'danger',
        text: noCourses ? APPEAL_NEED_COURSE_COPY : '請先選要申訴的課。',
      });
      return;
    }
    if (title.trim().length < 4 || body.trim().length < 8) {
      setNotice({ tone: 'danger', text: '主旨至少四個字、說明至少八個字。' });
      return;
    }
    const duplicate = items.some(
      (item) =>
        item.courseId === picked.id &&
        item.title.trim() === title.trim() &&
        (item.status === 'pending' || item.status === 'reviewing'),
    );
    if (duplicate) {
      setNotice({ tone: 'warning', text: '這門課已經有一樣主旨的申訴還沒處理完。' });
      return;
    }
    haptics.commit();
    setBusy(true);
    setNotice(null);
    try {
      await createCourseAppeal(
        {
          schoolId,
          studentUid: uid,
          courseId: picked.id,
          courseName: picked.name,
          offeringId: appealOfferingId(picked),
          title: title.trim(),
          body: body.trim(),
        },
        requestId.current,
        courses || undefined,
      );
      requestId.current = newRequestId();
      setTitle('');
      setBody('');
      setCourseId('');
    } catch {
      // The same request id is kept, so pressing again cannot file a second appeal.
      haptics.warning();
      setNotice({ tone: 'danger', text: '這次沒有送出，內容已保留，請再試一次。' });
      setBusy(false);
      return;
    }
    // 送出成功（包括連按時第一下已經送到）：看這門課有沒有對應老師再決定怎麼說
    haptics.success();
    const offeringId = appealOfferingId(picked);
    const latest = await load().catch(() => null);
    setNotice({ tone: 'success', text: appealSubmittedCopy(offeringId, latest || assigned) });
    setBusy(false);
  };

  const withdraw = (item: CourseAppeal) => {
    Alert.alert('撤回申訴', `撤回後「${item.title}」不會再被處理。`, [
      { text: '取消', style: 'cancel' },
      {
        text: '撤回',
        style: 'destructive',
        onPress: () => {
          haptics.destructive();
          void withdrawCourseAppeal(item.id).then(
            () => {
              // The withdrawal was accepted; a failed list refresh must not undo that message.
              setNotice({ tone: 'muted', text: '申訴已撤回。' });
              void load().catch(() => undefined);
            },
            () => {
              haptics.warning();
              setNotice({ tone: 'warning', text: '尚未確認申訴已撤回，請重新整理後再確認。' });
            },
          );
        },
      },
    ]);
  };

  const sectionTitle = { ...theme.typography.h3, color: theme.colors.text };
  const muted = { ...theme.typography.bodySmall, color: theme.colors.muted };

  return (
    <Screen title="課程申訴" noPadding>
      <ScrollView
        contentContainerStyle={{
          paddingHorizontal: theme.layout.screenHorizontalPadding,
          paddingTop: theme.space.md,
          paddingBottom: theme.space.xl,
          gap: theme.space.md,
        }}
        keyboardShouldPersistTaps="handled"
      >
        {top ? (
          <View style={{ gap: theme.space.xs }}>
            <Text
              accessibilityRole="header"
              style={{ ...theme.typography.title3, color: theme.colors.text }}
            >
              {top.title}
            </Text>
            <Text style={muted}>{top.body}</Text>
          </View>
        ) : null}
        {notice ? <StatusLine tone={notice.tone}>{notice.text}</StatusLine> : null}
        {!uid ? (
          <Text style={muted}>請先登入再送出申訴。</Text>
        ) : loadFailed && courses === null ? (
          <View style={{ gap: theme.space.sm }}>
            <StatusLine tone="danger">無法讀取申訴與課表，請再試一次。</StatusLine>
            <Button text="重新讀取" kind="primary" onPress={reload} />
          </View>
        ) : courses === null ? (
          <RowsSkeleton label="正在讀取申訴與課表" rows={3} />
        ) : noCourses ? (
          <View style={{ gap: theme.space.sm }}>
            <Text style={muted}>{APPEAL_NEED_COURSE_COPY}</Text>
            <Button
              text="去我的課表"
              onPress={() => {
                rootNavigateNested('學習', 'PersonalTimetable');
              }}
            />
          </View>
        ) : (
          <View style={{ gap: theme.space.sm }}>
            <Text accessibilityRole="header" style={sectionTitle}>
              選一門課
            </Text>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: theme.space.sm }}>
              {courses.map((course) => {
                const active = course.id === courseId;
                return (
                  <ActionPressable
                    key={course.id}
                    accessibilityRole="button"
                    accessibilityState={{ selected: active }}
                    onPress={() => {
                      if (active) return;
                      haptics.selection();
                      setCourseId(course.id);
                    }}
                    style={({ pressed }) => ({
                      paddingHorizontal: theme.space.md,
                      minHeight: 44,
                      justifyContent: 'center',
                      borderRadius: theme.radius.md,
                      borderWidth: 1,
                      borderColor: active ? theme.colors.accent : theme.colors.separator,
                      backgroundColor: active
                        ? theme.colors.accentSoft
                        : pressed
                          ? theme.colors.surfaceInteractive
                          : 'transparent',
                    })}
                  >
                    <Text
                      style={{
                        ...theme.typography.bodySmall,
                        color: theme.colors.text,
                        fontWeight: active ? '600' : '400',
                      }}
                    >
                      {course.name}
                    </Text>
                  </ActionPressable>
                );
              })}
            </View>
            <TextInput
              placeholder="主旨"
              accessibilityLabel="申訴主旨"
              placeholderTextColor={theme.colors.muted}
              value={title}
              onChangeText={setTitle}
              editable={!busy}
              style={fieldStyle()}
            />
            <TextInput
              placeholder="說明（至少八個字）"
              accessibilityLabel="申訴說明"
              placeholderTextColor={theme.colors.muted}
              value={body}
              onChangeText={setBody}
              editable={!busy}
              multiline
              style={[fieldStyle(), { minHeight: 96, textAlignVertical: 'top' }]}
            />
            <Button
              text={busy ? '正在送出…' : '送出'}
              kind="primary"
              disabled={busy || !courseId}
              onPress={() => void submit()}
            />
          </View>
        )}
        {items.length > 0 ? (
          <Text accessibilityRole="header" style={sectionTitle}>
            我的申訴
          </Text>
        ) : null}
        {items.map((item) => {
          const copy = APPEAL_STATUS_COPY[(item.status as AppealStatus) || 'pending'];
          return (
            <View
              key={item.id}
              style={{
                padding: theme.space.md,
                gap: theme.space.xs,
                borderWidth: 1,
                borderColor: theme.colors.separator,
                borderRadius: theme.radius.md,
                backgroundColor: theme.colors.surface,
              }}
            >
              <Text style={{ ...theme.typography.label, color: theme.colors.text }}>
                {item.courseName} · {copy.label}
              </Text>
              <Text style={muted}>{appealStatusDetail(item, assigned)}</Text>
              {item.teacherNote ? <Text style={muted}>老師說：{item.teacherNote}</Text> : null}
              {item.status === 'pending' ? (
                <Button
                  text="撤回"
                  kind="ghost"
                  size="small"
                  accessibilityLabel={`撤回申訴：${item.title}`}
                  onPress={() => withdraw(item)}
                />
              ) : null}
            </View>
          );
        })}
      </ScrollView>
    </Screen>
  );
}

function fieldStyle() {
  return {
    ...theme.typography.body,
    borderWidth: 1,
    borderColor: theme.colors.separator,
    borderRadius: theme.radius.md,
    paddingHorizontal: theme.space.md,
    paddingVertical: theme.space.sm,
    minHeight: 44,
    color: theme.colors.text,
    backgroundColor: theme.colors.surface,
  };
}
