/**
 * M56 支援: shortcuts into real flows, then one support-request form that goes through the
 * same backend as 意見回饋 (`submitGeneralFeedback`, idempotent per request id). Success is
 * shown only with the server's receipt id; an unconfirmed send keeps the draft for a retry.
 * The Figma 「附上畫面與操作紀錄」 toggle is not shown: the backend takes no attachments yet.
 */
import React, { useContext, useLayoutEffect, useRef, useState } from 'react';
import { Alert, ScrollView, StyleSheet, Text } from 'react-native';
import { useNavigation, usePreventRemove } from '@react-navigation/native';
import { randomUUID } from 'expo-crypto';
import Constants from 'expo-constants';
import { useAuth } from '../state/auth';
import { useOptionalSchool } from '../state/school';
import { SchoolSessionOwnerContext } from '../state/schoolSessionOwner';
import { submitGeneralFeedback, type GeneralFeedbackInput } from '../services/generalFeedback';
import { isFeatureEnabled } from '../services/release';
import { rootNavigateNested } from '../app/rootNavigation';
import { safeNavigate } from '../utils/safeNavigate';
import { useTabBarContentBottomPadding } from '../ui/navigationTheme';
import {
  ActionButton,
  EntryGroup,
  EntryRow,
  FieldPicker,
  FieldTextarea,
  PageTitle,
  SectionHeading,
  StatePanel,
  SummaryCard,
  kitType,
} from '../ui/kit';
import { theme } from '../ui/theme';
import { useThemeStyleSheet } from '../ui/useThemeStyleSheet';
import { useLegalLinks } from './useLegalLinks';

export const SUPPORT_ISSUE_TYPES = [
  '功能操作',
  '閃退／當機',
  '介面問題',
  '效能緩慢',
  '資料錯誤',
  '功能建議',
  '其他',
] as const;
type IssueType = (typeof SUPPORT_ISSUE_TYPES)[number];

const feedbackTypeFor = (issue: IssueType): GeneralFeedbackInput['feedbackType'] =>
  issue === '功能建議' ? 'feature' : issue === '其他' ? 'other' : 'bug';

type Outcome = { kind: 'done'; id: string } | { kind: 'unknown' } | null;

