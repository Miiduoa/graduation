import React, { useContext, useEffect, useState } from 'react';
import {
  Keyboard,
  KeyboardAvoidingView,
  Platform,
  ScrollView,
  View,
} from 'react-native';
import { BottomTabBarHeightContext } from '@react-navigation/bottom-tabs';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { useAppTopBarPresent } from '../components/AppTopBar';
import { aiTokens } from '../ui/aiFirst';
import { useHaptics } from '../ui/haptics';
import { ActionPressable } from '../ui/interactive/ActionPressable';
import { ActionButton, PageTitle } from '../ui/kit';
import { theme } from '../ui/theme';
import { useThemeVersion } from '../ui/useThemeStyleSheet';

export type AssistantPanel = 'chat' | 'tools';

type Props = {
  /** In-content page title (Figma M15: 「問 nuni」). The shared AppTopBar sits above it. */
  title: string;
  /** @deprecated No longer shown: the page has no subtitle line (AGENTS.md). */
  subtitle?: string;
  /**
   * Draws an in-content back control. Defaults to whether the shared AppTopBar is
   * absent (pre-auth 課表助理, the global overlay); signed-in stacks show 返回 in the top bar.
   */
  showBack?: boolean;
  /**
   * Where the 「工具與設定」 control sits: a 44px icon beside the title ('title'), or
   * nowhere because the screen renders its own entry row ('none').
   */
  toolsEntry?: 'title' | 'none';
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
  subtitle: _subtitle,
  panel,
  onSelect,
  locked,
  onBack,
  chatScroll,
  onChatScrollPosition,
  tools,
  toolsLabel = '工作工具',
  composer,
  showBack,
  toolsEntry = 'title',
  floating,
  children,
}: Props) {
  useThemeVersion();
  const topBarPresent = useAppTopBarPresent();
  const backVisible = showBack ?? !topBarPresent;
  const insets = useSafeAreaInsets();
  const haptics = useHaptics();
  const openPanel = (id: AssistantPanel) => {
    Keyboard.dismiss();
    // The haptic marks a change the screen accepted, never a refused tap.
    if (panel !== id && onSelect(id) !== false) haptics.selection();
  };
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
      {backVisible ? (
        <View style={{ paddingTop: insets.top, paddingHorizontal: 12, backgroundColor: aiTokens.bg }}>
          <ActionPressable
            accessibilityRole="button"
            accessibilityLabel="返回"
            onPress={onBack}
            pressScale={1}
            style={{ width: 44, height: 44, alignItems: 'center', justifyContent: 'center' }}
          >
            <Ionicons name="chevron-back" size={24} color={theme.colors.text} />
          </ActionPressable>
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
            keyboardDismissMode={Platform.OS === 'ios' ? 'interactive' : 'on-drag'}
            showsVerticalScrollIndicator={false}
            scrollEventThrottle={16}
            onScroll={(event) => {
              if (!onChatScrollPosition) return;
              const { layoutMeasurement, contentOffset, contentSize } = event.nativeEvent;
              const distance = contentSize.height - (contentOffset.y + layoutMeasurement.height);
              onChatScrollPosition(distance <= 96, { offsetY: contentOffset.y });
            }}
            style={{ flex: 1 }}
            contentContainerStyle={{
              paddingTop: 8,
              paddingBottom: 32,
              gap: 8,
              // A readable column on tablets; full width on phones.
              width: '100%',
              maxWidth: 720,
              alignSelf: 'center',
            }}
          >
            <View style={{ paddingHorizontal: 16, paddingBottom: 12 }}>
              <PageTitle
                title={title}
                trailing={
                  tools && toolsEntry === 'title' ? (
                    <ActionPressable
                      testID="assistant-tools-entry"
                      accessibilityRole="button"
                      accessibilityLabel="工具與設定"
                      accessibilityState={{ disabled: locked }}
                      disabled={locked}
                      pressScale={1}
                      onPress={() => openPanel('tools')}
                      style={({ pressed }) => ({
                        width: 44,
                        height: 44,
                        borderRadius: 22,
                        alignItems: 'center',
                        justifyContent: 'center',
                        backgroundColor: pressed ? theme.colors.surface2 : 'transparent',
                        opacity: locked ? 0.5 : 1,
                      })}
                    >
                      <Ionicons name="options-outline" size={24} color={theme.colors.text} />
                    </ActionPressable>
                  ) : undefined
                }
              />
            </View>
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
        <View style={{ paddingBottom: bottomSpace, backgroundColor: aiTokens.bg }}>
          <View style={{ width: '100%', maxWidth: 720, alignSelf: 'center' }}>{composer}</View>
        </View>
      </View>
      {tools ? (
        <ScrollView
          accessibilityElementsHidden={panel !== 'tools'}
          importantForAccessibility={panel === 'tools' ? 'auto' : 'no-hide-descendants'}
          keyboardShouldPersistTaps="handled"
          style={{ flex: 1, display: panel === 'tools' ? 'flex' : 'none' }}
          contentContainerStyle={{ paddingTop: 8, paddingBottom: bottomSpace + 12, gap: 4 }}
        >
          <View style={{ paddingHorizontal: 16, paddingBottom: 12 }}>
            <PageTitle title={toolsLabel} />
          </View>
          {tools}
          <View style={{ paddingHorizontal: 16, paddingTop: 12 }}>
            <ActionButton
              label="返回對話"
              variant="ghost"
              disabled={locked}
              onPress={() => openPanel('chat')}
            />
          </View>
        </ScrollView>
      ) : null}
    </KeyboardAvoidingView>
  );
}
