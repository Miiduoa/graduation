'use client';

import { useEffect, useState } from 'react';
import type { AgentAskReply } from '@campus/shared/src/agentAsk';
import { agentDayStart, agentWhen } from '@campus/shared/src/agentPerception';
import { upcomingAgentReminders, agentReminderRepeatLabel } from '@campus/shared/src/agentReminders';
import { describeAgentWatch } from '@campus/shared/src/agentWatch';
import { AssistantReplyLink } from '@/components/AssistantReplyLink';
import { useOptionalAgentPerception } from './AgentPerceptionContext';
import styles from './AgentNoticed.module.css';

const HOUR = 60 * 60_000;
const DAY = 24 * HOUR;
/** Items shown before "顯示全部". */
const SHORT_LIST = 3;
/** Looking at the list for this long counts as having seen it. */
const SEEN_AFTER_MS = 1200;

/**
 * "明天早上" as people mean it: 08:00 Taipei on the next day, except in the small hours,
 * when the morning that is coming is today's (at 00:40 nobody means 31 hours from now).
 */
function nextMorning(now: number): number {
  const today = agentDayStart(now);
  return now < today + 5 * HOUR ? today + 8 * HOUR : today + DAY + 8 * HOUR;
}

/**
 * What the assistant noticed on this device, said first when its panel opens:
 * a short brief, the things worth attention with one-tap answers, and the
 * standing instructions the user gave it. Everything is read from this browser.
 */
