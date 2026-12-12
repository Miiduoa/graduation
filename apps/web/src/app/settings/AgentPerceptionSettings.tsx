'use client';

import { useState } from 'react';
import { AGENT_INSIGHT_GROUPS } from '@campus/shared/src/agentInsights';
import { agentWhen } from '@campus/shared/src/agentPerception';
import {
  agentReminderCancelLabel,
  agentReminderRepeatLabel,
  agentReminderTextAt,
  upcomingAgentReminders,
} from '@campus/shared/src/agentReminders';
import { describeAgentWatch } from '@campus/shared/src/agentWatch';
import { useOptionalAgentPerception } from '@/components/agentPerception/AgentPerceptionContext';
import { useSettingsAnchor } from './useSettingsAnchor';
import styles from './AgentPerceptionSettings.module.css';

const LEAD_MINUTES = [5, 10, 15, 20, 30, 45, 60];
const MEMORY_LABELS = { preference: '偏好', goal: '目標', note: '筆記' } as const;
const CLOCK = /^(?:[01]\d|2[0-3]):[0-5]\d$/;

/**
 * The switches for what the assistant notices on THIS device, and everything
 * it holds here: what it was told to remember, to watch and to remind. Nothing
 * on this panel is sent anywhere; it reads and writes this browser only.
 */
