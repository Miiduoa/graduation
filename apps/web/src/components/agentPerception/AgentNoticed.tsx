'use client';

import { useEffect, useId, useRef, useState, type FormEvent, type MouseEvent } from 'react';
import { agentAskDefersToConversation, parseAgentAsk, type AgentAskReply } from '@campus/shared/src/agentAsk';
import { agentDayStart, agentWhen } from '@campus/shared/src/agentPerception';
import {
  agentReminderCancelLabel,
  agentReminderRepeatLabel,
  agentReminderTextAt,
  upcomingAgentReminders,
} from '@campus/shared/src/agentReminders';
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
/** Longer than any sentence the device understands; the rest is the conversation's business. */
const SAY_MAX = 200;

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
  withField = false,
}: {
  /** The panel holding this section is open. */
  visible: boolean;
  /**
   * Hand a question the device cannot answer by itself to the conversation.
   * Returning false says it was not taken (no campus chosen, a check in progress).
   */
  onAsk?: (question: string) => boolean | void;
  /**
   * Give the section a text field of its own. For someone whose panel has no conversation to type
   * into (a guest), it is the only way to tell the assistant to watch, remind or remember something.
   */
  withField?: boolean;
}) {
  const perception = useOptionalAgentPerception();
  const titleId = useId();
  const fieldId = useId();
  const [expanded, setExpanded] = useState(false);
  const [answer, setAnswer] = useState<{ question: string; reply: AgentAskReply } | null>(null);
  const [asking, setAsking] = useState('');
  /** Items that were new during this viewing keep their mark until the panel closes. */
  const [fresh, setFresh] = useState<string[]>([]);
  /** One line in the live region: what 「不要記這個」 dropped, or why a typed sentence went nowhere. */
  const [note, setNote] = useState('');
  const [typed, setTyped] = useState('');

  // The provider reports "not ready" for at least one render whenever the account or campus changes
  // (and stays so after signing out). What this section holds from the previous identity, an answer
  // that may quote what it remembered about them above all, must not be shown to the next one.
  const ready = !!perception?.ready;
  const [wasReady, setWasReady] = useState(ready);
  if (ready !== wasReady) {
    setWasReady(ready);
    if (!ready) {
      setAnswer(null);
      setAsking('');
      setFresh([]);
      setNote('');
      setTyped('');
      setExpanded(false);
    }
  }
  /** Bumped when the identity goes away, so an answer that arrives later is dropped, not shown to the next one. */
  const generation = useRef(0);
  useEffect(() => {
    if (!ready) generation.current += 1;
  }, [ready]);
  /** A second tap before React re-rendered the disabled buttons must not send a second question. */
  const pending = useRef(false);

  const sectionRef = useRef<HTMLElement>(null);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const listRef = useRef<HTMLUListElement>(null);
  /**
   * Where focus goes when the control the user just pressed disappears with what it acted on
   * (an item dismissed, the pause buttons swapped for 恢復). Only lost focus is repaired: if the
   * control is still there, or focus is already somewhere else, nothing moves.
   */
  const landing = useRef<{ from: HTMLElement; to: () => HTMLElement | null } | null>(null);
  const keepFocus = (event: MouseEvent<HTMLElement>, to: () => HTMLElement | null = () => null) => {
    landing.current = { from: event.currentTarget, to };
  };
  useEffect(() => {
    const next = landing.current;
    if (!next) return;
    landing.current = null;
    if (next.from.isConnected) return;
    const focused = document.activeElement;
    if (focused && focused !== document.body) return;
    (next.to() ?? headingRef.current)?.focus();
  });

  const shownRecords = perception ? (expanded ? perception.active : perception.active.slice(0, SHORT_LIST)) : [];
  // Only what is on screen counts as seen: items folded behind 「顯示全部」 keep their badge and mark.
  const newIds = shownRecords.filter((record) => record.state === 'new').map((record) => record.id);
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
  const shown = shownRecords;
  const status = !enabled
    ? '已關閉'
    : paused
      ? `暫停到 ${agentWhen(state.pausedUntil!, now)}`
      : perception.newCount
        ? `${perception.newCount} 件新的事`
        : active.length
          ? `${active.length} 件事`
          : '目前沒有新的事';

  /** Hand a sentence on to the conversation. False, with a line saying so: nothing took it. */
  const handOn = (question: string): boolean => {
    const taken = onAsk ? onAsk(question) !== false : false;
    setNote(taken ? '' : '這句話我在這台裝置上還處理不了。可以問課表、待繳、提醒，或交代我留意、提醒、記住一件事。');
    return taken;
  };

  /**
   * Finding time for something is answered here from the timetable alone, while a conversation the
   * user has allowed to act for them can also put it on the calendar. Where the panel has one, it is
   * asked first; the device answers when there is none (a guest) or it does not take the sentence.
   */
  const conversationFirst = (question: string): boolean => {
    if (withField || !onAsk) return false;
    // Which kind of sentence this is does not depend on the time; the clock of the last look will do.
    const intent = parseAgentAsk(question, now, perception.state);
    return intent !== null && agentAskDefersToConversation(intent);
  };

  /** Resolves true when the sentence was taken: answered here, or handed on. */
  const ask = async (question: string): Promise<boolean> => {
    if (asking || pending.current) return false;
    // Whatever is said or tapped next closes a question the device left open, unless it answers it.
    perception.heard(question);
    if (!perception.canAnswer(question)) return handOn(question);
    if (conversationFirst(question) && onAsk?.(question) !== false) {
      setNote('');
      return true;
    }
    pending.current = true;
    setAsking(question);
    setNote('');
    const asked = generation.current;
    try {
      const reply = await perception.ask(question);
      // Someone else's by now: there is nothing left here to keep or to say.
      if (asked !== generation.current) return true;
      if (!reply) return handOn(question);
      setAnswer({ question, reply });
      return true;
    } catch {
      // A failed device answer (storage refused the write, say) must not leave the tap
      // unanswered or surface as an unhandled rejection: the conversation can still take it.
      return asked === generation.current ? handOn(question) : true;
    } finally {
      pending.current = false;
      if (asked === generation.current) setAsking('');
    }
  };

  const say = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const sentence = typed.trim();
    if (!sentence || asking || pending.current) return;
    // The sentence leaves the field only once something has taken it, so it is never lost.
    const sent = (taken: boolean) => {
      if (taken) setTyped((current) => (current.trim() === sentence ? '' : current));
    };
    if (perception.canAnswer(sentence)) void ask(sentence).then(sent);
    else {
      perception.heard(sentence);
      sent(handOn(sentence));
    }
  };

  /** After an item goes away, land on the item that took its place, else the one before, else the heading. */
  const nextItem = (index: number) => () => {
    const items = listRef.current ? [...listRef.current.children] : [];
    const item = items[Math.min(index, items.length - 1)];
    return item?.querySelector<HTMLElement>('a, button') ?? null;
  };
  /** A removed watch or reminder row: back to the summary of the same disclosure, not the top of the section. */
  const moreSummary = () => sectionRef.current?.querySelector<HTMLElement>('summary') ?? null;
  const pauseControl = () => sectionRef.current?.querySelector<HTMLElement>('[data-pause-control]') ?? null;

  return (
    <section ref={sectionRef} className={styles.noticed} aria-labelledby={titleId}>
      <div className={styles.heading}>
        {/* tabIndex -1: only a landing place for focus when the pressed control went away, never a tab stop. */}
        <h3 id={titleId} ref={headingRef} tabIndex={-1}>
          nuni 注意到
        </h3>
        <span className={styles.status}>{status}</span>
      </div>
      {!enabled ? (
        <div className={styles.off}>
          <p>{brief.headline}</p>
          <button
            type="button"
            className={styles.primary}
            onClick={(event) => {
              keepFocus(event);
              perception.updateSettings({ enabled: true });
            }}
          >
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
            <ul ref={listRef} className={styles.items} aria-label="需要留意的事">
              {shown.map((record, index) => (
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
                      onClick={(event) => {
                        keepFocus(event, nextItem(index));
                        perception.act({ type: 'dismiss', id: record.id });
                      }}
                      aria-label={`知道了：${record.title}`}
                    >
                      知道了
                    </button>
                    <button
                      type="button"
                      onClick={(event) => {
                        keepFocus(event, nextItem(index));
                        perception.act({ type: 'snooze', id: record.id, until: Date.now() + HOUR });
                      }}
                      aria-label={`一小時後再說：${record.title}`}
                    >
                      一小時後再說
                    </button>
                    <button
                      type="button"
                      onClick={(event) => {
                        keepFocus(event, nextItem(index));
                        perception.act({ type: 'mute', id: record.id });
                      }}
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
          {withField && (
            <form className={styles.say} onSubmit={say}>
              <label htmlFor={fieldId}>交代或詢問 nuni</label>
              <div className={styles.sayRow}>
                <input
                  id={fieldId}
                  type="text"
                  value={typed}
                  maxLength={SAY_MAX}
                  autoComplete="off"
                  enterKeyHint="send"
                  placeholder="例如：明天早上八點提醒我帶報告"
                  onChange={(event) => setTyped(event.target.value)}
                />
                <button type="submit" disabled={!typed.trim() || !!asking}>
                  送出
                </button>
              </div>
            </form>
          )}
          <div aria-live="polite">
            {note && <p className={styles.reason}>{note}</p>}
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
                      onClick={(event) => {
                        keepFocus(event);
                        perception.forget(answer.reply.saved.map((memory) => memory.id));
                        setNote(`好，不記了：${answer.reply.saved.map((memory) => memory.text).join('、')}。`);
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
                          <span className={styles.meta}>{describeAgentWatch(watch)}</span>
                        </span>
                        <button
                          type="button"
                          onClick={(event) => {
                            keepFocus(event, moreSummary);
                            perception.unwatch([watch.id]);
                          }}
                          aria-label={`不再留意：${watch.text}`}
                        >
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
                          <strong>{agentReminderTextAt(reminder, now)}</strong>
                          <span className={styles.meta}>
                            {agentWhen(reminder.at, now)}
                            {reminder.repeat ? `・${agentReminderRepeatLabel(reminder.repeat)}重複` : ''}
                          </span>
                        </span>
                        <button
                          type="button"
                          onClick={(event) => {
                            keepFocus(event, moreSummary);
                            perception.cancelReminders([reminder.id]);
                          }}
                          aria-label={agentReminderCancelLabel(reminder, now)}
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
              <p className={styles.reason}>只在這個瀏覽器開著時留意，內容只保存在這個瀏覽器本機。</p>
              {/* Honest about what a pause holds back: reminders the user set still go off (see pickAgentNudge). */}
              <p className={styles.reason}>暫停只停下 nuni 主動提起的事；你自己設的提醒仍會照時間出現。</p>
              <div className={styles.actions}>
                {paused ? (
                  <button
                    type="button"
                    data-pause-control
                    onClick={(event) => {
                      keepFocus(event, pauseControl);
                      perception.pause(null);
                    }}
                  >
                    恢復主動提醒
                  </button>
                ) : (
                  <>
                    <button
                      type="button"
                      data-pause-control
                      onClick={(event) => {
                        keepFocus(event, pauseControl);
                        perception.pause(Date.now() + HOUR);
                      }}
                    >
                      暫停一小時
                    </button>
                    <button
                      type="button"
                      onClick={(event) => {
                        keepFocus(event, pauseControl);
                        perception.pause(nextMorning(Date.now()));
                      }}
                    >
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
