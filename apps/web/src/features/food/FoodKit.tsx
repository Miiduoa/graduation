import type { ReactNode } from 'react';
import { StatusPill, type StatusPillTone } from '@/components/ui/StatusPill';
import { SummaryList, type SummaryItem } from '@/components/ui/Summary';
import styles from './FoodKit.module.css';

/**
 * g09 food building blocks for /food, /cafeteria and /orders. Colours come only from
 * CSS variables so light, dark and forced-colors all work.
 */

function Glyph({ children }: { children: ReactNode }) {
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
      {children}
    </svg>
  );
}

const RESTAURANT = <path d="M7 3v8a2 2 0 0 0 2 2v8M5 3v5M9 3v5M17 21V3c-2 0-4 2-4 6v4h4" />;
const CHEVRON = <path d="m9 6 6 6-6 6" />;
export const FOOD_GLYPHS = {
  check: (
    <>
      <circle cx="12" cy="12" r="9" />
      <path d="m8 12 3 3 5-6" />
    </>
  ),
  clock: (
    <>
      <circle cx="12" cy="12" r="9" />
      <path d="M12 7v5l3 2" />
    </>
  ),
  bag: (
    <>
      <path d="M5 8h14l-1 12H6L5 8Z" />
      <path d="M9 8V6a3 3 0 0 1 6 0v2" />
    </>
  ),
};

export type FoodPill = { label: string; tone: StatusPillTone };

/** 「HH:mm–HH:mm」 in Taipei time, or undefined when the data has no window. */
export function pickupWindow(earliest?: string, latest?: string): string | undefined {
  if (!earliest || !latest) return undefined;
  const clock = (value: string) =>
    new Date(value).toLocaleTimeString('zh-TW', {
      timeZone: 'Asia/Taipei',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    });
  return `${clock(earliest)}–${clock(latest)}`;
}

/** Status pill for a nuni food location when it has no pickup window to show. */
export function locationPill(location: { state: string; merchantMode: string }): FoodPill {
  if (location.merchantMode !== 'full') return { label: '僅供瀏覽', tone: 'neutral' };
  if (location.state === 'paused') return { label: '暫停接單', tone: 'warning' };
  if (location.state === 'closed') return { label: '休息中', tone: 'neutral' };
  return { label: '可取餐', tone: 'success' };
}

export type RestaurantCardProps = {
  name: string;
  place?: string;
  window?: string;
  status?: FoodPill;
  badge?: string;
  ariaLabel?: string;
  onClick?: () => void;
  href?: string;
};

/** 160px restaurant card: soft identity band, then a window or status band and a chevron. */
export function RestaurantCard({
  name,
  place,
  window,
  status,
  badge,
  ariaLabel,
  onClick,
  href,
}: RestaurantCardProps) {
  const label = ariaLabel ?? [name, place, window ?? status?.label].filter(Boolean).join('，');
  const body = (
    <>
      <span className={styles.restaurantTop}>
        <span className={styles.restaurantIcon}>
          <Glyph>{RESTAURANT}</Glyph>
        </span>
        <span className={styles.restaurantIdentity}>
          <span className={styles.restaurantName}>{name}</span>
          {place ? <span className={styles.restaurantPlace}>{place}</span> : null}
        </span>
        {badge ? <StatusPill label={badge} tone="neutral" icon={false} /> : null}
      </span>
      <span className={styles.restaurantBottom}>
        {window ? (
          <span>{window}</span>
        ) : status ? (
          <StatusPill label={status.label} tone={status.tone} icon={false} />
        ) : (
          <span />
        )}
        <span className={styles.chevron}>
          <Glyph>{CHEVRON}</Glyph>
        </span>
      </span>
    </>
  );
  if (href)
    return (
      <a className={styles.restaurantCard} href={href} aria-label={label}>
        {body}
      </a>
    );
  return (
    <button
      type="button"
      className={styles.restaurantCard}
      aria-label={label}
      aria-disabled={onClick ? undefined : true}
      onClick={onClick}
    >
      {body}
    </button>
  );
}

export type OrderStep = {
  label: string;
  glyph: keyof typeof FOOD_GLYPHS;
  state: 'done' | 'current' | 'pending';
  time?: string;
};

/** Vertical 3-step progress list (已接單 → 餐點準備中 → 可取餐). Times only when real. */
export function OrderProgressSteps({ steps, label = '訂單進度' }: { steps: OrderStep[]; label?: string }) {
  return (
    <ol className={styles.steps} aria-label={label}>
      {steps.map((step) => (
        <li
          key={step.label}
          className={styles.step}
          data-state={step.state}
          aria-current={step.state === 'current' ? 'step' : undefined}
        >
          <span className={styles.marker}>
            <Glyph>{FOOD_GLYPHS[step.glyph]}</Glyph>
          </span>
          <span className={styles.stepLabel}>{step.label}</span>
          {step.time ? <span className={styles.small}>{step.time}</span> : null}
          <span className={styles.srOnly}>
            {step.state === 'done' ? '已完成' : step.state === 'current' ? '進行中' : '尚未開始'}
          </span>
        </li>
      ))}
    </ol>
  );
}

/** Selectable pill chips for pickup times. */
export function TimeSlotChips({
  slots,
  selected,
  onSelect,
  disabled,
  label = '取餐時間',
}: {
  slots: { id: string; label: string; ariaLabel?: string }[];
  selected?: string;
  onSelect(id: string): void;
  disabled?: boolean;
  label?: string;
}) {
  return (
    <div className={styles.chips} role="radiogroup" aria-label={label}>
      {slots.map((slot) => (
        <button
          key={slot.id}
          type="button"
          role="radio"
          aria-checked={slot.id === selected}
          aria-label={slot.ariaLabel}
          className={styles.chip}
          disabled={disabled}
          onClick={() => onSelect(slot.id)}
        >
          {slot.label}
        </button>
      ))}
    </div>
  );
}

/** Centered pickup ticket: status, store, large code, time, rows, order id and a QR slot. */
export function PickupTicketCard({
  status,
  store,
  code,
  codeLabel = '取餐號碼',
  time,
  rows = [],
  orderLine,
  children,
}: {
  status: FoodPill;
  store: string;
  code?: string;
  codeLabel?: string;
  time?: string;
  rows?: SummaryItem[];
  orderLine?: string;
  children?: ReactNode;
}) {
  return (
    <section className={styles.ticket} aria-label="取餐憑證">
      <StatusPill label={status.label} tone={status.tone} />
      <h2 className={styles.ticketStore}>{store}</h2>
      {code ? (
        <p className={styles.ticketCode} aria-label={`${codeLabel} ${code}`}>
          {code}
        </p>
      ) : null}
      {time ? <p className={styles.ticketTime}>{time}</p> : null}
      {children}
      {rows.length ? <SummaryList className={styles.ticketRows} items={rows} /> : null}
      {orderLine ? <p className={styles.small}>{orderLine}</p> : null}
    </section>
  );
}

/** 「合計」 row with the amount at 22/30 bold. */
export function FoodTotal({ amount, label = '合計' }: { amount: string; label?: string }) {
  return (
    <p className={styles.total}>
      <span>{label}</span>
      <span className={styles.totalAmount}>{amount}</span>
    </p>
  );
}

export { styles as foodKitStyles };
