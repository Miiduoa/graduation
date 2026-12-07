import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useReducedMotion } from '../hooks/useReducedMotion';
import {
  speechCapability,
  startBrowserSpeech,
  type SpeechCapability,
  type SpeechSession,
} from '../services/speechInput';
import { NuniPresenceOrb } from '../ui/NuniPresence';
import { theme } from '../ui/theme';
import { useThemeStyleSheet } from '../ui/useThemeStyleSheet';

type Props = {
  visible: boolean;
  /** 開啟時帶入的既有草稿；新的語音內容接在後面。 */
  initialText?: string;
  /** 主要按鈕的文字，例如「送出」或「帶入對話」。 */
  submitLabel: string;
  submitHint?: string;
  onSubmit: (text: string) => void;
  onClose: () => void;
  /** 測試用：指定能力，不偵測執行環境。 */
  capability?: SpeechCapability;
};

type Phase = 'listening' | 'paused';

const ORB_SIZE = 144;

function joinText(base: string, addition: string) {
  const head = base.trimEnd();
  const tail = addition.trim();
  if (!head) return tail;
  if (!tail) return head;
  return `${head} ${tail}`;
}

/**
 * 全螢幕語音模式：中央是放大的 nuni 光點，隨聆聽狀態呼吸，下方即時顯示轉寫文字。
 * 語音只會轉成文字；只有使用者按下主要按鈕才會交給對話。
 */
export function NuniVoiceMode(props: Props) {
  if (!props.visible) return null;
  return <VoiceModeSheet {...props} />;
}

