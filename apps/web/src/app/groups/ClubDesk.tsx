'use client';

import { useState } from 'react';
import type { ClubPortalView } from '@campus/shared/src/clubPortal';
import { taipeiDayKey } from '@campus/shared/src/taipeiTime';
import styles from './ClubDesk.module.css';

type Event = NonNullable<ClubPortalView['events']>[number];
const time = new Intl.DateTimeFormat('zh-TW', {
  timeZone: 'Asia/Taipei', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
});

function period(event: Event) {
  const date = (at: number) => taipeiDayKey(at)?.slice(5).replace('-', '/');
  return date(event.startsAt) + ' ' + time.format(event.startsAt) + '–' +
    (taipeiDayKey(event.startsAt) === taipeiDayKey(event.endsAt) ? '' : date(event.endsAt) + ' ') +
    time.format(event.endsAt);
}

function phase(event: Event, clock: number) {
  if (clock > event.endsAt) return '已結束';
  if (clock >= event.startsAt) return '簽到中';
  if (clock >= event.registrationDeadline) return '報名截止';
  return event.registered >= event.capacity ? '名額已滿' : '報名中';
}

export function ClubDesk({ events, clock }: { events: Event[]; clock: number }) {
  const [search, setSearch] = useState('');
  const query = search.trim().toLocaleLowerCase('zh-TW');
  const upcoming = events.filter((event) => event.endsAt >= clock)
    .sort((a, b) => a.startsAt - b.startsAt)
    .filter((event) => [event.title, event.location, phase(event, clock)]
      .some((value) => value?.toLocaleLowerCase('zh-TW').includes(query)));
  return (
    <section className={styles.desk} aria-label="社團工作台">
      <h2>社團工作台</h2>
      <nav aria-label="社團管理工作">
        <a href="#club-events">活動與報名</a>
        <a href="#club-members">社員</a>
        <a href="#club-export">紀錄與匯出</a>
        <a href="#club-profile">設定</a>
      </nav>
      <div className={styles.bar}>
        <h3>近期活動</h3>
        <input type="search" aria-label="搜尋近期活動" placeholder="活動、地點或報名狀態"
          maxLength={100} value={search} onChange={(event) => setSearch(event.target.value)} />
        <a className="btn primary" href="#club-create">新增活動</a>
      </div>
      {upcoming.length ? (
        <table aria-label="近期活動">
          <thead><tr><th>活動</th><th>時間</th><th>報名狀態</th><th>工作</th></tr></thead>
          <tbody>
            {upcoming.map((event) => (
              <tr key={event.id}>
                <th scope="row">{event.title}</th>
                <td>{period(event)}<div>{event.location}</div></td>
                <td><span className={styles.badge}>{phase(event, clock)}</span></td>
                <td><a href={'#club-event-' + encodeURIComponent(event.id)}>報名與簽到</a></td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : <p>{query ? '找不到符合的近期活動。' : '目前沒有近期活動。'}</p>}
    </section>
  );
}
