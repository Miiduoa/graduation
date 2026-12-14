'use client';

import Link from 'next/link';
import { useCallback, useEffect, useRef, useState } from 'react';
import { EventFacts } from './EventFacts';
import { NuniNextStep } from '@/components/NuniNextStep';
import { loadCampusEvent, type CampusEvent, type CampusEventSource } from '@/lib/campusEvents';
import { buildCampusEventCalendar, canExportCampusEvent } from '@/lib/campusEventCalendar';
import { campusEventPhase, campusEventPhaseLabel } from '@campus/shared/src/campusEventTime';
import { campusEventDetailPath } from '@campus/shared/src/campusEventLinks';
import { useCampusEventShortlist, toSavedCampusEvent } from '@/lib/campusEventShortlist';
import { useEventClock } from './useEventClock';
import { CampusEventSaveButton, CampusEventShortlistFeedback } from './CampusEventSaveButton';
import { EventRegistrationPanel } from './EventRegistrationPanel';
import {
  buildCalendarCampusEventsHref,
  buildCampusEventDetailHref,
  buildCampusEventListHref,
  campusEventNextStep,
  EVENT_ARRIVAL_WINDOW_MS,
  campusEventSourceLabel,
  campusEventMapHref,
  isCampusEventSource,
  userFacingCampusEventError,
  type CampusEventFilters,
  type CampusEventListHost,
} from './eventPresentation';
import styles from './events.module.css';

type LoadState =
  | { status: 'loading'; schoolId: string; id: string; source: CampusEventSource }
  | { status: 'failed'; schoolId: string; id: string; source: CampusEventSource; message: string }
  | {
      status: 'ready';
      schoolId: string;
      id: string;
      source: CampusEventSource;
      event: CampusEvent | null;
    }
  | { status: 'invalid-source'; schoolId: string; id: string };

function detailForRequest(
  state: LoadState,
  schoolId: string,
  id: string,
  source: CampusEventSource | null,
): LoadState {
  if (!source) return { status: 'invalid-source', schoolId, id };
  return state.status !== 'invalid-source' &&
    state.schoolId === schoolId &&
    state.id === id &&
    state.source === source
    ? state
    : { status: 'loading', schoolId, id, source };
}

