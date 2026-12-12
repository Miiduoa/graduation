'use client';

import { useId, useMemo, useState } from 'react';
import { formatClock } from '@campus/shared/src/pickNextAction';
import { classDate } from '@campus/shared/src/timetable/classExceptions';
import { usePersonalImportScope } from '@/lib/usePersonalImports';
import { usePersonalTodayRecords } from '@/lib/usePersonalTodayRecords';
import { Button } from '@/components/ui/Button';
import { Input } from '@/components/ui/Input';
import { findFoodPickupSlots, type FoodPickupSlot } from './foodPickupSlots';
import styles from './FoodPickupSchedule.module.css';

type Props = {
  accountId: string;
  schoolId: string;
  pickup: string;
  now: number;
  disabled: boolean;
  onSelect(value: string): void;
  initiallyExpanded?: boolean;
  onBack?(): void;
};

/** Pre-order schedule selection. A chosen slot only fills the menu's pickup field. */
export function FoodPickupSchedule(props: Props) {
  const [expanded, setExpanded] = useState(props.initiallyExpanded ?? false);
  const regionId = useId();
  if (!expanded)
    return (
      <Button
        type="button"
        disabled={props.disabled}
        aria-expanded={false}
        aria-controls={regionId}
        onClick={() => setExpanded(true)}
      >
        依課表找取餐時間
      </Button>
    );
  const back = props.onBack ?? (() => setExpanded(false));
  return (
    <div id={regionId} className={styles.page}>
      <PickupScheduleScope {...props} onBack={back} />
    </div>
  );
}

function PickupScheduleScope(props: Props & { onBack(): void }) {
  const context = usePersonalImportScope();
  const matches =
    !!props.schoolId &&
    props.schoolId !== 'personal' &&
    context.scope.owner === `platform:${props.accountId}` &&
    context.scope.schoolId === props.schoolId;
  if (context.loading || !matches || !context.canPrepareSchoolDraft)
    return (
      <section className={styles.panel} aria-label="找取餐空檔">
        <Button type="button" variant="ghost" disabled={props.disabled} onClick={props.onBack}>
          返回
        </Button>
        <h2>找取餐空檔</h2>
        <p role="status">
          {context.loading ? '正在確認課表帳號與校園…' : '尚未確認這個帳號與校園的課表。'}
        </p>
      </section>
    );
  return (
    <ScopedPickupSchedule
      key={JSON.stringify([context.scopeKey, props.accountId, props.schoolId])}
      {...props}
    />
  );
}

