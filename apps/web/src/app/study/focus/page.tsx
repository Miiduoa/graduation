'use client';

import { useEffect, useReducer } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import {
  FOCUS_CONTROL_LABEL,
  focusControlAction,
  focusTimerReducer,
  focusTimerView,
  initialFocusTimerState,
  type FocusTimerControl,
} from '@campus/shared/src/focusTimer';
import { SiteShell } from '@/components/SiteShell';
import { Button, StatusPill, StatusView, SummaryCard } from '@/components/ui';
import { campusServiceHref, useCampusNavigationSearch } from '@/lib/campusNavigation';
import styles from './focus.module.css';

/** 專注計時 (Figma NX031D–NX038D, NX206D–NX208D). Local timer; no cloud record. */
export default function FocusTimerPage() {
  const router = useRouter();
  const params = useSearchParams();
  const courseName = (params.get('course') ?? '').trim().slice(0, 80);
  // Keep the selected campus when returning to 課務.
  const studyHref = campusServiceHref('/study', useCampusNavigationSearch(params));
  const [state, dispatch] = useReducer(focusTimerReducer, initialFocusTimerState);

  useEffect(() => {
    if (!state.running) return;
    const id = window.setInterval(() => dispatch({ type: 'tick' }), 1000);
    return () => window.clearInterval(id);
  }, [state.running]);

  const leave = () => router.push(studyHref);

  if (state.confirmingEnd) {
    return (
      <SiteShell title="結束本次計時？">
        <div className={styles.page}>
          <SummaryCard items={[{ label: '目前計時', value: '會停止' }]} />
          <span id="focus-end-hint" hidden>
            這次計時沒有雲端紀錄，離開後不保留目前狀態
          </span>
          <div className={styles.actions}>
            <Button variant="secondary" size="action" onClick={() => dispatch({ type: 'cancelEnd' })}>
              繼續專注
            </Button>
            <Button
              variant="danger"
              size="action"
              aria-describedby="focus-end-hint"
              onClick={() => dispatch({ type: 'confirmEnd' })}
            >
              結束
            </Button>
          </div>
        </div>
      </SiteShell>
    );
  }

  if (state.phase === 'ended') {
    return (
      <SiteShell title="本次計時已結束">
        <div className={styles.page}>
          <StatusView
            kind="empty"
            title="本次計時已結束"
            details={[
              { label: '狀態', value: '計時已停止' },
              { label: '完成回合', value: `${state.completedRounds} 回合` },
            ]}
            action={{ label: '再次開始', onClick: () => dispatch({ type: 'restart' }) }}
            secondaryAction={{ label: '回到學習', href: studyHref }}
          />
        </div>
      </SiteShell>
    );
  }

  const view = focusTimerView(state);
  const run = (control: FocusTimerControl) => {
    const action = focusControlAction(control);
    if (action) dispatch(action);
    else leave();
  };
  const detailItems = [
    ...(courseName ? [{ label: '課程', value: courseName }] : []),
    {
      label: state.phase === 'idle' ? '完成回合' : '已完成',
      value: `${state.completedRounds} 回合`,
    },
  ];

  return (
    <SiteShell title={view.title}>
      <div className={styles.page}>
        <section className={styles.timer} aria-label="計時">
          <StatusPill label={view.phaseLabel} tone={state.running ? 'brand' : 'neutral'} />
          <div
            role="timer"
            aria-label={`${view.phaseLabel}，剩餘 ${view.clock}`}
            className={state.running ? `${styles.clock} ${styles.clockRunning}` : styles.clock}
            data-testid="focus-clock"
          >
            {view.clock}
          </div>
          {courseName ? <p className={styles.course}>{courseName}</p> : null}
        </section>
        {view.showDetails ? <SummaryCard items={detailItems} /> : null}
        <div className={styles.actions}>
          <Button variant="primary" size="action" onClick={() => run(view.primary)}>
            {FOCUS_CONTROL_LABEL[view.primary]}
          </Button>
          {view.secondary.map((control) => (
            <Button
              key={control}
              variant={control === 'requestEnd' ? 'danger' : 'default'}
              size="action"
              onClick={() => run(control)}
            >
              {FOCUS_CONTROL_LABEL[control]}
            </Button>
          ))}
        </div>
      </div>
    </SiteShell>
  );
}
