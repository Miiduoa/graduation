import React, { useCallback, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  KeyboardAvoidingView,
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useFocusEffect, useNavigation } from '@react-navigation/native';
import { useAuth } from '../state/auth';
import { useSchool } from '../state/school';
import { useUnsavedQuizExit } from '../hooks/useUnsavedQuizExit';
import { useDataSource } from '../hooks/useDataSource';
import type { Question, Quiz, Submission } from '../data/types';
import { publishedAssignmentGrade } from '../data/assignmentGrade';
import { theme } from '../ui/theme';
import { useThemeVersion } from '../ui/useThemeStyleSheet';
import { ActionPressable } from '../ui/interactive/ActionPressable';
import { useHaptics } from '../ui/haptics';
import { FadeIn } from '../ui/motion';
import { CoursePageSkeleton, StatusLine } from './detailParts';

type RouteProps = {
  route?: {
    params?: {
      groupId?: string;
      courseSpaceId?: string;
      courseId?: string;
      quizId?: string;
      assignmentId?: string;
      hwId?: string;
    };
  };
};

function asText(value: unknown, fallback = ''): string {
  return typeof value === 'string' ? value : fallback;
}

export function QuizTakingScreen(props: RouteProps) {
  useThemeVersion();
  const auth = useAuth();
  const { school } = useSchool();
  const params = props.route?.params ?? {};
  const groupId = asText(params.groupId || params.courseSpaceId || params.courseId);
  const quizId = asText(params.quizId || params.assignmentId || params.hwId);
  const uid = auth.user?.uid ?? '';
  const schoolId = auth.profile?.schoolId;
  return (
    <QuizAttempt
      key={JSON.stringify([uid, school.id, schoolId, groupId, quizId])}
      uid={uid}
      schoolId={schoolId}
      groupId={groupId}
      quizId={quizId}
    />
  );
}

