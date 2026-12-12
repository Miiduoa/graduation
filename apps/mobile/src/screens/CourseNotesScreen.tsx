import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  Share,
  Text,
  TextInput,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { usePreventRemove, type NavigationAction } from '@react-navigation/native';
import * as Crypto from 'expo-crypto';
import {
  courseNotesShareText,
  courseNotesStorageKey,
  CourseNoteConflictError,
  type CourseNote,
  type CourseNotesScope,
  type CourseNotesSource,
} from '@campus/shared/src/courseNotes';
import { useAuth } from '../state/auth';
import { useOptionalSchool } from '../state/school';
import { Button } from '../ui/components';
import { theme } from '../ui/theme';
import { useThemeVersion } from '../ui/useThemeStyleSheet';
import { listNativeCourseNotes, writeNativeCourseNote } from '../services/courseNotes';

type Navigation = {
  goBack?: () => void;
  dispatch?: (action: NavigationAction) => void;
  addListener?: (event: 'focus', cb: () => void) => () => void;
};
type Props = {
  navigation?: Navigation;
  route?: {
    params?: {
      courseId?: string | number;
      courseName?: string;
      source?: CourseNotesSource;
      ownerId?: string;
      schoolId?: string;
    };
  };
};
export default function CourseNotesScreen({ navigation, route }: Props) {
  useThemeVersion();
  const auth = useAuth();
  const school = useOptionalSchool();
  const p = route?.params;
  const source = p?.source ?? 'school-group';
  const courseId =
    typeof p?.courseId === 'string' ||
    (typeof p?.courseId === 'number' && Number.isSafeInteger(p.courseId))
      ? String(p.courseId)
      : '';
  const ownerId = auth.user?.uid;
  const schoolId = school?.selectionReady ? school.schoolId : null;
  if (auth.loading || !school?.selectionReady) return <Text>正在確認筆記範圍…</Text>;
  if (
    !ownerId ||
    auth.tokenExpired ||
    !schoolId ||
    ['all', 'personal'].includes(schoolId) ||
    !courseId.trim() ||
    [ownerId, courseId, schoolId].some((v) => v.trim() !== v) ||
    source !== 'school-group' ||
    (p?.ownerId && p.ownerId !== ownerId) ||
    (p?.schoolId && p.schoolId !== schoolId)
  )
    return (
      <View style={{ padding: 24, gap: 16 }}>
        <Text>請從目前帳號與學校的課程開啟筆記。</Text>
        <Button text="返回課程" onPress={() => navigation?.goBack?.()} />
      </View>
    );
  const scope = { source, courseId, ownerId, schoolId };
  return (
    <VerifiedCourseNotes
      key={courseNotesStorageKey(scope)}
      scope={scope}
      courseName={p?.courseName || '課程筆記'}
      navigation={navigation}
    />
  );
}
type Page = 'list' | 'edit' | 'filter' | 'delete' | 'share' | 'failed' | 'leave';
type Draft = { id: string; text: string; original: CourseNote | null };
export function VerifiedCourseNotes({
  scope,
  courseName,
  navigation,
  onClose,
  isCurrent,
  embedded = false,
}: {
  scope: CourseNotesScope;
  courseName: string;
  navigation?: Navigation;
  onClose?: () => void;
  isCurrent?: () => boolean;
  embedded?: boolean;
}) {
  const [notes, setNotes] = useState<CourseNote[] | null>(null);
  const [readError, setReadError] = useState(false);
  const [page, setPage] = useState<Page>('list');
  const [draft, setDraft] = useState<Draft | null>(null);
  const [tag, setTag] = useState('');
  const [busy, setBusy] = useState(false);
  const [conflict, setConflict] = useState(false);
  const [message, setMessage] = useState('');
  const [backup, setBackup] = useState(false);
  const live = useRef(false),
    locked = useRef(false),
    run = useRef(0),
    leaveAction = useRef<NavigationAction | null>(null);
  const [allowLeave, setAllowLeave] = useState(false);
  const dirty = !!draft && draft.text !== (draft.original?.text ?? '');
  const { source, ownerId, schoolId, courseId } = scope;
  useLayoutEffect(() => {
    live.current = true;
    return () => {
      live.current = false;
    };
  }, []);
  const reread = useCallback(async () => {
    const id = ++run.current;
    setReadError(false);
    try {
      const next = await listNativeCourseNotes({ source, ownerId, schoolId, courseId });
      if (live.current && id === run.current) setNotes(next);
    } catch {
      if (live.current && id === run.current) {
        setReadError(true);
        setNotes(null);
      }
    }
  }, [source, ownerId, schoolId, courseId]);
  useEffect(() => {
    void reread();
    return navigation?.addListener?.('focus', () => {
      if (!locked.current) void reread();
    });
  }, [navigation, reread]);
  usePreventRemove(!allowLeave && (dirty || busy), ({ data }) => {
    if (locked.current) return;
    leaveAction.current = data.action;
    setPage('leave');
  });
  useEffect(() => {
    if (allowLeave && leaveAction.current) {
      const action = leaveAction.current;
      leaveAction.current = null;
      navigation?.dispatch?.(action);
    }
  }, [allowLeave, navigation]);
  function list() {
    setDraft(null);
    setMessage('');
    setBackup(false);
    setConflict(false);
    setPage('list');
  }
  function edit(note: CourseNote | null) {
    setDraft({ id: note?.id ?? Crypto.randomUUID(), text: note?.text ?? '', original: note });
    setMessage('');
    setConflict(false);
    setPage('edit');
  }
  function cancel() {
    leaveAction.current = null;
    if (dirty) setPage('leave');
    else list();
  }
  const canAct = () => live.current && (!isCurrent || isCurrent());
  async function persist(mode: 'save' | 'remove' | 'copy') {
    if (!draft || locked.current || !canAct()) return;
    locked.current = true;
    setBusy(true);
    setMessage('');
    run.current++;
    const id = mode === 'copy' ? Crypto.randomUUID() : draft.id;
    const expected = mode === 'copy' ? null : (draft.original?.updatedAt ?? null);
    try {
      const input =
        mode === 'remove' && draft.original
          ? { id, expectedUpdatedAt: draft.original.updatedAt }
          : { id, text: draft.text, expectedUpdatedAt: expected };
      const next = await writeNativeCourseNote(scope, input, canAct);
      if (!live.current) return;
      setNotes(next);
      if (tag && !next.some((n) => n.tags.includes(tag))) setTag('');
      list();
    } catch (error) {
      if (!live.current) return;
      setConflict(error instanceof CourseNoteConflictError);
      if (mode === 'remove') {
        setMessage('筆記尚未刪除，請核對目前內容再試。');
      } else {
        setPage('failed');
      }
    } finally {
      locked.current = false;
      if (live.current) setBusy(false);
    }
  }
  const shareText =
    backup && draft
      ? courseNotesShareText(courseName, [draft])
      : courseNotesShareText(courseName, notes || []);
  async function share() {
    if (locked.current || !canAct()) return;
    locked.current = true;
    setBusy(true);
    setMessage('');
    try {
      await Share.share({ message: shareText });
    } catch (error) {
      if (live.current && (error as { name?: string })?.name !== 'AbortError')
        setMessage('無法開啟分享選單，請再試一次。');
    } finally {
      locked.current = false;
      if (live.current) setBusy(false);
    }
  }
  const tags = [...new Set((notes || []).flatMap((n) => n.tags))];
  const filtered = (notes || []).filter((n) => !tag || n.tags.includes(tag));
  const title =
    page === 'edit'
      ? draft?.original
        ? '編輯課程筆記'
        : '新增課程筆記'
      : page === 'filter'
        ? '依標籤查看'
        : page === 'delete'
          ? '刪除這則筆記'
          : page === 'share'
            ? '分享課程筆記'
            : page === 'failed'
              ? '筆記尚未儲存'
              : page === 'leave'
                ? '保留筆記草稿'
                : notes?.length === 0
                  ? '尚未有課程筆記'
                  : courseName;
  const textStyle = { color: theme.colors.text, fontSize: 16 };
  const box = {
    backgroundColor: theme.colors.surface,
    borderRadius: theme.radius.lg,
    padding: 16,
    gap: 10,
  };
  const action = (
    text: string,
    onPress: () => void,
    kind: 'primary' | 'secondary' | 'danger' = 'secondary',
    disabled = false,
  ) => <Button key={text} text={text} kind={kind} disabled={busy || disabled} onPress={onPress} />;
  function primaryAction() {
    if (page === 'list' && notes) {
      return action(notes.length ? '新增筆記' : '新增第一則筆記', () => edit(null), 'primary');
    }
    if (page === 'edit' && draft) {
      return action(
        draft.original ? '儲存修改' : '儲存筆記',
        () => void persist('save'),
        'primary',
        !draft.text.trim(),
      );
    }
    if (page === 'filter') return action('完成', () => setPage('list'), 'primary');
    if (page === 'delete') return action('刪除筆記', () => void persist('remove'), 'danger');
    if (page === 'share') return action('開啟分享選單', () => void share(), 'primary');
    if (page === 'failed')
      return conflict
        ? action('另存新筆記', () => void persist('copy'), 'primary')
        : action('重新儲存', () => void persist('save'), 'primary');
    if (page === 'leave')
      return action(
        '繼續編輯',
        () => {
          leaveAction.current = null;
          setPage('edit');
        },
        'primary',
      );
    return null;
  }
  const footer = primaryAction();
  const frameStyle = { padding: theme.layout.screenHorizontalPadding, gap: 14 };
  const Container = embedded ? View : ScrollView;
  const containerProps = embedded
    ? { style: frameStyle }
    : {
        style: { flex: 1 },
        keyboardShouldPersistTaps: 'handled' as const,
        contentContainerStyle: frameStyle,
      };
  return (
    <KeyboardAvoidingView
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      style={{ flex: 1, backgroundColor: theme.colors.bg }}
    >
      <Container {...containerProps}>
        <Text accessibilityRole="header" style={{ ...textStyle, fontSize: 24, fontWeight: '700' }}>
          {title}
        </Text>
        {message ? (
          <Text accessibilityRole="alert" style={{ color: theme.colors.danger }}>
            {message}
          </Text>
        ) : null}
        {page === 'list' &&
          (notes === null ? (
            readError ? (
              <>
                <Text style={textStyle}>無法讀取課程筆記。</Text>
                {action('重新讀取', () => void reread())}
              </>
            ) : (
              <ActivityIndicator accessibilityLabel="載入課程筆記" />
            )
          ) : notes.length === 0 ? (
            <>{action('返回課程', () => (onClose ? onClose() : navigation?.goBack?.()))}</>
          ) : (
            <>
              {filtered.map((n) => (
                <Pressable
                  key={n.id}
                  accessibilityRole="button"
                  onPress={() => edit(n)}
                  style={box}
                >
                  <Text numberOfLines={2} style={textStyle}>
                    {n.text.split('\n')[0]}
                  </Text>
                  <Text style={{ color: theme.colors.textSecondary }}>
                    {new Date(n.updatedAt).toLocaleString('zh-TW')}
                  </Text>
                </Pressable>
              ))}
              {action('返回課程', () => (onClose ? onClose() : navigation?.goBack?.()))}
              {action('標籤篩選', () => setPage('filter'))}
              {action('匯出筆記', () => {
                setBackup(false);
                setPage('share');
              })}
            </>
          ))}
        {draft && page === 'edit' && (
          <>
            <View style={box}>
              <Text style={textStyle}>筆記內容 *</Text>
              <TextInput
                accessibilityLabel="筆記內容"
                editable={!busy}
                multiline
                value={draft.text}
                onChangeText={(text) => setDraft({ ...draft, text })}
                style={{
                  ...textStyle,
                  minHeight: 112,
                  textAlignVertical: 'top',
                  borderWidth: 1,
                  borderColor: theme.colors.border,
                  borderRadius: theme.radius.md,
                  padding: 12,
                }}
              />
            </View>
            {draft.original && action('刪除筆記', () => setPage('delete'), 'danger')}
            {action('取消', cancel)}
          </>
        )}
        {page === 'filter' && (
          <>
            <Text style={textStyle}>標籤</Text>
            {['', ...tags].map((t) => (
              <Pressable
                key={t}
                accessibilityRole="button"
                accessibilityState={{ selected: t === tag }}
                onPress={() => setTag(t)}
                style={box}
              >
                <Text style={textStyle}>{t || '全部'}</Text>
              </Pressable>
            ))}
            {filtered.map((n) => (
              <Text style={textStyle} key={n.id} numberOfLines={2}>
                {n.text.split('\n')[0]}
              </Text>
            ))}
          </>
        )}
        {draft && page === 'delete' && (
          <>
            <Text style={textStyle}>筆記</Text>
            <Text style={textStyle}>{draft.original?.text}</Text>
            {action('保留', () => {
              setMessage('');
              setPage('edit');
            })}
          </>
        )}
        {draft && page === 'failed' && (
          <>
            <View style={box}>
              <Text style={textStyle}>{draft.text}</Text>
              <Text style={textStyle}>
                {conflict ? '這則筆記已有更新。' : '本機儲存未完成。請保留目前文字後再試。'}
              </Text>
            </View>
            {action('分享文字備份', () => {
              setBackup(true);
              setPage('share');
            })}
            {action('繼續編輯', () => setPage('edit'))}
          </>
        )}
        {page === 'share' && (
          <>
            <Text style={textStyle}>分享內容</Text>
            <Text selectable style={[box, textStyle]}>
              {shareText}
            </Text>
            {action('返回筆記', () => {
              setMessage('');
              setPage(backup ? 'failed' : 'list');
            })}
          </>
        )}
        {draft && page === 'leave' && (
          <>
            <Text style={textStyle}>未儲存內容</Text>
            <Text selectable style={[box, textStyle]}>
              {draft.text}
            </Text>
            {action(
              '放棄修改',
              () => {
                if (leaveAction.current) setAllowLeave(true);
                list();
              },
              'danger',
            )}
          </>
        )}
      </Container>
      {footer && (
        <SafeAreaView
          edges={embedded ? [] : ['bottom']}
          style={{ backgroundColor: theme.colors.bg }}
        >
          <View
            style={{ paddingHorizontal: theme.layout.screenHorizontalPadding, paddingVertical: 12 }}
          >
            {footer}
          </View>
        </SafeAreaView>
      )}
    </KeyboardAvoidingView>
  );
}
