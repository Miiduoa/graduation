'use client';

import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import {
  formatLectureWatchWindow,
  LECTURE_WATCH_PERIODS,
  lectureWatchSchoolId,
  type LectureWatchWindow,
} from '@campus/shared/src/lectureWatch';
import {
  lectureRuleId,
  matchesLectureWatchEdit,
  type LectureWatchEdit,
} from '@campus/shared/src/assistantWatchRules';
import { announcementTopicsDocId } from '@campus/shared/src/announcementWatch';
import { useLectureWatchScope } from '@/components/LectureWatchBridge';
import {
  changeLectureWatch,
  lectureSourceId,
  readLectureWatch,
  LECTURE_WATCH_CHANGE,
  type LectureScope,
  type LectureRuleEntry,
} from '@/lib/lectureWatch';
import { ANNOUNCEMENT_TOPIC_CHANGE } from './AnnouncementTopicEditor';
import styles from './settings.module.css';

type Period = keyof typeof LECTURE_WATCH_PERIODS;
const weekdays = ['一', '二', '三', '四', '五', '六', '日'];
type State = Awaited<ReturnType<typeof readLectureWatch>>;
type Edit = LectureWatchEdit;
type Props = { schoolId: string; suggestion?: LectureWatchWindow; edit?: Edit };
type Draft = { id: string; original: LectureRuleEntry['watch'] | null; window: LectureWatchWindow };
const defaultWindow: LectureWatchWindow = { weekday: 3, startMinute: 720, endMinute: 1080 };
function newDraft(school: string, window: LectureWatchWindow): Draft {
  return { id: lectureRuleId(school, crypto.randomUUID()), original: null, window };
}
function existingDraft(rule: LectureRuleEntry, weekday?: number): Draft {
  const { watch } = rule;
  return {
    id: rule.id,
    original: watch,
    window: {
      weekday: weekday ?? watch.weekday,
      startMinute: watch.startMinute,
      endMinute: watch.endMinute,
    },
  };
}
function candidates(state: State, edit?: Edit) {
  return state.rules.filter(({ watch }) => !edit || matchesLectureWatchEdit(watch, edit));
}

export function LectureWatchEditor({ schoolId, suggestion, edit }: Props) {
  const scope = useLectureWatchScope();
  if (!scope || lectureWatchSchoolId(scope.schoolId) !== lectureWatchSchoolId(schoolId))
    return <p>請使用 TronClass 並選擇校園，才能設定講座提醒。</p>;
  return (
    <ScopedEditor
      key={JSON.stringify([scope.uid, scope.schoolId, suggestion, edit])}
      scope={scope}
      suggestion={suggestion}
      edit={edit}
    />
  );
}