function QuizAttempt({
  uid,
  schoolId,
  groupId,
  quizId,
}: {
  uid: string;
  schoolId?: string;
  groupId: string;
  quizId: string;
}) {
  useThemeVersion();
  const haptics = useHaptics();
  const navigation = useNavigation();
  const ds = useDataSource();
  const mounted = useRef(false);
  const readVersion = useRef(0);
  const sending = useRef(false);
  useLayoutEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [quiz, setQuiz] = useState<Quiz | null>(null);
  const [savedAnswers, setSavedAnswers] = useState<Record<string, string | string[]>>({});
  const [savedText, setSavedText] = useState('');
  const [edits, setEdits] = useState<Record<string, string>>({});
  const [submittedAt, setSubmittedAt] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [grade, setGrade] = useState(publishedAssignmentGrade(null));
  // Inline notices replace blocking dialogs; only a receipt from the write path counts as sent.
  const [submitNotice, setSubmitNotice] = useState<{
    tone: 'danger' | 'warning';
    text: string;
  } | null>(null);
  const [justSubmitted, setJustSubmitted] = useState(false);

  const load = useCallback(async () => {
    if (sending.current) return;
    const version = ++readVersion.current;
    const current = () => mounted.current && version === readVersion.current;
    setLoading(true);
    setError('');
    try {
      if (!groupId || !quizId) throw new Error('找不到這份評量。');
      if (!uid) throw new Error('請先登入。');
      const [row, submission] = await Promise.all([
        ds.getQuiz(quizId, uid, groupId, schoolId),
        ds.getSubmission(quizId, uid, groupId) as Promise<Submission | null>,
      ]);
      if (!current()) return;
      if (!row) throw new Error('找不到這份評量，或你尚未加入這門課。');
      setQuiz(row);
      const already = asText(submission?.submittedAt) || null;
      setSubmittedAt(already);
      setGrade(publishedAssignmentGrade(submission as unknown as Record<string, unknown>));
      const recordedAnswers = (submission as { answers?: Record<string, string | string[]> } | null)
        ?.answers;
      setSavedAnswers(
        recordedAnswers && typeof recordedAnswers === 'object' ? recordedAnswers : {},
      );
      setSavedText(asText(submission?.content));
      if (already) setEdits({});
    } catch (e) {
      if (current()) setError(String((e as Error)?.message ?? e));
    } finally {
      if (current()) setLoading(false);
    }
  }, [ds, groupId, quizId, schoolId, uid]);

  useFocusEffect(
    useCallback(() => {
      void load();
      return () => {
        readVersion.current++;
      };
    }, [load]),
  );

  const questions = quiz?.questions ?? [];
  const answers: Record<string, string | string[]> = {};
  for (const { id } of questions) {
    const value = edits[id] ?? savedAnswers[id];
    if (Array.isArray(value) ? value.length : value?.trim()) answers[id] = value;
  }
  const freeText = edits.response ?? savedText;
  const dirty = questions.length
    ? questions.some(({ id }) => edits[id] !== undefined && edits[id] !== (savedAnswers[id] ?? ''))
    : freeText !== savedText;
  useUnsavedQuizExit(!submittedAt && dirty, submitting, edits);
  const overdue = useMemo(() => {
    if (!quiz?.dueAt) return false;
    const due = quiz.dueAt instanceof Date ? quiz.dueAt : new Date(quiz.dueAt);
    return Number.isFinite(due.getTime()) && due.getTime() < Date.now();
  }, [quiz]);

  const editAnswer = (questionId: string, value: string) => {
    if (sending.current) return;
    const original = questions.length ? (savedAnswers[questionId] ?? '') : savedText;
    setEdits((current) => {
      if (value !== original) return { ...current, [questionId]: value };
      const next = { ...current };
      delete next[questionId];
      return next;
    });
  };

  const handleSubmit = async () => {
    if (sending.current || submittedAt || loading || error) return;
    const payload =
      questions.length > 0 ? answers : freeText.trim() ? { response: freeText.trim() } : {};
    if (Object.keys(payload).length === 0) {
      haptics.warning();
      setSubmitNotice({ tone: 'danger', text: '還沒有作答內容；請先作答再繳交。' });
      return;
    }
    haptics.commit();
    setSubmitNotice(null);
    sending.current = true;
    setSubmitting(true);
    try {
      const receipt = await ds.submitQuiz({
        courseSpaceId: groupId,
        quizId,
        userId: uid,
        content: questions.length > 0 ? '' : freeText.trim(),
        answers: payload,
      });
      if (!mounted.current) return;
      if (!receipt?.submittedAt) throw new Error('missing receipt');
      // The write path returned a receipt: only now is the attempt shown as handed in.
      haptics.success();
      setJustSubmitted(true);
      setSubmittedAt(receipt.submittedAt);
    } catch {
      if (mounted.current) {
        haptics.warning();
        // The write may or may not have reached the server: keep the draft and the action.
        setSubmitNotice({
          tone: 'warning',
          text: '尚未確認評量已繳交，作答已保留，請再試一次。',
        });
      }
    } finally {
      sending.current = false;
      if (mounted.current) setSubmitting(false);
    }
  };

  return (
    <KeyboardAvoidingView
      style={{ flex: 1, backgroundColor: theme.colors.bg }}
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}
    >
      <ScrollView
        contentContainerStyle={{
          paddingHorizontal: theme.layout.screenHorizontalPadding,
          paddingTop: theme.space.md,
          paddingBottom: theme.space.xxl,
        }}
        keyboardShouldPersistTaps="handled"
      >
        <View
          style={{
            paddingBottom: theme.space.md,
            borderBottomWidth: StyleSheet.hairlineWidth,
            borderBottomColor: theme.colors.separator,
          }}
        >
          <Text
            accessibilityRole="header"
            style={{ ...theme.typography.title3, color: theme.colors.text }}
          >
            {quiz?.title ?? '課程評量'}
          </Text>
          {quiz?.description ? (
            <Text
              style={{
                ...theme.typography.bodySmall,
                marginTop: theme.space.sm,
                color: theme.colors.textSecondary,
              }}
            >
              {quiz.description}
            </Text>
          ) : null}
          {overdue ? (
            <StatusLine tone="danger" live={false} style={{ marginTop: theme.space.sm }}>
              已截止
            </StatusLine>
          ) : null}
        </View>

        {loading ? (
          <View style={{ marginHorizontal: -theme.layout.screenHorizontalPadding }}>
            <CoursePageSkeleton
              label="正在讀取評量"
              heading={false}
              groups={2}
              rows={2}
              leading={false}
            />
          </View>
        ) : error ? (
          <View style={{ marginTop: theme.space.md, gap: theme.space.sm }}>
            <StatusLine tone="danger">{error}</StatusLine>
            <ActionPressable
              onPress={() => void load()}
              accessibilityRole="button"
              style={({ pressed }) => ({
                alignSelf: 'flex-start',
                minHeight: 44,
                paddingHorizontal: theme.space.md,
                justifyContent: 'center',
                borderRadius: theme.radius.md,
                borderWidth: 1,
                borderColor: theme.colors.border,
                backgroundColor: pressed ? theme.colors.surfaceInteractive : theme.colors.surface,
              })}
            >
              <Text style={{ ...theme.typography.label, color: theme.colors.text }}>重新讀取</Text>
            </ActionPressable>
          </View>
        ) : submittedAt ? (
          <FadeIn
            disabled={!justSubmitted}
            style={{
              marginTop: theme.space.md,
              backgroundColor: theme.colors.surface,
              borderRadius: theme.radius.lg,
              borderWidth: 1,
              borderColor: theme.colors.border,
              padding: theme.space.md,
              gap: theme.space.md,
            }}
          >
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: theme.space.sm }}>
              <Text
                accessibilityRole="header"
                style={{ ...theme.typography.label, color: theme.colors.success }}
              >
                已繳交
              </Text>
            </View>
            {justSubmitted ? (
              <StatusLine tone="success">這份評量已寫入繳交紀錄。</StatusLine>
            ) : null}
            {questions.length > 0 ? (
              questions.map((question, idx) => (
                <View
                  key={question.id}
                  style={{
                    paddingTop: idx === 0 ? 0 : theme.space.md,
                    borderTopWidth: idx === 0 ? 0 : StyleSheet.hairlineWidth,
                    borderTopColor: theme.colors.separator,
                  }}
                >
                  <Text
                    style={{ ...theme.typography.bodySmall, color: theme.colors.textSecondary }}
                  >
                    {question.prompt}
                    {'\n'}
                    {formatAnswer(answers[question.id])}
                  </Text>
                </View>
              ))
            ) : (
              <Text style={{ ...theme.typography.bodySmall, color: theme.colors.textSecondary }}>
                {freeText || '（無文字內容）'}
              </Text>
            )}
            {grade ? (
              <View
                accessibilityLabel="作業評分"
                style={{
                  paddingTop: theme.space.md,
                  borderTopWidth: StyleSheet.hairlineWidth,
                  borderTopColor: theme.colors.separator,
                }}
              >
                <Text style={{ ...theme.typography.label, color: theme.colors.text }}>
                  教師已評分：{grade.score}
                  {quiz?.points != null ? ` / ${quiz.points}` : ''} 分
                </Text>
                {grade.feedback ? (
                  <Text
                    style={{
                      ...theme.typography.bodySmall,
                      marginTop: theme.space.xs,
                      color: theme.colors.textSecondary,
                    }}
                  >
                    {grade.feedback}
                  </Text>
                ) : null}
              </View>
            ) : null}
            {justSubmitted ? (
              <ActionPressable
                accessibilityRole="button"
                onPress={() => {
                  if (mounted.current && navigation.isFocused()) navigation.goBack();
                }}
                style={({ pressed }) => ({
                  alignSelf: 'flex-start',
                  minHeight: 44,
                  paddingHorizontal: theme.space.md,
                  justifyContent: 'center',
                  borderRadius: theme.radius.md,
                  borderWidth: 1,
                  borderColor: theme.colors.border,
                  backgroundColor: pressed ? theme.colors.surfaceInteractive : theme.colors.surface,
                })}
              >
                <Text style={{ ...theme.typography.label, color: theme.colors.text }}>返回</Text>
              </ActionPressable>
            ) : null}
          </FadeIn>
        ) : (
          <View style={{ marginTop: theme.space.md, gap: theme.space.lg }}>
            {questions.length > 0 ? (
              questions.map((question, idx) => (
                <View
                  key={question.id}
                  style={{
                    paddingTop: idx === 0 ? 0 : theme.space.md,
                    borderTopWidth: idx === 0 ? 0 : StyleSheet.hairlineWidth,
                    borderTopColor: theme.colors.separator,
                  }}
                >
                  <QuestionField
                    question={question}
                    value={edits[question.id] ?? savedAnswers[question.id]}
                    disabled={submitting}
                    onChange={(value) => editAnswer(question.id, value)}
                  />
                </View>
              ))
            ) : (
              <View>
                <Text
                  style={{
                    ...theme.typography.label,
                    color: theme.colors.text,
                    marginBottom: theme.space.sm,
                  }}
                >
                  作答內容
                </Text>
                <TextInput
                  value={freeText}
                  editable={!submitting}
                  onChangeText={(value) => editAnswer('response', value)}
                  placeholder="依教師說明作答"
                  placeholderTextColor={theme.colors.muted}
                  multiline
                  accessibilityLabel="作答內容"
                  style={{
                    backgroundColor: theme.colors.surface,
                    color: theme.colors.text,
                    borderRadius: theme.radius.md,
                    padding: theme.space.md,
                    minHeight: 140,
                    ...theme.typography.bodySmall,
                    textAlignVertical: 'top',
                    borderWidth: 1,
                    borderColor: theme.colors.border,
                  }}
                />
              </View>
            )}
            {submitNotice ? (
              <StatusLine tone={submitNotice.tone}>{submitNotice.text}</StatusLine>
            ) : null}
            <ActionPressable
              onPress={handleSubmit}
              disabled={submitting}
              accessibilityRole="button"
              accessibilityLabel="繳交評量"
              accessibilityState={{ disabled: submitting, busy: submitting }}
              style={({ pressed }) => ({
                minHeight: 48,
                flexDirection: 'row',
                gap: theme.space.sm,
                justifyContent: 'center',
                alignItems: 'center',
                borderRadius: theme.radius.md,
                backgroundColor: submitting
                  ? theme.colors.disabledBg
                  : pressed
                    ? theme.colors.accentHover
                    : theme.colors.accent,
              })}
            >
              {submitting ? <ActivityIndicator color={theme.colors.disabledText} /> : null}
              <Text
                style={{
                  ...theme.typography.label,
                  color: submitting ? theme.colors.disabledText : theme.colors.onAccent,
                }}
              >
                {submitting
                  ? '正在繳交…'
                  : submitNotice?.tone === 'warning'
                    ? '重新繳交'
                    : '繳交評量'}
              </Text>
            </ActionPressable>
          </View>
        )}
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

