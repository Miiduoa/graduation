import { taipeiDayKey } from '@campus/shared/src/taipeiTime';
import type { CampusEvent } from '@/lib/campusEvents';
import { formatCampusEventDateTime } from './eventPresentation';
import styles from './events.module.css';

const clock = new Intl.DateTimeFormat('zh-TW', {
  timeZone: 'Asia/Taipei', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
});
const weekday = new Intl.DateTimeFormat('zh-TW', { timeZone: 'Asia/Taipei', weekday: 'long' });

export function eventDayLabel(start: string, format: 'tile' | 'weekday' | 'short' | 'full') {
  if (!Number.isFinite(Date.parse(start))) return '';
  const day = taipeiDayKey(start);
  if (!day) return '';
  const date = day.slice(5).replace('-', format === 'tile' ? '.' : '/');
  if (format === 'tile' || format === 'short') return date;
  const dayName = weekday.format(new Date(start));
  return format === 'weekday' ? dayName.slice(-1) : date + ' ' + dayName;
}

export function EventTime({ event }: { event: CampusEvent }) {
  if (!Number.isFinite(Date.parse(event.startsAt))) return <>時間未提供</>;
  const end = event.endsAt;
  return (
    <>
      <time dateTime={event.startsAt}>{clock.format(new Date(event.startsAt))}</time>
      {end && Number.isFinite(Date.parse(end)) && (
        <>–<time dateTime={end}>{taipeiDayKey(event.startsAt) === taipeiDayKey(end)
          ? clock.format(new Date(end)) : formatCampusEventDateTime(end)}</time></>
      )}
    </>
  );
}

export function EventFacts({ event, free, deadline }: {
  event: CampusEvent; free?: boolean; deadline?: string;
}) {
  const date = eventDayLabel(event.startsAt, 'full');
  return (
    <dl className={styles.facts}>
      {date && <div><dt>日期</dt><dd>{date}</dd></div>}
      <div><dt>時間</dt><dd><EventTime event={event} /></dd></div>
      <div><dt>地點</dt><dd>{event.location?.trim() || '地點待公告'}</dd></div>
      {deadline && <div><dt>報名截止</dt><dd>
        {Number.isFinite(Date.parse(deadline))
          ? <time dateTime={deadline}>{eventDayLabel(deadline, 'short')} {clock.format(new Date(deadline))}</time>
          : '時間未提供'}
      </dd></div>}
      {event.capacity != null && <div><dt>名額</dt><dd>{event.capacity} 人</dd></div>}
      {event.fee != null || free ? (
        <div><dt>費用</dt><dd>{event.fee ? event.fee.toLocaleString('zh-TW') + ' 元' : '免費'}</dd></div>
      ) : null}
    </dl>
  );
}
