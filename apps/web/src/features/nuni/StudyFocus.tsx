'use client';

import { useEffect, useReducer, useRef, useState } from 'react';
import {
  advanceFocusClock,
  focusClockDisplay,
  focusSessionView,
  initialFocusClock,
  type ClockCommand,
} from '@campus/shared/src/studyFocusClock';
import styles from './StudyFocus.module.css';

export function StudyFocus({ courses }: { courses: string[] }) {
  const panel = useRef<HTMLDetailsElement>(null);
  const [clock, dispatch] = useReducer(advanceFocusClock, initialFocusClock);
  const [confirm, setConfirm] = useState(false);
  const [course, selectCourse] = useState('');
  const { active, paused, seconds, display } = focusClockDisplay(clock);
  const view = focusSessionView(clock, confirm);
  const selectedCourse = courses.includes(course) ? course : '';
  useEffect(() => {
    if (!active) return;
    const update = () => dispatch({ type: 'tick', now: Date.now() });
    const id = window.setInterval(update, 1000);
    document.addEventListener('visibilitychange', update);
    window.addEventListener('pageshow', update);
    return () => {
      clearInterval(id);
      document.removeEventListener('visibilitychange', update);
      window.removeEventListener('pageshow', update);
    };
  }, [active]);
  function perform(action: ClockCommand) {
    if (action === 'back') {
      if (panel.current) {
        panel.current.open = false;
        panel.current.querySelector('summary')?.focus();
      }
      return;
    }
    if (action === 'confirm' || action === 'cancel') {
      setConfirm(action === 'confirm');
      return;
    }
    setConfirm(false);
    dispatch({ type: action, now: Date.now() });
  }
  return (
    <details ref={panel} className={styles.panel}>
      <summary>專注計時{active || paused ? '　' + display : ''}</summary>
      <h3 aria-live="polite">{view.title}</h3>
      {confirm ? (
        <p>結束後會停止計時。離開頁面後，這次的回合紀錄會清除。</p>
      ) : clock.ended ? (
        <p>本次完成 {clock.rounds} 回合。</p>
      ) : (
        <>
          <div className={styles.clock}>
            <strong>{view.badge}</strong>
            <div className={styles.ring}>
              <time role="timer" dateTime={'PT' + seconds + 'S'}>
                {display}
              </time>
            </div>
            <span>{selectedCourse || '自主學習'}</span>
          </div>
          {view.details && (
            <div className={styles.info}>
              {view.details === 'course' && (
                <label>
                  課程
                  <select
                    value={selectedCourse}
                    disabled={clock.rounds > 0}
                    onChange={(event) => selectCourse(event.target.value)}
                  >
                    <option value="">自主學習</option>
                    {courses.map((title) => (
                      <option value={title} key={title}>
                        {title}
                      </option>
                    ))}
                  </select>
                </label>
              )}
              <div>
                {view.details === 'course' ? '完成回合' : '已完成'}
                <output>
                  {clock.rounds}
                  {view.details === 'rounds' && ' 回合'}
                </output>
              </div>
            </div>
          )}
        </>
      )}
      <div className={styles.actions}>
        <button type="button" className="btn primary" onClick={() => perform(view.primary.action)}>
          {view.primary.label}
        </button>
        {view.secondary.map(({ action, label }) => (
          <button key={action} type="button" className="btn" onClick={() => perform(action)}>
            {label}
          </button>
        ))}
      </div>
    </details>
  );
}
