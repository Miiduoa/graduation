/* eslint-disable */
import React, { useMemo, useState, useCallback } from 'react';
import {
  ActivityIndicator,
  Alert,
  Dimensions,
  Image,
  Modal,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import * as Sharing from 'expo-sharing';
import { useNavigation } from '@react-navigation/native';
import { homeworkDescriptionText } from '@campus/shared/src/puLmsReadonly';

import { Card, ErrorState, Screen, SectionTitle } from '../ui/components';
import { ActionPressable } from '../ui/interactive/ActionPressable';
import { FadeIn, useAnimateNextLayout, useStagger } from '../ui/motion';
import { theme } from '../ui/theme';
import { CoursePageSkeleton, StatusLine } from './detailParts';
import { useThemeVersion } from '../ui/useThemeStyleSheet';
import { CourseDemoDataRibbon, courseChipScrollContentStyle } from '../ui/courseChipShell';
import { useAuth } from '../state/auth';
import { useAsyncList } from '../hooks/useAsyncList';
import {
  tcFetchModules,
  tcFetchCourseActivities,
  tcFetchCourseExams,
  tcFetchExamSubmissions,
  tcFetchExamDetail,
  tcFetchExamAttempts,
  tcFetchHomeworkActivities,
  tcFetchHomeworkDetail,
  tcFetchHomeworkSubmissions,
  tcBuildFileViewUrl,
  tcBuildFileDownloadUrl,
  tcBuildExamViewUrl,
  tcBuildScoreUrl,
  type TCModule,
  type TCCourseActivity,
  type TCExamInfo,
  type TCExamSubmission,
  type TCExamDetail,
  type TCExamAttempt,
  type TCHomeworkDetail,
  type TCHomeworkSubmission as TCHWSubmission,
} from '../services/tronClassClient';
import {
  isTronClassDataFetchEnabled,
  isTronClassPuHostedUrl,
} from '../services/tronClassDataEnabled';
import {
  guardTronClassWebAccessOrAlert,
  webBrowserOpenWithPuTronClassGate,
} from '../services/tronClassWebUiGate';
import {
  isDemoCourseId,
  demoFetchModules,
  demoFetchCourseActivities,
  demoFetchCourseExams,
  demoFetchExamSubmissions,
  demoFetchExamDetail,
  demoFetchExamAttempts,
  demoFetchHomeworkActivities,
  demoFetchHomeworkDetail,
  demoFetchHomeworkSubmissions,
} from '../data/demoCoursesAdapter';

// ── 本地 in-app viewer 跳轉（取代 WebBrowser 把使用者踢回 TronClass）──
function openInApp(
  navigation: any,
  url: string,
  opts: {
    title?: string;
    kind?: 'material' | 'quiz' | 'score' | 'homework' | 'attempt';
    courseName?: string;
  } = {},
): void {
  if (navigation?.navigate) {
    navigation.navigate('CourseMaterialViewer', {
      url,
      title: opts.title ?? '在 APP 內查看',
      kind: opts.kind ?? 'material',
      courseName: opts.courseName,
    });
    return;
  }
  // navigation 不可用時才 fallback 跳系統瀏覽
  void webBrowserOpenWithPuTronClassGate(url);
}

function openPuTronClassMaterialInApp(
  navigation: any,
  url: string,
  opts: {
    title?: string;
    kind?: 'material' | 'quiz' | 'score' | 'homework' | 'attempt';
    courseName?: string;
  } = {},
): void {
  if (!guardTronClassWebAccessOrAlert()) return;
  openInApp(navigation, url, opts);
}

/** 外部附件網址若為玩課雲站台，套用與 LMS 相同的關閉開關。 */
function openAttachmentOrTronClassInApp(
  navigation: any,
  url: string,
  opts: {
    title?: string;
    kind?: 'material' | 'quiz' | 'score' | 'homework' | 'attempt';
    courseName?: string;
  } = {},
): void {
  if (isTronClassPuHostedUrl(url)) {
    if (!guardTronClassWebAccessOrAlert()) return;
  }
  openInApp(navigation, url, opts);
}

// ── 型別定義 ──────────────────────────────────────

type HomeworkItem = {
  id: number;
  title: string;
  end_time: string | null;
  is_closed: boolean;
  module_id: number;
  homework_submissions: number[];
  detail?: TCHomeworkDetail | null;
  submissions?: TCHWSubmission[];
};

type ExamWithDetails = TCExamInfo & {
  submission?: TCExamSubmission | null;
  detail?: TCExamDetail | null;
  attempts?: TCExamAttempt[];
};

type ModuleWithContent = {
  module: TCModule;
  materials: TCCourseActivity[];
  exams: ExamWithDetails[];
  homeworks: HomeworkItem[];
};

const SCREEN_WIDTH = Dimensions.get('window').width;

// ── 小工具 ─────────────────────────────────────

function getFileIcon(name: string): keyof typeof Ionicons.glyphMap {
  const lower = name.toLowerCase();
  if (lower.endsWith('.pdf')) return 'document-text-outline';
  if (lower.endsWith('.pptx') || lower.endsWith('.ppt')) return 'easel-outline';
  if (lower.endsWith('.mp4') || lower.endsWith('.mov') || lower.endsWith('.avi'))
    return 'play-circle-outline';
  if (lower.endsWith('.docx') || lower.endsWith('.doc')) return 'document-outline';
  if (lower.endsWith('.xlsx') || lower.endsWith('.xls')) return 'grid-outline';
  if (
    lower.endsWith('.jpg') ||
    lower.endsWith('.jpeg') ||
    lower.endsWith('.png') ||
    lower.endsWith('.gif') ||
    lower.endsWith('.webp')
  )
    return 'image-outline';
  if (lower.endsWith('.zip') || lower.endsWith('.rar') || lower.endsWith('.7z'))
    return 'archive-outline';
  return 'attach-outline';
}

function getFileTone(name: string): { color: string; soft: string } {
  const lower = name.toLowerCase();
  if (lower.endsWith('.pdf')) return { color: theme.colors.danger, soft: theme.colors.dangerSoft };
  if (lower.endsWith('.pptx') || lower.endsWith('.ppt'))
    return { color: theme.colors.warning, soft: theme.colors.warningSoft };
  if (lower.endsWith('.mp4') || lower.endsWith('.mov') || lower.endsWith('.avi'))
    return { color: theme.colors.social, soft: theme.colors.socialSoft };
  if (lower.endsWith('.docx') || lower.endsWith('.doc'))
    return { color: theme.colors.info, soft: theme.colors.infoSoft };
  if (lower.endsWith('.xlsx') || lower.endsWith('.xls'))
    return { color: theme.colors.success, soft: theme.colors.successSoft };
  if (
    lower.endsWith('.jpg') ||
    lower.endsWith('.jpeg') ||
    lower.endsWith('.png') ||
    lower.endsWith('.gif') ||
    lower.endsWith('.webp')
  )
    return { color: theme.colors.accent, soft: theme.colors.accentSoft };
  return { color: theme.colors.accent, soft: theme.colors.accentSoft };
}

function isImageFile(name: string): boolean {
  const lower = name.toLowerCase();
  return ['.jpg', '.jpeg', '.png', '.gif', '.webp', '.bmp'].some((ext) => lower.endsWith(ext));
}

function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function formatDate(iso: string | null): string {
  if (!iso) return '';
  try {
    const d = new Date(iso);
    return `${d.getMonth() + 1}/${d.getDate()} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  } catch {
    return '';
  }
}

function formatFullDate(iso: string | null): string {
  if (!iso) return '';
  try {
    const d = new Date(iso);
    return `${d.getFullYear()}/${d.getMonth() + 1}/${d.getDate()} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}:${String(d.getSeconds()).padStart(2, '0')}`;
  } catch {
    return '';
  }
}

// ── 圖片預覽 Modal ────────────────────────────────

function ImagePreviewModal(props: {
  visible: boolean;
  imageUrl: string;
  title: string;
  onClose: () => void;
}) {
  return (
    <Modal visible={props.visible} transparent animationType="fade" onRequestClose={props.onClose}>
      <Pressable
        onPress={props.onClose}
        style={{
          flex: 1,
          backgroundColor: 'rgba(0,0,0,0.9)',
          justifyContent: 'center',
          alignItems: 'center',
        }}
      >
        {/* Media scrim: white controls on black in both themes. */}
        <View style={{ position: 'absolute', top: 60, right: 20, zIndex: 10 }}>
          {/* 32pt icon + padding keeps the 44pt target; press feedback is the scale. */}
          <ActionPressable
            onPress={props.onClose}
            accessibilityRole="button"
            accessibilityLabel="關閉圖片預覽"
            hitSlop={8}
            style={{ padding: theme.space.xs + theme.space.xxs, borderRadius: theme.radius.full }}
          >
            <Ionicons name="close-circle" size={32} color="#fff" accessible={false} />
          </ActionPressable>
        </View>
        <Text style={{ ...theme.typography.label, color: '#fff', marginBottom: 12 }}>
          {props.title}
        </Text>
        <Image
          source={{ uri: props.imageUrl }}
          style={{ width: SCREEN_WIDTH - 32, height: SCREEN_WIDTH - 32, borderRadius: 12 }}
          resizeMode="contain"
        />
      </Pressable>
    </Modal>
  );
}

// ── 教材檔案卡片（支援本地預覽）──────────────────────

function MaterialCard(props: {
  activity: TCCourseActivity;
  courseId: number;
  isFirst?: boolean;
  onPreviewImage: (url: string, title: string) => void;
}) {
  const { activity, courseId, isFirst, onPreviewImage } = props;
  const upload = activity.uploads[0];
  const icon = upload ? getFileIcon(upload.name) : 'document-outline';
  const tone = upload
    ? getFileTone(upload.name)
    : { color: theme.colors.accent, soft: theme.colors.accentSoft };
  const [downloading, setDownloading] = useState(false);
  const navigation = useNavigation<any>();

  const handlePress = useCallback(async () => {
    // 沒有附件 → 仍在 APP 內 webview 開課程活動頁
    if (!upload) {
      openPuTronClassMaterialInApp(navigation, tcBuildFileViewUrl(courseId, activity.id), {
        title: activity.title,
        kind: 'material',
      });
      return;
    }

    // 圖片：直接預覽 (本機 Image)
    if (isImageFile(upload.name)) {
      if (!guardTronClassWebAccessOrAlert()) return;
      const imageUrl = tcBuildFileDownloadUrl(upload.key);
      onPreviewImage(imageUrl, upload.name);
      return;
    }

    // 其他檔案：先嘗試本地 in-app webview / PDF 查看
    setDownloading(true);
    try {
      openPuTronClassMaterialInApp(navigation, tcBuildFileDownloadUrl(upload.key), {
        title: upload.name,
        kind: 'material',
      });
    } finally {
      setDownloading(false);
    }
  }, [upload, courseId, activity.id, activity.title, onPreviewImage, navigation]);

  return (
    <Pressable
      onPress={handlePress}
      disabled={downloading}
      accessibilityRole="button"
      style={({ pressed }) => ({
        flexDirection: 'row',
        alignItems: 'center',
        gap: 12,
        minHeight: 56,
        paddingVertical: 12,
        paddingHorizontal: 14,
        backgroundColor: pressed ? theme.colors.surfaceInteractive : theme.colors.surface,
        borderTopWidth: isFirst ? 0 : StyleSheet.hairlineWidth,
        borderTopColor: theme.colors.separator,
        opacity: downloading ? 0.7 : 1,
      })}
    >
      <View
        style={{
          width: 38,
          height: 38,
          borderRadius: theme.radius.md,
          backgroundColor: tone.soft,
          alignItems: 'center',
          justifyContent: 'center',
        }}
      >
        {downloading ? (
          <ActivityIndicator size="small" color={tone.color} />
        ) : (
          <Ionicons name={icon} size={19} color={tone.color} />
        )}
      </View>
      <View style={{ flex: 1 }}>
        <Text
          style={{ color: theme.colors.text, fontWeight: '600', fontSize: 14, lineHeight: 20 }}
          numberOfLines={2}
        >
          {activity.title}
        </Text>
        {upload ? (
          <Text style={{ color: theme.colors.textSecondary, fontSize: 12, marginTop: 2 }}>
            {upload.name} · {formatFileSize(upload.size)}
          </Text>
        ) : null}
        {activity.start_time ? (
          <Text style={{ color: theme.colors.muted, fontSize: 11, marginTop: 2 }}>
            {formatDate(activity.start_time)}
          </Text>
        ) : null}
      </View>
      <View style={{ alignItems: 'center', gap: 2 }}>
        {isImageFile(upload?.name ?? '') ? (
          <Ionicons name="eye-outline" size={16} color={theme.colors.accent} />
        ) : (
          <Ionicons name="download-outline" size={16} color={theme.colors.accent} />
        )}
        <Text style={{ color: theme.colors.muted, fontSize: 10 }}>
          {isImageFile(upload?.name ?? '') ? '預覽' : '下載'}
        </Text>
      </View>
    </Pressable>
  );
}

// ── 考試成績卡片（可展開看作答紀錄）─────────────────

function ExamCard(props: { exam: ExamWithDetails; courseId: number; isFirst?: boolean }) {
  const navigation = useNavigation<any>();
  const { exam, courseId, isFirst } = props;
  const [expanded, setExpanded] = useState(false);
  const animateNext = useAnimateNextLayout();

  const score = exam.submission?.exam_score;
  const hasScore = typeof score === 'number';
  const isSubmitted = exam.submitted_times > 0 || (exam.submission?.submissions?.length ?? 0) > 0;
  const isEnded = exam.is_closed || (exam.end_time ? new Date(exam.end_time) < new Date() : false);

  let statusColor = theme.colors.muted;
  let statusSoft = theme.colors.surface2;
  let statusText = '未作答';
  let statusIcon: keyof typeof Ionicons.glyphMap = 'time-outline';

  if (hasScore) {
    statusColor = score >= 60 ? theme.colors.success : theme.colors.danger;
    statusSoft = score >= 60 ? theme.colors.successSoft : theme.colors.dangerSoft;
    statusText = `${score} 分`;
    statusIcon = 'checkmark-circle';
  } else if (isSubmitted) {
    statusColor = theme.colors.success;
    statusSoft = theme.colors.successSoft;
    statusText = '已交卷';
    statusIcon = 'checkmark-done-outline';
  } else if (isEnded) {
    statusColor = theme.colors.danger;
    statusSoft = theme.colors.dangerSoft;
    statusText = '已結束';
    statusIcon = 'close-circle-outline';
  } else if (exam.end_time) {
    const hoursLeft = (new Date(exam.end_time).getTime() - Date.now()) / (1000 * 60 * 60);
    statusColor = theme.colors.warning;
    statusSoft = theme.colors.warningSoft;
    if (hoursLeft > 0 && hoursLeft <= 24) {
      statusText = `剩 ${Math.floor(hoursLeft)}h`;
      statusIcon = 'alarm-outline';
    } else {
      statusText = `截止：${formatDate(exam.end_time)}`;
      statusIcon = 'alarm-outline';
    }
  }

  const submissions = exam.submission?.submissions ?? [];
  const detail = exam.detail;
  const attempts = exam.attempts ?? [];

  return (
    <View
      style={{
        borderTopWidth: isFirst ? 0 : StyleSheet.hairlineWidth,
        borderTopColor: theme.colors.separator,
      }}
    >
      <Pressable
        onPress={() => {
          animateNext();
          setExpanded(!expanded);
        }}
        accessibilityRole="button"
        accessibilityState={{ expanded }}
        style={({ pressed }) => ({
          flexDirection: 'row',
          alignItems: 'center',
          gap: 12,
          minHeight: 56,
          paddingVertical: 12,
          paddingHorizontal: 14,
          backgroundColor: pressed ? theme.colors.surfaceInteractive : theme.colors.surface,
        })}
      >
        <View
          style={{
            width: 38,
            height: 38,
            borderRadius: theme.radius.md,
            backgroundColor: statusSoft,
            alignItems: 'center',
            justifyContent: 'center',
          }}
        >
          <Ionicons name={statusIcon} size={19} color={statusColor} />
        </View>
        <View style={{ flex: 1 }}>
          <Text
            style={{ color: theme.colors.text, fontWeight: '600', fontSize: 14, lineHeight: 20 }}
            numberOfLines={2}
          >
            {exam.title}
          </Text>
          <Text style={{ color: theme.colors.textSecondary, fontSize: 12, marginTop: 2 }}>
            {exam.start_time ? formatDate(exam.start_time) : ''}
            {exam.start_time && exam.end_time ? ' ~ ' : ''}
            {exam.end_time ? formatDate(exam.end_time) : ''}
          </Text>
          {exam.total_score ? (
            <Text style={{ color: theme.colors.muted, fontSize: 11, marginTop: 1 }}>
              滿分 {exam.total_score} · 佔比 {exam.score_percentage}%
            </Text>
          ) : null}
        </View>
        <View style={{ alignItems: 'flex-end', gap: 2 }}>
          <Text style={{ color: statusColor, fontWeight: '700', fontSize: hasScore ? 17 : 13 }}>
            {statusText}
          </Text>
          <Ionicons
            name={expanded ? 'chevron-up' : 'chevron-down'}
            size={14}
            color={theme.colors.muted}
          />
        </View>
      </Pressable>

      {/* 展開的詳細資訊 */}
      {expanded && (
        <View
          style={{
            padding: 14,
            backgroundColor: theme.colors.surfaceMuted,
            borderTopWidth: StyleSheet.hairlineWidth,
            borderTopColor: theme.colors.separator,
            gap: 12,
          }}
        >
          {/* 考試基本資訊 */}
          {detail && (
            <View style={{ gap: 6 }}>
              <Text style={{ color: theme.colors.text, fontWeight: '700', fontSize: 13 }}>
                考試資訊
              </Text>
              <View style={{ gap: 3 }}>
                {detail.question_count != null && (
                  <InfoRow label="題目數" value={`${detail.question_count} 題`} />
                )}
                {detail.duration_minutes != null && (
                  <InfoRow label="作答時間" value={`${detail.duration_minutes} 分鐘`} />
                )}
                {detail.max_attempts != null && (
                  <InfoRow label="最多嘗試" value={`${detail.max_attempts} 次`} />
                )}
                {detail.total_score != null && (
                  <InfoRow label="總分" value={`${detail.total_score} 分`} />
                )}
                <InfoRow label="可看答案" value={detail.show_answers ? '是' : '否'} />
              </View>
            </View>
          )}

          {/* 提交紀錄 */}
          {submissions.length > 0 && (
            <View style={{ gap: 6 }}>
              <Text style={{ color: theme.colors.text, fontWeight: '700', fontSize: 13 }}>
                提交紀錄（{submissions.length} 次）
              </Text>
              {submissions.map((sub, idx) => (
                <View
                  key={sub.id}
                  style={{
                    flexDirection: 'row',
                    alignItems: 'center',
                    gap: 8,
                    paddingVertical: 8,
                    paddingHorizontal: 10,
                    borderRadius: theme.radius.md,
                    backgroundColor: theme.colors.surface,
                    borderWidth: 1,
                    borderColor: theme.colors.border,
                  }}
                >
                  <View
                    style={{
                      width: 22,
                      height: 22,
                      borderRadius: 11,
                      backgroundColor: theme.colors.accentSoft,
                      alignItems: 'center',
                      justifyContent: 'center',
                    }}
                  >
                    <Text style={{ color: theme.colors.accent, fontSize: 11, fontWeight: '700' }}>
                      {idx + 1}
                    </Text>
                  </View>
                  <View style={{ flex: 1 }}>
                    <Text style={{ color: theme.colors.text, fontSize: 12 }}>
                      {formatFullDate(sub.submitted_at)}
                    </Text>
                    <Text style={{ color: theme.colors.muted, fontSize: 11 }}>
                      {sub.submit_method === 'auto' ? '自動提交' : '手動提交'}
                    </Text>
                  </View>
                  <Text
                    style={{
                      color:
                        Number(sub.score) >= 60
                          ? theme.colors.success
                          : Number(sub.score) > 0
                            ? theme.colors.danger
                            : theme.colors.muted,
                      fontWeight: '700',
                      fontSize: 15,
                    }}
                  >
                    {sub.score ?? '—'}
                  </Text>
                </View>
              ))}
            </View>
          )}

          {/* 作答紀錄（如果有 attempts 且含答案） */}
          {attempts.length > 0 && (
            <View style={{ gap: 6 }}>
              <Text style={{ color: theme.colors.text, fontWeight: '700', fontSize: 13 }}>
                作答紀錄
              </Text>
              {attempts.map((attempt, idx) => (
                <View
                  key={attempt.id}
                  style={{
                    paddingVertical: 8,
                    paddingHorizontal: 10,
                    borderRadius: theme.radius.md,
                    backgroundColor: theme.colors.surface,
                    borderWidth: 1,
                    borderColor: theme.colors.border,
                    gap: 4,
                  }}
                >
                  <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
                    <Text style={{ color: theme.colors.text, fontSize: 12, fontWeight: '600' }}>
                      第 {idx + 1} 次作答
                    </Text>
                    <Text
                      style={{
                        color:
                          (attempt.score ?? 0) >= 60 ? theme.colors.success : theme.colors.danger,
                        fontWeight: '700',
                        fontSize: 14,
                      }}
                    >
                      {attempt.score != null
                        ? `${attempt.score} / ${attempt.total_score ?? '?'}`
                        : '—'}
                    </Text>
                  </View>
                  <Text style={{ color: theme.colors.muted, fontSize: 11 }}>
                    開始：{formatFullDate(attempt.started_at)} → 提交：
                    {formatFullDate(attempt.submitted_at)}
                  </Text>

                  {/* 各題答案 */}
                  {attempt.answers && attempt.answers.length > 0 && (
                    <View style={{ gap: 3, marginTop: 4 }}>
                      {attempt.answers.map((ans, qIdx) => (
                        <View
                          key={`q-${ans.question_id}`}
                          style={{
                            flexDirection: 'row',
                            alignItems: 'center',
                            gap: 6,
                            paddingVertical: 4,
                            paddingHorizontal: 6,
                            borderRadius: theme.radius.sm,
                            backgroundColor:
                              ans.correct === true
                                ? theme.colors.successSoft
                                : ans.correct === false
                                  ? theme.colors.dangerSoft
                                  : 'transparent',
                          }}
                        >
                          <Ionicons
                            name={
                              ans.correct === true
                                ? 'checkmark-circle'
                                : ans.correct === false
                                  ? 'close-circle'
                                  : 'remove-circle-outline'
                            }
                            size={14}
                            color={
                              ans.correct === true
                                ? theme.colors.success
                                : ans.correct === false
                                  ? theme.colors.danger
                                  : theme.colors.muted
                            }
                          />
                          <Text style={{ color: theme.colors.text, fontSize: 11, flex: 1 }}>
                            第 {qIdx + 1} 題
                          </Text>
                          <Text
                            style={{
                              color:
                                ans.score != null
                                  ? ans.score > 0
                                    ? theme.colors.success
                                    : theme.colors.danger
                                  : theme.colors.muted,
                              fontSize: 11,
                              fontWeight: '600',
                            }}
                          >
                            {ans.score != null ? `${ans.score} 分` : '—'}
                          </Text>
                        </View>
                      ))}
                    </View>
                  )}
                </View>
              ))}
            </View>
          )}

          {/* 最終成績 */}
          {exam.submission && (
            <View
              style={{
                flexDirection: 'row',
                justifyContent: 'space-between',
                alignItems: 'center',
                paddingTop: 10,
                borderTopWidth: StyleSheet.hairlineWidth,
                borderTopColor: theme.colors.separator,
              }}
            >
              <Text style={{ color: theme.colors.text, fontSize: 13, fontWeight: '600' }}>
                最終成績 (
                {exam.submission.exam_score_rule === 'highest'
                  ? '取最高'
                  : exam.submission.exam_score_rule === 'latest'
                    ? '取最新'
                    : exam.submission.exam_score_rule === 'average'
                      ? '取平均'
                      : exam.submission.exam_score_rule || '—'}
                )
              </Text>
              <Text
                style={{
                  color:
                    (exam.submission.exam_score ?? 0) >= 60
                      ? theme.colors.success
                      : theme.colors.danger,
                  fontWeight: '700',
                  fontSize: 20,
                }}
              >
                {exam.submission.exam_score ?? '—'}
              </Text>
            </View>
          )}

          {/* 在 APP 內查看完整測驗 */}
          <Pressable
            onPress={() =>
              openPuTronClassMaterialInApp(navigation, tcBuildExamViewUrl(courseId, exam.id), {
                title: exam.title ?? '測驗',
                kind: 'quiz',
              })
            }
            accessibilityRole="button"
            style={({ pressed }) => ({
              flexDirection: 'row',
              alignItems: 'center',
              justifyContent: 'center',
              gap: 6,
              minHeight: 44,
              borderRadius: theme.radius.md,
              backgroundColor: pressed ? theme.colors.surfaceInteractive : theme.colors.surface,
              borderWidth: 1,
              borderColor: theme.colors.border,
            })}
          >
            <Ionicons name="open-outline" size={14} color={theme.colors.accent} />
            <Text style={{ color: theme.colors.accent, fontSize: 13, fontWeight: '600' }}>
              在 APP 內查看
            </Text>
          </Pressable>
        </View>
      )}
    </View>
  );
}

// ── 作業卡片（可展開看繳交紀錄）────────────────────

function HomeworkCard(props: { hw: HomeworkItem; courseId: number; isFirst?: boolean }) {
  const navigation = useNavigation<any>();
  const { hw, courseId, isFirst } = props;
  const [expanded, setExpanded] = useState(false);
  const animateNext = useAnimateNextLayout();

  const hasSubmission = (hw.homework_submissions?.length ?? 0) > 0;
  const now = new Date();
  const endTime = hw.end_time ? new Date(hw.end_time) : null;
  const isOverdue = endTime ? endTime < now : false;
  const isEnded = hw.is_closed || isOverdue;

  let statusColor = theme.colors.accent;
  let statusSoft = theme.colors.accentSoft;
  let statusText = '進行中';
  let statusIcon: keyof typeof Ionicons.glyphMap = 'time-outline';

  if (hasSubmission) {
    statusColor = theme.colors.success;
    statusSoft = theme.colors.successSoft;
    statusText = '已繳交';
    statusIcon = 'checkmark-circle';
  } else if (isEnded) {
    statusColor = theme.colors.danger;
    statusSoft = theme.colors.dangerSoft;
    statusText = '已截止';
    statusIcon = 'close-circle-outline';
  } else if (endTime) {
    const hoursLeft = (endTime.getTime() - now.getTime()) / (1000 * 60 * 60);
    if (hoursLeft <= 24 && hoursLeft > 0) {
      statusColor = theme.colors.warning;
      statusSoft = theme.colors.warningSoft;
      statusText = `剩 ${Math.floor(hoursLeft)}h`;
      statusIcon = 'alarm-outline';
    }
  }

  const detail = hw.detail;
  const subs = hw.submissions ?? [];

  return (
    <View
      style={{
        borderTopWidth: isFirst ? 0 : StyleSheet.hairlineWidth,
        borderTopColor: theme.colors.separator,
      }}
    >
      <Pressable
        onPress={() => {
          animateNext();
          setExpanded(!expanded);
        }}
        accessibilityRole="button"
        accessibilityState={{ expanded }}
        style={({ pressed }) => ({
          flexDirection: 'row',
          alignItems: 'center',
          gap: 12,
          minHeight: 56,
          paddingVertical: 12,
          paddingHorizontal: 14,
          backgroundColor: pressed ? theme.colors.surfaceInteractive : theme.colors.surface,
        })}
      >
        <View
          style={{
            width: 38,
            height: 38,
            borderRadius: theme.radius.md,
            backgroundColor: statusSoft,
            alignItems: 'center',
            justifyContent: 'center',
          }}
        >
          <Ionicons name={statusIcon} size={19} color={statusColor} />
        </View>
        <View style={{ flex: 1 }}>
          <Text
            style={{ color: theme.colors.text, fontWeight: '600', fontSize: 14, lineHeight: 20 }}
            numberOfLines={2}
          >
            {hw.title}
          </Text>
          {hw.end_time ? (
            <Text style={{ color: theme.colors.muted, fontSize: 11, marginTop: 2 }}>
              截止：{formatDate(hw.end_time)}
            </Text>
          ) : null}
        </View>
        <View style={{ alignItems: 'flex-end', gap: 2 }}>
          <Text style={{ color: statusColor, fontWeight: '700', fontSize: 13 }}>{statusText}</Text>
          <Ionicons
            name={expanded ? 'chevron-up' : 'chevron-down'}
            size={14}
            color={theme.colors.muted}
          />
        </View>
      </Pressable>

      {expanded && (
        <View
          style={{
            padding: 14,
            backgroundColor: theme.colors.surfaceMuted,
            borderTopWidth: StyleSheet.hairlineWidth,
            borderTopColor: theme.colors.separator,
            gap: 10,
          }}
        >
          {/* 作業詳情 */}
          {detail && (
            <View style={{ gap: 4 }}>
              <Text style={{ color: theme.colors.text, fontWeight: '700', fontSize: 13 }}>
                作業資訊
              </Text>
              {detail.description ? (
                <Text
                  style={{ color: theme.colors.textSecondary, fontSize: 12, lineHeight: 18 }}
                  numberOfLines={5}
                >
                  {homeworkDescriptionText(detail.description)}
                </Text>
              ) : null}
              {detail.total_score != null && (
                <InfoRow label="滿分" value={`${detail.total_score}`} />
              )}
              {detail.submission_type && (
                <InfoRow label="繳交方式" value={detail.submission_type} />
              )}
              {detail.max_submissions != null && (
                <InfoRow label="最多繳交" value={`${detail.max_submissions} 次`} />
              )}
              {detail.allow_late && <InfoRow label="允許遲交" value="是" />}
              {detail.late_penalty_percent != null && (
                <InfoRow label="遲交扣分" value={`${detail.late_penalty_percent}%`} />
              )}
              {/* 附件 */}
              {detail.attachments.length > 0 && (
                <View style={{ gap: 4, marginTop: 4 }}>
                  <Text style={{ color: theme.colors.muted, fontSize: 11 }}>附件：</Text>
                  {detail.attachments.map((att) => (
                    <Pressable
                      key={att.id}
                      onPress={() => {
                        if (att.url) {
                          openAttachmentOrTronClassInApp(navigation, att.url, {
                            title: att.name ?? '附件',
                            kind: 'homework',
                          });
                        }
                      }}
                      style={{
                        flexDirection: 'row',
                        alignItems: 'center',
                        gap: 4,
                        paddingVertical: 4,
                      }}
                    >
                      <Ionicons name="attach" size={14} color={theme.colors.accent} />
                      <Text style={{ color: theme.colors.accent, fontSize: 12 }}>{att.name}</Text>
                    </Pressable>
                  ))}
                </View>
              )}
            </View>
          )}

          {/* 繳交紀錄 */}
          {subs.length > 0 && (
            <View style={{ gap: 6 }}>
              <Text style={{ color: theme.colors.text, fontWeight: '700', fontSize: 13 }}>
                繳交紀錄（{subs.length} 次）
              </Text>
              {subs.map((sub, idx) => (
                <View
                  key={sub.id}
                  style={{
                    paddingVertical: 8,
                    paddingHorizontal: 10,
                    borderRadius: theme.radius.md,
                    backgroundColor: theme.colors.surface,
                    borderWidth: 1,
                    borderColor: theme.colors.border,
                    gap: 2,
                  }}
                >
                  <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
                    <Text style={{ color: theme.colors.text, fontSize: 12 }}>
                      第 {idx + 1} 次 · {formatFullDate(sub.submitted_at)}
                    </Text>
                    {sub.score != null && (
                      <Text
                        style={{
                          color: sub.score >= 60 ? theme.colors.success : theme.colors.danger,
                          fontWeight: '700',
                          fontSize: 14,
                        }}
                      >
                        {sub.score} / {sub.total_score ?? '?'}
                      </Text>
                    )}
                  </View>
                  {sub.is_late && (
                    <Text style={{ color: theme.colors.warning, fontSize: 11, fontWeight: '600' }}>
                      遲交
                    </Text>
                  )}
                  {sub.feedback && (
                    <Text style={{ color: theme.colors.textSecondary, fontSize: 12, marginTop: 2 }}>
                      老師評語：{sub.feedback}
                    </Text>
                  )}
                  {sub.graded_at && (
                    <Text style={{ color: theme.colors.muted, fontSize: 10 }}>
                      評分時間：{formatFullDate(sub.graded_at)}
                    </Text>
                  )}
                </View>
              ))}
            </View>
          )}

          {!isDemoCourseId(courseId) ? <Pressable
            onPress={() => navigation.push('TronClassWorkspace', { courseId, homeworkId: hw.id })}
            accessibilityRole="button"
            style={({ pressed }) => ({
              flexDirection: 'row',
              alignItems: 'center',
              justifyContent: 'center',
              gap: 6,
              minHeight: 44,
              borderRadius: theme.radius.md,
              backgroundColor: pressed ? theme.colors.surfaceInteractive : theme.colors.surface,
              borderWidth: 1,
              borderColor: theme.colors.border,
            })}
          >
            <Ionicons name="open-outline" size={14} color={theme.colors.accent} />
            <Text style={{ color: theme.colors.accent, fontSize: 13, fontWeight: '600' }}>
              開啟作業與繳交紀錄
            </Text>
          </Pressable> : null}
        </View>
      )}
    </View>
  );
}

// ── InfoRow ───────────────────────────────────

function InfoRow(props: { label: string; value: string }) {
  return (
    <View style={{ flexDirection: 'row', justifyContent: 'space-between', paddingVertical: 2 }}>
      <Text style={{ color: theme.colors.muted, fontSize: 12 }}>{props.label}</Text>
      <Text style={{ color: theme.colors.text, fontSize: 12, fontWeight: '600' }}>
        {props.value}
      </Text>
    </View>
  );
}

// ── 成績總覽卡片 ──────────────────────────────────

function ScoreOverview(props: { exams: ExamWithDetails[]; courseId: number }) {
  const navigation = useNavigation<any>();
  const { exams, courseId } = props;
  const scoredExams = exams.filter((e) => typeof e.submission?.exam_score === 'number');

  if (scoredExams.length === 0) return null;

  const totalScore = scoredExams.reduce((sum, e) => sum + (e.submission?.exam_score ?? 0), 0);
  const avgScore = totalScore / scoredExams.length;

  // 計算加權 vs 平均
  const hasWeights = scoredExams.some((e) => Number(e.score_percentage) > 0);
  let finalScore = avgScore;
  if (hasWeights) {
    const weighted = scoredExams.filter((e) => Number(e.score_percentage) > 0);
    const totalPct = weighted.reduce((s, e) => s + Number(e.score_percentage), 0);
    const weightedSum = weighted.reduce(
      (s, e) => s + (e.submission?.exam_score ?? 0) * Number(e.score_percentage),
      0,
    );
    if (totalPct > 0) finalScore = weightedSum / totalPct;
  }

  return (
    <View style={{ gap: 8 }}>
      <SectionTitle text={`成績概覽 · ${scoredExams.length} 項已評分`} />
      <View
        style={{
          backgroundColor: theme.colors.surface,
          borderRadius: theme.radius.lg,
          borderWidth: 1,
          borderColor: theme.colors.border,
          padding: 14,
          gap: 10,
        }}
      >
        <View
          style={{
            flexDirection: 'row',
            justifyContent: 'space-between',
            alignItems: 'center',
            paddingBottom: 10,
            borderBottomWidth: StyleSheet.hairlineWidth,
            borderBottomColor: theme.colors.separator,
          }}
        >
          <Text style={{ color: theme.colors.text, fontSize: 14, fontWeight: '600' }}>
            {hasWeights ? '加權預估成績' : '平均分數'}
          </Text>
          <Text
            style={{
              color: finalScore >= 60 ? theme.colors.success : theme.colors.danger,
              fontWeight: '700',
              fontSize: 24,
            }}
          >
            {finalScore.toFixed(1)}
          </Text>
        </View>

        {scoredExams.map((exam, idx) => (
          <View
            key={exam.id}
            style={{
              flexDirection: 'row',
              justifyContent: 'space-between',
              alignItems: 'center',
              paddingTop: idx === 0 ? 0 : 8,
              borderTopWidth: idx === 0 ? 0 : StyleSheet.hairlineWidth,
              borderTopColor: theme.colors.separator,
            }}
          >
            <View style={{ flex: 1, marginRight: 8 }}>
              <Text style={{ color: theme.colors.text, fontSize: 13 }}>{exam.title}</Text>
              {Number(exam.score_percentage) > 0 && (
                <Text style={{ color: theme.colors.muted, fontSize: 11, marginTop: 1 }}>
                  佔 {exam.score_percentage}%
                </Text>
              )}
            </View>
            <Text
              style={{
                color:
                  (exam.submission?.exam_score ?? 0) >= 60
                    ? theme.colors.success
                    : theme.colors.danger,
                fontWeight: '700',
                fontSize: 16,
              }}
            >
              {exam.submission?.exam_score}
            </Text>
          </View>
        ))}

        <Pressable
          onPress={() =>
            openPuTronClassMaterialInApp(navigation, tcBuildScoreUrl(courseId), {
              title: '完整成績',
              kind: 'score',
            })
          }
          accessibilityRole="button"
          style={({ pressed }) => ({
            flexDirection: 'row',
            alignItems: 'center',
            justifyContent: 'center',
            gap: 6,
            minHeight: 44,
            borderRadius: theme.radius.md,
            backgroundColor: pressed ? theme.colors.surfaceInteractive : theme.colors.surface2,
            borderWidth: 1,
            borderColor: theme.colors.border,
            marginTop: 4,
          })}
        >
          <Ionicons name="stats-chart-outline" size={14} color={theme.colors.accent} />
          <Text style={{ color: theme.colors.accent, fontWeight: '600', fontSize: 13 }}>
            在 APP 內查看完整成績
          </Text>
        </Pressable>
      </View>
    </View>
  );
}

// ── 章節區塊 ────────────────────────────────────

function ModuleSection(props: {
  data: ModuleWithContent;
  courseId: number;
  isExpanded: boolean;
  onToggle: () => void;
  onPreviewImage: (url: string, title: string) => void;
}) {
  const { data, courseId, isExpanded, onToggle, onPreviewImage } = props;
  const { module: mod, materials, exams, homeworks } = data;
  const totalItems = materials.length + exams.length + homeworks.length;
  const summaryParts = [
    materials.length > 0 ? `${materials.length} 份教材` : null,
    homeworks.length > 0 ? `${homeworks.length} 份作業` : null,
    exams.length > 0 ? `${exams.length} 項測驗` : null,
  ].filter(Boolean);

  return (
    <View
      style={{
        backgroundColor: theme.colors.surface,
        borderRadius: theme.radius.lg,
        borderWidth: 1,
        borderColor: theme.colors.border,
        overflow: 'hidden',
      }}
    >
      <Pressable
        onPress={onToggle}
        accessibilityRole="button"
        accessibilityState={{ expanded: isExpanded }}
        style={({ pressed }) => ({
          padding: 14,
          minHeight: 56,
          backgroundColor: pressed ? theme.colors.surfaceInteractive : theme.colors.surface,
        })}
      >
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
          <View
            style={{
              width: 34,
              height: 34,
              borderRadius: theme.radius.md,
              backgroundColor: theme.colors.accentSoft,
              alignItems: 'center',
              justifyContent: 'center',
            }}
          >
            <Text style={{ color: theme.colors.accent, fontWeight: '700', fontSize: 14 }}>
              {mod.sort}
            </Text>
          </View>
          <View style={{ flex: 1 }}>
            <Text
              style={{ color: theme.colors.text, fontWeight: '700', fontSize: 15, lineHeight: 21 }}
            >
              {mod.name}
            </Text>
            <Text style={{ color: theme.colors.textSecondary, fontSize: 12, marginTop: 2 }}>
              {summaryParts.length > 0 ? summaryParts.join(' · ') : '暫無內容'}
            </Text>
          </View>
          <Ionicons
            name={isExpanded ? 'chevron-up' : 'chevron-down'}
            size={18}
            color={theme.colors.muted}
          />
        </View>
      </Pressable>

      {isExpanded && totalItems > 0 && (
        <View
          style={{
            borderTopWidth: StyleSheet.hairlineWidth,
            borderTopColor: theme.colors.separator,
          }}
        >
          {/* 教材 */}
          {materials.length > 0 && (
            <View>
              <View
                style={{
                  paddingHorizontal: 14,
                  paddingVertical: 6,
                  backgroundColor: theme.colors.surfaceMuted,
                }}
              >
                <Text
                  style={{
                    color: theme.colors.textSecondary,
                    fontSize: 11,
                    fontWeight: '600',
                    letterSpacing: 0.4,
                  }}
                >
                  教材
                </Text>
              </View>
              {materials.map((m, idx) => (
                <MaterialCard
                  key={`mat-${m.id}`}
                  activity={m}
                  courseId={courseId}
                  isFirst={idx === 0}
                  onPreviewImage={onPreviewImage}
                />
              ))}
            </View>
          )}

          {/* 作業 */}
          {homeworks.length > 0 && (
            <View
              style={{
                borderTopWidth: materials.length > 0 ? StyleSheet.hairlineWidth : 0,
                borderTopColor: theme.colors.separator,
              }}
            >
              <View
                style={{
                  paddingHorizontal: 14,
                  paddingVertical: 6,
                  backgroundColor: theme.colors.surfaceMuted,
                }}
              >
                <Text
                  style={{
                    color: theme.colors.textSecondary,
                    fontSize: 11,
                    fontWeight: '600',
                    letterSpacing: 0.4,
                  }}
                >
                  作業
                </Text>
              </View>
              {homeworks.map((hw, idx) => (
                <HomeworkCard key={`hw-${hw.id}`} hw={hw} courseId={courseId} isFirst={idx === 0} />
              ))}
            </View>
          )}

          {/* 測驗 */}
          {exams.length > 0 && (
            <View
              style={{
                borderTopWidth:
                  materials.length > 0 || homeworks.length > 0 ? StyleSheet.hairlineWidth : 0,
                borderTopColor: theme.colors.separator,
              }}
            >
              <View
                style={{
                  paddingHorizontal: 14,
                  paddingVertical: 6,
                  backgroundColor: theme.colors.surfaceMuted,
                }}
              >
                <Text
                  style={{
                    color: theme.colors.textSecondary,
                    fontSize: 11,
                    fontWeight: '600',
                    letterSpacing: 0.4,
                  }}
                >
                  測驗
                </Text>
              </View>
              {exams.map((e, idx) => (
                <ExamCard key={`exam-${e.id}`} exam={e} courseId={courseId} isFirst={idx === 0} />
              ))}
            </View>
          )}
        </View>
      )}

      {isExpanded && totalItems === 0 && (
        <View
          style={{
            paddingHorizontal: 14,
            paddingVertical: 12,
            borderTopWidth: StyleSheet.hairlineWidth,
            borderTopColor: theme.colors.separator,
          }}
        >
          <Text style={{ color: theme.colors.muted, fontSize: 13 }}>此章節尚無教材或測驗</Text>
        </View>
      )}
    </View>
  );
}

// ── 主畫面 ────────────────────────────────────────

export function CourseModulesScreen(props: any) {
  useThemeVersion();
  const nav = props?.navigation;
  const rawCourseId = props?.route?.params?.groupId;
  const courseId = typeof rawCourseId === 'number' ? rawCourseId
    : typeof rawCourseId === 'string' && /^[1-9]\d{0,15}$/.test(rawCourseId) ? Number(rawCourseId) : 0;
  const validCourseId = Number.isSafeInteger(courseId) && courseId > 0;
  const courseName = String(props?.route?.params?.groupName ?? '課程');
  const auth = useAuth();
  const demoMode = validCourseId && isDemoCourseId(courseId);
  // A real course with TronClass reading switched off reads back as nothing; that is
  // "not available here", never "no materials yet".
  const lmsOff = !demoMode && validCourseId && !isTronClassDataFetchEnabled();
  // Some of the four course reads failed: the page says it may be incomplete.
  const [incompleteReads, setIncompleteReads] = useState(false);

  const [expandedId, setExpandedId] = useState<number | null>(null);
  const animateNext = useAnimateNextLayout();
  const [previewImage, setPreviewImage] = useState<{ url: string; title: string } | null>(null);

  const handlePreviewImage = useCallback((url: string, title: string) => {
    setPreviewImage({ url, title });
  }, []);

  // 載入所有資料
  const {
    items: moduleData,
    loading,
    error,
    reload,
    refresh,
    refreshing,
  } = useAsyncList<ModuleWithContent>(async () => {
    if (!validCourseId || lmsOff) return [];

    // Demo course short-circuit — 不依賴 TronClass session
    const useDemo = isDemoCourseId(courseId);

    // 同時抓取：模組、活動（教材）、考試、作業
    let failedReads = 0;
    const counted = <T,>(read: Promise<T>, fallback: T) =>
      read.catch(() => {
        failedReads += 1;
        return fallback;
      });
    const [modules, activities, exams, rawHomeworks] = useDemo
      ? await Promise.all([
          Promise.resolve(demoFetchModules(courseId) as TCModule[]),
          Promise.resolve(demoFetchCourseActivities(courseId) as TCCourseActivity[]),
          Promise.resolve(demoFetchCourseExams(courseId) as TCExamInfo[]),
          Promise.resolve(demoFetchHomeworkActivities(courseId) as any[]),
        ])
      : !auth.user
        ? [[] as TCModule[], [] as TCCourseActivity[], [] as TCExamInfo[], [] as any[]]
        : await Promise.all([
            counted(tcFetchModules(courseId), [] as TCModule[]),
            counted(tcFetchCourseActivities(courseId), [] as TCCourseActivity[]),
            counted(tcFetchCourseExams(courseId), [] as TCExamInfo[]),
            counted(tcFetchHomeworkActivities(courseId), [] as any[]),
          ]);
    setIncompleteReads(failedReads > 0);

    // 即使 modules 為空，只要有 activities/exams/homework 仍要顯示
    // 用一個「未分類章節」collect 所有沒有 module_id 的內容
    if (
      modules.length === 0 &&
      activities.length === 0 &&
      exams.length === 0 &&
      rawHomeworks.length === 0
    ) {
      return [];
    }
    if (modules.length === 0) {
      modules.push({
        id: 0,
        course_id: courseId,
        name: '課程內容',
        sort: 0,
        is_hidden: false,
        syllabuses: [],
      } as TCModule);
    }

    // 批量取得考試分數 + 詳細資訊 + 作答紀錄
    const examWithDetails = await Promise.all(
      exams.map(async (exam): Promise<ExamWithDetails> => {
        const [submission, detail, attempts] = useDemo
          ? [
              demoFetchExamSubmissions(exam.id) as TCExamSubmission | null,
              demoFetchExamDetail(courseId, exam.id) as TCExamDetail | null,
              demoFetchExamAttempts(courseId, exam.id) as TCExamAttempt[],
            ]
          : await Promise.all([
              tcFetchExamSubmissions(exam.id).catch(() => null),
              tcFetchExamDetail(courseId, exam.id).catch(() => null),
              tcFetchExamAttempts(courseId, exam.id).catch(() => [] as TCExamAttempt[]),
            ]);
        return { ...exam, submission, detail, attempts };
      }),
    );

    // 批量取得作業詳細資訊 + 繳交紀錄
    const homeworkItems: HomeworkItem[] = await Promise.all(
      rawHomeworks.map(async (hw: any): Promise<HomeworkItem> => {
        const hwId = Number(hw.id ?? 0);
        const [detail, submissions] = useDemo
          ? [
              demoFetchHomeworkDetail(courseId, hwId) as TCHomeworkDetail | null,
              demoFetchHomeworkSubmissions(courseId, hwId) as TCHWSubmission[],
            ]
          : await Promise.all([
              tcFetchHomeworkDetail(courseId, hwId).catch(() => null),
              tcFetchHomeworkSubmissions(courseId, hwId).catch(() => [] as TCHWSubmission[]),
            ]);
        return {
          id: hwId,
          title: String(hw.title ?? ''),
          end_time: hw.end_time ?? null,
          is_closed: hw.is_closed === true,
          module_id: Number(hw.module_id ?? 0),
          homework_submissions: Array.isArray(hw.homework_submissions)
            ? hw.homework_submissions
            : [],
          detail,
          submissions,
        };
      }),
    );

    // 組合每個 module 的教材、考試、作業
    return modules
      .filter((m) => !m.is_hidden)
      .sort((a, b) => a.sort - b.sort)
      .map((mod) => {
        // mod.id === 0 是我們合成的「課程內容」分類，收所有教材/考試/作業
        const isCatchAll = mod.id === 0;
        return {
          module: mod,
          // 不再限定 type === 'material'：所有 TronClass 教材類型都顯示
          // （video / online_video / audio / web_link / page / material / page 等）
          materials: activities.filter((a) => (isCatchAll ? true : a.module_id === mod.id)),
          exams: examWithDetails.filter((e) => (isCatchAll ? true : e.module_id === mod.id)),
          homeworks: homeworkItems.filter((h) => (isCatchAll ? true : h.module_id === mod.id)),
        };
      })
      .filter((d) => d.materials.length > 0 || d.exams.length > 0 || d.homeworks.length > 0);
  }, [auth.user?.uid, courseId, lmsOff]);

  // The module list rises in once on first arrival; refreshes keep it still.
  const stagger = useStagger(moduleData.length > 0);

  // 所有考試（跨 module）
  const allExams = useMemo(() => moduleData.flatMap((d) => d.exams), [moduleData]);

  // 統計
  const totalMaterials = useMemo(
    () => moduleData.reduce((s, d) => s + d.materials.length, 0),
    [moduleData],
  );
  const totalExams = allExams.length;
  const totalHomeworks = useMemo(
    () => moduleData.reduce((s, d) => s + d.homeworks.length, 0),
    [moduleData],
  );

  // Demo 課程不需登入；非 demo 課程才需登入
  if (!auth.user && !demoMode) {
    return (
      <Screen>
        <Card title="教材單元" subtitle="請先登入以查看課程教材">
          <Text style={{ color: theme.colors.muted, lineHeight: 22 }}>
            登入後即可查看各課程的教材、考試與成績。
          </Text>
        </Card>
      </Screen>
    );
  }

  if (!validCourseId) {
    return (
      <Screen>
        <ErrorState
          title="教材單元"
          subtitle="缺少課程資訊"
          actionText="返回"
          onAction={() => nav?.goBack?.()}
        />
      </Screen>
    );
  }

  if (lmsOff) {
    return (
      <Screen>
        {/* No in-app link: this build also blocks opening TronClass pages. */}
        <Card title={courseName} subtitle="這個版本沒有讀取 TronClass 教材">
          <Text style={{ ...theme.typography.bodySmall, color: theme.colors.textSecondary }}>
            教材、測驗與作業請用瀏覽器到 TronClass 網站查看。
          </Text>
        </Card>
      </Screen>
    );
  }

  if (loading) {
    // Same heading and grouped rows as the loaded page.
    return (
      <Screen noPadding>
        <CoursePageSkeleton label={`正在讀取${courseName}的教材`} groups={3} rows={2} />
      </Screen>
    );
  }

  if (error) {
    return (
      <Screen>
        <ErrorState
          title="教材讀取失敗"
          subtitle="這次沒有取得教材單元。"
          hint=""
          actionText="重新讀取"
          onAction={reload}
        />
      </Screen>
    );
  }

  const schoolActivitiesEntry = !demoMode ? (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel="成績與其他活動"
      accessibilityHint="查看同一門課的成績與校方活動入口"
      focusable
      onPress={() => {
        if (!validCourseId || demoMode) return;
        const target = { courseId, view: 'school' };
        if (typeof nav?.push === 'function') nav.push('TronClassWorkspace', target);
        else if (typeof nav?.navigate === 'function') nav.navigate('TronClassWorkspace', target);
        else Alert.alert('無法開啟課程活動', '請返回課程清單後再試。');
      }}
      style={({ pressed }) => ({
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'center',
        gap: 6,
        minHeight: 44,
        paddingHorizontal: 12,
        paddingVertical: 10,
        marginTop: 12,
        borderRadius: theme.radius.md,
        borderWidth: 1,
        borderColor: theme.colors.border,
        backgroundColor: pressed ? theme.colors.surfaceInteractive : theme.colors.surface,
      })}
    >
      <Ionicons name="open-outline" size={14} color={theme.colors.accent} />
      <Text style={{ color: theme.colors.accent, fontSize: 13, fontWeight: '600' }}>成績與其他活動</Text>
    </Pressable>
  ) : null;

  if (moduleData.length === 0) {
    return (
      <Screen>
        <Card title={courseName} subtitle={demoMode ? '此課程還沒上傳教材' : '這次未取得教材、作業或測驗'}>
          <Text style={{ color: theme.colors.muted, lineHeight: 22 }}>
            {demoMode
              ? '老師尚未發布章節內容。你可以先看看課程公告或討論串。'
              : '這份清單未列出可顯示的教材、作業或測驗；其他課程活動與來源狀態請到「成績與其他活動」確認。'}
          </Text>
          {schoolActivitiesEntry}
          {incompleteReads ? (
            <ActionPressable
              accessibilityRole="button"
              onPress={reload}
              style={({ pressed }) => ({
                alignItems: 'center',
                justifyContent: 'center',
                minHeight: 44,
                paddingVertical: 10,
                marginTop: 12,
                borderRadius: theme.radius.sm,
                backgroundColor: pressed ? theme.colors.surface3 : theme.colors.surface2,
                borderWidth: 1,
                borderColor: theme.colors.border,
              })}
            >
              <Text style={{ ...theme.typography.label, color: theme.colors.accent }}>重新讀取</Text>
            </ActionPressable>
          ) : null}
          {demoMode ? <ActionPressable
            accessibilityRole="button"
            onPress={() =>
              nav?.navigate?.('CourseDiscussion', {
                groupId: String(courseId),
                groupName: courseName,
              })
            }
            style={({ pressed }) => ({
              flexDirection: 'row',
              alignItems: 'center',
              justifyContent: 'center',
              gap: 6,
              minHeight: 44,
              paddingVertical: 10,
              borderRadius: theme.radius.sm,
              backgroundColor: pressed ? theme.colors.surface3 : theme.colors.surface2,
              borderWidth: 1,
              borderColor: theme.colors.border,
              marginTop: 12,
            })}
          >
            <Ionicons
              name="chatbubbles-outline"
              size={14}
              color={theme.colors.accent}
              accessible={false}
            />
            <Text style={{ ...theme.typography.label, color: theme.colors.accent }}>
              到課程討論看看
            </Text>
          </ActionPressable> : null}
        </Card>
      </Screen>
    );
  }

  return (
    <Screen noPadding>
      {/* 圖片預覽 Modal */}
      {previewImage && (
        <ImagePreviewModal
          visible={!!previewImage}
          imageUrl={previewImage.url}
          title={previewImage.title}
          onClose={() => setPreviewImage(null)}
        />
      )}

      <ScrollView
        style={{ flex: 1 }}
        accessibilityLabel="課程章節與教材列表"
        contentContainerStyle={{
          // The tab bar sits below the screen; only a calm bottom margin is needed.
          ...courseChipScrollContentStyle(false),
          gap: 14,
        }}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            title="重新整理"
            tintColor={theme.colors.primary}
            accessibilityLabel="重新整理課程內容"
            onRefresh={() => {
              void refresh();
            }}
          />
        }
      >
        {demoMode ? (
          <View style={{ alignItems: 'flex-end' }}>
            <CourseDemoDataRibbon />
          </View>
        ) : null}
        {/* 課程標題 */}
        <View
          style={{
            paddingBottom: 14,
            borderBottomWidth: StyleSheet.hairlineWidth,
            borderBottomColor: theme.colors.separator,
            gap: 4,
          }}
        >
          <Text
            accessibilityRole="header"
            style={{ ...theme.typography.title2, color: theme.colors.text }}
          >
            {courseName}
          </Text>
          <Text style={{ ...theme.typography.footnote, color: theme.colors.textSecondary }}>
            {[
              `${moduleData.length} 個章節`,
              `${totalMaterials} 份教材`,
              totalExams > 0 ? `${totalExams} 項測驗` : null,
              totalHomeworks > 0 ? `${totalHomeworks} 份作業` : null,
            ]
              .filter(Boolean)
              .join(' · ')}
          </Text>
          {schoolActivitiesEntry}
        </View>

        {incompleteReads ? (
          <StatusLine tone="warning">
            有部分課程內容沒有讀到，清單可能不完整；下拉可以重新讀取。
          </StatusLine>
        ) : null}

        {/* 成績概覽 */}
        <ScoreOverview exams={allExams} courseId={courseId} />

        {/* 章節列表 */}
        <SectionTitle text="章節與教材" />
        {moduleData.map((data, index) => {
          const slot = stagger(index);
          return (
            <FadeIn key={data.module.id} delay={slot.delay} disabled={slot.disabled}>
              <ModuleSection
                data={data}
                courseId={courseId}
                isExpanded={expandedId === data.module.id}
                onToggle={() => {
                  animateNext();
                  setExpandedId(expandedId === data.module.id ? null : data.module.id);
                }}
                onPreviewImage={handlePreviewImage}
              />
            </FadeIn>
          );
        })}
      </ScrollView>
    </Screen>
  );
}
