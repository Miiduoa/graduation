'use client';

import {
  useCallback,
  useEffect,
  useId,
  useRef,
  useState,
  type Dispatch,
  type SetStateAction,
} from 'react';
import { useSearchParams } from 'next/navigation';
import { buildPersonalToday } from '@campus/shared/src/imports/today';
import { answerPublicCourseQuestion } from '@campus/shared/src/publicCourseAssistantClient';
import { AssistantReplyAnchor, AssistantReplyLink, useAssistantLinkNavigation } from '@/components/AssistantReplyLink';
import { CampusIcon } from '@/components/CampusIcon';
import { LoginLink } from '@/components/LoginLink';
import { PublicCourseAssistantResult } from '@/components/PublicCourseAssistantResult';
import { SchoolQuickPicker } from '@/components/SchoolQuickPicker';
import { VoiceDictationButton } from '@/components/VoiceDictationButton';
import { fetchCafeteriaCatalog } from '@/lib/cafeteriaCatalog';
import { useCampusNavigationSearch } from '@/lib/campusNavigation';
import { queryTransit } from '@/lib/transit';
import { useCampusBrowseContext } from '@/lib/useCampusBrowseContext';
import { usePersonalTodayRecords } from '@/lib/usePersonalTodayRecords';
import { GUIDE_STARTERS, answerGuideQuestion, type GuideLoaders } from './answer';
import {
  addGuideTurn,
  takePendingGuideQuestion,
  updateGuideTurn,
  useGuideSession,
  type GuideTurn,
} from './session';
import type { GuideBlock, GuideLink, GuideSchedule } from './types';
import styles from './GuideConversation.module.css';

type InlineDraft = { text: string; setText: Dispatch<SetStateAction<string>> };

const DAY_MS = 86_400_000;

/** How long a timetable question waits for the device's records before giving up. */
const SCHEDULE_WAIT_MS = 8_000;

/** Classes saved on this device for the browsing campus; no account is read. */
function useGuideSchedule(): (dayOffset: number) => Promise<GuideSchedule> {
  const personal = usePersonalTodayRecords();
  const latest = useRef(personal);
  const waiting = useRef<Array<() => void>>([]);
  useEffect(() => {
    latest.current = personal;
    if (personal.loaded || personal.error) waiting.current.splice(0).forEach((resume) => resume());
  });
  useEffect(() => {
    const queue = waiting.current;
    return () => queue.splice(0).forEach((resume) => resume());
  }, []);
  return useCallback(async (dayOffset: number): Promise<GuideSchedule> => {
    const settled = () => latest.current.loaded || Boolean(latest.current.error);
    // A question can arrive before the saved timetable has been read. An unread
    // timetable is not an empty one, so wait for it instead of answering "none".
    if (!settled()) {
      await new Promise<void>((resolve) => {
        const timer = setTimeout(resolve, SCHEDULE_WAIT_MS);
        waiting.current.push(() => {
          clearTimeout(timer);
          resolve();
        });
      });
      if (!settled()) return { status: 'unavailable' };
    }
    const { imported, manual, error, schoolId } = latest.current;
    if (error) return { status: 'unavailable' };
    const records = [...imported.records, ...(manual ?? [])].filter(
      (row) => row.kind === 'timetable' && row.schoolId === schoolId,
    );
    if (!records.length) return { status: 'none' };
    try {
      const now = new Date();
      // A later day is read from its first minute so every class counts as upcoming.
      const taipeiDay = new Date(now.getTime() + 8 * 3_600_000 + dayOffset * DAY_MS).toISOString().slice(0, 10);
      const at = dayOffset === 0 ? now : new Date(`${taipeiDay}T00:00:00+08:00`);
      return {
        status: 'ready',
        classes: buildPersonalToday(records, { schoolId, now: at }).today.map((entry) => ({
          title: entry.row.title,
          startTime: entry.startTime,
          endTime: entry.endTime,
          location: entry.row.location,
          teacher: entry.row.teacher,
          status: entry.status,
        })),
      };
    } catch {
      return { status: 'unavailable' };
    }
  }, []);
}

function GuideLinks({ links }: { links: readonly GuideLink[] }) {
  return (
    <div className={styles.links}>
      {links.map((item) =>
        item.external ? (
          <AssistantReplyAnchor key={item.href} href={item.href} target="_blank" rel="noopener noreferrer">
            {item.label}
            <span className={styles.srOnly}>（另開新分頁）</span>
            <span aria-hidden="true">↗</span>
          </AssistantReplyAnchor>
        ) : (
          <AssistantReplyLink key={item.href} href={item.href}>
            {item.label}
          </AssistantReplyLink>
        ),
      )}
    </div>
  );
}

