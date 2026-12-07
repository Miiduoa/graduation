import React, { useRef, useState, useSyncExternalStore } from 'react';
import { Platform, StyleSheet, Switch, Text, TextInput, View } from 'react-native';
import * as Device from 'expo-device';
import Constants from 'expo-constants';
import { collection, addDoc, serverTimestamp } from 'firebase/firestore';

import { AIDetailScreen, AICard, AIButton, AIChip, aiTokens } from '../ui/aiFirst';
import { useHaptics } from '../ui/haptics';
import { getThemeVersion, subscribeToTheme, theme } from '../ui/theme';
import { useAuth } from '../state/auth';
import { useSchool } from '../state/school';
import { getDb } from '../firebase';
import { StatusLine } from './detailParts';

type BugCategory = 'crash' | 'ui' | 'performance' | 'data' | 'feature' | 'other';
type BugSeverity = 'low' | 'medium' | 'high' | 'critical';
type Props = { navigation?: { goBack?: () => void } };

const CATEGORY_OPTIONS: Array<{ key: BugCategory; label: string }> = [
  { key: 'crash', label: '閃退或當機' },
  { key: 'ui', label: '介面問題' },
  { key: 'performance', label: '效能緩慢' },
  { key: 'data', label: '資料錯誤' },
  { key: 'feature', label: '功能異常' },
  { key: 'other', label: '其他' },
];

const SEVERITY_OPTIONS: Array<{ key: BugSeverity; label: string }> = [
  { key: 'low', label: '輕微' },
  { key: 'medium', label: '中等' },
  { key: 'high', label: '嚴重' },
  { key: 'critical', label: '緊急' },
];

type FieldErrors = { title?: string; description?: string };

