'use client';

import * as React from 'react';
import type { ElementType, ReactNode } from 'react';

/**
 * A CSS class for the transition, `auto` for the browser cross-fade, or `none`.
 * Classes are styled in globals.css with `::view-transition-old(.class)` etc.
 */
export type ViewTransitionClass = 'auto' | 'none' | (string & {});

/** Map transition types (e.g. `nav-forward`) to classes. `default` covers untyped transitions. */
export type ViewTransitionClassPerType = { default: ViewTransitionClass } & Record<
  string,
  ViewTransitionClass
>;

export type ViewTransitionProps = {
  children: ReactNode;
  /** Pairs this boundary with one of the same name that mounts in the same transition. */
  name?: string;
  default?: ViewTransitionClass | ViewTransitionClassPerType;
  enter?: ViewTransitionClass | ViewTransitionClassPerType;
  exit?: ViewTransitionClass | ViewTransitionClassPerType;
  update?: ViewTransitionClass | ViewTransitionClassPerType;
  share?: ViewTransitionClass | ViewTransitionClassPerType;
};

type ReactWithViewTransition = {
  ViewTransition?: ElementType<Omit<ViewTransitionProps, 'children'> & { children?: ReactNode }>;
  addTransitionType?: (type: string) => void;
};

// Next.js App Router ships a React build with <ViewTransition>; the React used
// by tests and older builds does not. Read it at runtime instead of importing
// the name, so the app keeps rendering (without animation) when it is absent.
const runtime = React as unknown as ReactWithViewTransition;
const NativeViewTransition = runtime.ViewTransition;

/** True when React provides <ViewTransition>. Browsers without the View Transitions API still render normally. */
export const hasViewTransitionComponent = NativeViewTransition != null;

// The browser skips a view transition when the tab is hidden or the viewport
// resizes mid-transition (rotating a phone, resizing a window). The page update
// has already been applied; only the animation is dropped. React ignores these
// by exact message, but newer Chromium reads "Transition was aborted because
// of invalid state. Viewport size changed", so React reports it as an error.
const SKIPPED_TRANSITION =
  /^(?:Transition was aborted because of invalid state|Skipping view transition because|View transition was skipped because)/;

/** True only for the browser's "view transition skipped" InvalidStateError. */
export function isSkippedViewTransitionError(error: unknown): boolean {
  if (typeof error !== 'object' || error === null) return false;
  const { name, message } = error as { name?: unknown; message?: unknown };
  return (
    name === 'InvalidStateError' && typeof message === 'string' && SKIPPED_TRANSITION.test(message)
  );
}

/** Marks a skipped-transition report handled; every other error is left alone. */
export function ignoreSkippedViewTransition(event: ErrorEvent) {
  if (isSkippedViewTransitionError(event.error)) event.preventDefault();
}

const listenerKey = Symbol.for('nuni.ignoreSkippedViewTransition');
if (NativeViewTransition != null && typeof window !== 'undefined') {
  const host = window as unknown as Record<symbol, boolean>;
  if (!host[listenerKey]) {
    host[listenerKey] = true;
    window.addEventListener('error', ignoreSkippedViewTransition);
  }
}

/**
 * React <ViewTransition> when available, otherwise a plain fragment.
 * Only the content should move: keep headers and navigation outside.
 */
export function ViewTransition({ children, ...props }: ViewTransitionProps) {
  if (NativeViewTransition == null) return <>{children}</>;
  return <NativeViewTransition {...props}>{children}</NativeViewTransition>;
}

/**
 * Tags the current transition (call inside startTransition), e.g. `nav-forward`
 * for hierarchy. Links can pass `transitionTypes` to next/link instead.
 */
export function addViewTransitionType(type: string) {
  runtime.addTransitionType?.(type);
}

/** Transition types the page content responds to. */
export const pageTransitionTypes = {
  forward: 'nav-forward',
  back: 'nav-back',
} as const;
