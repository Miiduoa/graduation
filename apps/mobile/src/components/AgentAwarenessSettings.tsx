import React, { useEffect, useMemo, useRef, useState } from 'react';
import { AppState, Switch, Text, TextInput, View } from 'react-native';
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
      setMessage('已保存到帳號，其他裝置重新讀取後即可同步。');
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
    catch { setError('請填寫完整的 24 小時制免打擾時間；開始與結束不能相同。'); }
  };
  const resetMemory = () => { setEditing(null); setKind('note'); setMemoryText(''); pendingMemoryId.current = null; };
  const saveMemory = async () => {
    if (!memoryText.trim() || memoryText.length > 2000) { setError('請填寫 1 至 2000 字的記憶內容。'); return; }
    pendingMemoryId.current ??= `mem_${randomUUID()}`;
    if (await save({ type: 'memory.upsert', memory: { id: editing?.id ?? pendingMemoryId.current,
      kind, text: memoryText.trim(), expiresAt: editing?.expiresAt ?? null } })) resetMemory();
  };
  const inputStyle = { color: aiTokens.text, borderColor: aiTokens.border, borderWidth: 1, borderRadius: 10, padding: 10 };
  const toggle = (label: string, value: boolean, onChange: (next: boolean) => void) => <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 6 }}>
    <Text style={{ color: aiTokens.text, flex: 1 }}>{label}</Text>
    <Switch accessibilityLabel={label} value={value} disabled={busy} onValueChange={onChange} />
  </View>;
  const dirty = !!draft && !!snapshot && JSON.stringify(draft) !== JSON.stringify(snapshot.preferences);
  return <View style={{ gap: 12 }}>
    <AICard title={section === 'all' ? '持續留意與記憶' : section === 'memory' ? '記憶' : '持續留意'}>
      <View style={{ gap: 10 }}>
        <AIButton label={busy ? '正在處理…' : '重新讀取助理資料'} variant="ghost" disabled={busy} onPress={() => void load()} />
        {error ? <Text accessibilityRole="alert" style={{ color: aiTokens.danger }}>{error}</Text> : null}
        {message ? <Text style={{ color: aiTokens.ai }}>{message}</Text> : null}
        {!snapshot && !busy ? <Text style={{ color: aiTokens.muted }}>取得伺服器資料後才能修改設定。</Text> : null}
      </View>
    </AICard>
    {snapshot && draft ? <>
      {section !== 'memory' ? <>
      <AICard title="來源與提醒時機">
        <View style={{ gap: 8 }}>
          {toggle('開啟持續留意', draft.enabled, value => change({ ...draft, enabled: value }))}
          {AGENT_AWARENESS_SOURCES.map(source => <View key={source}>
            {toggle(`留意${AGENT_AWARENESS_SOURCE_LABELS[source]}`, draft.sources[source], value => change({ ...draft, sources: { ...draft.sources, [source]: value } }))}
            <Text style={{ color: aiTokens.muted, fontSize: 12 }}>{(() => {
              const observed = snapshot.sources.find(item => item.source === source)!;
              const status = agentSourceFreshness(observed, clock);
              return status === 'current' ? (observed.coverage === 'partial' ? '只讀到部分來源資料' : '已取得目前有效的來源紀錄')
                : status === 'not_connected' ? '尚未連線' : status === 'disabled' ? '已暫停此來源'
                  : status === 'stale' ? '資料較舊，等待重新核對' : '暫時讀不到來源';
            })()}</Text>
          </View>)}
          <Text style={{ color: aiTokens.text }}>提醒頻率</Text>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
            {([['immediate', '核對後提醒'], ['hourly', '每小時整理'], ['daily', '每天早上整理']] as const).map(([value, label]) =>
              <AIButton key={value} label={label} variant={draft.frequency === value ? 'primary' : 'ghost'} disabled={busy}
                onPress={() => change({ ...draft, frequency: value })} />)}
          </View>
          {toggle('啟用助理免打擾', draft.quietHours.enabled, value => change({ ...draft, quietHours: { ...draft.quietHours, enabled: value } }))}
          <Text style={{ color: aiTokens.muted }}>時區：{draft.quietHours.timeZone}。每日整理以當地 08:00 為準，仍尊重免打擾與通知管道設定。</Text>
          <View style={{ flexDirection: 'row', gap: 8 }}>
            <TextInput accessibilityLabel="助理免打擾開始" value={draft.quietHours.start} editable={!busy} maxLength={5}
              placeholder="22:00" style={[inputStyle, { flex: 1 }]} onChangeText={start => change({ ...draft, quietHours: { ...draft.quietHours, start } })} />
            <TextInput accessibilityLabel="助理免打擾結束" value={draft.quietHours.end} editable={!busy} maxLength={5}
              placeholder="08:00" style={[inputStyle, { flex: 1 }]} onChangeText={end => change({ ...draft, quietHours: { ...draft.quietHours, end } })} />
          </View>
          {dirty ? <Text style={{ color: aiTokens.muted }}>有尚未儲存的提醒設定。</Text> : null}
          <AIButton label="儲存助理設定" disabled={busy || !dirty} onPress={savePreferences} />
        </View>
      </AICard>
      <AICard title="最新近況"><Text style={{ color: aiTokens.text, lineHeight: 23 }}>{formatAgentAwarenessBriefing(snapshot, clock)}</Text></AICard>
      </> : null}
      {section !== 'awareness' ? (
      <AICard title="你明確保存的記憶">
        <View style={{ gap: 10 }}>
          {snapshot.memories.length ? snapshot.memories.map(memory => <View key={memory.id} style={{ gap: 6 }}>
            <Text style={{ color: aiTokens.text }}>{({ preference: '偏好', goal: '目標', note: '筆記' })[memory.kind]}：{memory.text}</Text>
            <View style={{ flexDirection: 'row', gap: 8 }}>
              <AIButton label="編輯" variant="ghost" disabled={busy} onPress={() => { setEditing(memory); setKind(memory.kind); setMemoryText(memory.text); }} />
              <AIButton label="刪除" variant="ghost" disabled={busy} onPress={() => setConfirmDelete(memory.id)} />
            </View>
            {confirmDelete === memory.id ? <AIButton label="確認刪除這筆記憶" disabled={busy} onPress={() => void save({ type: 'memory.delete', id: memory.id })} /> : null}
          </View>) : <Text style={{ color: aiTokens.muted }}>尚未保存記憶。</Text>}
          <Text style={{ color: aiTokens.text }}>{editing ? '修改這筆記憶' : '新增記憶'}</Text>
          <View style={{ flexDirection: 'row', gap: 8 }}>
            {([['preference', '偏好'], ['goal', '目標'], ['note', '筆記']] as const).map(([value, label]) =>
              <AIButton key={value} label={label} variant={kind === value ? 'primary' : 'ghost'} disabled={busy} onPress={() => setKind(value)} />)}
          </View>
          <TextInput accessibilityLabel="助理記憶內容" multiline value={memoryText} editable={!busy} maxLength={2000}
            placeholder="例如：準備報告時預留一天檢查引用來源" placeholderTextColor={aiTokens.muted}
            style={[inputStyle, { minHeight: 90 }]} onChangeText={setMemoryText} />
          <AIButton label={editing ? '儲存這筆記憶' : '新增這筆記憶'} disabled={busy || !memoryText.trim()} onPress={() => void saveMemory()} />
          {editing ? <AIButton label="取消編輯" variant="ghost" disabled={busy} onPress={resetMemory} /> : null}
          {snapshot.memories.length ? <AIButton label="清除全部記憶" variant="ghost" disabled={busy} onPress={() => setConfirmDelete('all')} /> : null}
          {confirmDelete === 'all' ? <View style={{ gap: 8 }}>
            <Text style={{ color: aiTokens.muted }}>將刪除這個帳號在目前校園的全部記憶。</Text>
            <AIButton label="確認清除全部記憶" disabled={busy} onPress={() => void save({ type: 'memory.clear' }).then(ok => { if (ok) resetMemory(); })} />
            <AIButton label="保留記憶" variant="ghost" disabled={busy} onPress={() => setConfirmDelete(null)} />
          </View> : null}
        </View>
      </AICard>
      ) : null}
    </> : null}
  </View>;
}
