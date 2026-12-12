const focusMinutes = { focus: 25, short: 5, long: 15 } as const;
type FocusPhase = keyof typeof focusMinutes;
export type FocusAction = { type: 'tick' | 'toggle' | 'finish' | 'reset' | 'skip'; now: number };
export type FocusClock = {
  phase: FocusPhase;
  left: number;
  deadline: number | null;
  started: boolean;
  rounds: number;
  ended: boolean;
};

const duration = (phase: FocusPhase) => focusMinutes[phase] * 60_000;

function ready(phase: FocusPhase, rounds: number): FocusClock {
  return { phase, rounds, left: duration(phase), deadline: null, started: false, ended: false };
}

export const initialFocusClock = ready('focus', 0);

// A delay or a background suspension can finish exactly one phase. The next
// phase waits for the student, so time away cannot generate extra rounds.
export function advanceFocusClock(clock: FocusClock, action: FocusAction): FocusClock {
  if (action.type === 'reset') return initialFocusClock;
  if (clock.ended) return clock;
  let next = clock;
  if (clock.deadline !== null) {
    const left = Math.max(0, Math.min(clock.left, clock.deadline - action.now));
    if (left === 0) {
      if (clock.phase === 'focus') {
        const rounds = clock.rounds + 1;
        next = ready(rounds % 4 === 0 ? 'long' : 'short', rounds);
      } else {
        next = ready('focus', clock.rounds);
      }
    } else {
      next = { ...clock, left };
    }
  }
  if (action.type === 'finish') return { ...next, ended: true, deadline: null };
  if (next.phase !== clock.phase) return next;
  if (action.type === 'skip' && (next.phase !== 'focus' || next.started)) {
    return ready(next.phase === 'focus' ? 'short' : 'focus', next.rounds);
  }
  if (action.type === 'toggle') {
    return {
      ...next,
      started: true,
      deadline: next.deadline === null ? action.now + next.left : null,
    };
  }
  return next;
}

export function focusClockDisplay(clock: FocusClock) {
  const active = clock.deadline !== null;
  const paused = clock.started && !clock.ended && !active;
  const seconds = Math.ceil(clock.left / 1000);
  const display =
    String(Math.floor(seconds / 60)).padStart(2, '0') + ':' + String(seconds % 60).padStart(2, '0');
  const name = { focus: '專注', short: '短休息', long: '長休息' }[clock.phase];
  const state = clock.ended
    ? '本次計時已結束'
    : active
      ? name + '中'
      : paused
        ? name + '已暫停'
        : clock.phase === 'focus'
          ? '準備'
          : name;
  return { active, paused, seconds, display, name, state };
}

type ClockControl = {
  action: 'toggle' | 'skip' | 'confirm' | 'cancel' | 'finish' | 'reset' | 'back';
  label: string;
};
export type ClockCommand = ClockControl['action'];

export function focusSessionView(
  clock: FocusClock,
  confirming: boolean,
): {
  title: string;
  badge: string;
  details: 'course' | 'rounds' | null;
  primary: ClockControl;
  secondary: ClockControl[];
} {
  const { active, paused, state, name } = focusClockDisplay(clock);
  const control = (action: ClockCommand, label: string) => ({ action, label });
  const end = control('confirm', '結束本次計時');
  if (confirming)
    return {
      title: '結束本次計時？',
      badge: '',
      details: null,
      primary: control('finish', '結束'),
      secondary: [control('cancel', '繼續專注')],
    };
  if (clock.ended)
    return {
      title: '本次計時已結束',
      badge: '',
      details: null,
      primary: control('back', '回到學習'),
      secondary: [control('reset', '再次開始')],
    };
  if (paused) {
    const focus = clock.phase === 'focus';
    return {
      title: focus ? '計時已暫停' : state,
      badge: focus ? '暫停' : state,
      details: null,
      primary: control('toggle', focus ? '繼續' : '繼續休息'),
      secondary: [end],
    };
  }
  if (!active && clock.phase === 'focus')
    return {
      title: '專注計時',
      badge: '準備',
      details: 'course',
      primary: control('toggle', '開始 25 分鐘'),
      secondary: [control('back', '返回學習')],
    };
  if (!active)
    return {
      title: name,
      badge: name,
      details: 'rounds',
      primary: control('toggle', '開始休息'),
      secondary: clock.phase === 'short' ? [control('skip', '跳過休息')] : [end],
    };
  if (clock.phase === 'short')
    return {
      title: '休息中',
      badge: '短休息',
      details: null,
      primary: control('skip', '返回專注'),
      secondary: [control('toggle', '暫停')],
    };
  return {
    title: state,
    badge: clock.phase === 'long' ? name : state,
    details: null,
    primary: control('toggle', '暫停'),
    secondary: [control('skip', clock.phase === 'focus' ? '跳過' : '返回專注'), end],
  };
}
