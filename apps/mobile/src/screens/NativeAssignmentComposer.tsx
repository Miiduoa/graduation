import React, { useEffect, useRef, useState } from 'react';
import { Text, TextInput, View } from 'react-native';
import { AIButton, aiTokens } from '../ui/aiFirst';
import { useThemeVersion } from '../ui/useThemeStyleSheet';
import { nativeAssistantError, type NativeAssistantReply, type NativeAssistantV2Client, type NativeAssignmentDraft } from '../services/nativeAssistantV2';

type Props = {
  draft: NativeAssignmentDraft; client: NativeAssistantV2Client; disabled: boolean;
  onReply(reply: NativeAssistantReply): void; onBusy(value: boolean): void;
  onDismiss?(body: string, selector: string): void;
};
export function NativeAssignmentComposer(props: Props) {
  const binding = useRef({ client: props.client, draft: props.draft, generation: 0 });
  if (binding.current.client !== props.client || binding.current.draft !== props.draft)
    binding.current = { client: props.client, draft: props.draft, generation: binding.current.generation + 1 };
  if (!props.client.isCurrent()) return null;
  return <ScopedNativeAssignmentComposer key={binding.current.generation} {...props} />;
}
function ScopedNativeAssignmentComposer({ draft, client, disabled, onReply, onBusy, onDismiss }: Props) {
  useThemeVersion();
  const [chosen, setChosen] = useState(!draft.read.partial && draft.read.targets.length === 1 ? draft.read.targets[0] : null);
  const [body, setBody] = useState(draft.body), [error, setError] = useState('');
  const [busy, setBusy] = useState(false), active = useRef(true), operation = useRef<AbortController | null>(null);
  useEffect(() => { active.current = true; return () => { active.current = false; operation.current?.abort(); }; }, []);
  const current = () => active.current && client.isCurrent();
  const preview = async () => {
    if (disabled || operation.current || !chosen || !body.trim() || body.length > 8000 || !current() || !draft.read.targets.includes(chosen)) return;
    const controller = new AbortController(); operation.current = controller;
    setBusy(true); onBusy(true); setError('');
    try {
      const reply = await client.previewAssignment({ workspaceId: chosen.workspaceId, assignmentId: chosen.assignmentId, body }, controller.signal);
      if (current() && operation.current === controller && !controller.signal.aborted) {
        operation.current = null; setBusy(false); onBusy(false); onReply(reply);
      }
    } catch (failure) { if (current() && operation.current === controller) setError(nativeAssistantError(failure)); }
    finally {
      if (operation.current === controller) {
        operation.current = null;
        if (current()) { setBusy(false); onBusy(false); }
      }
    }
  };
  const cancel = () => {
    if (!current()) return;
    const controller = operation.current;
    if (!controller) return;
    operation.current = null; controller.abort();
    setBusy(false); onBusy(false); setError('已停止核對，作業原文仍保留。');
  };
  if (!client.isCurrent()) return null;
  return <View style={{ gap: 10 }}>
    <Text style={{ color: aiTokens.text, fontWeight: '700', fontSize: 17 }}>繳交文字作業</Text>
    {draft.read.partial ? <Text accessibilityRole="alert" style={{ color: aiTokens.warning }}>部分作業來源尚未完整讀取。</Text> : null}
    {draft.read.targets.length ? draft.read.targets.map(target => <AIButton
      key={`${target.workspaceId}:${target.assignmentId}`} label={`${chosen === target ? '已選擇：' : ''}${target.courseTitle}／${target.assignmentTitle}`}
      variant={chosen === target ? 'primary' : 'ghost'} disabled={disabled || busy}
      onPress={() => { if (current() && !operation.current) setChosen(target); }} />)
      : <Text style={{ color: aiTokens.text }}>{draft.read.partial ? '作業來源尚未完整讀取，請重新核對。' : '目前沒有可核對的文字作業，請重新查詢課堂作業。'}</Text>}
    {draft.read.targets.length ? <>
      <Text style={{ color: aiTokens.text, fontSize: 15 }}>要繳交的作業原文</Text>
      <TextInput accessibilityLabel="要繳交的作業原文" accessibilityHint="最多八千字，保留段落與內部縮排" multiline value={body}
        editable={!disabled && !busy} onChangeText={text => { if (current() && !operation.current) setBody(text); }}
        placeholder="貼上你要繳交的原文" placeholderTextColor={aiTokens.muted}
        style={{ color: aiTokens.text, borderWidth: 1, borderColor: aiTokens.border, borderRadius: 10, minHeight: 110, padding: 12, textAlignVertical: 'top' }} />
      {body.length > 8000 ? <Text accessibilityRole="alert" style={{ color: aiTokens.danger }}>原文超過 8,000 字，請縮短後再核對；目前內容仍保留。</Text> : null}
      {busy ? <AIButton label="停止準備並保留草稿" variant="ghost" onPress={cancel} />
        : <AIButton label="核對作業與原文" disabled={disabled || !chosen || !body.trim() || body.length > 8000} onPress={() => void preview()} />}
    </> : null}
    {onDismiss && !busy ? <AIButton label="收起作業草稿" variant="ghost" disabled={disabled}
      onPress={() => { if (current() && !operation.current) onDismiss(body, chosen ? `${chosen.courseTitle}／${chosen.assignmentTitle}` : ''); }} /> : null}
    {error ? <Text accessibilityRole="alert" style={{ color: aiTokens.danger }}>{error}</Text> : null}
  </View>;
}
