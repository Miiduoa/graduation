import React, { useRef, useState } from 'react';
import { Keyboard, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import type { AssistantWorkContext } from '@campus/shared/src/assistantRoleWorkflows';
import { safeNavigate } from '../utils/safeNavigate';
import { mobileWorkspaceSuggestions, workspaceQuestionParams } from '../services/workspaceEntry';
import { theme } from '../ui/theme';
import { useThemeStyleSheet } from '../ui/useThemeStyleSheet';
import { WorkspaceSuggestions } from './WorkspaceSuggestions';

type Props = {
  navigation: Parameters<typeof safeNavigate>[0];
  scope: string;
  workContext?: AssistantWorkContext;
  assistantRoute?: 'AIChat' | 'NuniTimetableAssistant';
  compact?: boolean;
};

/** Identity/school changes remount the composer before a previous draft can render. */
export function WorkspaceStart(props: Props) {
  return <WorkspaceComposer key={JSON.stringify([props.scope, props.workContext, props.assistantRoute])} {...props} />;
}

function WorkspaceComposer({ navigation, workContext = 'student', assistantRoute = 'AIChat', compact = false }: Props) {
  const s = useThemeStyleSheet(createStyles);
  const input = useRef<TextInput>(null);
  const [draft, setDraft] = useState('');
  const [composerOpen, setComposerOpen] = useState(!compact);
  const prompts = mobileWorkspaceSuggestions(workContext, assistantRoute === 'NuniTimetableAssistant');
  const canContinue = Boolean(draft.trim());
  const open = () => {
    if (!canContinue) return;
    Keyboard.dismiss();
    // Submitting here asks the question; the assistant opens with it already sent.
    safeNavigate(navigation, assistantRoute, workspaceQuestionParams(draft, workContext));
  };
  return (
    <View style={s.start} testID="workspace-start">
      {compact ? (
        <Pressable accessibilityRole="button" accessibilityLabel="展開 nuni 工作輸入"
          accessibilityState={{ expanded: composerOpen }} onPress={() => setComposerOpen(!composerOpen)}
          style={({ pressed }) => [s.toggle, pressed && s.pressed]}>
          <Text style={s.toggleText}>詢問 nuni</Text>
          <Ionicons name={composerOpen ? 'chevron-up' : 'chevron-down'} size={16} color={theme.colors.muted} />
        </Pressable>
      ) : null}
      {composerOpen ? (
        <View style={s.composer}>
          <Ionicons name="chatbubble-outline" size={19} color={theme.colors.muted} style={s.fieldIcon} />
          <TextInput
            ref={input} accessibilityLabel="想交給 nuni 的事"
            placeholder={workContext === 'student' ? '問 nuni 課表或校園服務' : prompts[0]}
            placeholderTextColor={theme.colors.muted} value={draft} onChangeText={setDraft}
            maxLength={1000} multiline scrollEnabled={false} style={s.input}
            submitBehavior="submit" returnKeyType="send" onSubmitEditing={open}
          />
          <Pressable accessibilityRole="button" accessibilityLabel="送出問題"
            accessibilityState={{ disabled: !canContinue }}
            disabled={!canContinue} onPress={open}
            style={({ pressed }) => [s.submit, pressed && s.pressed]}>
            <Ionicons name={canContinue ? 'arrow-forward-circle' : 'arrow-forward-circle-outline'}
              size={27} color={canContinue ? theme.colors.accent : theme.colors.disabledText} />
          </Pressable>
        </View>
      ) : null}
      <WorkspaceSuggestions
        prompts={compact ? undefined : prompts}
        labelPrefix="填入問題："
        onPick={(prompt) => { setDraft(prompt); input.current?.focus(); }}
        onExplore={() => { Keyboard.dismiss(); safeNavigate(navigation, 'Explore', { workContext }); }}
      />
    </View>
  );
}

const createStyles = () => StyleSheet.create({
  start: { paddingTop: 14 },
  toggle: { minHeight: 44, flexDirection: 'row', alignItems: 'center', gap: 8, alignSelf: 'flex-start' },
  toggleText: { color: theme.colors.text, fontSize: 16, lineHeight: 23, fontWeight: '600' },
  composer: {
    flexDirection: 'row', alignItems: 'center', gap: 8, minHeight: 50, paddingLeft: 12, paddingRight: 3,
    borderRadius: theme.radius.md, backgroundColor: theme.colors.surfaceInteractive,
  },
  fieldIcon: { alignSelf: 'flex-start', marginTop: 15 },
  input: { flex: 1, minWidth: 0, color: theme.colors.text, fontSize: 16, lineHeight: 24, paddingHorizontal: 0, paddingVertical: 12 },
  submit: { minHeight: 48, minWidth: 44, alignSelf: 'flex-end', justifyContent: 'center', alignItems: 'center' },
  hint: { marginTop: 6, color: theme.colors.textSecondary, fontSize: 13, lineHeight: 19 },
  pressed: { opacity: 0.65 },
});
