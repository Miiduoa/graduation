import React, { useContext, useEffect, useState } from 'react';
import {
  Keyboard,
  KeyboardAvoidingView,
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { BottomTabBarHeightContext } from '@react-navigation/bottom-tabs';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { AIDetailHeader, aiTokens } from '../ui/aiFirst';
import { useHaptics } from '../ui/haptics';
import { ActionPressable } from '../ui/interactive/ActionPressable';
import { theme } from '../ui/theme';
import { useThemeVersion } from '../ui/useThemeStyleSheet';

export type AssistantPanel = 'chat' | 'tools';

type Props = {
  title: string;
  subtitle?: string;
  panel: AssistantPanel;
  /** Returns false when the screen refuses the change (for example while a plan is saving). */
  onSelect: (panel: AssistantPanel) => boolean | void;
  locked: boolean;
  onBack: () => void;
  chatScroll: React.Ref<ScrollView>;
  /** Reports each chat scroll: whether the reader is at the bottom, and the scroll offset. */
  onChatScrollPosition?: (atBottom: boolean, position: { offsetY: number }) => void;
  tools: React.ReactNode;
  toolsLabel?: string;
  composer: React.ReactNode;
  /** Floats over the bottom of the conversation, above the composer, without moving content. */
  floating?: React.ReactNode;
  children: React.ReactNode;
};

export function AssistantConversationLayout({
  title,
  subtitle,
  panel,
  onSelect,
  locked,
  onBack,
  chatScroll,
  onChatScrollPosition,
  tools,
  toolsLabel = '工作工具',
  composer,
  floating,
  children,
}: Props) {
  useThemeVersion();
  const insets = useSafeAreaInsets();
  const haptics = useHaptics();
  const tabHeight = useContext(BottomTabBarHeightContext);
  const [keyboardOpen, setKeyboardOpen] = useState(false);
  useEffect(() => {
    if (Platform.OS !== 'ios') return;
    const show = Keyboard.addListener('keyboardWillShow', () => setKeyboardOpen(true));
    const hide = Keyboard.addListener('keyboardWillHide', () => setKeyboardOpen(false));
    return () => {
      show.remove();
      hide.remove();
    };
  }, []);
  // The tab bar sits in layout below this screen and already clears the home
  // indicator, so the composer rests directly on it. Without a tab bar it clears
  // the home indicator itself.
  const bottomSpace = keyboardOpen || tabHeight ? 0 : insets.bottom;
  return (
    <KeyboardAvoidingView
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      style={{ flex: 1, backgroundColor: aiTokens.bg }}
    >
      <AIDetailHeader title={title} subtitle={subtitle} onBack={onBack} />
      {tools ? (
        <View
          accessibilityRole="tablist"
          style={{
            flexDirection: 'row',
            paddingHorizontal: theme.layout.screenHorizontalPadding,
            paddingBottom: 12,
            gap: 8,
            backgroundColor: aiTokens.bg,
          }}
        >
          {(['chat', 'tools'] as const).map((id) => {
            const selected = panel === id;
            return (
              <ActionPressable
                key={id}
                accessibilityRole="tab"
                aria-selected={selected}
                accessibilityState={{ selected, disabled: locked }}
                disabled={locked}
                // Tabs do not scale.
                pressScale={1}
                onPress={() => {
                  Keyboard.dismiss();
                  // The haptic marks a change the screen accepted, never a refused tap.
                  if (onSelect(id) !== false && !selected) haptics.selection();
                }}
                style={({ pressed }) => ({
                  minHeight: 44,
                  flex: 1,
                  minWidth: 0,
                  alignItems: 'center',
                  justifyContent: 'center',
                  borderRadius: theme.radius.md,
                  borderWidth: StyleSheet.hairlineWidth,
                  borderColor: selected ? aiTokens.ai : aiTokens.border,
                  backgroundColor: selected ? aiTokens.aiSoft : aiTokens.surface,
                  opacity: pressed && !selected ? 0.6 : 1,
                })}
              >
                <Text
                  style={{
                    color: selected ? aiTokens.ai : aiTokens.textSecondary,
                    fontSize: 15,
                    fontWeight: selected ? '700' : '500',
                  }}
                >
                  {id === 'chat' ? '對話' : toolsLabel}
                </Text>
              </ActionPressable>
            );
          })}
        </View>
      ) : null}
      {/* Keep action confirmations and the reading position alive when visiting tools. */}
      <View
        style={{ flex: 1, display: panel === 'chat' ? 'flex' : 'none' }}
        accessibilityElementsHidden={panel !== 'chat'}
        importantForAccessibility={panel === 'chat' ? 'auto' : 'no-hide-descendants'}
      >
        <View style={{ flex: 1 }}>
          <ScrollView
            ref={chatScroll}
            testID="assistant-conversation-scroll"
            keyboardShouldPersistTaps="handled"
            scrollEventThrottle={16}
            onScroll={(event) => {
              if (!onChatScrollPosition) return;
              const { layoutMeasurement, contentOffset, contentSize } = event.nativeEvent;
              const distance = contentSize.height - (contentOffset.y + layoutMeasurement.height);
              onChatScrollPosition(distance <= 96, { offsetY: contentOffset.y });
            }}
            style={{ flex: 1 }}
            contentContainerStyle={{ paddingTop: 8, paddingBottom: 24, gap: 8 }}
          >
            {children}
          </ScrollView>
          {floating ? (
            <View
              pointerEvents="box-none"
              style={{ position: 'absolute', left: 0, right: 0, bottom: 8, alignItems: 'center' }}
            >
              {floating}
            </View>
          ) : null}
        </View>
        <View style={{ paddingBottom: bottomSpace, backgroundColor: aiTokens.bg }}>{composer}</View>
      </View>
      {tools ? (
        <ScrollView
          accessibilityElementsHidden={panel !== 'tools'}
          importantForAccessibility={panel === 'tools' ? 'auto' : 'no-hide-descendants'}
          keyboardShouldPersistTaps="handled"
          style={{ flex: 1, display: panel === 'tools' ? 'flex' : 'none' }}
          contentContainerStyle={{ paddingTop: 8, paddingBottom: bottomSpace + 12, gap: 4 }}
        >
          {tools}
        </ScrollView>
      ) : null}
    </KeyboardAvoidingView>
  );
}