function GuideBlockView({ block, returnPath }: { block: GuideBlock; returnPath: string }) {
  const navigateLink = useAssistantLinkNavigation();
  switch (block.kind) {
    case 'text':
      return <p className={styles.text}>{block.text}</p>;
    case 'links':
      return <GuideLinks links={block.links} />;
    case 'courses':
      return <PublicCourseAssistantResult read={block.read} />;
    case 'choose-school':
      return <SchoolQuickPicker label="選擇你的學校" />;
    case 'signin':
      return (
        <div className={styles.signin}>
          <p>{block.reason}</p>
          <LoginLink returnPath={returnPath} onNavigateClick={navigateLink} className={styles.signinLink}>
            登入後查看
          </LoginLink>
        </div>
      );
    case 'cards':
      return (
        <div className={styles.cardGroup}>
          {block.title && <h3>{block.title}</h3>}
          <ul className={styles.cards}>
            {block.cards.map((card) => (
              <li key={card.id} className={styles.card}>
                <div className={styles.cardHead}>
                  <strong>{card.title}</strong>
                  {card.tags?.map((tag) => (
                    <span key={tag} className={styles.tag}>{tag}</span>
                  ))}
                </div>
                {card.meta && <p className={styles.meta}>{card.meta}</p>}
                {card.lines?.map((line) => (
                  <p key={line} className={styles.line}>{line}</p>
                ))}
                {card.link && (
                  card.link.external ? (
                    <AssistantReplyAnchor className={styles.cardLink} href={card.link.href} target="_blank" rel="noopener noreferrer">
                      {card.link.label}<span className={styles.srOnly}>：{card.title}（另開新分頁）</span>
                    </AssistantReplyAnchor>
                  ) : (
                    <AssistantReplyLink className={styles.cardLink} href={card.link.href}>
                      {card.link.label}<span className={styles.srOnly}>：{card.title}</span>
                    </AssistantReplyLink>
                  )
                )}
              </li>
            ))}
          </ul>
          {block.note && <p className={styles.note}>{block.note}</p>}
        </div>
      );
    default: {
      const _exhaustive: never = block;
      return _exhaustive;
    }
  }
}

/**
 * The visitor-facing assistant: answers from public campus data and the
 * timetable kept on this device, without an account or a language model.
 */