function ScopedEditor({
  scope,
  suggestion,
  edit,
}: Omit<Props, 'schoolId'> & { scope: LectureScope }) {
  const id = useId();
  const [state, setState] = useState<State | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [error, setError] = useState('');
  const [status, setStatus] = useState('');
  const [busy, setBusy] = useState(false);
  const [source, setSource] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const alive = useRef(false);
  const working = useRef(false);
  const request = useRef(0);
  const active = useCallback(() => alive.current, []);
  useLayoutEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);
  useEffect(() => {
    let cancelled = false;
    const current = () => !cancelled && active();
    async function load(initial: boolean) {
      const ticket = ++request.current;
      try {
        const data = await readLectureWatch(scope, current);
        if (!current() || ticket !== request.current) return;
        if (initial) {
          setDraft((previous) => {
            if (previous) {
              const saved = data.rules.find((rule) => rule.id === previous.id);
              // Reconcile an unknown save result against this exact identity.
              if (saved) return existingDraft(saved, edit?.weekday);
              if (!previous.original) return previous;
              return null;
            }
            const matches = candidates(data, edit);
            if (edit)
              return matches.length === 1 && !data.invalid
                ? existingDraft(matches[0], edit.weekday)
                : null;
            if (suggestion || !matches.length)
              return newDraft(scope.schoolId, suggestion ?? defaultWindow);
            return matches.length === 1 ? existingDraft(matches[0]) : null;
          });
        } else {
          setDraft((previous) => {
            if (!previous?.original) return previous;
            const fresh = data.rules.find((rule) => rule.id === previous.id);
            if (!fresh) return null;
            // A draft the user is changing keeps its original revision for the transaction check.
            if (
              previous.window.weekday !== previous.original.weekday ||
              previous.window.startMinute !== previous.original.startMinute
            )
              return previous;
            return existingDraft(fresh);
          });
        }
        setSource(lectureSourceId(scope));
        setState(data);
        setError('');
      } catch {
        if (current() && ticket === request.current) setError('無法讀取講座提醒，請重新讀取。');
      }
    }
    const refreshTopics = (event: Event) => {
      const change = (event as CustomEvent<{ uid: string; documentId: string }>).detail;
      if (
        change?.uid === scope.uid &&
        change.documentId === announcementTopicsDocId(scope.schoolId)
      )
        void load(false);
    };
    const refreshRules = () => {
      if (!working.current) void load(false);
    };
    void load(true);
    window.addEventListener(ANNOUNCEMENT_TOPIC_CHANGE, refreshTopics);
    window.addEventListener(LECTURE_WATCH_CHANGE, refreshRules);
    return () => {
      cancelled = true;
      window.removeEventListener(ANNOUNCEMENT_TOPIC_CHANGE, refreshTopics);
      window.removeEventListener(LECTURE_WATCH_CHANGE, refreshRules);
    };
  }, [scope, suggestion, edit, attempt, active]);

  function select(rule: LectureRuleEntry) {
    setDraft(existingDraft(rule, edit?.weekday));
    setError('');
    setStatus('');
  }
  async function save(enable: boolean) {
    if (!draft || !state || working.current) return;
    working.current = true;
    setBusy(true);
    setStatus('');
    setError('');
    ++request.current;
    try {
      const data = await changeLectureWatch(
        scope,
        draft.id,
        draft.original,
        enable ? draft.window : null,
        active,
      );
      if (!active()) return;
      const saved = data.rules.find((item) => item.id === draft.id);
      setSource(lectureSourceId(scope));
      setState(data);
      setDraft(saved ? existingDraft(saved) : null);
      setStatus(saved ? '伺服器已儲存講座提醒。' : '已停止講座提醒。');
    } catch (e) {
      if (active())
        setError(
          e instanceof Error && /關鍵字|其他分頁|帳號或校園|課表|行程/.test(e.message)
            ? e.message
            : '未能確認儲存結果，請重新讀取。',
        );
    } finally {
      working.current = false;
      if (active()) setBusy(false);
    }
  }
  const matches = state ? candidates(state, edit) : [];
  function label(rule: LectureRuleEntry) {
    const text = formatLectureWatchWindow(rule.watch);
    const duplicate = state?.rules.some(
      (other) =>
        other.id !== rule.id &&
        other.watch.weekday === rule.watch.weekday &&
        other.watch.startMinute === rule.watch.startMinute,
    );
    return duplicate
      ? text +
          ' · ' +
          (rule.watch.sourceId === source ? '此瀏覽器' : '其他裝置') +
          ' · ' +
          rule.id.slice(-8)
      : text;
  }
  const original = draft?.original;
  const isTakeover = Boolean(original && original.sourceId !== source);
  const period =
    (Object.keys(LECTURE_WATCH_PERIODS) as Period[]).find(
      (part) => LECTURE_WATCH_PERIODS[part][0] === draft?.window.startMinute,
    ) ?? '下午';
  return (
    <section aria-labelledby={id}>
      <h3 id={id} className={styles.groupHeading}>
        有空時提醒我關注的講座
      </h3>
      <p className={styles.groupNote}>
        校園公告裡的講座符合你的關鍵字，而且整場都在你指定的空檔時，nuni 會在通知匣提醒你。手機關閉
        App 時，系統通知需啟用「校園公告」與裝置推播。
      </p>
      {state && (
        <>
          {state.rules.length > 0 && (
            <ul aria-label="已啟用的講座提醒">
              {state.rules.map((rule) => (
                <li key={rule.id} className={styles.row}>
                  <span>{label(rule)}</span>
                  {(!edit || matches.some((match) => match.id === rule.id)) && (
                    <button
                      type="button"
                      className="btn"
                      disabled={busy}
                      onClick={() => select(rule)}
                      aria-label={'選擇講座提醒 ' + label(rule)}
                    >
                      選擇這條
                    </button>
                  )}
                </li>
              ))}
            </ul>
          )}
          {state.invalid > 0 && (
            <p>有 {state.invalid} 條講座提醒無法辨識，請核對後選擇要修改的條件。</p>
          )}
          {!!edit && !draft && (
            <p>
              {matches.length
                ? '請選擇要改到星期' + weekdays[edit.weekday - 1] + '的那一條講座提醒。'
                : '目前沒有符合描述的講座提醒。'}
            </p>
          )}
          {!edit && !state.rules.length && <p>尚未啟用講座提醒。</p>}
          {!edit && (!draft || original) && (
            <button
              type="button"
              disabled={busy}
              className="btn"
              onClick={() => {
                setDraft(newDraft(scope.schoolId, suggestion ?? defaultWindow));
                setStatus('');
                setError('');
              }}
            >
              新增另一條講座提醒
            </button>
          )}
          {draft && (
            <>
              {original && <p>目前設定：{formatLectureWatchWindow(original)}</p>}
              {original && (
                <p>
                  {Object.values(original.availability.days).some((slots) => slots.length)
                    ? '已核對至 ' + original.availability.throughDate + '（台北時間）。'
                    : '目前沒有可核對的空檔，請確認指定裝置已保存當學期課表與個人行程。'}
                </p>
              )}
              <p>
                {state.topics.length
                  ? '關注的公告關鍵字：' + state.topics.join('、')
                  : '請先在通知設定新增想關注的公告關鍵字。'}
              </p>
              {!state.topics.length && (
                <a
                  href={
                    '/settings?section=notifications&campus=' +
                    encodeURIComponent(scope.schoolId) +
                    '#announcement-topics'
                  }
                >
                  設定公告關鍵字
                </a>
              )}
              <div className={styles.row}>
                <label className={styles.field}>
                  提醒星期
                  <select
                    value={draft.window.weekday}
                    disabled={busy}
                    onChange={(e) =>
                      setDraft({
                        ...draft,
                        window: { ...draft.window, weekday: Number(e.target.value) },
                      })
                    }
                  >
                    {weekdays.map((day, index) => (
                      <option key={day} value={index + 1}>
                        星期{day}
                      </option>
                    ))}
                  </select>
                </label>
                <label className={styles.field}>
                  提醒時段
                  <select
                    value={period}
                    disabled={busy}
                    onChange={(e) => {
                      const [startMinute, endMinute] =
                        LECTURE_WATCH_PERIODS[e.target.value as Period];
                      setDraft({ ...draft, window: { ...draft.window, startMinute, endMinute } });
                    }}
                  >
                    {(Object.keys(LECTURE_WATCH_PERIODS) as Period[]).map((part) => (
                      <option key={part}>{part}</option>
                    ))}
                  </select>
                </label>
              </div>
              <p>
                {formatLectureWatchWindow(draft.window)}
                。確認後，這個瀏覽器會依已保存的個人課表和行事曆更新空檔，只傳送日期與空閒時段。關閉後仍可依最後同步的空檔比對新公告。
              </p>
              {isTakeover && <p>這一條目前由另一台裝置提供空檔，確認後將改由這個瀏覽器更新。</p>}
              <div className={styles.actions}>
                <button
                  type="button"
                  className="btn primary"
                  disabled={busy || !state.topics.length}
                  onClick={() => void save(true)}
                >
                  {isTakeover
                    ? '確認改用此瀏覽器並儲存'
                    : original
                      ? '確認更新講座提醒'
                      : '確認啟用講座提醒'}
                </button>
                {original && (
                  <button
                    type="button"
                    className="btn"
                    disabled={busy}
                    onClick={() => void save(false)}
                  >
                    停止講座提醒
                  </button>
                )}
              </div>
            </>
          )}
        </>
      )}
      <p role="status">
        {error || status || (busy ? '正在儲存…' : state ? '' : '正在讀取講座提醒…')}
      </p>
      {(error || (state && !state.topics.length)) && (
        <button type="button" className="btn" onClick={() => setAttempt((n) => n + 1)}>
          重新讀取講座提醒
        </button>
      )}
    </section>
  );
}
