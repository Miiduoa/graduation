import type { ReactNode } from 'react';
import {
  statusPillSpec,
  type StatusPillStatus,
  type StatusPillTone,
} from '@campus/shared/src/statusPill';
import styles from './Kit.module.css';

export type { StatusPillStatus, StatusPillTone };

function Glyph({ d }: { d: ReactNode }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      {d}
    </svg>
  );
}

const circle = <circle cx="12" cy="12" r="9" />;
const STATUS_GLYPH: Record<StatusPillStatus, ReactNode> = {
  pending: (
    <>
      {circle}
      <path d="M12 7v5l3 2" />
    </>
  ),
  processing: <path d="M20 12a8 8 0 0 1-14.3 4.9M4 12a8 8 0 0 1 14.3-4.9M18 3v4h-4M6 21v-4h4" />,
  verifying: (
    <>
      <circle cx="11" cy="11" r="6" />
      <path d="m20 20-4.5-4.5" />
    </>
  ),
  done: (
    <>
      {circle}
      <path d="m8 12.5 2.5 2.5L16 9.5" />
    </>
  ),
  unknown: (
    <>
      {circle}
      <path d="M9.8 9.5a2.3 2.3 0 1 1 3.2 2.1c-.6.3-1 .8-1 1.4v.5M12 16.5v.01" />
    </>
  ),
  cancelled: (
    <>
      {circle}
      <path d="m9 9 6 6m0-6-6 6" />
    </>
  ),
  error: (
    <>
      {circle}
      <path d="M12 7.5v5.5M12 16.5v.01" />
    </>
  ),
};

const TONE_GLYPH: Record<StatusPillTone, ReactNode> = {
  brand: <circle cx="12" cy="12" r="4" fill="currentColor" stroke="none" />,
  neutral: <circle cx="12" cy="12" r="4" />,
  success: STATUS_GLYPH.done,
  warning: STATUS_GLYPH.pending,
  danger: STATUS_GLYPH.error,
};

export type StatusPillProps =
  | {
      /** Lifecycle state; words and tone come from the shared map. */
      status: StatusPillStatus;
      /** Replaces the default words (待繳交, 待取餐…) and keeps the tone. */
      label?: string;
      tone?: never;
      /** false hides the glyph (text-only pill). */
      icon?: boolean;
      className?: string;
    }
  | {
      status?: never;
      label: string;
      tone?: StatusPillTone;
      icon?: boolean;
      className?: string;
    };

/** 30px status pill: glyph + text. Colour is never the only signal. */
export function StatusPill(props: StatusPillProps) {
  const spec = props.status
    ? statusPillSpec(props.status, props.label)
    : { label: props.label, tone: props.tone ?? 'brand' };
  const glyph = props.status ? STATUS_GLYPH[props.status] : TONE_GLYPH[spec.tone];
  return (
    <span
      className={[styles.pill, props.className].filter(Boolean).join(' ')}
      data-tone={spec.tone}
      data-status={props.status}
    >
      {props.icon === false ? null : <Glyph d={glyph} />}
      {spec.label}
    </span>
  );
}
