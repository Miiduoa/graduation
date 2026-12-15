import { useEffect, useState, type ReactNode } from 'react';
import { AssistantReplyLink } from '@/components/AssistantReplyLink';
import { formatEventWhen, formatPickup, formatYuan, inAppHref, pageLabel } from './copy';
import { formatTaipeiDateTime } from '@campus/shared/src/taipeiTime';
import { parseAssistantAssignmentSubmissionArgs } from '@campus/shared/src/assistantAssignmentSubmission';
import { courseWorkHrefFromData } from '@/lib/courseWorkLanding';
import {
  canConfirmAction,
  firstUnverifiedCalendarAction,
  priorCalendarActionHint,
  priorCalendarActionsVerified,
} from './execution';
import styles from './AssistantReply.module.css';
import { HoldToConfirm } from './HoldToConfirm';
import { assistantActionDisplayStatus } from './taskPresentation';
import type { V2ActionState, V2ActionStates, V2Card } from './types';

// Unknown tool names cannot be reviewed as a generic page action.
// The server independently verifies signed tokens and current authorization.
function supportedCard(card: V2Card): boolean {
  if (card.tool === 'propose_assignment_submission') {
    try { parseAssistantAssignmentSubmissionArgs(card.args); return true; }
    catch { return false; }
  }
  return (
    card.tool === 'propose_personal_event' ||
    card.tool === 'propose_open_page' ||
    card.tool === 'propose_food_order'
  );
}

/** Irreversible actions are confirmed by a deliberate hold, not a tap. */
function needsDeliberateConfirm(card: V2Card): boolean {
  return (
    card.tool === 'propose_assignment_submission' ||
    (card.tool === 'propose_food_order' && card.args.mode === 'order')
  );
}

type CardPhase = 'review' | 'running' | 'checking' | 'pending' | 'done' | 'unknown' | 'cancelled' | 'handoff';

const PHASE_LABEL: Record<CardPhase, string> = {
  review: '待確認',
  running: '處理中',
  checking: '核對中',
  pending: '待核對',
  done: '已完成',
  unknown: '結果不明',
  cancelled: '已取消',
  handoff: '入口已備妥',
};

/** Completion follows the same exact receipt and readiness rules as the task list. */
function cardPhase(card: V2Card, state: V2ActionState | undefined): CardPhase {
  if (canConfirmAction(state)) return 'review';
  switch (state!.status) {
    case 'executing':
      return 'running';
    case 'checking':
      return 'checking';
    case 'verified':
      return assistantActionDisplayStatus(card, state) === 'completed' ? 'done' : 'pending';
    case 'submitted':
      return 'done';
    case 'cancelled':
    case 'superseded':
      return 'cancelled';
    case 'handoff':
      return 'handoff';
    default:
      return 'unknown';
  }
}

function Icon({ children }: { children: ReactNode }) {
  return (
    <svg
      aria-hidden="true"
      focusable="false"
      width="14"
      height="14"
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.6"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      {children}
    </svg>
  );
}

const CHECK_ICON = (
  <Icon>
    <circle cx="7" cy="7" r="4.25" />
    <path d="m10.25 10.25 3 3" />
  </Icon>
);

const PHASE_ICON: Record<CardPhase, ReactNode> = {
  review: (
    <Icon>
      <circle cx="8" cy="8" r="5.5" />
      <path d="M8 5.5V8l1.75 1.25" />
    </Icon>
  ),
  running: (
    <Icon>
      <path d="M13.5 8A5.5 5.5 0 1 1 8 2.5" />
      <path d="M8 5.25 10.75 8 8 10.75" />
    </Icon>
  ),
  checking: CHECK_ICON,
  pending: CHECK_ICON,
  done: (
    <Icon>
      <circle cx="8" cy="8" r="5.5" />
      <path d="m5.5 8.1 1.75 1.75L10.6 6.4" />
    </Icon>
  ),
  unknown: (
    <Icon>
      <circle cx="8" cy="8" r="5.5" />
      <path d="M6.4 6.5a1.7 1.7 0 0 1 3.25.55c0 1.1-1.65 1.4-1.65 2.3" />
      <path d="M8 11.1h.01" />
    </Icon>
  ),
  cancelled: (
    <Icon>
      <circle cx="8" cy="8" r="5.5" />
      <path d="m4.2 11.8 7.6-7.6" />
    </Icon>
  ),
  handoff: (
    <Icon>
      <path d="M3 8h9" />
      <path d="m9 4.75 3.25 3.25L9 11.25" />
    </Icon>
  ),
};

