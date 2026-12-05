import type { AgentAttentionItem, AgentAwarenessSnapshot } from '@campus/shared/src/agentAwareness';
import { agentSourceFreshness, currentAgentObservations } from '@campus/shared/src/agentAttentionPolicy';

/** The server selects recipients and roles; presentation additionally rejects stale evidence. */
export function currentAgentAttention(snapshot: AgentAwarenessSnapshot): AgentAttentionItem[] {
  if (!snapshot.preferences.enabled) return [];
  const now = Date.parse(snapshot.serverTime);
  const sources = new Map(snapshot.sources.map(source => [source.source, source]));
  const observations = new Map(currentAgentObservations({ now, preferences: snapshot.preferences,
    sources: snapshot.sources, observations: snapshot.observations }).map(observation => [observation.id, observation]));
  const readable = (source: AgentAttentionItem['source']) => {
    const state = sources.get(source);
    return snapshot.preferences.sources[source] && state && agentSourceFreshness(state, now) === 'current';
  };
  return snapshot.notifications.filter(item => item.state === 'delivered' &&
    Date.parse(item.deliverAt) <= now && Date.parse(item.validUntil) > now && readable(item.source) &&
    item.observationIds.length > 0 && item.observationIds.every(id => {
      const observation = observations.get(id);
      return observation && observation.schoolId === snapshot.schoolId && readable(observation.source) &&
        Date.parse(observation.validUntil) > now && item.sourceVersions[id] === observation.version &&
        !['completed', 'closed', 'cancelled'].includes(observation.state);
    }));
}

/** Keep the verified campus in the canonical source path without changing the original task anchor. */
export function agentAwarenessSourceHref(href: string, schoolId: string): string {
  const url = new URL(href, 'https://nuni.tw');
  url.searchParams.set('schoolId', schoolId);
  for (const key of ['campus', 'school']) if (url.searchParams.has(key)) url.searchParams.set(key, schoolId);
  return url.pathname + url.search + url.hash;
}

export function agentAwarenessAnswer(snapshot: AgentAwarenessSnapshot): string {
  const memories = snapshot.memories.filter(memory => memory.expiresAt === null || Date.parse(memory.expiresAt) > Date.parse(snapshot.serverTime));
  const notices = currentAgentAttention(snapshot);
  const lines = [snapshot.preferences.enabled
    ? snapshot.runtime.status === 'ready' ? '已開啟伺服器持續留意。' : '已開啟持續留意，目前背景來源仍待確認。'
    : '目前未開啟伺服器持續留意。'];
  lines.push(memories.length ? `帳號記住了 ${memories.length} 件事：\n${memories.slice(0, 5).map(memory => '• ' + memory.text).join('\n')}` : '帳號目前沒有已儲存的記憶。');
  if (memories.length > 5) lines.push('其餘記憶可在「設定 → 助理權限 → 記住的事」查看。');
  lines.push(notices.length ? `目前有 ${notices.length} 則已送達的站內提醒：\n${notices.slice(0, 3).map(item => '• ' + item.title + '：' + item.body).join('\n')}` : '目前沒有可核對的已送達提醒。');
  const incomplete = snapshot.sources.filter(source => snapshot.preferences.sources[source.source] &&
    (source.status !== 'ready' || source.coverage !== 'complete'));
  if (incomplete.length) lines.push('部分來源尚未連線或資料不完整，不能據此判定所有事情都已完成。');
  return lines.join('\n\n');
}