export function SupportScreen() {
  const s = useThemeStyleSheet(createStyles);
  const navigation = useNavigation();
  const auth = useAuth();
  const schoolContext = useOptionalSchool();
  const bottomPadding = useTabBarContentBottomPadding();
  const uid = auth.user?.uid;
  const schoolId = schoolContext?.school.id ?? '';
  const schoolScope = useContext(SchoolSessionOwnerContext);
  const identity = useRef({ uid, schoolId, schoolScope });
  if (
    identity.current.uid !== uid ||
    identity.current.schoolId !== schoolId ||
    identity.current.schoolScope !== schoolScope
  )
    identity.current = { uid, schoolId, schoolScope };
  const scope = identity.current;
  const legal = useLegalLinks(scope);
  const version = Constants.expoConfig?.version;

  const [issue, setIssue] = useState<IssueType>('功能操作');
  const [pickerOpen, setPickerOpen] = useState(false);
  const [description, setDescription] = useState('');
  const [fieldError, setFieldError] = useState('');
  const [busy, setBusy] = useState(false);
  const [outcome, setOutcome] = useState<Outcome>(null);
  const request = useRef<{ id: string; fingerprint: string } | null>(null);
  const lock = useRef(false);
  const mounted = useRef(true);
  useLayoutEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  const current = (requested: typeof scope) => () => mounted.current && identity.current === requested;
  const dirty = description.trim().length > 0 && outcome?.kind !== 'done';

  usePreventRemove(dirty || busy, ({ data }) => {
    if (lock.current) return;
    Alert.alert('支援請求尚未送出', undefined, [
      { text: '繼續編輯', style: 'cancel' },
      {
        text: '放棄變更',
        style: 'destructive',
        onPress: () => navigation.dispatch(data.action),
      },
    ]);
  });

  const go = (screen: string) => () => {
    safeNavigate(navigation, screen);
  };

  const submit = async () => {
    if (lock.current || !uid) return;
    if (!schoolId) {
      // Never a silent no-op: the request needs a campus to route to.
      setFieldError('請先選擇學校後再送出');
      return;
    }
    if (!description.trim()) {
      setFieldError('請描述發生的狀況');
      return;
    }
    const requestedScope = scope;
    const isCurrent = current(requestedScope);
    const draft: Omit<GeneralFeedbackInput, 'requestId'> = {
      schoolId,
      kind: 'general',
      feedbackType: feedbackTypeFor(issue),
      title: `支援請求：${issue}`,
      description: description.trim(),
      rating: 0,
      contactEmail: auth.user?.email?.trim() || null,
    };
    const fingerprint = JSON.stringify(draft);
    // The same content keeps the same request id, so a retry cannot create a second request.
    if (request.current?.fingerprint !== fingerprint) request.current = { id: randomUUID(), fingerprint };
    lock.current = true;
    setBusy(true);
    setFieldError('');
    try {
      const receipt = await submitGeneralFeedback(
        { ...draft, requestId: request.current.id },
        uid,
        isCurrent,
      );
      if (isCurrent()) setOutcome({ kind: 'done', id: receipt.feedbackId });
    } catch {
      if (isCurrent()) setOutcome({ kind: 'unknown' });
    } finally {
      lock.current = false;
      if (isCurrent()) setBusy(false);
    }
  };

  const reset = () => {
    request.current = null;
    setDescription('');
    setIssue('功能操作');
    setOutcome(null);
  };

  const shortcuts = [
    { label: '無法登入學校帳號', onPress: go('SSOLogin'), show: true },
    {
      label: '核對作業是否繳交',
      onPress: () => {
        rootNavigateNested('學習', 'Assignments');
      },
      show: Boolean(uid) && isFeatureEnabled('courses'),
    },
    {
      label: '查看訂單處理狀態',
      onPress: () => {
        rootNavigateNested('校園', 'StudentOrders');
      },
      show: Boolean(uid),
    },
  ].filter((item) => item.show);

  let form: React.ReactNode;
  if (!uid) {
    form = (
      <StatePanel
        kind="unavailable"
        title="登入後送出支援請求"
        primaryAction={{ label: '登入', onPress: go('SSOLogin') }}
        testID="support-login-required"
      />
    );
  } else if (outcome?.kind === 'done') {
    form = (
      <StatePanel
        kind="done"
        title="支援請求已送出"
        rows={[{ label: '編號', value: outcome.id }]}
        primaryAction={{ label: '返回支援', onPress: reset }}
        testID="support-receipt"
      />
    );
  } else if (outcome?.kind === 'unknown') {
    form = (
      <StatePanel
        kind="pending"
        title="尚未確認支援請求已送出"
        message="內容已保留，請確認網路後重試。"
        primaryAction={{ label: '重試提交', onPress: () => void submit() }}
        secondaryAction={{ label: '繼續編輯', onPress: () => setOutcome(null) }}
        testID="support-unknown"
      />
    );
  } else {
    form = (
      <>
        <FieldPicker
          label="問題類型"
          value={issue}
          testID="support-issue-type"
          onPress={busy ? undefined : () => setPickerOpen((open) => !open)}
        />
        {pickerOpen ? (
          <EntryGroup testID="support-issue-options">
            {SUPPORT_ISSUE_TYPES.map((option) => (
              <EntryRow
                key={option}
                name={option}
                selected={option === issue}
                onPress={() => {
                  setIssue(option);
                  setPickerOpen(false);
                }}
              />
            ))}
          </EntryGroup>
        ) : null}
        <FieldTextarea
          label="問題說明"
          testID="support-description"
          placeholder="描述發生的狀況"
          accessibilityHint="請勿填入密碼、付款卡號或驗證碼"
          value={description}
          editable={!busy}
          error={fieldError || undefined}
          onChangeText={(text) => {
            setFieldError('');
            setDescription(text);
          }}
        />
        <ActionButton
          label={busy ? '正在建立支援請求' : '建立支援請求'}
          testID="support-submit"
          loading={busy}
          disabled={busy}
          onPress={() => void submit()}
        />
      </>
    );
  }

  return (
    <ScrollView
      testID="support-screen"
      style={s.page}
      keyboardShouldPersistTaps="handled"
      contentContainerStyle={[s.content, { paddingBottom: bottomPadding }]}
    >
      <PageTitle title="支援" />
      {shortcuts.length ? (
        <SummaryCard title="先處理目前的問題" testID="support-shortcuts">
          {shortcuts.map((item) => (
            <ActionButton key={item.label} variant="secondary" label={item.label} onPress={item.onPress} />
          ))}
        </SummaryCard>
      ) : null}

      <SectionHeading title="聯絡支援" />
      {form}

      <SectionHeading title="說明" />
      <EntryGroup>
        <EntryRow testID="support-faq" icon="help-circle-outline" name="常見問題" onPress={go('Help')} />
        <EntryRow
          testID="support-privacy"
          icon="document-lock-outline"
          name="隱私權政策"
          external={Boolean(legal.urls.privacy)}
          disabled={!legal.urls.privacy}
          onPress={() => void legal.open('privacy')}
        />
        <EntryRow
          testID="support-terms"
          icon="document-text-outline"
          name="服務條款"
          external={Boolean(legal.urls.terms)}
          disabled={!legal.urls.terms}
          onPress={() => void legal.open('terms')}
        />
      </EntryGroup>
      {!legal.urls.privacy || !legal.urls.terms ? (
        <Text style={s.muted}>使用文件連結尚未提供</Text>
      ) : null}
      {legal.error ? (
        <Text testID="settings-legal-error" accessibilityRole="alert" style={s.error}>
          {legal.error}
        </Text>
      ) : null}
      {version ? <Text style={s.version}>nuni {version}</Text> : null}
    </ScrollView>
  );
}

export default SupportScreen;

const createStyles = () =>
  StyleSheet.create({
    page: { backgroundColor: theme.colors.bg },
    content: {
      width: '100%',
      maxWidth: 560,
      alignSelf: 'center',
      paddingHorizontal: theme.layout.screenHorizontalPadding,
      paddingTop: theme.space.md,
      gap: 16,
    },
    muted: { ...kitType.small, color: theme.colors.textSecondary },
    error: { ...kitType.small, color: theme.colors.danger },
    version: { ...kitType.tiny, color: theme.colors.muted, textAlign: 'center' },
  });