export function AgentNoticed({
  visible,
  onAsk,
}: {
  /** The panel holding this section is open. */
  visible: boolean;
  /** Hand a question the device cannot answer by itself to the conversation. */
  onAsk?: (question: string) => void;
}) {
  const perception = useOptionalAgentPerception();
  const [expanded, setExpanded] = useState(false);
  const [answer, setAnswer] = useState<{ question: string; reply: AgentAskReply } | null>(null);
  const [asking, setAsking] = useState('');
  /** Items that were new during this viewing keep their mark until the panel closes. */
  const [fresh, setFresh] = useState<string[]>([]);

  const newIds = perception?.active.filter((record) => record.state === 'new').map((record) => record.id) ?? [];
  const newKey = newIds.join('\n');
  const markSeen = perception?.markSeen;
  useEffect(() => {
    if (!visible || !newKey || !markSeen) return;
    const ids = newKey.split('\n');
    const timer = setTimeout(() => {
      setFresh((current) => [...new Set([...current, ...ids])]);
      markSeen(ids);
    }, SEEN_AFTER_MS);
    return () => clearTimeout(timer);
  }, [visible, newKey, markSeen]);
  useEffect(() => {
    if (!visible) return;
    return () => setFresh([]);
  }, [visible]);

  if (!perception?.ready || !perception.state || !perception.brief) return null;
  const { state, brief, active, now, enabled } = perception;
  const paused = state.pausedUntil !== null && state.pausedUntil > now;
  const reminders = upcomingAgentReminders(state.reminders, now);
  const seeing = perception.coverage.filter((line) => line.status === 'ready' || line.status === 'partial');
  const blind = perception.coverage.filter((line) => line.status !== 'ready' && line.status !== 'partial');
  const shown = expanded ? active : active.slice(0, SHORT_LIST);
  const status = !enabled
    ? '已關閉'
    : paused
      ? `暫停到 ${agentWhen(state.pausedUntil!, now)}`
      : perception.newCount
        ? `${perception.newCount} 件新的事`
        : active.length
          ? `${active.length} 件事`
          : '目前沒有新的事';

  const ask = async (question: string) => {
    if (asking) return;
    if (!perception.canAnswer(question)) {
      onAsk?.(question);
      return;
    }
    setAsking(question);
    try {
      const reply = await perception.ask(question);
      if (reply) setAnswer({ question, reply });
      else onAsk?.(question);
    } catch {
      // A failed device answer (storage refused the write, say) must not leave the tap
      // unanswered or surface as an unhandled rejection: the conversation can still take it.
      onAsk?.(question);
    } finally {
      setAsking('');
    }
  };

  return (
    <section className={styles.noticed} aria-labelledby="agent-noticed-title">
      <div className={styles.heading}>
        <h3 id="agent-noticed-title">nuni 注意到</h3>
        <span className={styles.status}>{status}</span>
      </div>
      {!enabled ? (
        <div className={styles.off}>
          <p>{brief.headline}</p>
          <button type="button" className={styles.primary} onClick={() => perception.updateSettings({ enabled: true })}>
            打開持續留意
          </button>
        </div>
      ) : (
        <>
          <p className={styles.headline}>
            {brief.greeting}。{brief.headline}
          </p>
          {brief.away && <p className={styles.away}>{brief.away}</p>}
          {brief.lines.length > 0 && (
            <ul className={styles.lines}>
              {brief.lines.map((line) => (
                <li key={line}>{line}</li>
              ))}
            </ul>
          )}
          {shown.length > 0 && (
            <ul className={styles.items} aria-label="需要留意的事">
              {shown.map((record) => (
                <li key={record.id} className={styles.item} data-level={record.level}>
                  <p className={styles.itemTitle}>
                    {(record.state === 'new' || fresh.includes(record.id)) && <span className={styles.mark}>新</span>}
                    <strong>{record.title}</strong>
                  </p>
                  {record.body && <p className={styles.itemBody}>{record.body}</p>}
                  {record.reason && <p className={styles.reason}>{record.reason}</p>}
                  <div className={styles.actions}>
                    {record.href && (
                      <AssistantReplyLink
                        href={record.href}
                        onClick={() => perception.open(record.id)}
                        aria-label={`開啟：${record.title}`}
                      >
                        開啟
                      </AssistantReplyLink>
                    )}
                    {record.ask && (
                      <button type="button" disabled={!!asking} onClick={() => void ask(record.ask!)}>
                        {record.ask}
                      </button>
                    )}
                    {/* Every item repeats these verbs; the label names the item so a screen reader can tell them apart. */}
                    <button
                      type="button"
                      onClick={() => perception.act({ type: 'dismiss', id: record.id })}
                      aria-label={`知道了：${record.title}`}
                    >
                      知道了
                    </button>
                    <button
                      type="button"
                      onClick={() => perception.act({ type: 'snooze', id: record.id, until: Date.now() + HOUR })}
                      aria-label={`一小時後再說：${record.title}`}
                    >
                      一小時後再說
                    </button>
                    <button
                      type="button"
                      onClick={() => perception.act({ type: 'mute', id: record.id })}
                      aria-label={`不再提醒這件事：${record.title}`}
                    >
                      不再提醒這件事
                    </button>
                  </div>
                </li>
              ))}
            </ul>
          )}
          {active.length > SHORT_LIST && (
            <button type="button" className={styles.toggle} aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
              {expanded ? '只看最重要的' : `顯示全部 ${active.length} 件`}
            </button>
          )}
          {brief.suggestions.length > 0 && (
            <div className={styles.chips} role="group" aria-label="可以直接問">
              {brief.suggestions.map((question) => (
                <button key={question} type="button" disabled={!!asking} onClick={() => void ask(question)}>
                  {question}
                </button>
              ))}
            </div>
          )}
          <div aria-live="polite">
            {answer && (
              <div className={styles.answer}>
                <p className={styles.question}>{answer.question}</p>
                <p className={styles.reply}>{answer.reply.text}</p>
                {answer.reply.links.length > 0 && (
                  <div className={styles.actions}>
                    {answer.reply.links.map((link) => (
                      <AssistantReplyLink key={`${link.href}\n${link.label}`} href={link.href}>
                        {link.label}
                      </AssistantReplyLink>
                    ))}
                  </div>
                )}
                {answer.reply.saved.length > 0 && (
                  <div className={styles.actions}>
                    <button
                      type="button"
                      onClick={() => {
                        perception.forget(answer.reply.saved.map((memory) => memory.id));
                        setAnswer(null);
                      }}
                      aria-label={`不要記這個：${answer.reply.saved.map((memory) => memory.text).join('、')}`}
                    >
                      不要記這個
                    </button>
                  </div>
                )}
                {answer.reply.basis && <p className={styles.reason}>{answer.reply.basis}</p>}
                {answer.reply.suggestions.length > 0 && (
                  <div className={styles.chips} role="group" aria-label="接著可以問">
                    {answer.reply.suggestions.map((question) => (
                      <button key={question} type="button" disabled={!!asking} onClick={() => void ask(question)}>
                        {question}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>
          <details className={styles.more}>
            <summary>
              交代給我的事與資料來源
              <span>
                {state.watches.length} 個留意・{reminders.length} 個提醒・記得 {state.memories.length} 件事
              </span>
            </summary>
            <div className={styles.moreBody}>
              {state.watches.length > 0 && (
                <>
                  <h4>正在留意</h4>
                  <ul className={styles.rows}>
                    {state.watches.map((watch) => (
                      <li key={watch.id}>
                        <span>
                          <strong>{watch.text}</strong>
                          <small>{describeAgentWatch(watch)}</small>
                        </span>
                        <button type="button" onClick={() => perception.unwatch([watch.id])} aria-label={`不再留意：${watch.text}`}>
                          不再留意
                        </button>
                      </li>
                    ))}
                  </ul>
                </>
              )}
              {reminders.length > 0 && (
                <>
                  <h4>提醒</h4>
                  <ul className={styles.rows}>
                    {reminders.map((reminder) => (
                      <li key={reminder.id}>
                        <span>
                          <strong>{reminder.text}</strong>
                          <small>
                            {agentWhen(reminder.at, now)}
                            {reminder.repeat ? `・${agentReminderRepeatLabel(reminder.repeat)}重複` : ''}
                          </small>
                        </span>
                        <button
                          type="button"
                          onClick={() => perception.cancelReminders([reminder.id])}
                          aria-label={`取消提醒：${reminder.text}`}
                        >
                          取消
                        </button>
                      </li>
                    ))}
                  </ul>
                </>
              )}
              {!state.watches.length && !reminders.length && (
                <p>
                  還沒有交代的事。可以直接說「幫我留意獎學金的公告」或「明天早上八點提醒我帶報告」。
                </p>
              )}
              <h4>我看得到的資料</h4>
              <p>
                {seeing.length
                  ? `這台裝置上的${seeing.map((line) => `${line.label}${line.status === 'partial' ? '（部分）' : ''}`).join('、')}。`
                  : '目前還沒有讀到任何資料。'}
                {blind.length > 0 &&
                  `還看不到：${blind
                    .map((line) => `${line.label}（${line.status === 'unavailable' ? '暫時讀不到' : line.status === 'off' ? '已關閉' : '尚未連結'}）`)
                    .join('、')}。`}
              </p>
              <p className={styles.reason}>只在這個瀏覽器開著時留意，內容只存在這台裝置。</p>
              <div className={styles.actions}>
                {paused ? (
                  <button type="button" onClick={() => perception.pause(null)}>
                    恢復主動提醒
                  </button>
                ) : (
                  <>
                    <button type="button" onClick={() => perception.pause(Date.now() + HOUR)}>
                      暫停一小時
                    </button>
                    <button type="button" onClick={() => perception.pause(nextMorning(Date.now()))}>
                      暫停到明天早上
                    </button>
                  </>
                )}
                <button type="button" onClick={() => perception.refresh()}>
                  重新看一次
                </button>
                <AssistantReplyLink href="/settings?section=assistant">留意與通知設定</AssistantReplyLink>
              </div>
            </div>
          </details>
        </>
      )}
    </section>
  );
}