export function BugReportScreen({ navigation }: Props) {
  useSyncExternalStore(subscribeToTheme, getThemeVersion, getThemeVersion);
  const auth = useAuth();
  const { school } = useSchool();
  const haptics = useHaptics();

  const [category, setCategory] = useState<BugCategory>('feature');
  const [severity, setSeverity] = useState<BugSeverity>('medium');
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [steps, setSteps] = useState('');
  const [expected, setExpected] = useState('');
  const [includeDeviceInfo, setIncludeDeviceInfo] = useState(true);
  const [includeUserInfo, setIncludeUserInfo] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [fieldErrors, setFieldErrors] = useState<FieldErrors>({});
  const [error, setError] = useState('');
  const [receipt, setReceipt] = useState<string | null>(null);
  const titleInput = useRef<TextInput | null>(null);
  const descriptionInput = useRef<TextInput | null>(null);
  const lock = useRef(false);

  const getDeviceInfo = () => ({
    platform: Platform.OS,
    osVersion: Platform.Version,
    deviceName: Device.deviceName,
    deviceModel: Device.modelName,
    deviceBrand: Device.brand,
    isDevice: Device.isDevice,
    appVersion: Constants.expoConfig?.version || 'unknown',
    sdkVersion: Constants.expoConfig?.sdkVersion || 'unknown',
  });

  const handleSubmit = async () => {
    if (lock.current) return;
    const nextErrors: FieldErrors = {
      title: title.trim() ? undefined : '請填寫問題標題。',
      description: description.trim() ? undefined : '請描述發生的情況。',
    };
    setFieldErrors(nextErrors);
    if (nextErrors.title || nextErrors.description) {
      (nextErrors.title ? titleInput : descriptionInput).current?.focus();
      return;
    }

    lock.current = true;
    setSubmitting(true);
    setError('');
    try {
      const reportData: Record<string, unknown> = {
        category,
        severity,
        title: title.trim(),
        description: description.trim(),
        stepsToReproduce: steps.trim() || null,
        expectedBehavior: expected.trim() || null,
        status: 'new',
        createdAt: serverTimestamp(),
        schoolId: school.id,
      };
      if (includeDeviceInfo) reportData.deviceInfo = getDeviceInfo();
      if (includeUserInfo && auth.user) {
        reportData.reporterId = auth.user.uid;
        reportData.reporterEmail = auth.user.email;
      }
      // addDoc resolves once the server has stored the report.
      const created = await addDoc(collection(getDb(), 'bugReports'), reportData);
      haptics.success();
      setReceipt(created.id);
    } catch {
      haptics.warning();
      setError('尚未確認回報已送出，內容已保留，請再試一次。');
    } finally {
      lock.current = false;
      setSubmitting(false);
    }
  };

  const startAnother = () => {
    setReceipt(null);
    setTitle('');
    setDescription('');
    setSteps('');
    setExpected('');
    setFieldErrors({});
    setError('');
  };

  if (receipt) {
    return (
      <AIDetailScreen
        title="回報問題"
        onBack={() => navigation?.goBack?.()}
        bottomPadding={theme.space.xl}
      >
        <AICard title="回報已送出">
          <View style={{ gap: theme.space.md }}>
            <StatusLine tone="success">已確認收到這則回報。謝謝你告訴我們遇到的問題。</StatusLine>
            <Text
              selectable
              style={{
                ...theme.typography.bodySmall,
                fontVariant: ['tabular-nums'],
                color: aiTokens.muted,
              }}
            >
              回報編號：{receipt}
            </Text>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: theme.space.sm }}>
              <AIButton label="返回" onPress={() => navigation?.goBack?.()} />
              <AIButton label="回報另一個問題" variant="ghost" onPress={startAnother} />
            </View>
          </View>
        </AICard>
      </AIDetailScreen>
    );
  }

  const inputStyle = {
    ...theme.typography.body,
    minHeight: 48,
    paddingVertical: 12,
    paddingHorizontal: theme.space.md,
    borderRadius: theme.radius.md,
    borderWidth: 1,
    borderColor: aiTokens.border,
    backgroundColor: aiTokens.surface,
    color: aiTokens.text,
  };
  const label = { ...theme.typography.label, color: aiTokens.textSecondary };
  const field = { gap: theme.space.xs };

  return (
    <AIDetailScreen
      title="回報問題"
      onBack={submitting ? undefined : () => navigation?.goBack?.()}
      bottomPadding={theme.space.xl}
    >
      <AICard>
        <Text style={{ ...theme.typography.bodySmall, color: aiTokens.muted }}>
          描述遇到的問題；附上重現步驟，能更快找到原因。
        </Text>
      </AICard>

      <AICard title="問題類型">
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: theme.space.sm }}>
          {CATEGORY_OPTIONS.map((option) => (
            <AIChip
              key={option.key}
              label={option.label}
              active={category === option.key}
              onPress={
                submitting
                  ? undefined
                  : () => {
                      if (category !== option.key) haptics.selection();
                      setCategory(option.key);
                    }
              }
            />
          ))}
        </View>
      </AICard>

      <AICard title="嚴重程度">
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: theme.space.sm }}>
          {SEVERITY_OPTIONS.map((option) => (
            <AIChip
              key={option.key}
              label={option.label}
              active={severity === option.key}
              onPress={
                submitting
                  ? undefined
                  : () => {
                      if (severity !== option.key) haptics.selection();
                      setSeverity(option.key);
                    }
              }
            />
          ))}
        </View>
      </AICard>

      <AICard title="問題描述">
        <View style={{ gap: theme.space.md }}>
          <View style={field}>
            <Text style={label}>標題（必填）</Text>
            <TextInput
              ref={titleInput}
              accessibilityLabel="問題標題"
              accessibilityHint={fieldErrors.title}
              value={title}
              editable={!submitting}
              maxLength={160}
              onChangeText={(value) => {
                setTitle(value);
                if (fieldErrors.title)
                  setFieldErrors((errors) => ({ ...errors, title: undefined }));
              }}
              placeholder="簡短描述問題"
              placeholderTextColor={aiTokens.muted}
              style={[inputStyle, fieldErrors.title ? { borderColor: aiTokens.danger } : null]}
            />
            {fieldErrors.title ? <StatusLine tone="danger">{fieldErrors.title}</StatusLine> : null}
          </View>

          <View style={field}>
            <Text style={label}>詳細描述（必填）</Text>
            <TextInput
              ref={descriptionInput}
              accessibilityLabel="問題詳細描述"
              accessibilityHint={fieldErrors.description}
              value={description}
              editable={!submitting}
              maxLength={4000}
              onChangeText={(value) => {
                setDescription(value);
                if (fieldErrors.description)
                  setFieldErrors((errors) => ({ ...errors, description: undefined }));
              }}
              placeholder="發生了什麼事？"
              placeholderTextColor={aiTokens.muted}
              multiline
              style={[
                inputStyle,
                { minHeight: 112, textAlignVertical: 'top' },
                fieldErrors.description ? { borderColor: aiTokens.danger } : null,
              ]}
            />
            {fieldErrors.description ? (
              <StatusLine tone="danger">{fieldErrors.description}</StatusLine>
            ) : null}
          </View>

          <View style={field}>
            <Text style={label}>重現步驟（選填）</Text>
            <TextInput
              accessibilityLabel="重現步驟"
              value={steps}
              editable={!submitting}
              onChangeText={setSteps}
              placeholder={'1. 先做什麼\n2. 再做什麼\n3. 然後…'}
              placeholderTextColor={aiTokens.muted}
              multiline
              style={[inputStyle, { minHeight: 88, textAlignVertical: 'top' }]}
            />
          </View>

          <View style={field}>
            <Text style={label}>預期結果（選填）</Text>
            <TextInput
              accessibilityLabel="預期結果"
              value={expected}
              editable={!submitting}
              onChangeText={setExpected}
              placeholder="原本預期會發生什麼？"
              placeholderTextColor={aiTokens.muted}
              style={inputStyle}
            />
          </View>
        </View>
      </AICard>

      <AICard title="附加資訊">
        <View>
          <SwitchRow
            label="包含裝置資訊"
            detail="型號、系統版本、App 版本"
            value={includeDeviceInfo}
            disabled={submitting}
            onChange={(value) => {
              haptics.selection();
              setIncludeDeviceInfo(value);
            }}
          />
          {auth.user ? (
            <SwitchRow
              label="包含帳號資訊"
              detail="方便我們回覆你"
              value={includeUserInfo}
              disabled={submitting}
              onChange={(value) => {
                haptics.selection();
                setIncludeUserInfo(value);
              }}
            />
          ) : null}
          {includeDeviceInfo ? (
            <View
              style={{
                marginTop: theme.space.sm,
                padding: theme.space.md,
                borderRadius: theme.radius.md,
                backgroundColor: aiTokens.panel,
              }}
            >
              <Text
                style={{
                  ...theme.typography.caption,
                  color: aiTokens.muted,
                  fontFamily: Platform.select({ ios: 'Menlo', default: 'monospace' }),
                }}
              >
                {Platform.OS} {Platform.Version} · {Device.modelName}
                {'\n'}App v{Constants.expoConfig?.version || '?'}
              </Text>
            </View>
          ) : null}
        </View>
      </AICard>

      <AICard>
        <View style={{ gap: theme.space.md }}>
          {error ? <StatusLine tone="danger">{error}</StatusLine> : null}
          <AIButton
            label={submitting ? '正在送出…' : error ? '重試送出' : '送出回報'}
            disabled={submitting}
            onPress={() => {
              haptics.commit();
              void handleSubmit();
            }}
          />
        </View>
      </AICard>
    </AIDetailScreen>
  );
}

function SwitchRow({
  label,
  detail,
  value,
  disabled,
  onChange,
}: {
  label: string;
  detail: string;
  value: boolean;
  disabled: boolean;
  onChange: (value: boolean) => void;
}) {
  return (
    <View
      style={{
        flexDirection: 'row',
        alignItems: 'center',
        gap: theme.space.md,
        minHeight: 56,
        paddingVertical: theme.space.sm,
        borderBottomWidth: StyleSheet.hairlineWidth,
        borderBottomColor: aiTokens.border,
      }}
    >
      <View style={{ flex: 1, gap: theme.space.xxs }}>
        <Text style={{ ...theme.typography.body, color: aiTokens.text, fontWeight: '600' }}>
          {label}
        </Text>
        <Text style={{ ...theme.typography.footnote, color: aiTokens.muted }}>{detail}</Text>
      </View>
      <Switch
        accessibilityLabel={label}
        accessibilityHint={detail}
        value={value}
        disabled={disabled}
        onValueChange={onChange}
        trackColor={{ false: aiTokens.border, true: aiTokens.ai }}
      />
    </View>
  );
}