function VoiceModeSheet({
  initialText = '',
  submitLabel,
  submitHint,
  onSubmit,
  onClose,
  capability: forcedCapability,
}: Props) {
  const s = useThemeStyleSheet(createStyles);
  const insets = useSafeAreaInsets();
  const reduced = useReducedMotion();
  const [capability] = useState<SpeechCapability>(() => forcedCapability ?? speechCapability());
  const [text, setText] = useState(initialText.slice(0, 1600));
  const [phase, setPhase] = useState<Phase>('paused');
  const [error, setError] = useState('');
  const [activity, setActivity] = useState(0);
  const session = useRef<SpeechSession | null>(null);
  const base = useRef(text);
  const textRef = useRef(text);
  textRef.current = text;
  const input = useRef<TextInput>(null);
  const mounted = useRef(true);

  const updateText = useCallback((next: string) => {
    setText(next.slice(0, 1600));
    setActivity((value) => value + 1);
  }, []);

  const listen = useCallback(() => {
    if (capability !== 'browser' || session.current) return;
    setError('');
    base.current = textRef.current;
    const started = startBrowserSpeech({
      onText: (spoken) => {
        if (mounted.current) updateText(joinText(base.current, spoken));
      },
      onEnd: () => {
        session.current = null;
        if (mounted.current) setPhase('paused');
      },
      onError: (message) => {
        session.current = null;
        if (!mounted.current) return;
        setPhase('paused');
        setError(message);
      },
    });
    if (started) {
      session.current = started;
      setPhase('listening');
    }
  }, [capability, updateText]);

  const stop = useCallback(() => {
    session.current?.stop();
  }, []);

  useEffect(() => {
    mounted.current = true;
    // 按下語音按鈕就是要開始說話：瀏覽器直接開始聆聽；原生版打開鍵盤讓使用者按聽寫鍵。
    if (capability === 'browser') listen();
    return () => {
      mounted.current = false;
      session.current?.abort();
      session.current = null;
    };
    // 只在開啟時啟動一次。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const close = () => {
    session.current?.abort();
    session.current = null;
    onClose();
  };

  const submit = () => {
    const value = text.trim();
    if (!value) return;
    session.current?.abort();
    session.current = null;
    onSubmit(value);
  };

  const listening = phase === 'listening';
  const hasText = !!text.trim();
  const status = error
    ? error
    : listening
      ? hasText
        ? '正在聆聽，繼續說或按停止'
        : '正在聆聽…'
      : capability === 'keyboard'
        ? hasText
          ? '可以修改文字後再按送出'
          : '按鍵盤上的麥克風開始說話'
        : hasText
          ? '已停止聆聽，可以修改後送出'
          : '按下麥克風開始說話';

  const primary = listening
    ? { icon: 'stop' as const, label: '停止聆聽', onPress: stop, disabled: false }
    : hasText
      ? { icon: 'arrow-up' as const, label: submitLabel, onPress: submit, disabled: false }
      : capability === 'browser'
        ? { icon: 'mic' as const, label: '開始聆聽', onPress: listen, disabled: false }
        : {
            icon: 'mic' as const,
            label: '開啟鍵盤聽寫',
            onPress: () => input.current?.focus(),
            disabled: false,
          };

  return (
    <Modal
      visible
      transparent={false}
      animationType={reduced ? 'none' : 'fade'}
      presentationStyle="fullScreen"
      onRequestClose={close}
      statusBarTranslucent
    >
      <KeyboardAvoidingView
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        style={[s.page, { paddingTop: insets.top + 8, paddingBottom: Math.max(insets.bottom, 16) }]}
        accessibilityViewIsModal
        testID="nuni-voice-mode"
      >
        <View style={s.header}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="關閉語音模式"
            hitSlop={8}
            onPress={close}
            style={({ pressed }) => [s.iconButton, pressed && s.pressed]}
          >
            <Ionicons name="close" size={24} color={theme.colors.text} />
          </Pressable>
          <Text accessibilityRole="header" style={s.title}>
            語音
          </Text>
          <View style={s.iconButton} />
        </View>

        <View style={s.stage}>
          <NuniPresenceOrb
            testID="nuni-voice-orb"
            size={ORB_SIZE}
            state={listening ? 'listening' : 'paused'}
            activity={activity}
            // 呼吸時光暈最多放大到 1.55 倍；預留外圍空間，避免蓋到狀態文字。
            style={s.orb}
          />
          <Text
            testID="nuni-voice-status"
            accessibilityLiveRegion="polite"
            accessibilityRole={error ? 'alert' : 'text'}
            style={[s.status, error ? s.statusError : null]}
          >
            {status}
          </Text>
        </View>

        <TextInput
          ref={input}
          testID="nuni-voice-transcript"
          accessibilityLabel="語音轉寫內容"
          accessibilityHint="可以直接修改辨識出的文字。"
          value={text}
          onChangeText={(next) => {
            // 使用者手動修改時，下一段語音接在修改後的文字後面。
            base.current = next;
            updateText(next);
          }}
          autoFocus={capability === 'keyboard'}
          multiline
          maxLength={1600}
          placeholder={capability === 'keyboard' ? '說出或輸入想問 nuni 的事' : '說出想問 nuni 的事'}
          placeholderTextColor={theme.colors.muted}
          style={s.transcript}
        />

        <View style={s.controls}>
          <View style={s.side}>
            {hasText && !listening ? (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="清除文字"
                onPress={() => {
                  base.current = '';
                  setText('');
                  setError('');
                }}
                style={({ pressed }) => [s.textButton, pressed && s.pressed]}
              >
                <Text style={s.textButtonLabel}>清除</Text>
              </Pressable>
            ) : null}
          </View>
          <Pressable
            testID="nuni-voice-primary"
            accessibilityRole="button"
            accessibilityLabel={primary.label}
            accessibilityHint={primary.icon === 'arrow-up' ? submitHint : undefined}
            accessibilityState={{ disabled: primary.disabled }}
            disabled={primary.disabled}
            onPress={primary.onPress}
            style={({ pressed }) => [s.primary, pressed && s.primaryPressed]}
          >
            <Ionicons name={primary.icon} size={30} color={theme.colors.onAccent} />
          </Pressable>
          <View style={[s.side, s.sideEnd]}>
            {capability === 'browser' && !listening && hasText ? (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="繼續說"
                onPress={listen}
                style={({ pressed }) => [s.textButton, pressed && s.pressed]}
              >
                <Text style={s.textButtonLabel}>繼續說</Text>
              </Pressable>
            ) : null}
          </View>
        </View>
        <Text style={s.footnote}>語音只會轉成文字，送出前都可以修改。</Text>
      </KeyboardAvoidingView>
    </Modal>
  );
}

const createStyles = () =>
  StyleSheet.create({
    page: { flex: 1, backgroundColor: theme.colors.bg, paddingHorizontal: 20 },
    header: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
    iconButton: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center', borderRadius: 22 },
    title: { color: theme.colors.text, fontSize: 16, fontWeight: '600' },
    stage: { flex: 1, minHeight: 220, alignItems: 'center', justifyContent: 'center', gap: 20 },
    orb: { margin: Math.ceil(ORB_SIZE * 0.28) },
    status: {
      color: theme.colors.textSecondary,
      fontSize: 15,
      lineHeight: 22,
      textAlign: 'center',
      paddingHorizontal: 12,
    },
    statusError: { color: theme.colors.danger },
    transcript: {
      minHeight: 96,
      maxHeight: 200,
      color: theme.colors.text,
      fontSize: 22,
      lineHeight: 32,
      fontWeight: '500',
      textAlign: 'center',
      textAlignVertical: 'top',
      paddingVertical: 12,
      paddingHorizontal: 8,
    },
    controls: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      marginTop: 12,
    },
    side: { flex: 1, alignItems: 'flex-start' },
    sideEnd: { alignItems: 'flex-end' },
    primary: {
      width: 72,
      height: 72,
      borderRadius: 36,
      alignItems: 'center',
      justifyContent: 'center',
      backgroundColor: theme.colors.accent,
    },
    primaryPressed: { backgroundColor: theme.colors.accentHover },
    textButton: {
      minHeight: 44,
      minWidth: 64,
      paddingHorizontal: 16,
      borderRadius: theme.radius.full,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: theme.colors.border,
      alignItems: 'center',
      justifyContent: 'center',
    },
    textButtonLabel: { color: theme.colors.text, fontSize: 15, fontWeight: '600' },
    footnote: {
      marginTop: 14,
      color: theme.colors.muted,
      fontSize: 12,
      lineHeight: 18,
      textAlign: 'center',
    },
    pressed: { opacity: 0.6 },
  });