function formatAnswer(value: string | string[] | undefined) {
  if (Array.isArray(value)) return value.join('、') || '（未作答）';
  return value?.trim() || '（未作答）';
}

function QuestionField({
  question,
  value,
  disabled,
  onChange,
}: {
  question: Question;
  value: string | string[] | undefined;
  disabled: boolean;
  onChange: (value: string) => void;
}) {
  const haptics = useHaptics();
  const selected = typeof value === 'string' ? value : '';
  const promptStyle = {
    ...theme.typography.callout,
    fontWeight: '600' as const,
    color: theme.colors.text,
    marginBottom: theme.space.sm,
  };
  if (question.type === 'short_answer' || question.type === 'essay') {
    return (
      <View>
        <Text style={promptStyle}>{question.prompt}</Text>
        <TextInput
          editable={!disabled}
          value={selected}
          onChangeText={onChange}
          multiline={question.type === 'essay'}
          placeholderTextColor={theme.colors.muted}
          accessibilityLabel={question.prompt}
          style={{
            backgroundColor: theme.colors.surface,
            color: theme.colors.text,
            borderRadius: theme.radius.md,
            paddingHorizontal: theme.space.md,
            paddingVertical: theme.space.sm,
            ...theme.typography.bodySmall,
            minHeight: question.type === 'essay' ? 120 : 44,
            textAlignVertical: 'top',
            borderWidth: 1,
            borderColor: theme.colors.border,
          }}
        />
      </View>
    );
  }
  return (
    <View>
      <Text style={promptStyle}>{question.prompt}</Text>
      <View style={{ gap: theme.space.sm }}>
        {(question.options ?? []).map((option) => {
          const active = selected === option.value;
          return (
            // Full-width options only change their background when pressed.
            <ActionPressable
              key={option.id}
              disabled={disabled}
              pressScale={1}
              accessibilityState={{ disabled, selected: active }}
              onPress={() => {
                if (!active) haptics.selection();
                onChange(option.value);
              }}
              accessibilityRole="button"
              accessibilityLabel={option.label}
              style={({ pressed }) => ({
                minHeight: 44,
                flexDirection: 'row',
                alignItems: 'center',
                gap: theme.space.sm,
                paddingHorizontal: theme.space.md,
                paddingVertical: theme.space.sm,
                borderRadius: theme.radius.md,
                borderWidth: 1,
                borderColor: active ? theme.colors.accent : theme.colors.border,
                backgroundColor: active
                  ? theme.colors.accentSoft
                  : pressed && !disabled
                    ? theme.colors.surfaceInteractive
                    : theme.colors.surface,
              })}
            >
              <Text
                style={{
                  ...theme.typography.bodySmall,
                  flex: 1,
                  color: theme.colors.text,
                  fontWeight: active ? '600' : '400',
                }}
              >
                {option.label}
              </Text>
              {/* The selection is announced; the mark keeps it visible without relying on colour. */}
              <Ionicons
                name={active ? 'checkmark-circle' : 'ellipse-outline'}
                size={20}
                color={active ? theme.colors.accent : theme.colors.border}
                accessible={false}
              />
            </ActionPressable>
          );
        })}
      </View>
    </View>
  );
}

export default QuizTakingScreen;