export function EventDetail({
  schoolId,
  schoolSearch,
  eventId,
  sourceParam,
  listFilters,
  listHost = 'events',
}: {
  schoolId: string;
  schoolSearch: string;
  eventId: string;
  sourceParam: string | undefined;
  listFilters?: CampusEventFilters;
  /** The list this detail was opened from; the back link returns there. */
  listHost?: CampusEventListHost;
}) {
  const source = isCampusEventSource(sourceParam) ? sourceParam : null;
  const [state, setState] = useState<LoadState>(() =>
    source
      ? { status: 'loading', schoolId, id: eventId, source }
      : { status: 'invalid-source', schoolId, id: eventId },
  );
  const noticeScope = JSON.stringify([schoolId, eventId, source]);
  const [noticeState, setNoticeState] = useState({ scope: noticeScope, message: '' });
  const notice = noticeState.scope === noticeScope ? noticeState.message : '';
  const setNotice = (message: string) => setNoticeState({ scope: noticeScope, message });
  const generation = useRef(0);
  const mounted = useRef(false);
  const view = detailForRequest(state, schoolId, eventId, source);
  const loadedEvent = view.status === 'ready' ? view.event : null;
  const now = useEventClock(loadedEvent?.calendarTime ?? loadedEvent ?? undefined, EVENT_ARRIVAL_WINDOW_MS);
  const listHref =
    listHost === 'calendar'
      ? buildCalendarCampusEventsHref(schoolSearch, listFilters)
      : buildCampusEventListHref(schoolSearch, listFilters);
  const listLabel =
    listHost === 'calendar' ? '回到行事曆' : listFilters?.saved ? '回到收藏活動' : '回到活動列表';
  const shortlist = useCampusEventShortlist(schoolId);
  const backLink = useRef<HTMLAnchorElement>(null);
  const returnPath = source
    ? buildCampusEventDetailHref(eventId, source, schoolSearch, listFilters, listHost)
    : listHref;

  const load = useCallback(() => {
    if (!source) {
      return Promise.resolve();
    }
    const request = ++generation.current;
    return loadCampusEvent(schoolId, eventId, source).then(
      (event) => {
        if (!mounted.current || request !== generation.current) return;
        setState({ status: 'ready', schoolId, id: eventId, source, event });
      },
      (error) => {
        if (!mounted.current || request !== generation.current) return;
        setState({
          status: 'failed',
          schoolId,
          id: eventId,
          source,
          message: userFacingCampusEventError(error, '暫時無法讀取這場活動，請稍後再試。'),
        });
      },
    );
  }, [schoolId, eventId, source]);

  function reload() {
    if (source) setState({ status: 'loading', schoolId, id: eventId, source });
    void load();
  }

  useEffect(() => {
    mounted.current = true;
    void load();
    return () => {
      mounted.current = false;
      generation.current += 1;
    };
  }, [load]);

  async function shareLink(native = false) {
    if (!source || !loadedEvent) return;
    const request = generation.current;
    const url = new URL(
      campusEventDetailPath({ id: eventId, schoolId, source }),
      window.location.origin,
    );
    setNotice('');
    try {
      if (native && typeof navigator.share === 'function') {
        await navigator.share({ title: loadedEvent.title, url: url.href });
        return;
      }
      await navigator.clipboard.writeText(url.href);
      if (mounted.current && request === generation.current) setNotice('已複製活動連結。');
    } catch (error) {
      if (error instanceof DOMException && error.name === 'AbortError') return;
      if (mounted.current && request === generation.current) {
        setNotice(native ? '暫時無法分享，請改用複製連結。' : '複製失敗，請從網址列複製連結。');
      }
    }
  }

  function downloadCalendar() {
    if (view.status !== 'ready' || !view.event || !source) return;
    setNotice('');
    let url: string | undefined;
    const anchor = document.createElement('a');
    try {
      const detailUrl = new URL(campusEventDetailPath(view.event), window.location.origin);
      const calendar = buildCampusEventCalendar(view.event, detailUrl.href);
      url = URL.createObjectURL(new Blob([calendar.content], { type: 'text/calendar;charset=utf-8' }));
      anchor.href = url;
      anchor.download = calendar.filename;
      anchor.hidden = true;
      document.body.append(anchor);
      anchor.click();
      setNotice(calendar.hasEndTime
        ? '行事曆檔案已備妥，開啟下載的檔案即可加入；活動報名請另行完成。'
        : '行事曆檔案已備妥。活動未提供結束時間，加入行事曆後請確認活動長度；報名請另行完成。');
    } catch {
      setNotice('暫時無法下載行事曆，請稍後再試。');
    } finally {
      anchor.remove();
      // Give the browser time to start the user-requested download before releasing the blob.
      const downloadUrl = url;
      if (downloadUrl) window.setTimeout(() => URL.revokeObjectURL(downloadUrl), 1_000);
    }
  }

  if (view.status === 'invalid-source') {
    return (
      <section className={styles.status} role="alert">
        <h2>無法開啟此活動</h2>
        <p>請返回活動列表，重新選擇活動。</p>
        <Link className="btn" href={listHref}>
          {listLabel}
        </Link>
      </section>
    );
  }

  if (view.status === 'loading') {
    return (
      <p className={styles.status} role="status">
        正在讀取活動…
      </p>
    );
  }

  if (view.status === 'failed') {
    return (
      <section className={styles.status} role="alert">
        <h2>活動讀取失敗</h2>
        <p>{view.message}</p>
        <button type="button" className="btn" onClick={reload}>
          重新讀取
        </button>
        <Link className="btn" href={listHref}>
          {listLabel}
        </Link>
      </section>
    );
  }

  if (!view.event) {
    const stored = shortlist.items.find((item) => item.id === eventId && item.source === source);
    const savedCopy = stored ? toSavedCampusEvent(stored) : null;
    return (
      <section className={styles.status}>
        <h2>這場活動無法開啟</h2>
        <p>活動已移除，或不屬於目前學校。</p>
        {savedCopy ? (
          <>
            <p>此活動仍在這個裝置的收藏中，可先移除。</p>
            <button type="button" className="btn" aria-disabled={shortlist.isBusy(savedCopy) ? 'true' : undefined}
              onClick={() => {
                if (shortlist.isBusy(savedCopy)) return;
                void shortlist.toggle(savedCopy, false).then((result) => {
                  if (result === 'done') backLink.current?.focus();
                });
              }}>
              取消收藏<span className={styles.srOnly}>「{savedCopy.title}」</span>
            </button>
          </>
        ) : null}
        <CampusEventShortlistFeedback shortlist={shortlist} />
        <Link ref={backLink} className="btn" href={listHref}>
          {listLabel}
        </Link>
      </section>
    );
  }

  const event = view.event;
  const eventTime = event.calendarTime ?? event;
  const nextStep = campusEventNextStep(event, now);
  const phase = campusEventPhase(eventTime, now);
  const mapHref = campusEventMapHref(event);
  return (
    <article className={styles.detail}>
      <header className={styles.detailHeader}>
        <h2 id="event-information" tabIndex={-1}>{event.title}</h2>
        {event.organizer && <p>{event.organizer}</p>}
      </header>
      <div className={styles.meta}>
        <span className={styles.phase} data-phase={phase}>{campusEventPhaseLabel(phase)}</span>
        <span>{campusEventSourceLabel(event.source)}</span>
      </div>
      <EventFacts event={event} deadline={event.registrationDeadline} />
      {event.description && (
        <section className={styles.about}>
          <h3 className={styles.srOnly}>活動內容</h3><p className={styles.body}>{event.description}</p>
        </section>
      )}
      <EventRegistrationPanel key={JSON.stringify([event.schoolId, event.source, event.id])} event={event} returnPath={returnPath} />
      {mapHref && mapHref !== nextStep?.href && <Link href={mapHref} className="btn">查看活動位置</Link>}
      {nextStep && (
        <NuniNextStep reason={nextStep.reason}>
          <Link className="btn" href={nextStep.href}>{nextStep.label}</Link>
        </NuniNextStep>
      )}
      <div className={styles.detailActions}>
        <Link className="btn" href={listHref}>
          {listLabel}
        </Link>
        <CampusEventSaveButton event={event} shortlist={shortlist} showHint />
        {typeof navigator.share === 'function' && (
          <button type="button" className="btn" onClick={() => void shareLink(true)}>
            分享校園活動
          </button>
        )}
        <button type="button" className="btn" onClick={() => void shareLink()}>
          複製連結
        </button>
        <button type="button" className="btn" disabled={!canExportCampusEvent(event)}
          onClick={downloadCalendar} aria-describedby="event-calendar-note">
          加入行事曆
        </button>
        <button type="button" className="btn" onClick={reload}>
          重新讀取
        </button>
      </div>
      <CampusEventShortlistFeedback shortlist={shortlist} />
      <p id="event-calendar-note" className={styles.notice}>
        {canExportCampusEvent(event)
          ? '下載活動行事曆檔案後，可加入你慣用的行事曆。時間異動請回到此頁確認。'
          : '活動時間待公告，提供開始時間後即可加入行事曆。'}
      </p>
      {notice ? (
        <p className={styles.notice} role="status">
          {notice}
        </p>
      ) : null}
    </article>
  );
}