const KIND_ICON = {
  assignment: (
    <Icon>
      <path d="M4 2.5h5l3 3v8H4zM9 2.5v3h3M6 8h4M6 10.5h3" />
    </Icon>
  ),
  event: (
    <Icon>
      <rect x="2.5" y="3.5" width="11" height="10" rx="2" />
      <path d="M2.5 6.75h11M5.5 2v3M10.5 2v3" />
    </Icon>
  ),
  food: (
    <Icon>
      <path d="M3.5 5.5h9l-.75 8h-7.5z" />
      <path d="M6 5.5V4.25a2 2 0 0 1 4 0V5.5" />
    </Icon>
  ),
  page: (
    <Icon>
      <rect x="2.5" y="2.5" width="11" height="11" rx="2" />
      <path d="M5.5 8h5M8.25 5.75 10.5 8l-2.25 2.25" />
    </Icon>
  ),
  blocked: (
    <Icon>
      <circle cx="8" cy="8" r="5.5" />
      <path d="M8 5v3.5M8 11h.01" />
    </Icon>
  ),
};

/** The state chip cross-fades (160ms) when a card changes state, never on first appearance. */
function StateChip({ phase }: { phase: CardPhase }) {
  const [shown, setShown] = useState(phase);
  const [previous, setPrevious] = useState<CardPhase | null>(null);
  if (shown !== phase) {
    setPrevious(shown);
    setShown(phase);
  }
  useEffect(() => {
    if (!previous) return;
    // Clears the outgoing label even if no animation runs (reduced motion).
    const timer = window.setTimeout(() => setPrevious(null), 320);
    return () => window.clearTimeout(timer);
  }, [previous]);
  return (
    <span className={styles.stateChip} data-card-phase={phase}>
      {previous && previous !== phase && (
        // The outgoing label is drawn from an attribute, so the card's text
        // (and what assistive technology reads) is only ever the current state.
        <span
          key={'out-' + previous}
          aria-hidden="true"
          data-label={PHASE_LABEL[previous]}
          className={`${styles.stateChipLabel} ${styles['phase_' + previous]} ${styles.stateChipOut}`}
        >
          {PHASE_ICON[previous]}
        </span>
      )}
      <span
        key={phase}
        className={`${styles.stateChipLabel} ${styles['phase_' + phase]} ${previous ? styles.stateChipIn : ''}`}
      >
        {PHASE_ICON[phase]}
        {PHASE_LABEL[phase]}
      </span>
    </span>
  );
}

function CardHeader({
  kind,
  eyebrow,
  title,
  phase,
}: {
  kind: keyof typeof KIND_ICON;
  eyebrow: string;
  title: ReactNode;
  phase?: CardPhase;
}) {
  return (
    <div className={styles.cardHeader}>
      <div className={styles.cardTop}>
        <p className={styles.eyebrow}>
          {KIND_ICON[kind]}
          {eyebrow}
        </p>
        {phase && <StateChip phase={phase} />}
      </div>
      {title !== null && <h3>{title}</h3>}
    </div>
  );
}

