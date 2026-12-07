import { privateFileNonce } from '../services/privateFileNonce';
import { PRIVATE_IMAGE_TYPES, safePrivateFileName } from '@campus/shared/src/privateFileAccess';
import { PRIVATE_FILE_UPLOADS_PER_MINUTE } from '@campus/shared/src/privateFileUploads';
import { privateAttachmentPaths } from '@campus/shared/src/privateFileMedia';
import * as DocumentPicker from 'expo-document-picker';
import {
  isSupabaseFileStorageEnabled,
  privateGroupAssignmentPath,
  uploadPrivateFile,
  claimPrivateFile,
} from '../services/privateFiles';
import { PrivateAttachment } from '../ui/PrivateAttachment';
import React, {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react';
import {
  ActivityIndicator,
  Alert,
  KeyboardAvoidingView,
  Platform,
  ScrollView,
  Text,
  TextInput,
  View,
} from 'react-native';
import { useFocusEffect, useNavigation } from '@react-navigation/native';

import { useAuth } from '../state/auth';
import { toPublicSchoolId } from '@campus/shared/src/schoolIds';
import { useSchool } from '../state/school';
import { formatTaipeiDateTime, parseTaipeiInstant } from '@campus/shared/src/taipeiTime';
import { getThemeVersion, subscribeToTheme, theme } from '../ui/theme';
import { useDataSource } from '../hooks/useDataSource';
import type { Assignment, Submission, Attachment } from '../data/types';
import { getDataSourceEvidence } from '../data/source';
import { publishedAssignmentGrade, type PublishedAssignmentGrade } from '../data/assignmentGrade';
import { onAssignmentSubmitted } from '../services/companionHooks';
import { safeNavigate } from '../utils/safeNavigate';
import { revealAssignmentSubmitArea } from './nuni/scrollAssignment';
import { ActionPressable } from '../ui/interactive/ActionPressable';
import { useHaptics } from '../ui/haptics';
import { FadeIn } from '../ui/motion';
import { CoursePageSkeleton, StatusLine } from './detailParts';

const UPLOAD_UNAVAILABLE_MESSAGE = '目前無法上傳附件，請重新開啟作業後再試。';
/** Errors already worded in Chinese for people; anything else gets the generic line. */
const USER_FACING_MESSAGE = /[\u4e00-\u9fff]/;

type RouteParams = {
  courseId?: string;
  groupId?: string;
  hwId?: string;
  assignmentId?: string;
  hwTitle?: string;
  title?: string;
  dueAt?: string;
  description?: string;
  scrollToSubmit?: boolean;
  fromReminder?: boolean;
  sourceUid?: string;
  sourceSchoolId?: string;
};

type RouteProps = {
  route?: {
    params?: RouteParams;
  };
};

type AssignmentRecord = Assignment & {
  published?: boolean;
  status?: string;
  allowLateSubmission?: boolean;
};

type SelectedFile =
  | { localId: string; asset: DocumentPicker.DocumentPickerAsset; saved?: never }
  | { localId: string; saved: Attachment; asset?: never };

function readAttachments(value: unknown, requireValid: boolean): Attachment[] {
  if (value == null) return [];
  const invalid = '草稿中的附件資料無法辨識，請重新讀取後確認。';
  if (!Array.isArray(value)) {
    if (requireValid) throw new Error(invalid);
    return [];
  }
  return value.flatMap((entry: unknown) => {
    const [url] = privateAttachmentPaths([entry]);
    if (!url) {
      if (requireValid) throw new Error(invalid);
      return [];
    }
    const metadata = entry && typeof entry === 'object' ? (entry as Partial<Attachment>) : {};
    return [
      {
        id: asText(metadata.id) || url,
        url,
        name: asText(metadata.name).trim() || url.split(/[?#]/)[0].split('/').pop() || '附件',
        type: metadata.type ?? 'document',
        ...(typeof metadata.size === 'number' ? { size: metadata.size } : {}),
        ...(typeof metadata.mimeType === 'string' ? { mimeType: metadata.mimeType } : {}),
      },
    ];
  });
}

// A refresh may reorder draft entries. Keep the identity of each occurrence, even for legacy duplicates.
function draftSelections(attachments: Attachment[]) {
  const occurrences = new Map<string, number>();
  return attachments.map((saved) => {
    const count = occurrences.get(saved.url) ?? 0;
    occurrences.set(saved.url, count + 1);
    return { localId: JSON.stringify([saved.url, count]), saved };
  });
}

const MAX_ATTACHMENTS = PRIVATE_FILE_UPLOADS_PER_MINUTE;
const TOUCH_TARGET = 44;

function excessWithNewFiles(files: SelectedFile[]): number {
  return files.some((file) => file.asset) ? Math.max(0, files.length - MAX_ATTACHMENTS) : 0;
}

function asText(value: unknown, fallback = ''): string {
  return typeof value === 'string' ? value : fallback;
}

const DEMO_SUBMISSION_MESSAGE =
  '目前使用示範資料，無法查看正式繳交紀錄或繳交作業。請切換至正式課程後再試。';

function usesDemoData(): boolean {
  const evidence = getDataSourceEvidence();
  return evidence?.mode === 'mock' || evidence?.sourceLabel === 'mock';
}

function receiptInstant(value: unknown): string | null {
  try {
    const source =
      value && typeof value === 'object' && 'toDate' in value
        ? (value as { toDate: () => Date }).toDate()
        : value;
    if (typeof source !== 'string' && typeof source !== 'number' && !(source instanceof Date))
      return null;
    const time = parseTaipeiInstant(source);
    return time === null ? null : new Date(time).toISOString();
  } catch {
    return null;
  }
}

export default function HomeworkSubmitScreen(props: RouteProps) {
  const { user } = useAuth();
  const { school } = useSchool();
  const params = props.route?.params ?? {};
  const scopeKey = JSON.stringify([
    user?.uid, school.id, params.sourceUid, params.sourceSchoolId, params.courseId || params.groupId, params.hwId || params.assignmentId,
  ]);
  const activeScope = useRef(scopeKey);
  activeScope.current = scopeKey;
  if ((params.sourceUid && params.sourceUid !== user?.uid) ||
      (params.sourceSchoolId && toPublicSchoolId(params.sourceSchoolId) !== toPublicSchoolId(school.id))) {
    return <View style={{ padding: 20 }}><Text accessibilityRole="alert" style={{ color: theme.colors.text }}>
      請切回收到這則作業提醒的學校帳號與校園。
    </Text></View>;
  }
  return <HomeworkSubmitContent key={scopeKey} {...props} uid={user?.uid ?? ''}
    scopeKey={scopeKey} activeScope={activeScope} />;
}

function HomeworkSubmitContent({
  route,
  uid,
  scopeKey,
  activeScope,
}: RouteProps & {
  uid: string;
  scopeKey: string;
  activeScope: React.MutableRefObject<string>;
}) {
  const navigation = useNavigation<any>();
  useSyncExternalStore(subscribeToTheme, getThemeVersion, getThemeVersion);
  const haptics = useHaptics();
  const ds = useDataSource();
  const params = route?.params ?? {};
  const courseId = asText(params.courseId || params.groupId);
  const hwId = asText(params.hwId || params.assignmentId);
  const focused = useRef(false);
  const generation = useRef(0);
  const pendingSubmit = useRef(false);
  const answerEdited = useRef(false);
  const isCurrent = useCallback(
    () => focused.current && activeScope.current === scopeKey,
    [activeScope, scopeKey],
  );
  const matchesReceipt = useCallback(
    (receipt: Submission | null | undefined) =>
      Boolean(
        receipt &&
        receipt.id &&
        receipt.assignmentId === hwId &&
        receipt.userId === uid &&
        receipt.groupId === courseId,
      ),
    [courseId, hwId, uid],
  );

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [title, setTitle] = useState('作業繳交');
  const [description, setDescription] = useState('');
  const [dueAt, setDueAt] = useState<string | null>(null);
  const [invalidDeadline, setInvalidDeadline] = useState(false);
  const [receiptUnconfirmed, setReceiptUnconfirmed] = useState(false);
  const [allowLate, setAllowLate] = useState(false);
  const [closed, setClosed] = useState(false);
  const [unpublished, setUnpublished] = useState(false);
  const [quizLike, setQuizLike] = useState(false);
  const [files, setFiles] = useState<SelectedFile[]>([]);
  const filesRef = useRef<SelectedFile[]>([]);
  const nextFileId = useRef(0);
  const reviewedDraft = useRef<Array<Attachment | string>>([]);
  const removedDraftFiles = useRef(new Set<string>());
  const commitFiles = useCallback((next: SelectedFile[]) => {
    filesRef.current = next;
    setFiles(next);
  }, []);

  const [attachments, setAttachments] = useState<Attachment[]>([]);
  // Completed uploads keyed by the stable local selection id, so retries survive reordering/removal.
  const uploadedFiles = useRef(new Map<string, Attachment>());
  const [picking, setPicking] = useState(false);
  const pickingRef = useRef(false);
  const pickSession = useRef(0);
  const [answer, setAnswer] = useState('');
  const [submittedAt, setSubmittedAt] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [points, setPoints] = useState<number | null>(null);
  const [grade, setGrade] = useState<PublishedAssignmentGrade | null>(null);
  // Inline replacements for blocking dialogs. `confirmation` is set only from a verified receipt.
  const [formNotice, setFormNotice] = useState<{ tone: 'danger' | 'warning'; text: string } | null>(
    null,
  );
  const [confirmation, setConfirmation] = useState<{ reminderWarning?: string } | null>(null);

  const load = useCallback(async () => {
    if (!isCurrent()) return;
    if (pendingSubmit.current) {
      setLoading(false);
      setReceiptUnconfirmed(true);
      return;
    }
    const request = ++generation.current;
    const current = () => isCurrent() && request === generation.current;
    setLoading(true);
    setError('');
    try {
      if (usesDemoData()) throw new Error(DEMO_SUBMISSION_MESSAGE);
      if (!courseId || !hwId) throw new Error('找不到這份作業。可能已被刪除，或你沒有查看權限。');
      if (!uid) throw new Error('請先登入。');
      const [assignment, submission] = await Promise.all([
        ds.getAssignment(hwId, courseId) as Promise<AssignmentRecord | null>,
        ds.getSubmission(hwId, uid, courseId) as Promise<Submission | null>,
      ]);
      if (!current()) return;
      if (usesDemoData()) throw new Error(DEMO_SUBMISSION_MESSAGE);
      if (!assignment || assignment.id !== hwId || assignment.groupId !== courseId) {
        if (params.fromReminder) {
          Alert.alert('無法開啟作業', '作業已移除，或你目前沒有這門課的權限。');
          safeNavigate(navigation, 'LearnHome');
          return;
        }
        throw new Error('找不到這份作業，或你尚未加入這門課。');
      }
      if (submission && !matchesReceipt(submission))
        throw new Error('繳交紀錄與這份作業不符，請重新讀取確認。');
      const status = asText(assignment.status);
      const type = asText(assignment.type);
      setTitle(asText(assignment.title, '作業繳交'));
      setDescription(asText(assignment.description));
      const deadline = receiptInstant(assignment.dueAt);
      setDueAt(deadline);
      setInvalidDeadline(assignment.dueAt != null && deadline === null);
      setAllowLate(assignment.allowLateSubmission === true);
      setUnpublished(
        assignment.published === false ||
          ['draft', 'retracted', 'archived', 'deleted'].includes(status),
      );
      setClosed(status === 'closed');
      setQuizLike(['quiz', 'exam'].includes(type));
      setPoints(
        typeof assignment.points === 'number' && Number.isFinite(assignment.points)
          ? assignment.points
          : null,
      );
      const already = receiptInstant(submission?.submittedAt);
      setGrade(
        already ? publishedAssignmentGrade(submission as unknown as Record<string, unknown>) : null,
      );
      setSubmittedAt(already);
      const serverDraft = asText(submission?.status) === 'draft' && submission?.submittedAt == null;
      const savedAttachments = readAttachments(submission?.attachments, serverDraft);
      setAttachments(savedAttachments);
      const draftFiles = serverDraft ? draftSelections(savedAttachments) : [];
      reviewedDraft.current = serverDraft ? (submission?.attachments ?? []) : [];
      commitFiles([
        ...draftFiles.filter((file) => !removedDraftFiles.current.has(file.localId)),
        ...filesRef.current.filter((file) => file.asset),
      ]);
      setReceiptUnconfirmed(Boolean(submission && !already && !serverDraft));
      // Keep local edits, including an intentionally empty answer, when refreshing a draft.
      if (already || (serverDraft && !answerEdited.current)) setAnswer(asText(submission?.content));
    } catch (e) {
      if (current()) {
        const message = String((e as Error)?.message ?? e);
        if (params.fromReminder && /permission|denied|權限|尚未加入/i.test(message)) {
          Alert.alert('無法開啟作業', '你目前沒有這份作業的權限，請從課程頁重新確認。');
          safeNavigate(navigation, 'LearnHome');
        } else setError(message);
      }
    } finally {
      if (current()) setLoading(false);
    }
  }, [
    commitFiles,
    courseId,
    ds,
    hwId,
    isCurrent,
    matchesReceipt,
    navigation,
    params.fromReminder,
    uid,
  ]);

  // Invalidates any in-flight picker (blur, refocus or unmount) and releases its lock.
  const invalidatePicker = useCallback(() => {
    pickSession.current += 1;
    if (!pickingRef.current) return;
    pickingRef.current = false;
    setPicking(false);
  }, []);

  const fileSubmit = process.env.EXPO_PUBLIC_ASSIGNMENT_FILE_SUBMIT_ENABLED === 'true';
  const classWorkspaceFileSubmit =
    fileSubmit && courseId.startsWith('cw_') && hwId.startsWith('cwa_');

  useFocusEffect(
    useCallback(() => {
      focused.current = true;
      if (!pendingSubmit.current) setSubmitting(false);
      if (classWorkspaceFileSubmit) {
        safeNavigate(navigation, 'NuniWorkspace', {
          tab: 'courses',
          workspaceId: courseId,
          assignmentId: hwId,
        });
        return () => {
          focused.current = false;
          generation.current += 1;
          invalidatePicker();
        };
      }
      void load();
      return () => {
        focused.current = false;
        generation.current += 1;
        invalidatePicker();
      };
    }, [classWorkspaceFileSubmit, courseId, hwId, invalidatePicker, load, navigation]),
  );

  const dueText = useMemo(() => {
    if (invalidDeadline) return '截止時間無法確認';
    if (!dueAt) return '';
    const due = Date.parse(dueAt);
    if (!Number.isFinite(due)) return '';
    const diffH = (due - Date.now()) / (1000 * 60 * 60);
    if (diffH < 0) return `已截止`;
    if (diffH < 24) return `${Math.max(1, Math.round(diffH))} 小時後截止`;
    return `${Math.round(diffH / 24)} 天後截止`;
  }, [dueAt, invalidDeadline]);

  const overdueLocked = useMemo(() => {
    if (!dueAt) return false;
    const due = Date.parse(dueAt);
    return Number.isFinite(due) && due < Date.now() && !allowLate;
  }, [allowLate, dueAt]);

  const blocked =
    unpublished ||
    closed ||
    overdueLocked ||
    invalidDeadline ||
    receiptUnconfirmed ||
    quizLike ||
    !!submittedAt;
  const scrollRef = useRef<ScrollView | null>(null);
  const submitRef = useRef<View | null>(null);
  const scrollOffset = useRef(0);
  useEffect(() => {
    if (!params.scrollToSubmit || loading) return;
    const timer = setTimeout(() => {
      revealAssignmentSubmitArea(scrollRef.current, submitRef.current, {
        contentOffsetY: scrollOffset.current,
        isActive: isCurrent,
      });
    }, 50);
    return () => clearTimeout(timer);
  }, [isCurrent, loading, params.scrollToSubmit]);
  const overdue = useMemo(() => {
    if (!dueAt) return false;
    const due = Date.parse(dueAt);
    return Number.isFinite(due) && due < Date.now();
  }, [dueAt]);

  const handleSubmit = useCallback(async () => {
    if (!isCurrent() || pendingSubmit.current || pickingRef.current || loading || blocked) return;
    if (usesDemoData()) {
      setError(DEMO_SUBMISSION_MESSAGE);
      return;
    }
    if (dueAt && Date.parse(dueAt) < Date.now() && !allowLate) {
      haptics.warning();
      setFormNotice({ tone: 'danger', text: '作業已截止；如需補交，請聯絡授課教師。' });
      return;
    }
    const text = answer.trim();
    const reviewedFiles = filesRef.current;
    if (excessWithNewFiles(reviewedFiles)) return;
    if ((!text && !reviewedFiles.length) || text.length > 20000) {
      haptics.warning();
      setFormNotice({ tone: 'danger', text: '請先寫作業內容（1 至 20,000 字）再繳交。' });
      return;
    }
    haptics.commit();
    setFormNotice(null);
    pendingSubmit.current = true;
    const request = ++generation.current;
    const current = () => isCurrent() && request === generation.current;
    setSubmitting(true);
    let submissionStarted = false;
    try {
      const submitAttachments: Attachment[] = [];
      const uploadEnabled = isSupabaseFileStorageEnabled();
      const batch = Date.now();
      const claimScope = `groups/${courseId}/assignments/${hwId}/submissions/${uid}`;
      const uploaded = uploadedFiles.current;
      for (const [index, file] of reviewedFiles.entries()) {
        if (!current()) return;
        if (file.saved) {
          submitAttachments.push(file.saved);
          continue;
        }
        if (!uploadEnabled) throw new Error(UPLOAD_UNAVAILABLE_MESSAGE);
        const { localId, asset } = file;
        const completed = uploaded.get(localId);
        if (completed) {
          try {
            await claimPrivateFile(completed.url, claimScope);
            submitAttachments.push(completed);
            continue;
          } catch (error) {
            if ((error as { statusCode?: number }).statusCode !== 410) throw error;
            uploaded.delete(localId);
          }
          if (!current()) return;
        }
        const filename = safePrivateFileName(`${batch}-${index}-${privateFileNonce()}`, asset.name);
        const path = privateGroupAssignmentPath(courseId, hwId, uid, filename);
        if (!path) throw new Error('附件路徑無效');
        const blob = await (await fetch(asset.uri)).blob();
        if (!current()) return;
        await uploadPrivateFile({
          path,
          body: blob,
          originalFilename: asset.name,
          contentType: asset.mimeType || blob.type,
        });
        const attachment: Attachment = {
          id: path,
          name: asset.name,
          url: path,
          type: asset.mimeType?.startsWith('image/') ? 'image' : 'document',
          size: blob.size,
        };
        uploaded.set(localId, attachment);
        if (!current()) return;
        try {
          await claimPrivateFile(path, claimScope);
        } catch (error) {
          if ((error as { statusCode?: number }).statusCode === 410) uploaded.delete(localId);
          throw error;
        }
        submitAttachments.push(attachment);
      }
      if (!current()) return;
      submissionStarted = true;
      const receipt = await ds.submitAssignment(
        {
          assignmentId: hwId,
          userId: uid,
          groupId: courseId,
          content: text,
          ...(uploadEnabled || reviewedDraft.current.length
            ? { attachments: submitAttachments }
            : {}),
        },
        reviewedDraft.current,
      );
      if (!current()) return;
      if (usesDemoData()) throw new Error(DEMO_SUBMISSION_MESSAGE);
      const confirmedAt = receiptInstant(receipt?.submittedAt);
      if (
        !matchesReceipt(receipt) ||
        !confirmedAt ||
        receipt.content !== text ||
        receipt.status !== 'submitted'
      ) {
        setReceiptUnconfirmed(true);
        throw new Error('伺服器尚未回傳可核對的繳交紀錄。內容已保留，請重新核對後再操作。');
      }
      setSubmittedAt(confirmedAt);
      setAttachments(readAttachments(receipt.attachments, false));
      setAnswer(receipt.content);
      setGrade(publishedAssignmentGrade(receipt as unknown as Record<string, unknown>));
      onAssignmentSubmitted({ uid, assignmentId: hwId });
      // Verified receipt: confirm in place instead of a blocking dialog.
      haptics.success();
      setConfirmation({ reminderWarning: receipt.reminderWarning || undefined });
    } catch (e) {
      if (current()) {
        setReceiptUnconfirmed(submissionStarted);
        haptics.warning();
        const message = String((e as Error)?.message ?? e);
        // After the write started the recheck view explains itself; before it, nothing was sent.
        if (!submissionStarted) {
          setFormNotice({
            tone: 'danger',
            // Messages written for people (for example the upload rate limit) are shown as they are;
            // technical errors get one honest line instead of a guessed cause.
            text: USER_FACING_MESSAGE.test(message)
              ? message
              : '這次沒有完成繳交，內容已保留，請再試一次。',
          });
        }
      }
    } finally {
      pendingSubmit.current = false;
      if (isCurrent()) {
        setSubmitting(false);
        if (!current()) setReceiptUnconfirmed(true);
      }
    }
  }, [
    allowLate,
    answer,
    blocked,
    courseId,
    ds,
    dueAt,
    haptics,
    hwId,
    isCurrent,
    loading,
    matchesReceipt,
    uid,
  ]);

  const uploadEnabled = isSupabaseFileStorageEnabled();
  const attachmentControlsLocked = blocked || submitting || picking;
  const addDisabled = attachmentControlsLocked || files.length >= MAX_ATTACHMENTS;
  const excessFiles = excessWithNewFiles(files);
  const submitDisabled =
    attachmentControlsLocked || excessFiles > 0 || (!answer.trim() && !files.length);

  const pickFiles = useCallback(async () => {
    if (!isCurrent() || blocked || pendingSubmit.current || pickingRef.current) return;
    if (filesRef.current.length >= MAX_ATTACHMENTS) {
      setFormNotice({
        tone: 'warning',
        text: `最多只能附上 ${MAX_ATTACHMENTS} 個附件；請先移除不需要的附件。`,
      });
      return;
    }
    pickingRef.current = true;
    const session = ++pickSession.current;
    const pickIsCurrent = () => isCurrent() && session === pickSession.current;
    setPicking(true);
    try {
      const picked = await DocumentPicker.getDocumentAsync({
        type: [
          ...PRIVATE_IMAGE_TYPES,
          'application/pdf',
          'text/plain',
          'application/msword',
          'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
        ],
        multiple: true,
        copyToCacheDirectory: true,
      });
      if (picked.canceled || !pickIsCurrent() || !picked.assets.length) return;
      const reviewed = filesRef.current;
      if (reviewed.length + picked.assets.length > MAX_ATTACHMENTS) {
        haptics.warning();
        setFormNotice({
          tone: 'warning',
          text: `這次選了 ${picked.assets.length} 個，超過 ${MAX_ATTACHMENTS} 個附件上限；已保留原本的 ${reviewed.length} 個附件。`,
        });
        return;
      }
      const added = picked.assets.map((asset) => ({
        localId: `file-${++nextFileId.current}`,
        asset,
      }));
      setFormNotice(null);
      commitFiles([...reviewed, ...added]);
    } catch {
      if (pickIsCurrent()) {
        haptics.warning();
        setFormNotice({ tone: 'danger', text: '無法選取附件，請再試一次。' });
      }
    } finally {
      if (pickIsCurrent()) {
        pickingRef.current = false;
        setPicking(false);
      }
    }
  }, [blocked, commitFiles, haptics, isCurrent]);

  const removeFile = useCallback(
    (localId: string) => {
      if (!isCurrent() || blocked || pendingSubmit.current || pickingRef.current) return;
      if (filesRef.current.some((file) => file.localId === localId && file.saved)) {
        removedDraftFiles.current.add(localId);
      }
      uploadedFiles.current.delete(localId);
      commitFiles(filesRef.current.filter((file) => file.localId !== localId));
    },
    [blocked, commitFiles, isCurrent],
  );

  const bodyText = theme.typography.bodySmall;
  const panel = {
    backgroundColor: theme.colors.surface,
    borderRadius: theme.radius.md,
    padding: theme.space.md,
  };
  const solidButton = (pressed: boolean) => ({
    minHeight: 44,
    paddingHorizontal: theme.space.md,
    justifyContent: 'center' as const,
    borderRadius: theme.radius.md,
    backgroundColor: pressed ? theme.colors.accentHover : theme.colors.accent,
  });
  const outlineButton = (pressed: boolean) => ({
    minHeight: 44,
    paddingHorizontal: theme.space.md,
    justifyContent: 'center' as const,
    borderRadius: theme.radius.md,
    borderWidth: 1,
    borderColor: theme.colors.border,
    backgroundColor: pressed ? theme.colors.surfaceInteractive : theme.colors.surface,
  });

  return (
    <KeyboardAvoidingView
      style={{ flex: 1, backgroundColor: theme.colors.bg }}
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}
    >
      <ScrollView
        ref={scrollRef}
        onScroll={(event) => {
          scrollOffset.current = event.nativeEvent.contentOffset.y;
        }}
        scrollEventThrottle={16}
        contentContainerStyle={{
          paddingHorizontal: theme.layout.screenHorizontalPadding,
          paddingTop: theme.space.md,
          paddingBottom: theme.space.xxl,
        }}
        keyboardShouldPersistTaps="handled"
      >
        <View
          style={{
            backgroundColor: theme.colors.surface,
            borderRadius: theme.radius.md,
            padding: theme.space.md,
            borderLeftWidth: 4,
            borderLeftColor: overdue ? theme.colors.danger : theme.colors.accent,
          }}
        >
          <Text
            accessibilityRole="header"
            style={{ ...theme.typography.title3, color: theme.colors.text }}
          >
            {title}
          </Text>
          {dueText ? (
            <Text
              style={{
                ...theme.typography.footnote,
                color: overdue ? theme.colors.danger : theme.colors.muted,
                marginTop: theme.space.xs,
              }}
            >
              {overdue ? '已截止 · ' : ''}
              {dueText}
            </Text>
          ) : (
            <Text
              style={{
                ...theme.typography.footnote,
                color: theme.colors.muted,
                marginTop: theme.space.xs,
              }}
            >
              未設截止時間
            </Text>
          )}
          {description ? (
            <Text
              style={{ ...bodyText, marginTop: theme.space.md, color: theme.colors.textSecondary }}
            >
              {description}
            </Text>
          ) : (
            <Text style={{ ...bodyText, marginTop: theme.space.md, color: theme.colors.muted }}>
              教師尚未填寫作業說明。
            </Text>
          )}
        </View>

        {classWorkspaceFileSubmit ? (
          <View style={{ ...panel, marginTop: theme.space.md }}>
            <Text style={{ ...bodyText, color: theme.colors.textSecondary }}>
              正在前往可傳檔的作業繳交…
            </Text>
          </View>
        ) : loading ? (
          <View style={{ marginHorizontal: -theme.layout.screenHorizontalPadding }}>
            <CoursePageSkeleton
              label="正在讀取作業"
              heading={false}
              groups={2}
              rows={2}
              leading={false}
            />
          </View>
        ) : error ? (
          <View style={{ ...panel, marginTop: theme.space.md, gap: theme.space.md }}>
            <StatusLine tone="danger">{error}</StatusLine>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: theme.space.sm }}>
              <ActionPressable
                accessibilityRole="button"
                onPress={() => void load()}
                style={({ pressed }) => solidButton(pressed)}
              >
                <Text style={{ ...theme.typography.label, color: theme.colors.onAccent }}>
                  重新讀取
                </Text>
              </ActionPressable>
              <ActionPressable
                accessibilityRole="button"
                onPress={() => safeNavigate(navigation, 'LearnHome')}
                style={({ pressed }) => outlineButton(pressed)}
              >
                <Text style={{ ...theme.typography.label, color: theme.colors.text }}>
                  返回課程
                </Text>
              </ActionPressable>
            </View>
          </View>
        ) : (
          <>
            <View style={{ ...panel, marginTop: theme.space.md }}>
              <Text style={{ ...theme.typography.label, color: theme.colors.text }}>繳交方式</Text>
              <Text
                style={{
                  ...theme.typography.footnote,
                  marginTop: theme.space.xs,
                  color: theme.colors.textSecondary,
                }}
              >
                {uploadEnabled
                  ? '可繳交文字與圖片或文件附件。'
                  : reviewedDraft.current.length
                    ? '可保留或移除草稿附件，目前無法新增附件。'
                    : '目前只支援文字繳交，無法從 App 傳檔。'}
              </Text>
            </View>
            {quizLike ? (
              <Text
                style={{
                  ...bodyText,
                  marginTop: theme.space.md,
                  color: theme.colors.textSecondary,
                }}
              >
                請透過評量頁面作答。
              </Text>
            ) : unpublished ? (
              <Text
                style={{
                  ...bodyText,
                  marginTop: theme.space.md,
                  color: theme.colors.textSecondary,
                }}
              >
                此作業尚未開放。
              </Text>
            ) : submittedAt ? (
              <FadeIn disabled={!confirmation} style={{ marginTop: theme.space.md }}>
                {confirmation ? (
                  <View style={{ ...panel, gap: theme.space.sm, marginBottom: theme.space.md }}>
                    <StatusLine tone="success">伺服器已確認收到這份作業。</StatusLine>
                    {confirmation.reminderWarning ? (
                      <StatusLine tone="warning">{confirmation.reminderWarning}</StatusLine>
                    ) : null}
                    <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: theme.space.sm }}>
                      {confirmation.reminderWarning ? (
                        <ActionPressable
                          accessibilityRole="button"
                          onPress={() => {
                            if (isCurrent()) safeNavigate(navigation, 'CampusAssistant');
                          }}
                          style={({ pressed }) => outlineButton(pressed)}
                        >
                          <Text style={{ ...theme.typography.label, color: theme.colors.text }}>
                            管理提醒
                          </Text>
                        </ActionPressable>
                      ) : null}
                      <ActionPressable
                        accessibilityRole="button"
                        onPress={() => {
                          if (isCurrent()) navigation.goBack();
                        }}
                        style={({ pressed }) => outlineButton(pressed)}
                      >
                        <Text style={{ ...theme.typography.label, color: theme.colors.text }}>
                          返回
                        </Text>
                      </ActionPressable>
                    </View>
                  </View>
                ) : null}
                <Text
                  accessibilityRole="header"
                  style={{
                    ...theme.typography.label,
                    color: theme.colors.text,
                    marginBottom: theme.space.xs,
                  }}
                >
                  已繳交內容
                </Text>
                <Text
                  style={{
                    ...theme.typography.footnote,
                    color: theme.colors.muted,
                    marginBottom: theme.space.md,
                    fontVariant: ['tabular-nums'],
                  }}
                >
                  繳交時間：{formatTaipeiDateTime(submittedAt)}
                </Text>
                <Text
                  style={{
                    ...bodyText,
                    backgroundColor: theme.colors.surface,
                    borderRadius: theme.radius.md,
                    padding: theme.space.md,
                    color: theme.colors.text,
                  }}
                >
                  {answer || '（無文字內容）'}
                </Text>
                {attachments.map((file, index) => (
                  <PrivateAttachment
                    key={`${index}-${file.url}`}
                    path={file.url}
                    label={file.name}
                  />
                ))}
                {grade ? (
                  <View
                    accessibilityLabel="作業評分"
                    style={{
                      ...panel,
                      marginTop: theme.space.md,
                      borderWidth: 1,
                      borderColor: theme.colors.border,
                    }}
                  >
                    <Text
                      style={{
                        ...theme.typography.callout,
                        fontWeight: '700',
                        color: theme.colors.text,
                      }}
                    >
                      教師已評分：{grade.score}
                      {points !== null ? ` / ${points}` : ''} 分
                    </Text>
                    {grade.revisionCount > 0 ? (
                      <Text
                        style={{
                          ...theme.typography.footnote,
                          marginTop: theme.space.sm,
                          color: theme.colors.textSecondary,
                        }}
                      >
                        此筆評分已更正 {grade.revisionCount} 次，顯示目前已發布的結果。
                      </Text>
                    ) : null}
                    {grade.feedback ? (
                      <Text
                        style={{
                          ...bodyText,
                          marginTop: theme.space.sm,
                          color: theme.colors.textSecondary,
                        }}
                      >
                        {grade.feedback}
                      </Text>
                    ) : null}
                    {grade.publishedAt ? (
                      <Text
                        style={{
                          ...theme.typography.caption,
                          marginTop: theme.space.sm,
                          color: theme.colors.muted,
                        }}
                      >
                        發布時間：
                        {new Date(grade.publishedAt).toLocaleString('zh-TW', {
                          timeZone: 'Asia/Taipei',
                        })}
                      </Text>
                    ) : null}
                  </View>
                ) : (
                  <View
                    style={{
                      ...panel,
                      marginTop: theme.space.md,
                      borderWidth: 1,
                      borderColor: theme.colors.border,
                    }}
                  >
                    <Text style={{ ...bodyText, color: theme.colors.textSecondary }}>
                      作業已收到；老師公布評分後，會顯示在這裡。
                    </Text>
                  </View>
                )}
                <View
                  style={{
                    marginTop: theme.space.md,
                    padding: theme.space.md,
                    backgroundColor: grade ? theme.colors.successSoft : theme.colors.infoSoft,
                    borderRadius: theme.radius.md,
                    flexDirection: 'row',
                    justifyContent: 'center',
                    alignItems: 'center',
                    gap: theme.space.sm,
                  }}
                >
                  <Text
                    style={{
                      ...theme.typography.label,
                      color: grade ? theme.colors.success : theme.colors.accent,
                      textAlign: 'center',
                    }}
                  >
                    {grade ? '已繳交 · 教師已發布評分' : '已繳交 · 等待老師評分'}
                  </Text>
                </View>
              </FadeIn>
            ) : receiptUnconfirmed ? (
              <View style={{ ...panel, marginTop: theme.space.md, gap: theme.space.md }}>
                <Text
                  accessibilityRole="alert"
                  style={{ ...bodyText, color: theme.colors.warning }}
                >
                  繳交狀態尚未確認，請先核對紀錄，避免重複送出。
                </Text>
                {answer ? (
                  <Text style={{ ...bodyText, color: theme.colors.text }}>{answer}</Text>
                ) : null}
                <ActionPressable
                  onPress={() => void load()}
                  accessibilityRole="button"
                  disabled={submitting}
                  style={({ pressed }) => ({ ...solidButton(pressed), alignSelf: 'flex-start' })}
                >
                  <Text style={{ ...theme.typography.label, color: theme.colors.onAccent }}>
                    重新核對繳交紀錄
                  </Text>
                </ActionPressable>
              </View>
            ) : invalidDeadline ? (
              <Text
                accessibilityRole="alert"
                style={{
                  ...bodyText,
                  marginTop: theme.space.md,
                  color: theme.colors.textSecondary,
                }}
              >
                目前無法確認截止時間，請重新開啟作業或聯絡授課教師。
              </Text>
            ) : closed || overdueLocked ? (
              <Text
                style={{
                  ...bodyText,
                  marginTop: theme.space.md,
                  color: theme.colors.textSecondary,
                }}
              >
                作業已截止；如需補交，請聯絡授課教師。
              </Text>
            ) : (
              <View ref={submitRef} collapsable={false}>
                <View style={{ marginTop: theme.space.md }}>
                  <Text
                    style={{
                      ...theme.typography.label,
                      color: theme.colors.text,
                      marginBottom: theme.space.xs,
                    }}
                  >
                    文字作業內容
                  </Text>
                  <TextInput
                    placeholderTextColor={theme.colors.muted}
                    value={answer}
                    onChangeText={(text) => {
                      if (!isCurrent() || pendingSubmit.current || pickingRef.current) return;
                      answerEdited.current = true;
                      setAnswer(text);
                      if (formNotice?.tone === 'danger') setFormNotice(null);
                    }}
                    placeholder="在這裡寫下作業內容"
                    multiline
                    numberOfLines={8}
                    maxLength={20000}
                    editable={!attachmentControlsLocked}
                    accessibilityLabel="文字作業內容"
                    style={{
                      ...bodyText,
                      backgroundColor: theme.colors.surface,
                      borderRadius: theme.radius.md,
                      padding: theme.space.md,
                      color: theme.colors.text,
                      minHeight: 160,
                      textAlignVertical: 'top',
                      borderWidth: 1,
                      borderColor: theme.colors.border,
                    }}
                  />
                </View>
                {(uploadEnabled || files.length > 0) && (
                  <View style={{ marginTop: theme.space.md }}>
                    {uploadEnabled ? (
                      <ActionPressable
                        onPress={pickFiles}
                        disabled={addDisabled}
                        accessibilityRole="button"
                        accessibilityLabel={`新增作業附件，已選 ${files.length} 個，最多 ${MAX_ATTACHMENTS} 個`}
                        accessibilityState={{
                          disabled: addDisabled,
                          busy: picking,
                        }}
                        style={({ pressed }) => ({
                          minHeight: TOUCH_TARGET,
                          minWidth: TOUCH_TARGET,
                          alignSelf: 'flex-start',
                          justifyContent: 'center',
                          paddingHorizontal: theme.space.md,
                          borderRadius: theme.radius.md,
                          borderWidth: 1,
                          borderColor: theme.colors.border,
                          backgroundColor: addDisabled
                            ? theme.colors.disabledBg
                            : pressed
                              ? theme.colors.surfaceInteractive
                              : theme.colors.surface,
                        })}
                      >
                        <Text
                          style={{
                            ...theme.typography.label,
                            color: addDisabled ? theme.colors.disabledText : theme.colors.accent,
                          }}
                        >
                          {picking
                            ? '正在選取…'
                            : `新增附件（${files.length}／${MAX_ATTACHMENTS}）`}
                        </Text>
                      </ActionPressable>
                    ) : (
                      <Text style={{ ...theme.typography.label, color: theme.colors.text }}>
                        草稿附件
                      </Text>
                    )}
                    {excessFiles > 0 && (
                      <Text
                        accessibilityRole="alert"
                        style={{
                          ...theme.typography.footnote,
                          color: theme.colors.danger,
                          marginTop: theme.space.sm,
                        }}
                      >
                        草稿更新後共有 {files.length} 個附件。若要一併繳交新選的檔案，請移除{' '}
                        {excessFiles} 個附件。
                        {reviewedDraft.current.length > MAX_ATTACHMENTS
                          ? '也可以移除所有新選的檔案，只繳交草稿附件。'
                          : ''}
                      </Text>
                    )}
                    {files.map(({ localId, asset, saved }, index) => (
                      <View
                        key={localId}
                        style={{
                          flexDirection: 'row',
                          alignItems: 'center',
                          minHeight: TOUCH_TARGET,
                          marginTop: theme.space.sm,
                        }}
                      >
                        <Text
                          style={{
                            ...theme.typography.bodySmall,
                            flex: 1,
                            color: theme.colors.text,
                          }}
                        >
                          {(saved ?? asset).name}
                        </Text>
                        <ActionPressable
                          pressScale={1}
                          onPress={() => removeFile(localId)}
                          disabled={attachmentControlsLocked}
                          accessibilityRole="button"
                          accessibilityLabel={`移除第 ${index + 1} 個附件 ${(saved ?? asset).name}`}
                          accessibilityState={{ disabled: attachmentControlsLocked }}
                          style={({ pressed }) => ({
                            minHeight: TOUCH_TARGET,
                            minWidth: TOUCH_TARGET,
                            paddingHorizontal: theme.space.sm,
                            alignItems: 'center',
                            justifyContent: 'center',
                            borderRadius: theme.radius.sm,
                            backgroundColor: pressed
                              ? theme.colors.surfaceInteractive
                              : 'transparent',
                          })}
                        >
                          <Text
                            style={{
                              ...theme.typography.label,
                              color: attachmentControlsLocked
                                ? theme.colors.disabledText
                                : theme.colors.danger,
                            }}
                          >
                            移除
                          </Text>
                        </ActionPressable>
                      </View>
                    ))}
                  </View>
                )}
                {formNotice ? (
                  <StatusLine tone={formNotice.tone} style={{ marginTop: theme.space.md }}>
                    {formNotice.text}
                  </StatusLine>
                ) : null}
                <ActionPressable
                  onPress={handleSubmit}
                  disabled={submitDisabled}
                  accessibilityRole="button"
                  accessibilityLabel="繳交作業"
                  accessibilityState={{ disabled: submitDisabled, busy: submitting }}
                  style={({ pressed }) => ({
                    marginTop: theme.space.lg,
                    minHeight: 48,
                    paddingHorizontal: theme.space.md,
                    borderRadius: theme.radius.md,
                    backgroundColor: submitDisabled
                      ? theme.colors.disabledBg
                      : pressed
                        ? theme.colors.accentHover
                        : theme.colors.accent,
                    flexDirection: 'row',
                    gap: theme.space.sm,
                    alignItems: 'center',
                    justifyContent: 'center',
                  })}
                >
                  {submitting ? <ActivityIndicator color={theme.colors.disabledText} /> : null}
                  <Text
                    style={{
                      ...theme.typography.body,
                      fontWeight: '700',
                      color: submitDisabled ? theme.colors.disabledText : theme.colors.onAccent,
                    }}
                  >
                    {submitting ? '正在繳交…' : '繳交作業'}
                  </Text>
                </ActionPressable>
              </View>
            )}
          </>
        )}
      </ScrollView>
    </KeyboardAvoidingView>
  );
}
