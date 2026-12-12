import React, { useEffect, useMemo, useRef, useState } from 'react';
import { AppState, Text, TextInput, View } from 'react-native';
import { randomUUID } from 'expo-crypto';
import { AGENT_AWARENESS_SOURCES, parseAgentAwarenessPreferences, type AgentAwarenessCommand,
  type AgentAwarenessPreferences, type AgentAwarenessSnapshot, type AgentMemory, type AgentMemoryKind } from '@campus/shared/src/agentAwareness';
import { AGENT_AWARENESS_SOURCE_LABELS, formatAgentAwarenessBriefing } from '@campus/shared/src/agentAwarenessIntent';
import { agentSourceFreshness } from '@campus/shared/src/agentAttentionPolicy';
import { useOptionalNuniSession } from '../state/nuniSession';
import { useSchool } from '../state/school';
import { AICard, AIButton, aiTokens } from '../ui/aiFirst';
import { createNativeAgentAwarenessClient, nativeAgentAwarenessError, type NativeAgentAwarenessClient } from '../services/agentAwareness';
import { useThemeVersion } from '../ui/useThemeStyleSheet';
import { AssistantChoice, AssistantSettingsCard, AssistantToggleField, useAssistantSettingsStyles } from './AssistantSettingsForm';

type AgentAwarenessSection = 'all' | 'awareness' | 'memory';

function mergeEdits(before: AgentAwarenessPreferences, draft: AgentAwarenessPreferences, remote: AgentAwarenessPreferences) {
  const result: AgentAwarenessPreferences = { ...remote, sources: { ...remote.sources }, quietHours: { ...remote.quietHours } };
  if (draft.enabled !== before.enabled) result.enabled = draft.enabled;
  if (draft.frequency !== before.frequency) result.frequency = draft.frequency;
  for (const source of AGENT_AWARENESS_SOURCES) if (draft.sources[source] !== before.sources[source]) result.sources[source] = draft.sources[source];
  for (const key of ['enabled', 'start', 'end', 'timeZone'] as const) {
    if (draft.quietHours[key] !== before.quietHours[key]) Object.assign(result.quietHours, { [key]: draft.quietHours[key] });
  }
  return result;
}

/** Platform-only settings. School-account notification preferences remain in their existing screen. */
export function AgentAwarenessSettings({ initiallyOpen = false, section = 'all' }: {
  initiallyOpen?: boolean;
  section?: AgentAwarenessSection;
} = {}) {
  useThemeVersion();
  const platform = useOptionalNuniSession();
  const { school, selection, selectionReady } = useSchool();
  const schoolId = selectionReady === false ? '' : selection ? selection.schoolId ?? '' : school.id;
  const session = platform?.loading || platform?.pendingLogout || platform?.error ? null : platform?.session;
  const accountId = session?.platformAccountId, context = session?.context;
  const bffRequest = platform?.bffRequest;
  const [open, setOpen] = useState(initiallyOpen);
  const key = JSON.stringify([session?.platformAccountId, session?.context, schoolId]);
  const identity = useRef({ key });
  if (identity.current.key !== key) identity.current = { key };
  const scope = identity.current;
  const latest = useRef(platform); latest.current = platform;
  const client = useMemo(() => accountId && context && schoolId && bffRequest ? createNativeAgentAwarenessClient({
    accountId, schoolId, context, bffRequest,
    isCurrent: () => identity.current === scope && !latest.current?.loading && !latest.current?.pendingLogout &&
      !latest.current?.error && !!latest.current?.isSessionCurrent(accountId, context),
  }) : null, [scope, accountId, context, schoolId, bffRequest]);
  return <View style={{ gap: 12 }}>
    {!initiallyOpen ? <AIButton label={open ? '收合持續留意與記憶' : '持續留意與跨裝置記憶'} variant="ghost" onPress={() => setOpen(value => !value)} /> : null}
    {open ? client ? <AgentAwarenessEditor key={key} client={client} section={section} /> : <AICard title="登入與校園">
      <Text style={{ color: aiTokens.muted }}>請先登入 nuni 平台帳號並選擇校園，再查看助理記憶與提醒設定。</Text>
    </AICard> : null}
  </View>;
}