function ScopedPickupSchedule(props: Props & { onBack(): void }) {
  const data = usePersonalTodayRecords();
  const [minutes, setMinutes] = useState(15);
  const [date, setDate] = useState(() =>
    props.pickup ? props.pickup.slice(0, 10) : classDate(new Date(props.now)),
  );
  const [selectionError, setSelectionError] = useState('');
  const [reselecting, setReselecting] = useState(false);
  const [observedPickup, setObservedPickup] = useState(props.pickup);
  if (observedPickup !== props.pickup) {
    setObservedPickup(props.pickup);
    setReselecting(false);
  }
  const records = useMemo(
    () => [...data.imported.records, ...(data.manual ?? [])],
    [data.imported.records, data.manual],
  );
  const current =
    !data.context.loading &&
    data.context.canPrepareSchoolDraft &&
    data.context.scope.owner === `platform:${props.accountId}` &&
    data.schoolId === props.schoolId &&
    data.context.scope.schoolId === props.schoolId;
  const ready =
    current && data.loaded && data.imported.ready && data.manual !== null && !data.error;
  const options = {
    records,
    schoolId: props.schoolId,
    now: props.now,
    date,
    durationMinutes: minutes,
    pickup: props.pickup.slice(0, 10) === date ? props.pickup : '',
  };
  const result = ready ? findFoodPickupSlots(options) : null;
  const conflict = result?.status === 'ready' && result.overlaps && !reselecting;

  function refresh() {
    if (props.disabled) return;
    setReselecting(true);
    setSelectionError('');
    data.retry();
  }
  function select(slot: FoodPickupSlot, checkedAt: number) {
    if (!ready || props.disabled) return;
    const fresh = findFoodPickupSlots({ ...options, now: checkedAt });
    if (fresh.status !== 'ready' || !fresh.slots.some((value) => value.value === slot.value)) {
      setSelectionError('時段已更新，請重新選擇取餐時間。');
      return;
    }
    setSelectionError('');
    props.onSelect(slot.value);
  }
  const today = classDate(new Date(props.now));
  const lastDate = classDate(new Date(props.now + 6 * 86_400_000));
  return (
    <section className={styles.panel} aria-label="課表與行程取餐空檔">
      <header className={styles.header}>
        <Button
          type="button"
          variant="ghost"
          disabled={props.disabled}
          onClick={conflict ? () => setReselecting(true) : props.onBack}
        >
          返回
        </Button>
        <h2>{conflict ? '重新確認取餐時間' : '找取餐空檔'}</h2>
      </header>
      {conflict ? (
        <section className={styles.card} aria-label="取餐時間已變更">
          <h3>原選擇 · {props.pickup.slice(11, 16)}</h3>
          <p className={styles.warning} role="status">
            這個空檔已變更
          </p>
          <p>所選時間與課表、行程或前後預留時間重疊。請重新選擇。</p>
          <Button type="button" variant="primary" disabled={props.disabled} onClick={refresh}>
            重新讀取課表與行程
          </Button>
        </section>
      ) : (
        <>
          <section className={styles.card} aria-label="取餐時間">
            <h3>取餐時間</h3>
            <Input
              label="日期"
              type="date"
              min={today}
              max={lastDate}
              value={date}
              disabled={props.disabled}
              onChange={(event) => {
                setDate(event.target.value);
                setSelectionError('');
                setReselecting(true);
              }}
            />
            <div className={styles.durations} role="group" aria-label="預留取餐時間">
              {[15, 30, 45].map((value) => (
                <Button
                  key={value}
                  type="button"
                  variant={minutes === value ? 'primary' : 'outline'}
                  className={minutes === value ? undefined : styles.outline}
                  disabled={props.disabled}
                  aria-pressed={minutes === value}
                  onClick={() => {
                    setMinutes(value);
                    setSelectionError('');
                  }}
                >
                  {value} 分鐘
                </Button>
              ))}
            </div>
          </section>
          <section className={styles.card} aria-label="符合課表的空檔">
            <h3>符合課表的空檔</h3>
            {data.error ? (
              <p role="alert" className={styles.error}>
                課表或個人行程暫時讀不到。
              </p>
            ) : !ready ? (
              <p role="status">正在核對課表與個人行程…</p>
            ) : result?.status === 'missing-timetable' ? (
              <p role="status">尚未有可核對的本學期課表。</p>
            ) : result?.status === 'incomplete' ? (
              <p role="status">課表或個人行程的時間尚未完整，請先至課表與行事曆補齊。</p>
            ) : result?.status === 'invalid-date' ? (
              <p role="status">請選擇今天起七天內的取餐日期。</p>
            ) : result?.status === 'ready' ? (
              <>
                {result.overlaps && (
                  <p role="status" className={styles.error}>
                    原選擇與課表、行程或前後預留時間重疊，請重新選擇。
                  </p>
                )}
                {result.slots.length ? (
                  <ul className={styles.choices}>
                    {result.slots.map((slot, index) => (
                      <li key={slot.value}>
                        <Button
                          type="button"
                          variant={index === 0 ? 'primary' : 'outline'}
                          disabled={props.disabled}
                          className={index === 0 ? undefined : styles.outline}
                          aria-pressed={props.pickup === slot.value}
                          aria-label={`改成 ${date} ${formatClock(slot.startAt)} 取餐，預留 ${minutes} 分鐘`}
                          onClick={() => select(slot, Date.now())}
                        >
                          {formatClock(slot.startAt)}–{formatClock(slot.endAt)}
                        </Button>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p role="status">這天 08:00–22:00 沒有符合預留時間的空檔。</p>
                )}
              </>
            ) : null}
            {selectionError && (
              <p role="alert" className={styles.error}>
                {selectionError}
              </p>
            )}
          </section>
          <section className={styles.card} aria-label="繼續點餐">
            <h3>繼續點餐</h3>
            <Button
              type="button"
              variant="outline"
              className={styles.outline}
              disabled={props.disabled || !data.loaded}
              onClick={refresh}
            >
              重新讀取課表與行程
            </Button>
          </section>
        </>
      )}
    </section>
  );
}
