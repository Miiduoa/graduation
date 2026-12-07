import React, { useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import {
  ASSISTANT_ROLE_PROFILES, getAssistantRoleProfile, type AssistantRoleProfileId,
} from '@campus/shared/src/assistantRoleProfiles';
import { TEACHING_REVIEW_PLAN_PROMPT } from '@campus/shared/src/assistantRoleWorkflows';
import { ACCOUNT_TERMS } from '@campus/shared/src/accountWork';
import { AIButton, aiTokens } from '../ui/aiFirst';

// The native planner supports personal working time. Workspace overview reads
// in some Web profile examples require a different adapter.
const personalWork: Record<Exclude<AssistantRoleProfileId, 'student'>, string> = {
  teacher: '一小時備課', merchant: '半小時盤點', club: '一小時社團籌備',
  school: '一小時行政會議', platform: '半小時維護檢查',
};

/** 「我的工作」查詢狀態：查詢中或失敗時只提供學生與個人，以及已確認的情境。 */
export type AssistantWorkContextStatus = 'checking' | 'failed' | 'ready';

const statusText: Record<AssistantWorkContextStatus, string | null> = {
  checking: `正在確認「${ACCOUNT_TERMS.workSection}」…`,
  failed: `${ACCOUNT_TERMS.workLookupFailed}，目前先提供已確認的情境。`,
  ready: null,
};

export function AssistantWorkContextPicker({
  profileId, disabled, onChange, onExample, showExamples, profiles = ['student'], status = 'ready', onOpen,
}: {
  profileId: AssistantRoleProfileId;
  disabled: boolean;
  onChange: (profileId: AssistantRoleProfileId) => void;
  onExample: (prompt: string) => void;
  showExamples: boolean;
  /** 只列帳號實際擁有的情境（依「我的工作」證據）。 */
  profiles?: readonly AssistantRoleProfileId[];
  status?: AssistantWorkContextStatus;
  /** 展開選單時才需要確認「我的工作」。 */
  onOpen?: () => void;
}) {
  const [expanded, setExpanded] = useState(false);
  const profile = getAssistantRoleProfile(profileId)!;
  const choices = ASSISTANT_ROLE_PROFILES.filter((item) => item.id === profileId || profiles.includes(item.id));
  const note = statusText[status];
  const example = profileId === 'student' ? null : personalWork[profileId];
  return <View style={{ marginHorizontal: 16, marginBottom: 8, paddingVertical: 8, gap: 8,
    borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: aiTokens.border }}>
    <Pressable accessibilityRole="button" accessibilityLabel="切換工作情境"
      accessibilityValue={{ text: profile.label }} accessibilityState={{ expanded, disabled }}
      disabled={disabled} onPress={() => { if (!expanded) onOpen?.(); setExpanded(!expanded); }}
      style={{ minHeight: 44, flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 8 }}>
      <Text style={{ color: aiTokens.text, fontSize: 16, fontWeight: '600', flexGrow: 1 }}>情境：{profile.label}</Text>
      <Text style={{ color: disabled ? aiTokens.muted : aiTokens.ai }}>{expanded ? '收合' : '切換'}</Text>
    </Pressable>
    {expanded && <View accessibilityRole="radiogroup" accessibilityLabel="工作情境" style={{ gap: 4 }}>
      {note ? <Text accessibilityLiveRegion="polite" style={{ color: aiTokens.muted, lineHeight: 22 }}>{note}</Text> : null}
      {choices.map((item) => {
        const selected = item.id === profileId;
        return <Pressable key={item.id} accessibilityRole="radio" accessibilityLabel={item.label}
          accessibilityState={{ checked: selected, disabled }} disabled={disabled}
          style={{ minHeight: 44, justifyContent: 'center', paddingHorizontal: 12, borderRadius: 8,
            backgroundColor: selected ? aiTokens.aiSoft : aiTokens.surface }}
          onPress={() => { setExpanded(false); if (!selected) onChange(item.id); }}>
          <Text style={{ color: selected ? aiTokens.ai : aiTokens.text }}>{selected ? '✓ ' : ''}{item.label}</Text>
        </Pressable>;
      })}
    </View>}
    {disabled && <Text style={{ color: aiTokens.muted }}>請先完成目前的查詢，或處理待確認的行程。</Text>}
    {showExamples && !expanded && example && <View style={{ gap: 6 }}>
      {profileId === 'teacher' && <AIButton variant="ghost" label={TEACHING_REVIEW_PLAN_PROMPT}
        onPress={() => onExample(TEACHING_REVIEW_PLAN_PROMPT)} />}
      {['找', '安排'].map((verb) => {
        const question = `${verb}明天下午${example}`;
        return <AIButton key={verb} variant="ghost" label={question} onPress={() => onExample(question)} />;
      })}
    </View>}
  </View>;
}
