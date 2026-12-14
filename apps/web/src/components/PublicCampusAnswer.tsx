'use client';

import { useEffect, useId, useMemo, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { campusServiceHref, useCampusNavigationSearch } from '@/lib/campusNavigation';
import {
  publicBusBoard,
  resolvePublicCampusQuestion,
  type PublicCampusPlace,
} from '@/lib/publicCampusAnswer';
import {
  TRANSIT_FRESHNESS_MS,
  campusUpdatedLabel,
  queryTransit,
  type TransitArrival,
} from '@/lib/transit';
import { AssistantReplyAnchor, AssistantReplyLink } from './AssistantReplyLink';
import styles from './PublicCampusAnswer.module.css';

/**
 * A direct answer from public campus data, shown before any sign-in prompt or
 * service shortcut. It renders nothing for questions it cannot answer.
 */
export function PublicCampusAnswer({ phrase, schoolId }: { phrase: string; schoolId: string }) {
  const question = useMemo(() => resolvePublicCampusQuestion(phrase, schoolId), [phrase, schoolId]);
  if (!question) return null;
  if (question.kind === 'bus') {
    return (
      <BusAnswer
        key={question.schoolId}
        schoolId={question.schoolId}
        stopName={question.stopName}
      />
    );
  }
  if (question.kind === 'place') return <PlaceAnswer places={question.places} />;
  return <LibraryHoursAnswer libraryName={question.libraryName} hoursUrl={question.hoursUrl} />;
}

/** Drawn here because the shared icon set names this arrow differently across open redesigns. */
function Chevron() {
  return (
    <svg
      width="16"
      height="16"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      <path d="m9 6 6 6-6 6" />
    </svg>
  );
}

type BusState =
  | { status: 'loading' }
  | { status: 'ready'; arrivals: TransitArrival[]; fetchedAt: string }
  | { status: 'unavailable' };

function BusAnswer({ schoolId, stopName }: { schoolId: string; stopName: string }) {
  const titleId = useId();
  const params = useSearchParams();
  const busHref = campusServiceHref('/bus', useCampusNavigationSearch(params));
  const [state, setState] = useState<BusState>({ status: 'loading' });
  const [clock, setClock] = useState(() => Date.now());
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let cancelled = false;
    const controller = new AbortController();
    // A request that never answers ends as "unavailable" instead of loading forever.
    const timeout = window.setTimeout(() => controller.abort(), 20_000);
    queryTransit({ action: 'campus-next', schoolId }, controller.signal)
      .then((result) => {
        if (cancelled) return;
        setClock(Date.now());
        setState(
          result.status === 'ready' && result.kind === 'arrivals' && !result.stale
            ? { status: 'ready', arrivals: result.arrivals, fetchedAt: result.fetchedAt }
            : { status: 'unavailable' },
        );
      })
      .catch(() => {
        if (!cancelled) setState({ status: 'unavailable' });
      })
      .finally(() => window.clearTimeout(timeout));
    return () => {
      cancelled = true;
      controller.abort();
      window.clearTimeout(timeout);
    };
  }, [schoolId, attempt]);

  useEffect(() => {
    // Minutes count down between reads; a new read every minute keeps them honest.
    const tick = window.setInterval(() => setClock(Date.now()), 15_000);
    const refresh = window.setInterval(() => {
      if (document.visibilityState === 'visible' && navigator.onLine)
        setAttempt((value) => value + 1);
    }, 60_000);
    return () => {
      window.clearInterval(tick);
      window.clearInterval(refresh);
    };
  }, []);

  const fetched = state.status === 'ready' ? Date.parse(state.fetchedAt) : NaN;
  const fresh =
    Number.isFinite(fetched) && fetched <= clock + 30_000 && clock - fetched < TRANSIT_FRESHNESS_MS;
  const board = state.status === 'ready' && fresh ? publicBusBoard(state.arrivals, clock) : null;

  return (
    <section className={styles.answer} aria-labelledby={titleId}>
      <div className={styles.heading}>
        <h3 id={titleId}>下一班公車</h3>
        <span className={styles.place}>{stopName}站</span>
      </div>
      {state.status === 'loading' ? (
        <p role="status" className={styles.note}>
          正在查下一班公車…
        </p>
      ) : board?.status === 'rows' ? (
        <>
          <ul className={styles.rows}>
            {board.rows.map((row) => (
              <li key={row.key}>
                <span className={styles.route}>{row.route}</span>
                <span className={styles.direction}>{row.heading}</span>
                <strong className={row.kind === 'soon' ? styles.soon : styles.eta}>
                  {row.eta}
                </strong>
              </li>
            ))}
          </ul>
          <p className={styles.note}>
            {state.status === 'ready' ? campusUpdatedLabel(state.fetchedAt, clock) : ''}
          </p>
        </>
      ) : board?.status === 'ended' ? (
        <p role="status" className={styles.note}>
          今天的公車已經收班。
        </p>
      ) : (
        <p role="status" className={styles.note}>
          現在查不到即時到站。
        </p>
      )}
      <div className={styles.links}>
        <AssistantReplyLink href={busHref} className={styles.link}>
          {board?.status === 'rows' ? '看全部班次' : '到公車頁查時刻'}
          <Chevron />
        </AssistantReplyLink>
        {state.status === 'unavailable' && (
          <button
            type="button"
            className={styles.retry}
            onClick={() => {
              setState({ status: 'loading' });
              setAttempt((value) => value + 1);
            }}
          >
            再查一次
          </button>
        )}
      </div>
    </section>
  );
}

