/**
 * 專注計時 (Figma NX031–NX038, NX206–NX208) state model, shared by web and mobile.
 *
 * The timer is local only: there is no cloud focus record, so no state ever claims
 * a saved session. Phases: idle → focus → (short | long) break → focus … → ended.
 * A break is "armed" (not yet started) right after a focus round completes.
 */

export const FOCUS_SECONDS = 25 * 60;
export const SHORT_BREAK_SECONDS = 5 * 60;
export const LONG_BREAK_SECONDS = 15 * 60;
export const ROUNDS_BEFORE_LONG_BREAK = 4;

export type FocusPhase = 'idle' | 'focus' | 'short_break' | 'long_break' | 'ended';

export type FocusTimerState = {
  phase: FocusPhase;
  /** Seconds left in the current phase. */
  secondsLeft: number;
  /** The countdown is ticking. A break that is armed but not started is not running. */
  running: boolean;
  /** The current phase has been started at least once (distinguishes 短休息 from 短休息已暫停). */
  started: boolean;
  completedRounds: number;
  /** 結束本次計時？ confirmation is open. */
  confirmingEnd: boolean;
};

export type FocusTimerAction =
  | { type: 'start' }
  | { type: 'pause' }
  | { type: 'resume' }
  | { type: 'tick' }
  | { type: 'skip' }
  | { type: 'backToFocus' }
  | { type: 'requestEnd' }
  | { type: 'cancelEnd' }
  | { type: 'confirmEnd' }
  | { type: 'restart' };

export const initialFocusTimerState: FocusTimerState = {
  phase: 'idle',
  secondsLeft: FOCUS_SECONDS,
  running: false,
  started: false,
  completedRounds: 0,
  confirmingEnd: false,
};

function phaseLength(phase: FocusPhase): number {
  if (phase === 'short_break') return SHORT_BREAK_SECONDS;
  if (phase === 'long_break') return LONG_BREAK_SECONDS;
  return FOCUS_SECONDS;
}

function armFocus(state: FocusTimerState, running: boolean): FocusTimerState {
  return {
    ...state,
    phase: 'focus',
    secondsLeft: FOCUS_SECONDS,
    running,
    started: running,
    confirmingEnd: false,
  };
}

/**
 * `counted` is false when the student skips a focus round: it moves on to a short
 * break but is not reported as a completed round (完成回合 / 已完成 stay honest).
 */
function completePhase(state: FocusTimerState, counted = true): FocusTimerState {
  if (state.phase === 'focus') {
    const completedRounds = state.completedRounds + (counted ? 1 : 0);
    const phase: FocusPhase =
      counted && completedRounds % ROUNDS_BEFORE_LONG_BREAK === 0 ? 'long_break' : 'short_break';
    return {
      ...state,
      phase,
      completedRounds,
      secondsLeft: phaseLength(phase),
      running: false,
      started: false,
      confirmingEnd: false,
    };
  }
  if (state.phase === 'short_break' || state.phase === 'long_break') {
    // Break over: the next focus round waits for the student to start it.
    return { ...armFocus(state, false), phase: 'focus' };
  }
  return state;
}

export function focusTimerReducer(
  state: FocusTimerState,
  action: FocusTimerAction,
): FocusTimerState {
  switch (action.type) {
    case 'start':
      if (state.phase === 'idle' || state.phase === 'ended') {
        return { ...initialFocusTimerState, phase: 'focus', running: true, started: true };
      }
      return { ...state, running: true, started: true, confirmingEnd: false };
    case 'pause':
      return state.running ? { ...state, running: false } : state;
    case 'resume':
      if (state.phase === 'idle' || state.phase === 'ended') return state;
      return { ...state, running: true, started: true };
    case 'tick':
      if (!state.running) return state;
      if (state.secondsLeft <= 1) return completePhase({ ...state, secondsLeft: 0 });
      return { ...state, secondsLeft: state.secondsLeft - 1 };
    case 'skip':
      if (state.phase === 'idle' || state.phase === 'ended') return state;
      return completePhase(state, false);
    case 'backToFocus':
      if (state.phase !== 'short_break' && state.phase !== 'long_break') return state;
      return armFocus(state, true);
    case 'requestEnd':
      if (state.phase === 'idle' || state.phase === 'ended') return state;
      // The countdown stops while the student decides.
      return { ...state, confirmingEnd: true, running: false };
    case 'cancelEnd':
      return state.confirmingEnd
        ? { ...state, confirmingEnd: false, running: state.started }
        : state;
    case 'confirmEnd':
      return { ...state, phase: 'ended', running: false, confirmingEnd: false };
    case 'restart':
      return { ...initialFocusTimerState };
    default:
      return state;
  }
}