function Status({
  value,
  card,
  pending,
  onReconcile,
}: {
  value: V2ActionState;
  card: V2Card;
  pending: boolean;
  onReconcile?: (card: V2Card) => void;
}) {
  if (value.status === 'submitted') {
    const href = courseWorkHrefFromData(value.receipt);
    return (
      <div className={styles.receipt} aria-label="作業繳交回執">
        <p className={`${styles.status} ${styles.statusOk}`}>已繳交，並核對原文與繳交紀錄</p>
        <p className={styles.when}>繳交時間：{formatTaipeiDateTime(value.receipt.submittedAt, { seconds: true })}（台灣時間）</p>
        <p className={styles.when}>核對時間：{formatTaipeiDateTime(value.receipt.verifiedAt, { seconds: true })}（台灣時間）</p>
        {value.verificationWarning && <p className={styles.reason}>{value.verificationWarning}</p>}
        {href && <AssistantReplyLink className={styles.pageLink} href={href}>查看這份作業的繳交紀錄</AssistantReplyLink>}
        {onReconcile && <button type="button" className={styles.secondary} disabled={pending}
          onClick={() => onReconcile(card)}>重新核對原操作</button>}
      </div>
    );
  }
  if (value.status === 'handoff') {
    const href = inAppHref(value.href);
    return (
      <div className={styles.statusBlock}>
        <p className={styles.note}>{value.message}</p>
        {href && (
          <AssistantReplyLink className={styles.pageLink} href={href}>
            開啟確認的頁面
          </AssistantReplyLink>
        )}
      </div>
    );
  }
  if (value.status === 'verified') {
    const href = '/calendar?schoolId=' + encodeURIComponent(card.schoolId);
    return (
      <div className={styles.receipt} aria-label="行程執行回執">
        <p className={`${styles.status} ${styles.statusOk}`}>已核對並加入個人行事曆</p>
        <p className={styles.note}>
          核對時間：{formatTaipeiDateTime(value.receipt.verifiedAt, { seconds: true })}（台灣時間）
        </p>
        {value.verificationWarning && <p className={styles.reason}>{value.verificationWarning}</p>}
        {value.local === 'ready' ? (
          <AssistantReplyLink
            className={styles.pageLink}
            href={href + '&eventId=' + encodeURIComponent(value.receipt.record.id)}
          >
            開啟這筆行程
          </AssistantReplyLink>
        ) : (
          <>
            <p className={styles.reason}>帳號中已儲存，此裝置尚未更新。{value.localMessage}</p>
            <AssistantReplyLink className={styles.pageLink} href={href}>
              開啟個人行事曆
            </AssistantReplyLink>
          </>
        )}
        {onReconcile && (
          <button
            type="button"
            className={styles.secondary}
            disabled={pending}
            onClick={() => onReconcile(card)}
          >
            {value.local === 'ready' ? '重新核對結果' : '重新核對並更新此裝置'}
          </button>
        )}
      </div>
    );
  }
  const message =
    value.status === 'executing'
      ? '正在執行並核對…'
      : value.status === 'checking'
        ? '正在讀回核對，沒有重新送出…'
        : value.status === 'cancelled'
          ? '已撤銷未執行提議'
          : value.status === 'superseded'
            ? '已被新提議取代'
            : 'message' in value
              ? value.message
              : '正在核對執行狀態…';
  const canCheck =
    ['propose_personal_event', 'propose_assignment_submission'].includes(card.tool) &&
    ['unknown', 'absent', 'conflict', 'historical'].includes(value.status);
  return (
    <div className={styles.statusBlock}>
      <p className={`${styles.status} ${styles.statusMuted}`}>{message}</p>
      {canCheck && onReconcile && (
        <button
          type="button"
          className={styles.secondary}
          disabled={pending}
          onClick={() => onReconcile(card)}
        >
          {card.tool === 'propose_assignment_submission' ? '重新核對原操作' : '重新核對結果'}
        </button>
      )}
      {value.status === 'conflict' && card.tool === 'propose_personal_event' && (
        <AssistantReplyLink
          className={styles.pageLink}
          href={'/calendar?schoolId=' + encodeURIComponent(card.schoolId)}
        >
          開啟個人行事曆
        </AssistantReplyLink>
      )}
      {['unknown', 'absent', 'conflict', 'historical'].includes(value.status) && card.tool === 'propose_assignment_submission' && (
        <AssistantReplyLink className={styles.pageLink} href={courseWorkHrefFromData(card.args)!}>
          查看這份作業的繳交紀錄
        </AssistantReplyLink>
      )}
    </div>
  );
}

function AssignmentBody({ card, phase }: { card: V2Card; phase: CardPhase }) {
  const args = parseAssistantAssignmentSubmissionArgs(card.args);
  return (
    <>
      <CardHeader kind="assignment" eyebrow={args.courseTitle} title={args.assignmentTitle} phase={phase} />
      <dl className={styles.submissionFacts}>
        <div><dt>來源</dt><dd>nuni 課程</dd></div>
      </dl>
      {args.dueAt && <p className={styles.when}>截止：{formatTaipeiDateTime(args.dueAt)}（台灣時間）</p>}
      <div className={styles.submissionBody} role="region" tabIndex={0} aria-label="待繳交原文">{args.body}</div>
    </>
  );
}

