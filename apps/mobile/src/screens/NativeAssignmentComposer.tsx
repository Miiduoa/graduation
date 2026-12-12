import React, { useEffect, useRef, useState } from 'react';
import { Text, TextInput, View } from 'react-native';
import { AIButton, aiTokens } from '../ui/aiFirst';
import { useThemeVersion } from '../ui/useThemeStyleSheet';
import { nativeAssistantError, type NativeAssistantReply, type NativeAssistantV2Client, type NativeAssignmentDraft } from '../services/nativeAssistantV2';

export function NativeAssignmentComposer({ draft, client, disabled, onReply, onBusy }: {
  draft: NativeAssignmentDraft; client: NativeAssistantV2Client; disabled: boolean;
  onReply(reply: NativeAssistantReply): void; onBusy(value: boolean): void;
}) {
  useThemeVersion();
  const [chosen, setChosen] = useState(!draft.read.partial && draft.read.targets.length === 1 ? draft.read.targets[0] : null);
  const [body, setBody] = useState(draft.body), [error, setError] = useState('');
  const [busy, setBusy] = useState(false), active = useRef(true), operation = useRef<AbortController | null>(null);
  useEffect(() => { active.current = true; return () => { active.current = false; operation.current?.abort(); }; }, []);
  const preview = async () => {
    if (disabled || busy || !chosen || !body.trim() || !client.isCurrent() || !draft.read.targets.includes(chosen)) return;
    const controller = new AbortController(); operation.current = controller;
    setBusy(true); onBusy(true); setError('');
    try {
      const reply = await client.previewAssignment({ workspaceId: chosen.workspaceId, assignmentId: chosen.assignmentId, body }, controller.signal);
      if (active.current && client.isCurrent() && !controller.signal.aborted) onReply(reply);
    } catch (failure) { if (active.current && client.isCurrent()) setError(nativeAssistantError(failure)); }
    finally { if (active.current) setBusy(false); if (client.isCurrent()) onBusy(false); operation.current = null; }
  };
  return <View style={{ gap: 10 }}>
    <Text style={{ color: aiTokens.text, fontWeight: '700', fontSize: 17 }}>繳交文字作業</Text>
    {draft.read.partial ? <Text accessibilityRole="alert" style={{ color: aiTokens.warning }}>部分作業來源尚未完整讀取。</Text> : null}
    {draft.read.targets.length ? draft.read.targets.map(target => <AIButton
      key={`${target.workspaceId}:${target.assignmentId}`} label={`${chosen === target ? '已選擇：' : ''}${target.courseTitle}／${target.assignmentTitle}`}
      variant={chosen === target ? 'primary' : 'ghost'} disabled={disabled || busy} onPress={() => setChosen(target)} />)
      : <Text style={{ color: aiTokens.text }}>目前沒有可核對的文字作業，請重新查詢課堂作業。</Text>}
    {draft.read.targets.length ? <>
      <TextInput accessibilityLabel="要繳交的作業原文" multiline maxLength={8000} value={body}
        editable={!disabled && !busy} onChangeText={setBody}
        placeholder="貼上你要繳交的原文" placeholderTextColor={aiTokens.muted}
        style={{ color: aiTokens.text, borderWidth: 1, borderColor: aiTokens.border, borderRadius: 10, minHeight: 110, padding: 12, textAlignVertical: 'top' }} />
      {busy ? <AIButton label="取消核對作業草稿" variant="ghost" onPress={() => operation.current?.abort()} />
        : <AIButton label="核對作業與原文" disabled={disabled || !chosen || !body.trim()} onPress={() => void preview()} />}
    </> : null}
    {error ? <Text accessibilityRole="alert" style={{ color: aiTokens.danger }}>{error}</Text> : null}
  </View>;
}