export function formatFocusClock(seconds: number): string {
  const safe = Math.max(0, Math.floor(seconds));
  const m = Math.floor(safe / 60);
  const s = safe % 60;
  return `${m < 10 ? '0' : ''}${m}:${s < 10 ? '0' : ''}${s}`;
}

export type FocusTimerControl =
  | 'start'
  | 'pause'
  | 'resume'
  | 'resumeBreak'
  | 'skip'
  | 'skipBreak'
  | 'startBreak'
  | 'backToFocus'
  | 'requestEnd'
  | 'leave';

export const FOCUS_CONTROL_LABEL: Record<FocusTimerControl, string> = {
  start: '開始 25 分鐘',
  pause: '暫停',
  resume: '繼續',
  resumeBreak: '繼續休息',
  skip: '跳過',
  skipBreak: '跳過休息',
  startBreak: '開始休息',
  backToFocus: '返回專注',
  requestEnd: '結束本次計時',
  leave: '返回學習',
};

export type FocusTimerView = {
  /** Page title (NX031 專注計時, NX032 專注中 …). */
  title: string;
  /** Short label inside the timer card. */
  phaseLabel: string;
  clock: string;
  /** Show the 課程 / 完成回合 / 已完成 rows. */
  showDetails: boolean;
  /** Primary control (rendered in the fixed footer on mobile). */
  primary: FocusTimerControl;
  /** Secondary controls, in Figma order. */
  secondary: FocusTimerControl[];
};

export function focusTimerView(state: FocusTimerState): FocusTimerView {
  const clock = formatFocusClock(state.secondsLeft);
  const { phase, running, started } = state;
  if (phase === 'focus') {
    if (running) {
      return {
        title: '專注中',
        phaseLabel: '專注中',
        clock,
        showDetails: false,
        primary: 'pause',
        secondary: ['skip', 'requestEnd'],
      };
    }
    if (started) {
      return {
        title: '計時已暫停',
        phaseLabel: '暫停',
        clock,
        showDetails: false,
        primary: 'resume',
        secondary: ['requestEnd'],
      };
    }
    // Break finished; the next focus round is ready.
    return {
      title: '專注計時',
      phaseLabel: '準備',
      clock,
      showDetails: true,
      primary: 'start',
      secondary: ['requestEnd'],
    };
  }
  if (phase === 'short_break' || phase === 'long_break') {
    const long = phase === 'long_break';
    const name = long ? '長休息' : '短休息';
    if (!started) {
      return {
        title: name,
        phaseLabel: name,
        clock,
        showDetails: true,
        primary: 'startBreak',
        secondary: long ? ['requestEnd'] : ['skipBreak'],
      };
    }
    if (running) {
      return {
        title: long ? '長休息中' : '休息中',
        phaseLabel: name,
        clock,
        showDetails: false,
        primary: 'pause',
        secondary: long ? ['backToFocus', 'requestEnd'] : ['backToFocus'],
      };
    }
    return {
      title: `${name}已暫停`,
      phaseLabel: `${name}已暫停`,
      clock,
      showDetails: false,
      primary: 'resumeBreak',
      secondary: ['requestEnd'],
    };
  }
  return {
    title: '專注計時',
    phaseLabel: '準備',
    clock,
    showDetails: true,
    primary: 'start',
    secondary: ['leave'],
  };
}

export function focusControlAction(control: FocusTimerControl): FocusTimerAction | null {
  switch (control) {
    case 'start':
      return { type: 'start' };
    case 'pause':
      return { type: 'pause' };
    case 'resume':
    case 'resumeBreak':
    case 'startBreak':
      return { type: 'resume' };
    case 'skip':
    case 'skipBreak':
      return { type: 'skip' };
    case 'backToFocus':
      return { type: 'backToFocus' };
    case 'requestEnd':
      return { type: 'requestEnd' };
    case 'leave':
      return null;
    default:
      return null;
  }
}
