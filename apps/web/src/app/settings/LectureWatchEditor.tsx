'use client';

import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import {
  formatLectureWatchWindow,
  LECTURE_WATCH_PERIODS,
  lectureWatchSchoolId,
  type LectureWatchWindow,
} from '@campus/shared/src/lectureWatch';
import { useLectureWatchScope } from '@/components/LectureWatchBridge';
import {
  changeLectureWatch,
  lectureSourceId,
  readLectureWatch,
  type LectureScope,
} from '@/lib/lectureWatch';
import { announcementTopicsDocId } from '@campus/shared/src/announcementWatch';
import { ANNOUNCEMENT_TOPIC_CHANGE } from './AnnouncementTopicEditor';
import styles from './settings.module.css';

type Period = keyof typeof LECTURE_WATCH_PERIODS;
const weekdays = ['一', '二', '三', '四', '五', '六', '日'];
type State = Awaited<ReturnType<typeof readLectureWatch>>;
export function LectureWatchEditor({
  schoolId,
  suggestion,
}: {
  schoolId: string;
  suggestion?: LectureWatchWindow;
}) {
  const scope = useLectureWatchScope();
  if (!scope || lectureWatchSchoolId(scope.schoolId) !== lectureWatchSchoolId(schoolId))
    return <p>請使用學校帳號並選擇校園，才能設定講座提醒。</p>;
  return (
    <ScopedEditor
      key={JSON.stringify([scope.uid, scope.schoolId, suggestion])}
      scope={scope}
      suggestion={suggestion}
    />
  );
}

function ScopedEditor({
  scope,
  suggestion,
}: {
  scope: LectureScope;
  suggestion?: LectureWatchWindow;
}) {
  const id = useId();
  const [state, setState] = useState<State | null>(null);
  const [error, setError] = useState('');
  const [status, setStatus] = useState('');
  const [busy, setBusy] = useState(false);
  const [weekday, setWeekday] = useState(suggestion?.weekday ?? 3);
  const [period, setPeriod] = useState<Period>('下午');
  const [source, setSource] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const alive = useRef(false);
  const working = useRef(false);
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
    let request = 0;
    async function load(reset: boolean) {
      const generation = ++request;
      try {
        const data = await readLectureWatch(scope, current);
        if (!current() || generation !== request) return;
        const draft = reset && (suggestion ?? data.watch);
        if (draft) {
          setWeekday(draft.weekday);
          setPeriod(
            (Object.keys(LECTURE_WATCH_PERIODS) as Period[]).find(
              (part) => LECTURE_WATCH_PERIODS[part][0] === draft.startMinute,
            ) ?? '下午',
          );
        }
        setSource(lectureSourceId(scope));
        setState(data);
        setError('');
      } catch {
        if (current() && generation === request) setError('無法讀取講座提醒，請重新讀取。');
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
    void load(true);
    window.addEventListener(ANNOUNCEMENT_TOPIC_CHANGE, refreshTopics);
    return () => {
      window.removeEventListener(ANNOUNCEMENT_TOPIC_CHANGE, refreshTopics);
      cancelled = true;
    };
  }, [scope, suggestion, attempt, active]);
  const [startMinute, endMinute] = LECTURE_WATCH_PERIODS[period];
  const selected = { weekday, startMinute, endMinute };
  const replacing = Boolean(state?.watch && state.watch.sourceId !== source);
  async function save(enable: boolean) {
    if (!state || working.current) return;
    working.current = true;
    setBusy(true);
    setError('');
    setStatus('');
    try {
      const result = await changeLectureWatch(scope, state.watch, enable ? selected : null, active);
      if (!active()) return;
      setSource(lectureSourceId(scope));
      setState(result);
      setStatus(result.watch ? '伺服器已儲存講座提醒。' : '已停止講座提醒。');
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
  const watch = state?.watch;
  const hasCoverage =
    watch && Object.values(watch.availability.days).some((slots) => slots.length > 0);
  return (
    <section aria-labelledby={id}>
      <h3 id={id} className={styles.groupHeading}>
        有空時提醒我關注的講座
      </h3>
      <p className={styles.groupNote}>
        校園公告裡的講座符合你的關鍵字，而且整場都在你指定的空檔時，nuni 會在通知中心提醒你。
      </p>
      <p className={styles.groupNote}>
        網頁提醒會留在通知匣。手機若要在關閉 App
        時收到系統通知，請在手機的通知設定啟用「校園公告」與裝置推播。
      </p>
      {state && (
        <>
          <p>{watch ? '目前設定：' + formatLectureWatchWindow(watch) : '尚未啟用講座提醒。'}</p>
          {watch && (
            <p>
              {hasCoverage
                ? '已核對至 ' + watch.availability.throughDate + '（台北時間）。'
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
                value={weekday}
                disabled={busy}
                onChange={(e) => setWeekday(Number(e.target.value))}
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
                onChange={(e) => setPeriod(e.target.value as Period)}
              >
                {(Object.keys(LECTURE_WATCH_PERIODS) as Period[]).map((part) => (
                  <option key={part}>{part}</option>
                ))}
              </select>
            </label>
          </div>
          <p>
            {formatLectureWatchWindow(selected)}
            。確認後，這個瀏覽器會依已保存的個人課表和行事曆更新空檔，只傳送日期與空閒時段。關閉後仍可依最後同步的空檔比對新公告。
          </p>
          {replacing && (
            <p>目前由另一台裝置提供空檔。改用此瀏覽器後，後續以這裡的課表和行事曆為準。</p>
          )}
          <div className={styles.actions}>
            <button
              className="btn primary"
              type="button"
              disabled={busy || !state.topics.length}
              onClick={() => void save(true)}
            >
              {replacing
                ? '確認改用此瀏覽器並儲存'
                : watch
                  ? '確認更新講座提醒'
                  : '確認啟用講座提醒'}
            </button>
            {watch && (
              <button
                className="btn"
                type="button"
                disabled={busy}
                onClick={() => void save(false)}
              >
                停止講座提醒
              </button>
            )}
          </div>
        </>
      )}
      <p role="status">
        {error || status || (busy ? '正在儲存…' : state ? '' : '正在讀取講座提醒…')}
      </p>
      {(error || (state && !state.topics.length)) && (
        <button type="button" className="btn" onClick={() => setAttempt((value) => value + 1)}>
          重新讀取講座提醒
        </button>
      )}
    </section>
  );
}