export function AgentPerceptionSettings() {
  const perception = useOptionalAgentPerception();
  const [confirmErase, setConfirmErase] = useState(false);
  const [notice, setNotice] = useState('');
  const available = !!perception?.ready && !!perception.state;
  const panelAnchor = useSettingsAnchor<HTMLElement>('agent-perception-settings', available);
  const memoryAnchor = useSettingsAnchor<HTMLDetailsElement>('agent-perception-memory', available);
  if (!perception?.ready || !perception.state) return null;
  const { state, now } = perception;
  const settings = state.settings;
  const reminders = upcomingAgentReminders(state.reminders, now);
  const permission = perception.notificationPermission;
  const off = !settings.enabled;

  const row = (
    id: string,
    label: string,
    hint: string,
    checked: boolean,
    onChange: (value: boolean) => void,
    disabled = false,
  ) => (
    <div className={styles.row}>
      <label htmlFor={id}>
        <strong>{label}</strong>
        <span>{hint}</span>
      </label>
      <input
        id={id}
        type="checkbox"
        className={styles.toggle}
        checked={checked}
        disabled={disabled}
        onChange={(event) => onChange(event.target.checked)}
      />
    </div>
  );

  return (
    <section id="agent-perception-settings" ref={panelAnchor} tabIndex={-1} className={styles.panel} aria-labelledby="agent-perception-settings-title">
      <div className={styles.heading}>
        <h3 id="agent-perception-settings-title">這台裝置上的持續留意</h3>
        <span className={styles.status}>{off ? '已關閉' : `正在留意 ${perception.coverage.filter((line) => line.status === 'ready' || line.status === 'partial').length} 種資料`}</span>
      </div>
      <details className={styles.where} open>
        <summary>這份資料存在哪裡</summary>
        <p className={styles.copy}>
          開著時，nuni 會在這個瀏覽器開著的期間留意你的課表、行事曆、待繳、通知和你交代的事，有值得注意的變化就先告訴你。
          內容只保存在這個瀏覽器本機；關閉分頁後就不再提醒。
        </p>
      </details>
      {row(
        'agent-perception-enabled',
        '持續留意',
        '關閉後不再整理或提醒，也會清掉已整理出的內容；你交代的提醒、留意和記住的事會保留。',
        settings.enabled,
        (enabled) => perception.updateSettings({ enabled }),
      )}
      <details className={styles.section} open>
        <summary>提醒方式</summary>
        <div className={styles.content}>
          {row(
            'agent-perception-nudge',
            '在畫面上先告訴我',
            '有剛發生、值得注意的事時，在畫面角落顯示一則簡短提醒。',
            settings.nudge,
            (nudge) => perception.updateSettings({ nudge }),
            off,
          )}
          {row(
            'agent-perception-system',
            '分頁在背景時用系統通知',
            permission === 'unsupported'
              ? '這個瀏覽器不支援系統通知。'
              : permission === 'denied'
                ? '瀏覽器目前封鎖了這個網站的通知；請到瀏覽器的網站設定開啟後再試。'
                : '只有分頁還開著但不在前景時才會發；勿擾時段內不發，你自己設定的提醒除外。',
            settings.systemNotify && permission === 'granted',
            (systemNotify) => {
              if (!systemNotify) {
                perception.updateSettings({ systemNotify: false });
                return;
              }
              void perception.requestSystemNotifications().then((result) => {
                setNotice(
                  result === 'granted'
                    ? ''
                    : result === 'denied'
                      ? '瀏覽器沒有允許通知，所以系統通知維持關閉。'
                      : '尚未允許通知，系統通知維持關閉。',
                );
              });
            },
            off || permission === 'unsupported' || permission === 'denied',
          )}
          {notice && (
            <p className={styles.notice} role="status">
              {notice}
            </p>
          )}
          <div className={styles.fields}>
            <label className={styles.field}>
              上課或活動前幾分鐘提醒
              <select
                value={settings.leadMinutes}
                disabled={off}
                onChange={(event) => perception.updateSettings({ leadMinutes: Number(event.target.value) })}
              >
                {[...new Set([...LEAD_MINUTES, settings.leadMinutes])]
                  .sort((a, b) => a - b)
                  .map((minutes) => (
                    <option key={minutes} value={minutes}>
                      {minutes} 分鐘
                    </option>
                  ))}
              </select>
            </label>
          </div>
          {row(
            'agent-perception-quiet',
            '勿擾時段',
            '這段時間不發系統通知；畫面上的提醒與你設定的提醒不受影響。',
            settings.quiet.enabled,
            (enabled) => perception.updateSettings({ quiet: { ...settings.quiet, enabled } }),
            off,
          )}
          <div className={styles.fields}>
            <label className={styles.field}>
              開始
              <input
                type="time"
                value={settings.quiet.start}
                disabled={off || !settings.quiet.enabled}
                onChange={(event) => {
                  if (CLOCK.test(event.target.value)) perception.updateSettings({ quiet: { ...settings.quiet, start: event.target.value } });
                }}
              />
            </label>
            <label className={styles.field}>
              結束
              <input
                type="time"
                value={settings.quiet.end}
                disabled={off || !settings.quiet.enabled}
                onChange={(event) => {
                  if (CLOCK.test(event.target.value)) perception.updateSettings({ quiet: { ...settings.quiet, end: event.target.value } });
                }}
              />
            </label>
          </div>
        </div>
      </details>
      <details className={styles.section}>
        <summary>要主動提醒哪些事</summary>
        <div className={styles.content}>
          <p className={styles.meta}>關掉的類型不會主動跳出來，但打開助理時仍會列出。你自己設定的提醒一律照常。</p>
          {AGENT_INSIGHT_GROUPS.map((group) => {
            const muted = group.kinds.every((kind) => settings.mutedKinds.includes(kind));
            return (
              <div key={group.id}>
                {row(
                  `agent-perception-group-${group.id}`,
                  group.label,
                  group.hint,
                  !muted,
                  (on) =>
                    perception.updateSettings({
                      mutedKinds: on
                        ? settings.mutedKinds.filter((kind) => !group.kinds.includes(kind))
                        : [...new Set([...settings.mutedKinds, ...group.kinds])],
                    }),
                  off,
                )}
              </div>
            );
          })}
        </div>
      </details>
      <details className={styles.section}>
        <summary>學習與使用紀錄</summary>
        <div className={styles.content}>
          {row(
            'agent-perception-learn',
            '從對話記住我說的事',
            '你提到自己的稱呼、習慣或目標時記下來，每次都會顯示記了什麼；健康、信仰、財務等私人內容要你親口交代才會記。',
            settings.learn,
            (learn) => perception.updateSettings({ learn }),
          )}
          {row(
            'agent-perception-activity',
            '記錄我常用的功能',
            '只記錄開過哪些頁面區塊與時間，用來學習你的習慣；關閉時會一併清除。',
            settings.activity,
            (activity) => perception.updateSettings({ activity }),
            off,
          )}
        </div>
      </details>
      <details id="agent-perception-memory" ref={memoryAnchor} tabIndex={-1} className={styles.section}>
        <summary>
          記得的事
          <span>{state.memories.length} 件</span>
        </summary>
        <div className={styles.content}>
          {state.memories.length === 0 ? (
            <p className={styles.meta}>還沒有。可以對助理說「記住：我對花生過敏」，或在對話中自然提到。</p>
          ) : (
            <>
              <ul className={styles.items}>
                {state.memories.map((memory) => (
                  <li key={memory.id} className={styles.item}>
                    <span>
                      <strong>{memory.text}</strong>
                      <span className={styles.meta}>
                        {MEMORY_LABELS[memory.kind]}・{memory.source === 'told' ? '你要我記住的' : '從對話記下的'}・
                        {agentWhen(memory.updatedAt, now)}
                      </span>
                    </span>
                    <button type="button" className={styles.linkButton} onClick={() => perception.forget([memory.id])} aria-label={`忘記：${memory.text}`}>
                      忘記
                    </button>
                  </li>
                ))}
              </ul>
              <button type="button" className={`${styles.linkButton} ${styles.danger}`} onClick={() => perception.forget('all')}>
                全部忘記
              </button>
            </>
          )}
        </div>
      </details>
      <details className={styles.section}>
        <summary>
          交代的留意與提醒
          <span>
            {state.watches.length} 個留意・{reminders.length} 個提醒
          </span>
        </summary>
        <div className={styles.content}>
          {state.watches.length === 0 && reminders.length === 0 && (
            <p className={styles.meta}>還沒有。可以對助理說「幫我留意獎學金的公告」或「明天早上八點提醒我帶報告」。</p>
          )}
          {state.watches.length > 0 && (
            <ul className={styles.items} aria-label="正在留意">
              {state.watches.map((watch) => (
                <li key={watch.id} className={styles.item}>
                  <span>
                    <strong>{watch.text}</strong>
                    <span className={styles.meta}>
                      {describeAgentWatch(watch)}
                      {watch.lastHitAt ? `・上次有消息 ${agentWhen(watch.lastHitAt, now)}` : ''}
                    </span>
                  </span>
                  <button type="button" className={styles.linkButton} onClick={() => perception.unwatch([watch.id])} aria-label={`不再留意：${watch.text}`}>
                    不再留意
                  </button>
                </li>
              ))}
            </ul>
          )}
          {reminders.length > 0 && (
            <ul className={styles.items} aria-label="提醒">
              {reminders.map((reminder) => (
                <li key={reminder.id} className={styles.item}>
                  <span>
                    <strong>{agentReminderTextAt(reminder, now)}</strong>
                    <span className={styles.meta}>
                      {agentWhen(reminder.at, now)}
                      {reminder.repeat ? `・${agentReminderRepeatLabel(reminder.repeat)}重複` : ''}
                    </span>
                  </span>
                  <button
                    type="button"
                    className={styles.linkButton}
                    onClick={() => perception.cancelReminders([reminder.id])}
                    aria-label={agentReminderCancelLabel(reminder, now)}
                  >
                    取消
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      </details>
      <details className={styles.section}>
        <summary>看得到的資料</summary>
        <div className={styles.content}>
          {perception.coverage.length === 0 ? (
            <p className={styles.meta}>{off ? '持續留意關閉時不讀取任何資料。' : '還沒有讀到資料。'}</p>
          ) : (
            <ul className={styles.items}>
              {perception.coverage.map((line) => (
                <li key={line.domain} className={styles.item}>
                  <span>
                    <strong>{line.label}</strong>
                    <span className={styles.meta}>
                      {line.status === 'ready'
                        ? `${line.count} 項`
                        : line.status === 'partial'
                          ? `${line.count} 項（部分讀到）`
                          : line.status === 'unavailable'
                            ? '暫時讀不到'
                            : line.status === 'off'
                              ? '已關閉'
                              : '尚未連結'}
                      {line.checkedAt && (line.status === 'ready' || line.status === 'partial') ? `・${agentWhen(line.checkedAt, now)} 讀取` : ''}
                    </span>
                  </span>
                </li>
              ))}
            </ul>
          )}
          <p className={styles.meta}>
            課表、行事曆與宿舍筆記讀的是這台裝置上的資料；作業、成績回饋與通知用你目前的登入讀取，和「今日」頁看到的相同。
          </p>
          <button type="button" className={styles.linkButton} onClick={() => perception.refresh()}>
            重新讀取一次
          </button>
        </div>
      </details>
      <div className={styles.eraseRow}>
        {confirmErase ? (
          <>
            <p>會清除這台裝置上助理整理的內容、記得的事、留意與提醒；上面的開關設定會保留。無法復原。</p>
            <div className={styles.actions}>
              <button
                type="button"
                className={`${styles.linkButton} ${styles.danger}`}
                onClick={() => {
                  perception.erase();
                  setConfirmErase(false);
                }}
              >
                確定清除
              </button>
              <button type="button" className={styles.linkButton} onClick={() => setConfirmErase(false)}>
                先不要
              </button>
            </div>
          </>
        ) : (
          <button type="button" className={`${styles.linkButton} ${styles.danger}`} onClick={() => setConfirmErase(true)}>
            清除這台裝置上的留意紀錄
          </button>
        )}
      </div>
    </section>
  );
}