function PlaceAnswer({ places }: { places: PublicCampusPlace[] }) {
  const titleId = useId();
  const [first] = places;
  if (places.length === 1) {
    return (
      <section className={styles.answer} aria-labelledby={titleId}>
        <div className={styles.heading}>
          <h3 id={titleId}>{first.name}</h3>
          <span className={styles.place}>{first.category}</span>
        </div>
        {first.walkMinutes !== null && (
          <p className={styles.note}>從校門口走路約 {first.walkMinutes} 分鐘（直線估算）</p>
        )}
        <div className={styles.links}>
          <AssistantReplyLink href={first.mapHref} className={styles.link}>
            在地圖上看
            <Chevron />
          </AssistantReplyLink>
        </div>
      </section>
    );
  }
  return (
    <section className={styles.answer} aria-labelledby={titleId}>
      <div className={styles.heading}>
        <h3 id={titleId}>找到 {places.length} 個地點</h3>
      </div>
      <ul className={styles.places}>
        {places.map((place) => (
          <li key={place.id}>
            <AssistantReplyLink href={place.mapHref} className={styles.placeLink}>
              <span>
                <strong>{place.name}</strong>
                <span className={styles.place}>
                  {place.category}
                  {place.walkMinutes !== null ? ` · 走路約 ${place.walkMinutes} 分鐘` : ''}
                </span>
              </span>
              <Chevron />
            </AssistantReplyLink>
          </li>
        ))}
      </ul>
    </section>
  );
}

function LibraryHoursAnswer({ libraryName, hoursUrl }: { libraryName: string; hoursUrl: string }) {
  const titleId = useId();
  const params = useSearchParams();
  const libraryHref = campusServiceHref('/library', useCampusNavigationSearch(params));
  return (
    <section className={styles.answer} aria-labelledby={titleId}>
      <div className={styles.heading}>
        <h3 id={titleId}>{libraryName}</h3>
        <span className={styles.place}>開館時間</span>
      </div>
      <p className={styles.reply} role="status">
        我這裡沒有開館時間資料，館方公布的時間在官網。
      </p>
      <div className={styles.links}>
        <AssistantReplyAnchor
          href={hoursUrl}
          target="_blank"
          rel="noopener noreferrer"
          className={styles.link}
        >
          看開館時間
          <span aria-hidden="true"> ↗</span>
          <span className={styles.srOnly}>（另開分頁）</span>
        </AssistantReplyAnchor>
        <AssistantReplyLink href={libraryHref} className={styles.secondaryLink}>
          查館藏
        </AssistantReplyLink>
      </div>
    </section>
  );
}
