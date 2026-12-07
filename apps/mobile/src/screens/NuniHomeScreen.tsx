import React, { useRef, useState } from 'react';
import {
  Keyboard,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { SafeAreaView } from 'react-native-safe-area-context';
import { formatTodayHeaderDate } from '@campus/shared/src/pickNextAction';
import type { AssistantWorkContext } from '@campus/shared/src/assistantRoleWorkflows';
import { NuniVoiceMode } from '../components/NuniVoiceMode';
import { useAuth } from '../state/auth';
import { useSchool } from '../state/school';
import { resolveDashboardRole } from '../services/dashboardRole';
import {
  mobileWorkspaceSuggestions,
  workspaceContextForRole,
  workspaceDraftParams,
} from '../services/workspaceEntry';
import { NuniPresenceOrb } from '../ui/NuniPresence';
import { theme } from '../ui/theme';
import { pageTitleFont } from '../ui/styles';
import { useThemeStyleSheet } from '../ui/useThemeStyleSheet';
import { safeNavigate } from '../utils/safeNavigate';
import type { ServiceScreenProps } from './UnavailableFeatureScreen';

/** 依台北時間問候（與 Web 首頁同一組時段）。 */
export function nuniGreeting(now: Date): string {
  const hour = (now.getUTCHours() + 8) % 24;
  if (hour >= 5 && hour < 11) return '早安';
  if (hour >= 11 && hour < 18) return '午安';
  return '晚安';
}

/**
 * nuni 分頁：對話首頁。第一個畫面只有問候、輸入框（含語音）與三個建議。
 * 輸入只會把草稿帶進對話，由使用者在對話中核對後送出，不會自動送出。
 */
export default function NuniHomeScreen({ navigation }: ServiceScreenProps) {
  const auth = useAuth();
  const { school } = useSchool();
  const profile = auth.user && auth.profile?.uid === auth.user.uid ? auth.profile : null;
  const role = resolveDashboardRole(auth.user ? profile : null);
  const workContext = workspaceContextForRole(role);
  // 換帳號或學校時重新掛載，避免上一個身分的草稿出現在新身分。
  const scope = JSON.stringify([auth.user?.uid ?? '', school?.id ?? '', role]);
  return <NuniHomeComposer key={scope} navigation={navigation} workContext={workContext} />;
}

function NuniHomeComposer({
  navigation,
  workContext,
}: {
  navigation: ServiceScreenProps['navigation'];
  workContext: AssistantWorkContext;
}) {
  const s = useThemeStyleSheet(createStyles);
  const input = useRef<TextInput>(null);
  const [draft, setDraft] = useState('');
  const [voiceOpen, setVoiceOpen] = useState(false);
  const now = new Date();
  const suggestions = mobileWorkspaceSuggestions(workContext, false).slice(0, 3);
  const canOpen = !!draft.trim();

  const openConversation = (text: string) => {
    const value = text.trim();
    if (!value) return;
    Keyboard.dismiss();
    // 帶入草稿；送出仍由使用者在對話中按下。
    if (safeNavigate(navigation, 'AIChat', workspaceDraftParams(value, workContext))) setDraft('');
  };

  return (
    <SafeAreaView style={s.page} edges={['top']} testID="nuni-home">
      <KeyboardAvoidingView
        style={s.flex}
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      >
        <ScrollView
          contentContainerStyle={s.content}
          keyboardShouldPersistTaps="handled"
          keyboardDismissMode={Platform.OS === 'ios' ? 'interactive' : 'on-drag'}
        >
          <Text style={s.date}>{formatTodayHeaderDate(now)}</Text>
          <View style={s.hero}>
            <NuniPresenceOrb size={36} state="rest" testID="nuni-home-mark" />
            <Text accessibilityRole="header" style={s.greeting}>
              {nuniGreeting(now)}，想先處理什麼？
            </Text>
          </View>

          <View style={s.composer} testID="nuni-home-composer">
            <TextInput
              ref={input}
              testID="nuni-home-input"
              accessibilityLabel="想交給 nuni 的事"
              placeholder="問 nuni 任何校園的事"
              placeholderTextColor={theme.colors.muted}
              value={draft}
              onChangeText={setDraft}
              maxLength={1000}
              multiline
              style={s.input}
            />
            <View style={s.actions}>
              <Pressable
                testID="nuni-home-voice"
                accessibilityRole="button"
                accessibilityLabel="開啟語音模式"
                accessibilityHint="用說的告訴 nuni，文字會先顯示讓你確認。"
                onPress={() => {
                  Keyboard.dismiss();
                  setVoiceOpen(true);
                }}
                style={({ pressed }) => [s.round, s.voice, pressed && s.pressed]}
              >
                <Ionicons name="mic-outline" size={20} color={theme.colors.text} />
              </Pressable>
              <Pressable
                testID="nuni-home-send"
                accessibilityRole="button"
                accessibilityLabel="開啟助理"
                accessibilityHint="帶著問題開啟對話，核對後再送出。"
                accessibilityState={{ disabled: !canOpen }}
                disabled={!canOpen}
                onPress={() => openConversation(draft)}
                style={({ pressed }) => [
                  s.round,
                  canOpen ? s.send : s.sendDisabled,
                  pressed && canOpen && s.sendPressed,
                ]}
              >
                <Ionicons
                  name="arrow-up"
                  size={20}
                  color={canOpen ? theme.colors.onAccent : theme.colors.disabledText}
                />
              </Pressable>
            </View>
          </View>

          <View style={s.suggestions}>
            {suggestions.map((prompt) => (
              <Pressable
                key={prompt}
                accessibilityRole="button"
                accessibilityLabel={`填入問題：${prompt}`}
                accessibilityHint="填入後可編輯問題。"
                onPress={() => {
                  setDraft(prompt);
                  input.current?.focus();
                }}
                style={({ pressed }) => [s.pill, pressed && s.pillPressed]}
              >
                <Text style={s.pillText}>{prompt}</Text>
              </Pressable>
            ))}
          </View>

          <Text style={s.footnote}>問題會先帶進對話，由你確認後送出。</Text>

          <Pressable
            testID="nuni-home-today"
            accessibilityRole="button"
            accessibilityLabel="今天的課表、作業與通知"
            onPress={() => navigation?.navigate?.('Today')}
            style={({ pressed }) => [s.todayRow, pressed && s.pillPressed]}
          >
            <Ionicons name="calendar-outline" size={18} color={theme.colors.textSecondary} />
            <Text style={s.todayText}>今天的課表、作業與通知</Text>
            <Ionicons name="chevron-forward" size={16} color={theme.colors.muted} />
          </Pressable>
        </ScrollView>
      </KeyboardAvoidingView>
      <NuniVoiceMode
        visible={voiceOpen}
        initialText={draft}
        submitLabel="帶入對話"
        submitHint="開啟對話並帶入這段文字，核對後再送出。"
        onClose={() => setVoiceOpen(false)}
        onSubmit={(text) => {
          setVoiceOpen(false);
          setDraft(text);
          openConversation(text);
        }}
      />
    </SafeAreaView>
  );
}

const createStyles = () =>
  StyleSheet.create({
    page: { flex: 1, backgroundColor: theme.colors.bg },
    flex: { flex: 1 },
    content: {
      flexGrow: 1,
      width: '100%',
      maxWidth: 680,
      alignSelf: 'center',
      paddingHorizontal: 20,
      paddingTop: 12,
      paddingBottom: 32,
    },
    date: {
      alignSelf: 'center',
      color: theme.colors.muted,
      fontSize: 13,
      lineHeight: 18,
      fontWeight: '500',
    },
    hero: { marginTop: 72, marginBottom: 24, alignItems: 'center', gap: 16 },
    greeting: {
      fontFamily: pageTitleFont,
      color: theme.colors.text,
      fontSize: 26,
      lineHeight: 34,
      fontWeight: '600',
      textAlign: 'center',
      letterSpacing: -0.3,
    },
    composer: {
      minHeight: 56,
      flexDirection: 'row',
      alignItems: 'flex-end',
      gap: 8,
      paddingLeft: 18,
      paddingRight: 8,
      paddingVertical: 8,
      borderRadius: 28,
      borderWidth: 1,
      borderColor: theme.colors.border,
      backgroundColor: theme.colors.surface,
      shadowColor: '#000000',
      shadowOpacity: theme.mode === 'dark' ? 0.3 : 0.06,
      shadowRadius: 12,
      shadowOffset: { width: 0, height: 4 },
      elevation: 2,
    },
    input: {
      flex: 1,
      minWidth: 0,
      maxHeight: 140,
      color: theme.colors.text,
      fontSize: 16,
      lineHeight: 24,
      paddingTop: 8,
      paddingBottom: 8,
      paddingHorizontal: 0,
    },
    actions: { flexDirection: 'row', alignItems: 'center', gap: 6 },
    round: { width: 40, height: 40, borderRadius: 20, alignItems: 'center', justifyContent: 'center' },
    voice: { backgroundColor: 'transparent' },
    send: { backgroundColor: theme.colors.accent },
    sendPressed: { backgroundColor: theme.colors.accentHover },
    sendDisabled: { backgroundColor: theme.colors.disabledBg },
    pressed: { backgroundColor: theme.colors.surfaceInteractive },
    suggestions: {
      marginTop: 16,
      flexDirection: 'row',
      flexWrap: 'wrap',
      justifyContent: 'center',
      gap: 8,
    },
    pill: {
      minHeight: 40,
      justifyContent: 'center',
      paddingHorizontal: 16,
      borderRadius: 999,
      borderWidth: 1,
      borderColor: theme.colors.border,
      backgroundColor: theme.colors.bg,
    },
    pillPressed: { backgroundColor: theme.colors.surfaceInteractive },
    pillText: { color: theme.colors.text, fontSize: 14, lineHeight: 20 },
    footnote: {
      marginTop: 16,
      alignSelf: 'center',
      color: theme.colors.muted,
      fontSize: 12,
      lineHeight: 18,
      textAlign: 'center',
    },
    todayRow: {
      marginTop: 40,
      minHeight: 48,
      flexDirection: 'row',
      alignItems: 'center',
      gap: 10,
      paddingHorizontal: 16,
      borderRadius: 16,
      backgroundColor: theme.colors.surfaceMuted,
    },
    todayText: { flex: 1, color: theme.colors.text, fontSize: 15, lineHeight: 22, fontWeight: '500' },
  });