function EventBody({ args, phase, compact }: { args: Record<string, unknown>; phase: CardPhase; compact?: boolean }) {
  const title = typeof args.title === 'string' ? args.title : '行程';
  const when = formatEventWhen(args);
  return (
    <>
      <CardHeader kind="event" eyebrow="行程確認" title={title} phase={phase} />
      {when ? <p className={styles.when}>{when}</p> : null}
      {phase === 'review' && !compact && (
        <>
          {/* Both limits are honesty-critical: nothing is written before
            confirmation, and the event brings no push reminder. */}
          <p className={styles.note}>確認後才會寫入帳號的個人行事曆，不會發送推播提醒。</p>
          <details className={styles.cardMore}>
            <summary>詳細說明</summary>
            <p className={styles.note}>寫入後會先讀回核對，再顯示在此裝置。</p>
          </details>
        </>
      )}
    </>
  );
}

function FoodBody({ card, phase }: { card: V2Card; phase: CardPhase }) {
  const summary =
    card.args.summary && typeof card.args.summary === 'object' && !Array.isArray(card.args.summary)
      ? (card.args.summary as Record<string, unknown>)
      : {};
  const lines = Array.isArray(summary.lines) ? summary.lines : [];
  const store = typeof summary.store === 'string' ? summary.store : '點餐';
  const reason = typeof card.args.reason === 'string' ? card.args.reason : card.destination;
  const href = typeof card.args.href === 'string' ? inAppHref(card.args.href) : null;
  const total = formatYuan(summary.totalMinor);
  const pickup = formatPickup(summary.requestedPickupAt);
  const pageOnly = card.args.mode !== 'order';
  return (
    <>
      <CardHeader
        kind="food"
        eyebrow={pageOnly ? '點餐頁面' : '訂單確認'}
        title={store}
        phase={phase}
      />
      <ul className={styles.lines}>
        {lines.map((raw, i) => {
          const line =
            raw && typeof raw === 'object' && !Array.isArray(raw)
              ? (raw as Record<string, unknown>)
              : {};
          const options = Array.isArray(line.options)
            ? line.options.map(String).filter(Boolean)
            : [];
          return (
            <li key={i}>
              <span>
                {String(line.name || '品項')} × {String(line.quantity || 1)}
                {options.length ? <small>{options.join('、')}</small> : null}
              </span>
              <span className={styles.price}>{formatYuan(line.unitMinor)}</span>
            </li>
          );
        })}
      </ul>
      {total ? <p className={styles.total}>合計 {total}</p> : null}
      {pickup ? <p className={styles.pickup}>取餐 {pickup}</p> : null}
      {reason ? <p className={styles.reason}>{reason}</p> : null}
      <p className={styles.note}>
        {pageOnly
          ? '這份內容只會帶到點餐頁，沒有送出訂單或付款。'
          : '按下確認可能直接送出訂單。請先核對品項、金額與取餐時間；付款狀態以店家實際紀錄為準。'}
      </p>
      {pageOnly && href ? (
        <AssistantReplyLink className={styles.pageLink} href={href}>
          前往點餐頁
        </AssistantReplyLink>
      ) : null}
    </>
  );
}

