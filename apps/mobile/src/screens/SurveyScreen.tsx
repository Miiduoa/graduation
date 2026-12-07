/**
 * Survey Screen — TronClass 問卷本地化
 *
 * 支援題型：單選 / 複選 / 文字 / 量表 (1-5)
 * 提交後寫 TronClass，並紀錄 companion signal。
 */
import React, { useState } from 'react';
import {
  ScrollView,
  View,
  Text,
  TextInput,
  KeyboardAvoidingView,
  Platform,
  StyleSheet,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useNavigation } from '@react-navigation/native';

import { theme } from '../ui/theme';
import { useThemeVersion } from '../ui/useThemeStyleSheet';
import { ActionPressable } from '../ui/interactive/ActionPressable';
import { useHaptics } from '../ui/haptics';
import { FadeIn } from '../ui/motion';
import { StatusLine } from './detailParts';

type SurveyQuestionType = 'single' | 'multi' | 'text' | 'scale';

interface SurveyQuestion {
  id: string;
  type: SurveyQuestionType;
  prompt: string;
  required?: boolean;
  options?: Array<{ id: string; label: string }>;
}

type RouteProps = {
  route?: {
    params?: {
      surveyId?: string;
      courseId?: string;
      title?: string;
      questions?: SurveyQuestion[];
      courseName?: string;
    };
  };
};

const SAMPLE_QUESTIONS: SurveyQuestion[] = [
  {
    id: 'q1',
    type: 'single',
    prompt: '你對本週課程的整體滿意度？',
    required: true,
    options: [
      { id: 'a', label: '非常滿意' },
      { id: 'b', label: '滿意' },
      { id: 'c', label: '普通' },
      { id: 'd', label: '需要改進' },
    ],
  },
  {
    id: 'q2',
    type: 'multi',
    prompt: '對本週收穫最大的環節（可複選）',
    options: [
      { id: 'lecture', label: '課堂講授' },
      { id: 'discussion', label: '小組討論' },
      { id: 'hw', label: '作業實作' },
      { id: 'quiz', label: '隨堂測驗' },
    ],
  },
  {
    id: 'q3',
    type: 'scale',
    prompt: '這次教材難度 1（太簡單）— 5（太難）',
    required: true,
  },
  {
    id: 'q4',
    type: 'text',
    prompt: '你想對老師說什麼？（匿名）',
  },
];

