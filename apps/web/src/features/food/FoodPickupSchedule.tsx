'use client';

import { useId, useMemo, useState } from 'react';
import { formatClock } from '@campus/shared/src/pickNextAction';
import { classDate } from '@campus/shared/src/timetable/classExceptions';
import { usePersonalImportScope } from '@/lib/usePersonalImports';
import { usePersonalTodayRecords } from '@/lib/usePersonalTodayRecords';
import { Button } from '@/components/ui/Button';
import { Select } from '@/components/ui/Input';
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

export function FoodPickupSchedule(props: Props) {
  const [expanded, setExpanded] = useState(props.initiallyExpanded ?? false);
  const regionId = useId();
  return (
    <div className={styles.panel}>
      <Button
        disabled={props.disabled}
        aria-expanded={expanded}
        aria-controls={regionId}
        onClick={() => {
          if (expanded && props.onBack) props.onBack();
          else setExpanded((value) => !value);
        }}
      >
        {expanded ? '收起取餐空檔' : '依課表找取餐時間'}
      </Button>
      {expanded && (
        <div id={regionId} className={styles.panel}>
          <PickupScheduleScope {...props} />
        </div>
      )}
    </div>
  );
}

function PickupScheduleScope(props: Props) {
  const context = usePersonalImportScope();
  const matches =
    !!props.schoolId &&
    props.schoolId !== 'personal' &&
    context.scope.owner === `platform:${props.accountId}` &&
    context.scope.schoolId === props.schoolId;
  if (context.loading) return <p role="status">正在確認課表帳號與校園…</p>;
  if (!matches || !context.canPrepareSchoolDraft)
    return <p role="status">尚未確認這個帳號與校園的課表。</p>;
  return (
    <ScopedPickupSchedule
      key={JSON.stringify([context.scopeKey, props.accountId, props.schoolId])}
      {...props}
    />
  );
}

function ScopedPickupSchedule(props: Props) {
  const data = usePersonalTodayRecords();
  const [minutes, setMinutes] = useState('15');
  const [selectionError, setSelectionError] = useState('');
  const date = props.pickup ? props.pickup.slice(0, 10) : classDate(new Date(props.now));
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
    durationMinutes: Number(minutes),
    pickup: props.pickup,
  };
  const result = ready ? findFoodPickupSlots(options) : null;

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

  return (
    <section className={styles.panel} aria-label="課表與行程取餐空檔">
      <Select
        label="預留取餐時間"
        value={minutes}
        disabled={props.disabled}
        options={[15, 30, 45].map((value) => ({ value: String(value), label: `${value} 分鐘` }))}
        onChange={(event) => {
          setMinutes(event.target.value);
          setSelectionError('');
        }}
      />
      {data.error ? (
        <div role="alert" className={styles.panel}>
          <p className={styles.error}>課表或個人行程暫時讀不到。</p>
          <Button disabled={props.disabled} onClick={data.retry}>
            重新讀取課表與行程
          </Button>
        </div>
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
          {result.overlaps && <p role="status">所選取餐時間與課表、行程或前後 10 分鐘重疊。</p>}
          {result.slots.length ? (
            <ul className={styles.choices}>
              {result.slots.map((slot) => (
                <li key={slot.value}>
                  <Button
                    disabled={props.disabled}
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
  );
}