function PageBody({ card, phase }: { card: V2Card; phase: CardPhase }) {
  const href = typeof card.destination === 'string' ? card.destination : '';
  const page = typeof card.args.page === 'string' ? card.args.page : pageLabel(href);
  return (
    <>
      <CardHeader
        kind="page"
        eyebrow="開啟頁面"
        title={pageLabel('/' + String(page).replace(/^\//, ''))}
        phase={phase}
      />
      {phase === 'review' && <p className={styles.note}>確認後才會前往，尚未開啟任何頁面。</p>}
    </>
  );
}

export function AssistantCard({
  card,
  index,
  cards,
  states,
  pending,
  confirmationDisabled = false,
  compact = false,
  onConfirm,
  onCancel,
  onReconcile,
}: {
  card: V2Card;
  index: number;
  cards: V2Card[];
  states: V2ActionStates;
  pending: boolean;
  /** Keep read-only reconciliation and cancellation usable when new writes are unavailable. */
  confirmationDisabled?: boolean;
  compact?: boolean;
  onConfirm: (cards: V2Card[]) => void;
  onCancel: (index: number) => void;
  onReconcile?: (card: V2Card) => void;
}) {
  const state = states[card.mutationId];
  const prerequisite = firstUnverifiedCalendarAction(cards, index, states);
  const prerequisiteState = prerequisite && states[prerequisite.mutationId];
  const prerequisiteHint = priorCalendarActionHint(cards, index, states);
  const canRecheckPrerequisite =
    prerequisite &&
    onReconcile &&
    ['unknown', 'absent', 'conflict', 'verified'].includes(prerequisiteState?.status ?? '');
  if (!supportedCard(card)) {
    return (
      <article className={styles.card} aria-label="無法確認的任務" data-assistant-card-index={index} tabIndex={-1}>
        <CardHeader kind="blocked" eyebrow="無法確認" title={null} />
        <p className={styles.note}>這種操作尚未支援。沒有送出任何交易，請重新提問。</p>
      </article>
    );
  }
  const phase = cardPhase(card, state);
  const deliberate = needsDeliberateConfirm(card);
  const confirmDisabled =
    pending || confirmationDisabled || !priorCalendarActionsVerified(cards, index, states);
  const confirmLabel =
    card.tool === 'propose_assignment_submission'
      ? '確認繳交這段原文'
      : state
        ? '重試原確認'
        : '確認';
  return (
    <article
      className={`${styles.card} ${compact ? styles.compactCard : ''}`}
      data-card-phase={phase}
      data-assignment-submission={card.tool === 'propose_assignment_submission' || undefined}
      data-assistant-card-index={index}
      tabIndex={-1}
      aria-label={
        card.tool === 'propose_food_order'
          ? '點餐確認卡'
          : card.tool === 'propose_personal_event'
            ? '行程確認卡'
            : card.tool === 'propose_assignment_submission'
              ? '作業繳交確認卡'
            : '頁面確認卡'
      }
    >
      {card.tool === 'propose_food_order' ? (
        <FoodBody card={card} phase={phase} />
      ) : card.tool === 'propose_personal_event' ? (
        <EventBody args={card.args} phase={phase} compact={compact} />
      ) : card.tool === 'propose_assignment_submission' ? (
        <AssignmentBody card={card} phase={phase} />
      ) : (
        <PageBody card={card} phase={phase} />
      )}
      {state && <Status value={state} card={card} pending={pending} onReconcile={onReconcile} />}
      {canConfirmAction(state) && prerequisiteHint && (!compact || prerequisiteState) && (
        <div className={styles.prerequisiteRecovery}>
          <p className={styles.hint}>{prerequisiteHint}</p>
          {canRecheckPrerequisite && (
            <button
              type="button"
              className={styles.secondary}
              disabled={pending}
              onClick={() => {
                if (prerequisite) onReconcile?.(prerequisite);
              }}
            >
              重新核對前一步行程
            </button>
          )}
        </div>
      )}
      {(canConfirmAction(state) || state?.status === 'absent') && (
        <div className={styles.actions}>
          {canConfirmAction(state) &&
            (deliberate ? (
              <HoldToConfirm
                className={styles.primary}
                disabled={confirmDisabled}
                onConfirm={() => onConfirm([card])}
              >
                {confirmLabel}
              </HoldToConfirm>
            ) : (
              <button
                type="button"
                className={styles.primary}
                disabled={confirmDisabled}
                onClick={() => onConfirm([card])}
              >
                {confirmLabel}
              </button>
            ))}
          <button
            type="button"
            className={styles.secondary}
            disabled={pending}
            onClick={() => onCancel(index)}
          >
            {card.tool === 'propose_assignment_submission' ? '取消這筆提議' : '取消'}
          </button>
        </div>
      )}
    </article>
  );
}

export function AssistantCardStack({
  cards,
  states,
  pending,
  confirmationDisabled = false,
  compact = false,
  onConfirm,
  onCancel,
  onReconcile,
  allowBatchConfirmation = true,
}: {
  cards: V2Card[];
  states: V2ActionStates;
  pending: boolean;
  confirmationDisabled?: boolean;
  compact?: boolean;
  onConfirm: (cards: V2Card[]) => void;
  onCancel: (index: number) => void;
  onReconcile?: (card: V2Card) => void;
  allowBatchConfirmation?: boolean;
}) {
  if (!cards.length) return null;
  const open = cards.filter((c) => supportedCard(c) && canConfirmAction(states[c.mutationId]));
  // One confirmation carries out the whole set in order (the executor stops
  // at the first unverified step). Assignment submission stays individual:
  // its exact text is reviewed on its own card.
  const batchOpen = open.filter((c) => c.tool !== 'propose_assignment_submission');
  const calendarOnly = cards.every((card) => card.tool === 'propose_personal_event');
  const calendar = cards.filter((card) => card.tool === 'propose_personal_event');
  const verified = calendar.filter((card) => states[card.mutationId]?.status === 'verified').length;
  const uncertain = calendar.filter((card) =>
    ['unknown', 'executing', 'checking'].includes(states[card.mutationId]?.status),
  ).length;
  const retired = calendar.filter((card) =>
    ['cancelled', 'superseded'].includes(states[card.mutationId]?.status),
  ).length;
  const handoff = cards.filter((card) => states[card.mutationId]?.status === 'handoff').length;
  const submitted = cards.filter((card) => states[card.mutationId]?.status === 'submitted').length;
  const needsReview = cards.filter((card) =>
    ['unknown', 'executing', 'checking', 'conflict'].includes(states[card.mutationId]?.status),
  ).length;
  const stopped = cards.filter((card) =>
    ['cancelled', 'superseded'].includes(states[card.mutationId]?.status),
  ).length;
  const unverified = Math.max(0, cards.length - verified - submitted - handoff - needsReview - stopped);
  return (
    <div className={`${styles.stack} ${compact ? styles.compactStack : ''}`}>
      {!calendarOnly && cards.length > 1 ? (
        <p className={styles.executionSummary} role="status" aria-label="跨功能任務進度">
          {calendar.length ? `個人行程已讀回核對 ${verified}/${calendar.length} 項 · ` : ''}
          {submitted ? `作業已繳交並讀回核對 ${submitted} 項 · ` : ''}
          服務入口已備妥 {handoff} 項{needsReview ? ` · 待核對或有衝突 ${needsReview} 項` : ''}
          {unverified ? ` · 其他 ${unverified} 項尚未確認完成` : ''}
          {stopped ? ` · 已停止 ${stopped} 項提議` : ''}。服務入口不代表訂單、付款或作業已完成。
        </p>
      ) : calendar.length > 0 && (!compact || cards.length > 1 || uncertain > 0) ? (
        <p className={styles.executionSummary} role="status" aria-label="行程執行進度">
          已核對 {verified}/{calendar.length} 項{uncertain ? ` · 待核對 ${uncertain} 項` : ''}
          {calendar.length - verified - uncertain - retired
            ? ` · 尚未完成 ${calendar.length - verified - uncertain - retired} 項`
            : ''}
          {retired ? ` · 已停止 ${retired} 項提議` : ''}
        </p>
      ) : null}
      {allowBatchConfirmation && batchOpen.length > 1 ? (
        <button
          type="button"
          className={styles.batch}
          disabled={
            pending ||
            confirmationDisabled ||
            !priorCalendarActionsVerified(cards, cards.indexOf(batchOpen[0]), states)
          }
          onClick={() => onConfirm(batchOpen)}
        >
          {calendarOnly
            ? `依序確認 ${batchOpen.length} 筆個人行程`
            : `一次確認 ${batchOpen.length} 項，依序代辦`}
        </button>
      ) : null}
      {cards.length > 1 && !compact ? (
        <p className={styles.hint}>
          {calendarOnly
            ? '個人行程會逐筆建立並讀回核對；若其中一筆結果不明，後續安排會停止。'
            : '確認後依序代辦，任一步結果不明就停在那一步，不會繼續往下做。'}
        </p>
      ) : null}
      {cards.map((card, index) => (
        <AssistantCard
          key={card.mutationId}
          card={card}
          index={index}
          cards={cards}
          states={states}
          pending={pending}
          confirmationDisabled={confirmationDisabled}
          compact={compact}
          onConfirm={onConfirm}
          onCancel={onCancel}
          onReconcile={onReconcile}
        />
      ))}
    </div>
  );
}
