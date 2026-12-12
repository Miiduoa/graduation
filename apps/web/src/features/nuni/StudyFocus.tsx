'use client';

import { useEffect, useReducer, useState, type CSSProperties } from 'react';
import styles from './StudyFocus.module.css';

const lengths = { focus: 25, short: 5, long: 15 };
const names = { focus: '專注', short: '短休息', long: '長休息' };
type Phase = keyof typeof lengths;
type Clock = {
  phase: Phase;
  left: number;
  deadline: number | null;
  rounds: number;
  ended: boolean;
};
const duration = (phase: Phase) => lengths[phase] * 60000;
const initial: Clock = {
  phase: 'focus',
  left: duration('focus'),
  deadline: null,
  rounds: 0,
  ended: false,
};
type Action = { type: 'tick' | 'toggle' | 'finish' | 'reset' | 'skip'; now: number };

// Use elapsed time, not callback counts. A suspended tab can finish a round,
// but will never award extra rounds while the student is away.
function transition(clock: Clock, action: Action): Clock {
  if (action.type === 'reset') return initial;
  if (clock.ended) return clock;
  let state = clock;
  if (clock.deadline !== null) {
    const left = Math.max(0, Math.min(clock.left, clock.deadline - action.now));
    if (left === 0) {
      const focus = clock.phase === 'focus';
      const rounds = clock.rounds + (focus ? 1 : 0);
      const phase = !focus ? 'focus' : rounds % 4 === 0 ? 'long' : 'short';
      state = { ...initial, phase, rounds, left: duration(phase) };
    } else state = { ...clock, left };
  }
  if (action.type === 'finish') return { ...state, ended: true, deadline: null };
  if (state.phase !== clock.phase) return state;
  if (action.type === 'skip' && state.phase !== 'focus')
    return { ...initial, rounds: state.rounds };
  if (action.type === 'toggle')
    return { ...state, deadline: state.deadline === null ? action.now + state.left : null };
  return state;
}

export function StudyFocus({ courses }: { courses: string[] }) {
  const [clock, dispatch] = useReducer(transition, initial);
  const [confirm, setConfirm] = useState(false);
  const [course, selectCourse] = useState('');
  const active = clock.deadline !== null;
  const full = duration(clock.phase);
  const paused = !active && clock.left < full;
  const seconds = Math.ceil(clock.left / 1000);
  const display =
    String(Math.floor(seconds / 60)).padStart(2, '0') + ':' + String(seconds % 60).padStart(2, '0');
  const name = names[clock.phase];
  const state = clock.ended
    ? '本次計時已結束'
    : active
      ? name + '中'
      : paused
        ? name + '已暫停'
        : clock.phase === 'focus'
          ? '準備'
          : name;
  const choose = courses.includes(course) ? course : '';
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
  const run = (type: Action['type']) => dispatch({ type, now: Date.now() });
  return (
    <details className={styles.panel}>
      <summary>專注計時{active || paused ? '　' + display : ''}</summary>
      <div className={styles.clock}>
        <strong role="status">{state}</strong>
        {!clock.ended && (
          <div
            className={styles.ring}
            style={{ '--elapsed': (1 - clock.left / full) * 360 + 'deg' } as CSSProperties}
          >
            <time role="timer" dateTime={'PT' + seconds + 'S'}>
              {display}
            </time>
          </div>
        )}
        <span>{choose || '自主學習'}</span>
      </div>
      <div className={styles.info}>
        <label>
          課程
          <select
            value={choose}
            disabled={active || paused || clock.ended || clock.rounds > 0}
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
        <div>
          完成回合<output>{clock.rounds}</output>
        </div>
      </div>
      <div className={styles.actions}>
        {clock.ended ? (
          <button type="button" className="btn primary" onClick={() => run('reset')}>
            重新計時
          </button>
        ) : confirm ? (
          <>
            <strong>結束本次計時？</strong>
            <button type="button" className="btn" onClick={() => setConfirm(false)}>
              返回計時
            </button>
            <button
              type="button"
              className="btn primary"
              onClick={() => {
                setConfirm(false);
                run('finish');
              }}
            >
              確認結束
            </button>
          </>
        ) : (
          <>
            <button type="button" className="btn primary" onClick={() => run('toggle')}>
              {active
                ? '暫停'
                : paused
                  ? '繼續'
                  : clock.phase === 'focus'
                    ? '開始 25 分鐘'
                    : '開始' + name + ' ' + lengths[clock.phase] + ' 分鐘'}
            </button>
            {clock.phase !== 'focus' && (
              <button type="button" className="btn" onClick={() => run('skip')}>
                略過休息
              </button>
            )}
            {(active || paused || clock.rounds > 0) && (
              <button className="btn" type="button" onClick={() => setConfirm(true)}>
                結束計時
              </button>
            )}
          </>
        )}
        <button
          className="btn"
          type="button"
          onClick={(event) => {
            const parent = event.currentTarget.closest('details');
            if (parent) {
              parent.open = false;
              parent.querySelector('summary')?.focus();
            }
            setConfirm(false);
          }}
        >
          返回學習
        </button>
      </div>
    </details>
  );
}
