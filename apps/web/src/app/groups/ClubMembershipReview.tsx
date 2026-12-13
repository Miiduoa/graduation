'use client';

/**
 * 社團幹部審核入社申請（Figma R528D–R537D）。
 * 只有伺服器回覆成功後才顯示「入社申請已通過／未通過」；失敗時保留理由，
 * 可查詢目前狀態或返回修改。
 */
import { useEffect, useRef, useState } from 'react';
import {
  CLUB_REVIEW_COPY as C,
  CLUB_REVIEW_REASON_MAX,
  clubReviewAction,
  clubReviewDoneTitle,
  clubReviewFailureMessage,
  clubReviewInput,
  type ClubReviewDecision,
  type ClubReviewStep,
} from '@campus/shared/src/clubMembershipReview';
import { WRITE_FLOW_COPY } from '@campus/shared/src/writeFlow';
import { Button } from '@/components/ui/Button';
import { EntryGroup, EntryRow } from '@/components/ui/EntryRow';
import { Textarea } from '@/components/ui/Input';
import { StatusPill } from '@/components/ui/StatusPill';
import { StatusView } from '@/components/ui/StatusView';
import { SummaryCard } from '@/components/ui/Summary';
import { WriteConfirmPanel, WriteResultPanel } from '@/components/writeFlow/WriteFlow';
import flow from '@/components/writeFlow/WriteFlow.module.css';

export function ClubMembershipReview({
  clubName,
  requests,
  disabled = false,
  review,
  onReviewed,
}: {
  clubName: string;
  requests: readonly { id: string; name: string }[];
  disabled?: boolean;
  /** Sends the review; throws when the server did not confirm. */
  review: (input: Record<string, unknown>) => Promise<unknown>;
  /** Called after a confirmed review (or a status check) so the portal reads the roster again. */
  onReviewed: () => void;
}) {
  const [state, setState] = useState<ClubReviewStep>({ step: 'list' });
  const [sending, setSending] = useState(false);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  const nameOf = (id: string) => requests.find((r) => r.id === id)?.name ?? '';
  const base = (id: string) => [
    { label: C.club, value: clubName },
    { label: C.applicant, value: nameOf(id) || '—' },
  ];
  const withReason = (id: string, reason: string) => [
    ...base(id),
    { label: C.reasonLabel, value: reason.trim() || '—' },
  ];
  const back = () => setState({ step: 'list' });
  const busy = sending || disabled;

  async function send(id: string, decision: ClubReviewDecision, reason: string) {
    if (busy) return;
    const name = nameOf(id);
    setSending(true);
    try {
      await review(clubReviewInput(id, decision, reason));
      if (!mounted.current) return;
      setState({ step: 'done', id, name, decision, reason });
      onReviewed();
    } catch (error) {
      if (mounted.current)
        setState({ step: 'failed', id, decision, reason, message: clubReviewFailureMessage(error) });
    } finally {
      if (mounted.current) setSending(false);
    }
  }

  switch (state.step) {
    case 'done':
      return (
        <WriteResultPanel
          headingLevel={3}
          phase="done"
          action={clubReviewAction(state.decision)}
          title={clubReviewDoneTitle(state.decision)}
          items={[
            { label: C.club, value: clubName },
            { label: C.applicant, value: state.name || '—' },
            ...(state.decision === 'declined' && state.reason.trim()
              ? [{ label: C.reasonLabel, value: state.reason.trim() }]
              : []),
          ]}
          actions={[{ label: C.backToList, onClick: back }]}
        />
      );
    case 'failed':
      return (
        <WriteResultPanel
          headingLevel={3}
          phase="failed"
          action={clubReviewAction(state.decision)}
          items={[
            ...(state.decision === 'declined' ? withReason(state.id, state.reason) : base(state.id)),
            ...(state.message ? [{ label: C.failureLabel, value: state.message }] : []),
          ]}
          onCheckStatus={() => {
            back();
            onReviewed();
          }}
          onBack={() =>
            setState(
              state.decision === 'approved'
                ? { step: 'approve', id: state.id }
                : { step: 'decline', id: state.id, reason: state.reason },
            )
          }
        />
      );
    case 'decline-confirm':
      return (
        <WriteConfirmPanel
          headingLevel={3}
          title={C.declineConfirmTitle}
          items={withReason(state.id, state.reason)}
          confirmLabel={C.declineConfirm}
          busy={busy}
          onConfirm={() => void send(state.id, 'declined', state.reason)}
          onBack={() => setState({ step: 'decline', id: state.id, reason: state.reason })}
        />
      );
    case 'decline':
      return (
        <form
          className={flow.panel}
          onSubmit={(event) => {
            event.preventDefault();
            setState({ step: 'decline-confirm', id: state.id, reason: state.reason });
          }}
        >
          <SummaryCard as="div" headingLevel={3} title={C.declineTitle} items={base(state.id)}>
            <Textarea
              label={C.reasonLabel}
              aria-label={`${C.reasonLabel}：${nameOf(state.id)}`}
              value={state.reason}
              maxLength={CLUB_REVIEW_REASON_MAX}
              onChange={(event) =>
                setState({ step: 'decline', id: state.id, reason: event.target.value })
              }
            />
          </SummaryCard>
          <div className={flow.actions}>
            <Button type="button" size="action" onClick={back}>
              {C.cancel}
            </Button>
            <Button type="submit" variant="primary" size="action">
              {WRITE_FLOW_COPY.reviewContent}
            </Button>
          </div>
        </form>
      );
    case 'approve':
      return (
        <div className={flow.panel}>
          <SummaryCard as="div" headingLevel={3} title={C.approveTitle} items={base(state.id)} />
          <div className={flow.actions}>
            <Button type="button" size="action" onClick={back} disabled={sending}>
              {C.cancel}
            </Button>
            <Button
              type="button"
              variant="primary"
              size="action"
              loading={sending}
              disabled={busy}
              onClick={() => void send(state.id, 'approved', '')}
            >
              {C.approveConfirm}
            </Button>
          </div>
        </div>
      );
    case 'detail':
      return (
        <div className={flow.panel}>
          <SummaryCard
            as="div"
            headingLevel={3}
            title={C.detailTitle}
            titleAccessory={<StatusPill status="pending" label={C.pending} />}
            items={base(state.id)}
          />
          <div className={flow.actions}>
            <Button type="button" size="action" onClick={back}>
              返回列表
            </Button>
            <Button
              type="button"
              variant="danger"
              size="action"
              onClick={() => setState({ step: 'decline', id: state.id, reason: '' })}
            >
              {C.declineAction}
            </Button>
            <Button
              type="button"
              variant="primary"
              size="action"
              onClick={() => setState({ step: 'approve', id: state.id })}
            >
              {C.approveAction}
            </Button>
          </div>
        </div>
      );
    default:
      if (!requests.length)
        return (
          <StatusView
            kind="empty"
            size="compact"
            headingLevel={3}
            title={C.empty}
            details={[{ label: '狀態', value: C.emptyStatus }]}
          />
        );
      return (
        <EntryGroup label={C.listTitle}>
          {requests.map((r) => (
            <EntryRow
              key={r.id}
              name={r.name}
              trailing={<StatusPill status="pending" label={C.pending} />}
              srHint={C.review}
              onClick={() => setState({ step: 'detail', id: r.id })}
            />
          ))}
        </EntryGroup>
      );
  }
}