export function GuideConversation({
  returnPath,
  inlineDraft,
}: {
  returnPath: string;
  inlineDraft?: InlineDraft;
}) {
  const id = useId();
  const session = useGuideSession();
  const campus = useCampusBrowseContext();
  const search = useCampusNavigationSearch(useSearchParams());
  const schedule = useGuideSchedule();
  const navigateLink = useAssistantLinkNavigation();
  const [localText, setLocalText] = useState('');
  const text = inlineDraft?.text ?? localText;
  const setText = inlineDraft?.setText ?? setLocalText;
  const composing = useRef(false);
  const thread = useRef<HTMLDivElement>(null);
  const running = useRef(new Map<number, AbortController>());
  const schoolId = campus.status === 'ready' ? campus.schoolId : null;
  const schoolName = schoolId ? campus.schoolName : '';
  const settled = campus.status !== 'loading';

  const run = useCallback(
    (turn: Pick<GuideTurn, 'id' | 'question'>) => {
      running.current.get(turn.id)?.abort();
      const controller = new AbortController();
      running.current.set(turn.id, controller);
      const loaders: GuideLoaders = {
        cafeterias: fetchCafeteriaCatalog,
        transit: queryTransit,
        schedule,
        courses: (question, school, signal) =>
          answerPublicCourseQuestion({ question, schoolId: school, origin: 'web', signal }),
      };
      answerGuideQuestion(turn.question, {
        schoolId,
        schoolName,
        search,
        now: new Date(),
        signal: controller.signal,
        loaders,
      })
        .then((answer) => {
          if (!controller.signal.aborted) updateGuideTurn(turn.id, { state: 'ready', answer });
        })
        .catch(() => {
          if (!controller.signal.aborted) updateGuideTurn(turn.id, { state: 'error', answer: undefined });
        })
        .finally(() => {
          if (running.current.get(turn.id) === controller) running.current.delete(turn.id);
        });
    },
    [schoolId, schoolName, search, schedule],
  );

  const ask = useCallback(
    (raw: string) => {
      const question = raw.trim();
      if (!question) return;
      run({ id: addGuideTurn(question), question });
    },
    [run],
  );

  // A question typed on the home page is asked once the campus state is known.
  useEffect(() => {
    if (!settled || session.pendingAsk === null) return;
    const pending = takePendingGuideQuestion();
    if (pending) ask(pending);
  }, [settled, session.pendingAsk, ask]);

  // Choosing a campus remounts this panel: pick up unfinished questions, and
  // answer the ones that were only waiting for a campus.
  useEffect(() => {
    if (!settled) return;
    for (const turn of session.turns) {
      if (running.current.has(turn.id)) continue;
      if (turn.state === 'loading') run(turn);
      else if (turn.answer?.needsSchool && schoolId) {
        updateGuideTurn(turn.id, { state: 'loading', answer: undefined });
        run(turn);
      }
    }
  }, [settled, schoolId, session.turns, run]);

  useEffect(() => {
    const active = running.current;
    return () => {
      active.forEach((controller) => controller.abort());
      active.clear();
    };
  }, []);

  const lastId = session.turns.at(-1)?.id;
  const lastState = session.turns.at(-1)?.state;
  useEffect(() => {
    if (lastId === undefined) return;
    thread.current?.querySelector(`[data-guide-turn="${lastId}"]`)
      ?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
  }, [lastId, lastState]);

  const submit = () => {
    if (!text.trim()) return;
    ask(text);
    setText('');
  };
  const empty = session.turns.length === 0;

  return (
    <section className={styles.guide} aria-label="校園助理對話入口">
      {empty && (
        <div className={styles.welcome}>
          <h3>想知道什麼，直接問</h3>
          <p>
            {schoolName
              ? `${schoolName}的餐廳、地點、公車、圖書館，還有你存在這台裝置的課表，都可以問。`
              : '餐廳、地點、公車、圖書館，還有你存在這台裝置的課表，都可以問。'}
          </p>
          <div className={styles.chips} role="group" aria-label="可以這樣問">
            {GUIDE_STARTERS.map((starter) => (
              <button key={starter} type="button" onClick={() => ask(starter)}>
                {starter}
              </button>
            ))}
          </div>
        </div>
      )}
      <div ref={thread} className={styles.thread} role="log" aria-live="polite" aria-label="對話內容">
        {session.turns.map((turn, index) => (
          <article key={turn.id} data-guide-turn={turn.id} className={styles.turn}>
            <p className={styles.question}>
              <span className={styles.srOnly}>你問：</span>
              <span>{turn.question}</span>
            </p>
            <div className={styles.answer}>
              {turn.state === 'loading' && <p className={styles.loading} role="status">正在查…</p>}
              {turn.state === 'error' && (
                <div className={styles.signin}>
                  <p role="alert">這次沒有查成功。</p>
                  <button type="button" className={styles.retry} onClick={() => {
                    updateGuideTurn(turn.id, { state: 'loading' });
                    run(turn);
                  }}>
                    再試一次
                  </button>
                </div>
              )}
              {turn.answer?.blocks.map((block, blockIndex) => (
                <GuideBlockView key={blockIndex} block={block} returnPath={returnPath} />
              ))}
              {turn.state === 'ready' && index === session.turns.length - 1 &&
                !!turn.answer?.followups.length && (
                <div className={styles.chips} role="group" aria-label="接著可以問">
                  {turn.answer.followups.map((followup) => (
                    <button key={followup} type="button" onClick={() => ask(followup)}>
                      {followup}
                    </button>
                  ))}
                </div>
              )}
            </div>
          </article>
        ))}
      </div>
      <div className={styles.dock}>
      <form
        className={styles.composer}
        aria-label="傳送問題"
        onSubmit={(event) => {
          event.preventDefault();
          if (!composing.current) submit();
        }}
      >
        <label className={styles.srOnly} htmlFor={`${id}-question`}>問校園助理</label>
        <textarea
          id={`${id}-question`}
          rows={1}
          maxLength={1000}
          value={text}
          placeholder={empty ? '例如：100 元以內吃什麼？' : '接著問…'}
          onChange={(event) => setText(event.target.value)}
          onCompositionStart={() => { composing.current = true; }}
          onCompositionEnd={() => { composing.current = false; }}
          onKeyDown={(event) => {
            if (event.key !== 'Enter' || event.shiftKey) return;
            if (composing.current || event.nativeEvent.isComposing || event.keyCode === 229) return;
            event.preventDefault();
            submit();
          }}
        />
        <button type="submit" disabled={!text.trim()} aria-label="送出問題">
          <CampusIcon name="arrow" size={18} />
        </button>
      </form>
      </div>
      {/* Below the pinned composer, so a short or zoomed window keeps its room for the answer. */}
      <div className={styles.tools}>
        {/* A transcript only fills the field; the visitor still reads it and sends it. */}
        <VoiceDictationButton onTranscript={(spoken) => setText(spoken.slice(0, 1000))} />
        <p className={styles.account}>
          <LoginLink returnPath={returnPath} onNavigateClick={navigateLink}>
            登入帳號
          </LoginLink>
          後，還能查作業、成績與通知，並請助理代辦事情。
        </p>
      </div>
    </section>
  );
}