export default function SurveyScreen(props: RouteProps) {
  useThemeVersion();
  const haptics = useHaptics();
  const navigation = useNavigation<any>();
  const title = props.route?.params?.title ?? '課程問卷';
  const courseName = props.route?.params?.courseName;
  const surveyId = props.route?.params?.surveyId ?? '';
  const courseId = props.route?.params?.courseId ?? '';
  const questions = props.route?.params?.questions ?? SAMPLE_QUESTIONS;

  const [answers, setAnswers] = useState<Record<string, string | string[] | number>>({});
  const [submitting, setSubmitting] = useState(false);
  const [submitted, setSubmitted] = useState(false);
  const usingSample = !props.route?.params?.questions;
  const numericCourseId = Number(String(courseId).replace(/^tc:/, '')) || 0;
  const numericSurveyId = Number(String(surveyId).replace(/^tc:/, '')) || 0;
  // Without a real survey to write to, the answers can never be sent: say so up front.
  const sampleOnly = usingSample || !numericCourseId || !numericSurveyId;
  const [notice, setNotice] = useState<{
    tone: 'danger' | 'warning' | 'muted';
    text: string;
  } | null>(null);

  const updateSingle = (qid: string, val: string) => {
    if (answers[qid] !== val) haptics.selection();
    setAnswers((a) => ({ ...a, [qid]: val }));
  };
  const updateMulti = (qid: string, optId: string) => {
    haptics.selection();
    setAnswers((a) => {
      const cur = Array.isArray(a[qid]) ? (a[qid] as string[]) : [];
      const next = cur.includes(optId) ? cur.filter((x) => x !== optId) : [...cur, optId];
      return { ...a, [qid]: next };
    });
  };
  const updateText = (qid: string, val: string) => setAnswers((a) => ({ ...a, [qid]: val }));
  const updateScale = (qid: string, n: number) => {
    if (answers[qid] !== n) haptics.selection();
    setAnswers((a) => ({ ...a, [qid]: n }));
  };

  const handleSubmit = async () => {
    // 必填檢查
    for (const q of questions) {
      if (q.required && (answers[q.id] === undefined || answers[q.id] === '')) {
        haptics.warning();
        setNotice({ tone: 'danger', text: `還有必填題沒答：${q.prompt}` });
        return;
      }
    }
    if (sampleOnly) {
      // 範例問卷：沒有可寫入的問卷，不能顯示成已提交，也不算一次送出。
      setNotice({ tone: 'muted', text: '這是示範問卷，答案沒有送出。' });
      return;
    }
    haptics.commit();
    setNotice(null);
    setSubmitting(true);
    try {
      const { tcSubmitSurvey } = await import('../services/tronClassClient');
      const result = await tcSubmitSurvey(numericCourseId, numericSurveyId, answers);
      if (!result.success) {
        haptics.warning();
        setNotice({ tone: 'danger', text: '問卷沒有送出，答案已保留，請再試一次。' });
        return;
      }
      // The school system accepted the answers.
      haptics.success();
      setSubmitted(true);
    } catch {
      haptics.warning();
      setNotice({ tone: 'warning', text: '尚未確認問卷已送出，答案已保留，請再試一次。' });
    } finally {
      setSubmitting(false);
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
            style={{ ...theme.typography.title2, color: theme.colors.text }}
          >
            {title}
          </Text>
          {courseName ? (
            <Text
              style={{
                ...theme.typography.footnote,
                color: theme.colors.textSecondary,
                marginTop: theme.space.xs,
              }}
            >
              {courseName}
            </Text>
          ) : null}
          {sampleOnly ? (
            <StatusLine tone="muted" live={false} style={{ marginTop: theme.space.sm }}>
              這是示範問卷，可以試填，答案不會送出。
            </StatusLine>
          ) : null}
        </View>

        {questions.map((q, idx) => (
          <View
            key={q.id}
            style={{
              paddingVertical: theme.space.md,
              borderBottomWidth: StyleSheet.hairlineWidth,
              borderBottomColor: theme.colors.separator,
            }}
          >
            <Text
              style={{ ...theme.typography.callout, fontWeight: '600', color: theme.colors.text }}
            >
              {idx + 1}. {q.prompt}
              {q.required ? <Text style={{ color: theme.colors.danger }}>（必填）</Text> : null}
            </Text>

            {q.type === 'single' && (
              <View style={{ gap: theme.space.sm, marginTop: theme.space.sm }}>
                {q.options?.map((opt) => {
                  const selected = answers[q.id] === opt.id;
                  return (
                    <ActionPressable
                      key={opt.id}
                      onPress={() => !submitted && updateSingle(q.id, opt.id)}
                      pressScale={1}
                      accessibilityRole="radio"
                      accessibilityState={{ selected, disabled: submitted }}
                      style={({ pressed }) => ({
                        flexDirection: 'row',
                        alignItems: 'center',
                        gap: theme.space.sm,
                        minHeight: 44,
                        paddingHorizontal: theme.space.md,
                        paddingVertical: theme.space.sm,
                        borderRadius: theme.radius.md,
                        backgroundColor: selected
                          ? theme.colors.accentSoft
                          : pressed && !submitted
                            ? theme.colors.surfaceInteractive
                            : theme.colors.surface,
                        borderWidth: 1,
                        borderColor: selected ? theme.colors.accent : theme.colors.border,
                      })}
                    >
                      <Ionicons
                        name={selected ? 'radio-button-on' : 'radio-button-off'}
                        size={18}
                        color={selected ? theme.colors.accent : theme.colors.muted}
                        accessible={false}
                      />
                      <Text
                        style={{ ...theme.typography.bodySmall, color: theme.colors.text, flex: 1 }}
                      >
                        {opt.label}
                      </Text>
                    </ActionPressable>
                  );
                })}
              </View>
            )}

            {q.type === 'multi' && (
              <View style={{ gap: theme.space.sm, marginTop: theme.space.sm }}>
                {q.options?.map((opt) => {
                  const checked = Array.isArray(answers[q.id])
                    ? (answers[q.id] as string[]).includes(opt.id)
                    : false;
                  return (
                    <ActionPressable
                      key={opt.id}
                      onPress={() => !submitted && updateMulti(q.id, opt.id)}
                      pressScale={1}
                      accessibilityRole="checkbox"
                      accessibilityState={{ checked, disabled: submitted }}
                      style={({ pressed }) => ({
                        flexDirection: 'row',
                        alignItems: 'center',
                        gap: theme.space.sm,
                        minHeight: 44,
                        paddingHorizontal: theme.space.md,
                        paddingVertical: theme.space.sm,
                        borderRadius: theme.radius.md,
                        backgroundColor: checked
                          ? theme.colors.accentSoft
                          : pressed && !submitted
                            ? theme.colors.surfaceInteractive
                            : theme.colors.surface,
                        borderWidth: 1,
                        borderColor: checked ? theme.colors.accent : theme.colors.border,
                      })}
                    >
                      <Ionicons
                        name={checked ? 'checkbox' : 'square-outline'}
                        size={18}
                        color={checked ? theme.colors.accent : theme.colors.muted}
                        accessible={false}
                      />
                      <Text
                        style={{ ...theme.typography.bodySmall, color: theme.colors.text, flex: 1 }}
                      >
                        {opt.label}
                      </Text>
                    </ActionPressable>
                  );
                })}
              </View>
            )}

            {q.type === 'scale' && (
              <View
                style={{ flexDirection: 'row', gap: theme.space.sm, marginTop: theme.space.md }}
              >
                {[1, 2, 3, 4, 5].map((n) => {
                  const selected = answers[q.id] === n;
                  return (
                    <ActionPressable
                      key={n}
                      onPress={() => !submitted && updateScale(q.id, n)}
                      accessibilityRole="button"
                      accessibilityLabel={`${n} 分`}
                      accessibilityState={{ selected, disabled: submitted }}
                      style={({ pressed }) => ({
                        flex: 1,
                        minHeight: 44,
                        justifyContent: 'center',
                        alignItems: 'center',
                        borderRadius: theme.radius.md,
                        borderWidth: 1,
                        borderColor: selected ? theme.colors.accent : theme.colors.border,
                        backgroundColor: selected
                          ? theme.colors.accent
                          : pressed && !submitted
                            ? theme.colors.surfaceInteractive
                            : theme.colors.surface,
                      })}
                    >
                      <Text
                        style={{
                          ...theme.typography.body,
                          color: selected ? theme.colors.onAccent : theme.colors.text,
                          fontWeight: '700',
                        }}
                      >
                        {n}
                      </Text>
                    </ActionPressable>
                  );
                })}
              </View>
            )}

            {q.type === 'text' && (
              <TextInput
                value={String(answers[q.id] ?? '')}
                onChangeText={(t) => updateText(q.id, t)}
                editable={!submitted}
                multiline
                numberOfLines={4}
                placeholder="自由作答（可空白）"
                placeholderTextColor={theme.colors.muted}
                style={{
                  ...theme.typography.bodySmall,
                  marginTop: theme.space.sm,
                  backgroundColor: theme.colors.surface,
                  borderRadius: theme.radius.md,
                  padding: theme.space.md,
                  color: theme.colors.text,
                  borderWidth: 1,
                  borderColor: theme.colors.border,
                  minHeight: 88,
                  textAlignVertical: 'top',
                }}
              />
            )}
          </View>
        ))}

        {notice ? (
          <StatusLine tone={notice.tone} style={{ marginTop: theme.space.lg }}>
            {notice.text}
          </StatusLine>
        ) : null}
        {!submitted && (
          <ActionPressable
            onPress={handleSubmit}
            disabled={submitting}
            accessibilityRole="button"
            accessibilityState={{ disabled: submitting, busy: submitting }}
            style={({ pressed }) => ({
              marginTop: theme.space.lg,
              minHeight: 48,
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
            <Text
              style={{
                ...theme.typography.body,
                fontWeight: '700',
                color: submitting ? theme.colors.disabledText : theme.colors.onAccent,
              }}
            >
              {submitting ? '正在送出…' : '送出問卷'}
            </Text>
          </ActionPressable>
        )}
        {submitted && (
          <FadeIn
            style={{
              marginTop: theme.space.lg,
              padding: theme.space.md,
              gap: theme.space.sm,
              backgroundColor: theme.colors.surface,
              borderRadius: theme.radius.md,
              borderWidth: 1,
              borderColor: theme.colors.border,
            }}
          >
            <StatusLine tone="success">問卷已送出，謝謝你的回饋。</StatusLine>
            <ActionPressable
              accessibilityRole="button"
              onPress={() => navigation.goBack()}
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
              <Text style={{ ...theme.typography.label, color: theme.colors.text }}>完成</Text>
            </ActionPressable>
          </FadeIn>
        )}
      </ScrollView>
    </KeyboardAvoidingView>
  );
}