export function AgentAwarenessEditor({ client, section = 'all' }: {
  client: NativeAgentAwarenessClient;
  section?: AgentAwarenessSection;
}) {
  useThemeVersion();
  const s = useAssistantSettingsStyles();
  const [snapshot, setSnapshot] = useState<AgentAwarenessSnapshot | null>(null);
  const [draft, setDraft] = useState<AgentAwarenessPreferences | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [kind, setKind] = useState<AgentMemoryKind>('note');
  const [memoryText, setMemoryText] = useState('');
  const [editing, setEditing] = useState<AgentMemory | null>(null);
  const [confirmDelete, setConfirmDelete] = useState<string | 'all' | null>(null);
  const [clock, setClock] = useState(Date.now());
  const stateRef = useRef(snapshot); stateRef.current = snapshot;
  const draftRef = useRef(draft); draftRef.current = draft;
  const mounted = useRef(false);
  const lock = useRef(false);
  const operation = useRef<AbortController | null>(null);
  const pendingMemoryId = useRef<string | null>(null);
  const accept = (next: AgentAwarenessSnapshot, preserve: boolean) => {
    const before = stateRef.current, local = draftRef.current;
    const nextDraft = preserve && before && local ? mergeEdits(before.preferences, local, next.preferences) : next.preferences;
    stateRef.current = next; draftRef.current = nextDraft;
    setSnapshot(next); setDraft(nextDraft); setClock(Date.now());
  };
  const load = async () => {
    if (!mounted.current || lock.current) return;
    lock.current = true; setBusy(true); setError(''); setMessage('');
    const controller = new AbortController(); operation.current = controller;
    try {
      const next = await client.read(controller.signal);
      if (mounted.current && !controller.signal.aborted) accept(next, true);
    } catch (failure) {
      if (mounted.current && !controller.signal.aborted) setError(nativeAgentAwarenessError(failure));
    } finally {
      if (operation.current === controller) operation.current = null;
      lock.current = false; if (mounted.current) setBusy(false);
    }
  };
  useEffect(() => {
    mounted.current = true;
    void load();
    const subscription = AppState.addEventListener('change', state => { if (state === 'active') void load(); });
    const interval = setInterval(() => setClock(Date.now()), 60_000);
    return () => { mounted.current = false; operation.current?.abort(); subscription.remove(); clearInterval(interval); };
    // A keyed editor owns one account/context/school client for its complete lifetime.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [client]);

  const save = async (command: AgentAwarenessCommand): Promise<boolean> => {
    const previous = stateRef.current;
    if (!mounted.current || lock.current || !previous) return false;
    lock.current = true; setBusy(true); setError(''); setMessage('');
    const controller = new AbortController(); operation.current = controller;
    try {
      const next = await client.mutate(previous, command, controller.signal);
      if (!mounted.current || controller.signal.aborted) return false;
      accept(next, command.type !== 'preferences.update');
      setMessage('已儲存。');
      setConfirmDelete(null);
      return true;
    } catch (failure) {
      if (mounted.current && !controller.signal.aborted) setError('尚未確認這次變更已完成。' + nativeAgentAwarenessError(failure));
      return false;
    } finally {
      if (operation.current === controller) operation.current = null;
      lock.current = false; if (mounted.current) setBusy(false);
    }
  };
  const change = (next: AgentAwarenessPreferences) => {
    if (lock.current) return;
    draftRef.current = next; setDraft(next); setMessage(''); setError('');
  };
  const savePreferences = () => {
    if (!draft) return;
    try { void save({ type: 'preferences.update', preferences: parseAgentAwarenessPreferences(draft) }); }
    catch { setError('請核對時區與完整的 24 小時制免打擾時間；開始與結束不能相同。'); }
  };
  const resetMemory = () => { setEditing(null); setKind('note'); setMemoryText(''); pendingMemoryId.current = null; };
  const saveMemory = async () => {
    if (!memoryText.trim() || memoryText.length > 2000) { setError('請填寫 1 至 2000 字的記憶內容。'); return; }
    pendingMemoryId.current ??= `mem_${randomUUID()}`;
    if (await save({ type: 'memory.upsert', memory: { id: editing?.id ?? pendingMemoryId.current,
      kind, text: memoryText.trim(), expiresAt: editing?.expiresAt ?? null } })) resetMemory();
  };
  const inputStyle = s.input;
  const dirty = !!draft && !!snapshot && JSON.stringify(draft) !== JSON.stringify(snapshot.preferences);
  const status = <>
    {error ? <Text accessibilityRole="alert" style={s.error}>{error}</Text> : null}
    {message ? <Text accessibilityLiveRegion="polite" style={s.success}>{message}</Text> : null}
    {busy ? <Text accessibilityLiveRegion="polite" style={s.status}>正在處理…</Text> : null}
  </>;
  return <View>
    {!snapshot ? <AssistantSettingsCard title={section === 'memory' ? '記憶' : '持續留意'}>
      {status}
      <AIButton label={busy ? '正在讀取…' : '重新讀取助理資料'} variant="ghost" disabled={busy} onPress={() => void load()} />
    </AssistantSettingsCard> : null}
    {snapshot && draft ? <>
      {section !== 'memory' ? <>
        <AssistantSettingsCard title="來源">
          <AssistantToggleField label="持續留意" accessibilityLabel="開啟持續留意" value={draft.enabled} disabled={busy}
            onChange={value => change({ ...draft, enabled: value })} />
          {AGENT_AWARENESS_SOURCES.map(source => {
            const observed = snapshot.sources.find(item => item.source === source);
            const freshness = observed ? agentSourceFreshness(observed, clock) : 'not_connected';
            const sourceState = freshness === 'current' ? (observed?.coverage === 'partial' ? '部分資料尚待更新' : null)
              : freshness === 'not_connected' ? '尚未連線' : freshness === 'disabled' ? null
                : freshness === 'stale' ? '資料較舊，等待重新核對' : '暫時讀不到來源';
            return <View key={source} style={s.field}>
              <AssistantToggleField label={AGENT_AWARENESS_SOURCE_LABELS[source]}
                accessibilityLabel={`留意${AGENT_AWARENESS_SOURCE_LABELS[source]}`}
                accessibilityHint={sourceState ?? undefined}
                value={draft.sources[source]} disabled={busy}
                onChange={value => change({ ...draft, sources: { ...draft.sources, [source]: value } })} />
              {sourceState ? <Text style={s.status}>{sourceState}</Text> : null}
            </View>;
          })}
        </AssistantSettingsCard>
        <AssistantSettingsCard title="提醒安排">
          <Text style={s.label}>提醒頻率</Text>
          <View style={s.actions} accessibilityRole="radiogroup" accessibilityLabel="提醒頻率">
            {([['immediate', '核對後提醒'], ['hourly', '每小時整理'], ['daily', '每天早上整理']] as const).map(([value, label]) =>
              <AssistantChoice key={value} label={label} selected={draft.frequency === value} disabled={busy}
                onPress={() => change({ ...draft, frequency: value })} />)}
          </View>
          <AssistantToggleField label="啟用免打擾" accessibilityLabel="啟用助理免打擾" value={draft.quietHours.enabled} disabled={busy}
            onChange={value => change({ ...draft, quietHours: { ...draft.quietHours, enabled: value } })} />
          <View style={s.field}>
            <Text style={s.label}>免打擾開始</Text>
            <TextInput accessibilityLabel="助理免打擾開始" value={draft.quietHours.start} editable={!busy} maxLength={5}
              placeholder="22:00" placeholderTextColor={aiTokens.muted} keyboardType="numbers-and-punctuation" style={inputStyle}
              onChangeText={start => change({ ...draft, quietHours: { ...draft.quietHours, start } })} />
          </View>
          <View style={s.field}>
            <Text style={s.label}>免打擾結束</Text>
            <TextInput accessibilityLabel="助理免打擾結束" value={draft.quietHours.end} editable={!busy} maxLength={5}
              placeholder="08:00" placeholderTextColor={aiTokens.muted} keyboardType="numbers-and-punctuation" style={inputStyle}
              onChangeText={end => change({ ...draft, quietHours: { ...draft.quietHours, end } })} />
          </View>
          <View style={s.field}>
            <Text style={s.label}>時區</Text>
            <TextInput accessibilityLabel="助理提醒時區" value={draft.quietHours.timeZone} editable={!busy} maxLength={100}
              autoCapitalize="none" autoCorrect={false} placeholder="Asia/Taipei" placeholderTextColor={aiTokens.muted} style={inputStyle}
              onChangeText={timeZone => change({ ...draft, quietHours: { ...draft.quietHours, timeZone } })} />
          </View>
          {dirty ? <Text accessibilityLiveRegion="polite" style={s.status}>尚未儲存</Text> : null}
          {status}
          <AIButton label={busy ? '處理中…' : '儲存助理設定'} disabled={busy || !dirty} onPress={savePreferences} />
        </AssistantSettingsCard>
        <AssistantSettingsCard title="資料近況">
          <Text style={{ color: aiTokens.text, fontSize: 16, lineHeight: 26 }}>{formatAgentAwarenessBriefing(snapshot, clock)}</Text>
          <AIButton label="重新讀取助理資料" variant="ghost" disabled={busy} onPress={() => void load()} />
        </AssistantSettingsCard>
      </> : null}
      {section !== 'awareness' ? (
      <AssistantSettingsCard title="記憶">
        {section === 'memory' ? status : null}
        <View style={{ gap: 10 }}>
          {snapshot.memories.length ? snapshot.memories.map(memory => <View key={memory.id} style={{ gap: 6 }}>
            <Text style={{ color: aiTokens.text }}>{({ preference: '偏好', goal: '目標', note: '筆記' })[memory.kind]}：{memory.text}</Text>
            <View style={{ flexDirection: 'row', gap: 8 }}>
              <AIButton label="編輯" variant="ghost" disabled={busy} onPress={() => { setEditing(memory); setKind(memory.kind); setMemoryText(memory.text); }} />
              <AIButton label="刪除" variant="ghost" disabled={busy} onPress={() => setConfirmDelete(memory.id)} />
            </View>
            {confirmDelete === memory.id ? <View style={s.actions}>
              <AIButton label="確認刪除這筆記憶" disabled={busy} onPress={() => void save({ type: 'memory.delete', id: memory.id })} />
              <AIButton label="保留這筆記憶" variant="ghost" disabled={busy} onPress={() => setConfirmDelete(null)} />
            </View> : null}
          </View>) : <Text style={{ color: aiTokens.muted }}>尚未保存記憶。</Text>}
          <Text style={{ color: aiTokens.text }}>{editing ? '修改這筆記憶' : '新增記憶'}</Text>
          <View style={s.actions} accessibilityRole="radiogroup" accessibilityLabel="記憶類型">
            {([['preference', '偏好'], ['goal', '目標'], ['note', '筆記']] as const).map(([value, label]) =>
              <AssistantChoice key={value} label={label} selected={kind === value} disabled={busy} onPress={() => setKind(value)} />)}
          </View>
          <TextInput accessibilityLabel="助理記憶內容" multiline value={memoryText} editable={!busy} maxLength={2000}
            placeholder="例如：準備報告時預留一天檢查引用來源" placeholderTextColor={aiTokens.muted}
            style={[inputStyle, { minHeight: 90 }]} onChangeText={setMemoryText} />
          <AIButton label={editing ? '儲存這筆記憶' : '新增這筆記憶'} disabled={busy || !memoryText.trim()} onPress={() => void saveMemory()} />
          {editing ? <AIButton label="取消編輯" variant="ghost" disabled={busy} onPress={resetMemory} /> : null}
          {section === 'memory' ? <AIButton label="重新讀取助理資料" variant="ghost" disabled={busy} onPress={() => void load()} /> : null}
          {snapshot.memories.length ? <AIButton label="清除全部記憶" variant="ghost" disabled={busy} onPress={() => setConfirmDelete('all')} /> : null}
          {confirmDelete === 'all' ? <View style={{ gap: 8 }}>
            <Text style={{ color: aiTokens.muted }}>將刪除這個帳號在目前校園的全部記憶。</Text>
            <AIButton label="確認清除全部記憶" disabled={busy} onPress={() => void save({ type: 'memory.clear' }).then(ok => { if (ok) resetMemory(); })} />
            <AIButton label="保留記憶" variant="ghost" disabled={busy} onPress={() => setConfirmDelete(null)} />
          </View> : null}
        </View>
      </AssistantSettingsCard>
      ) : null}
    </> : null}
  </View>;
}
