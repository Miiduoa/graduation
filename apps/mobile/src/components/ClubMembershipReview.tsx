/**
 * 社團幹部審核入社申請（Figma R528–R537）。
 * 只有伺服器回覆成功後才顯示「入社申請已通過／未通過」；失敗時保留理由，
 * 可查詢目前狀態或返回修改。
 */
import React, { useEffect, useRef, useState } from 'react';
import { View } from 'react-native';
import {
  CLUB_REVIEW_COPY as C,
  clubReviewAction,
  clubReviewDoneTitle,
  clubReviewFailureMessage,
  clubReviewInput,
  CLUB_REVIEW_REASON_MAX,
  type ClubReviewDecision,
  type ClubReviewStep,
} from '@campus/shared/src/clubMembershipReview';
import { WRITE_FLOW_COPY } from '@campus/shared/src/writeFlow';
import {
  ActionButton,
  ButtonPair,
  EntryGroup,
  EntryRow,
  FieldTextarea,
  StatePanel,
  StatusPill,
  SummaryCard,
} from '../ui/kit';
import { WriteConfirmPanel, WriteResultPanel } from './WriteFlowPanels';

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
  /** Called after a confirmed review so the portal can read the roster again. */
  onReviewed: () => void;
}) {
  const [state, setState] = useState<ClubReviewStep>({ step: 'list' });
  const [sending, setSending] = useState(false);
  const mounted = useRef(true);
  useEffect(
    () => () => {
      mounted.current = false;
    },
    [],
  );
  const nameOf = (id: string) => requests.find((r) => r.id === id)?.name ?? '';
  const base = (id: string) => [
    { label: C.club, value: clubName },
    { label: C.applicant, value: nameOf(id) || '—' },
  ];
  const withReason = (id: string, reason: string) => [
    ...base(id),
    { label: C.reasonLabel, value: reason.trim() || '—' },
  ];

  async function send(id: string, decision: ClubReviewDecision, reason: string) {
    if (sending || disabled) return;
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

  const back = () => setState({ step: 'list' });
  const busy = sending || disabled;

  switch (state.step) {
    case 'done':
      return (
        <WriteResultPanel
          testID="club-review-result"
          phase="done"
          action={clubReviewAction(state.decision)}
          title={clubReviewDoneTitle(state.decision)}
          rows={[
            { label: C.club, value: clubName },
            { label: C.applicant, value: state.name || '—' },
            ...(state.decision === 'declined' && state.reason.trim()
              ? [{ label: C.reasonLabel, value: state.reason.trim() }]
              : []),
          ]}
          doneAction={{ label: C.backToList, onPress: back }}
        />
      );
    case 'failed':
      return (
        <WriteResultPanel
          testID="club-review-result"
          phase="failed"
          action={clubReviewAction(state.decision)}
          rows={[
            ...(state.decision === 'declined' ? withReason(state.id, state.reason) : base(state.id)),
            ...(state.message ? [{ label: C.failureLabel, value: state.message }] : []),
          ]}
          onCheckStatus={() => {
            setState({ step: 'list' });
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
          testID="club-review-confirm"
          title={C.declineConfirmTitle}
          rows={withReason(state.id, state.reason)}
          confirmLabel={C.declineConfirm}
          busy={busy}
          onConfirm={() => void send(state.id, 'declined', state.reason)}
          onBack={() => setState({ step: 'decline', id: state.id, reason: state.reason })}
        />
      );
    case 'decline':
      return (
        <View style={{ gap: 16 }}>
          <SummaryCard title={C.declineTitle} rows={base(state.id)}>
            <FieldTextarea
              label={C.reasonLabel}
              accessibilityLabel={`${C.reasonLabel}：${nameOf(state.id)}`}
              value={state.reason}
              maxLength={CLUB_REVIEW_REASON_MAX}
              onChangeText={(reason) => setState({ step: 'decline', id: state.id, reason })}
            />
          </SummaryCard>
          <ButtonPair>
            <ActionButton label={C.cancel} variant="ghost" onPress={back} />
            <ActionButton
              label={WRITE_FLOW_COPY.reviewContent}
              onPress={() => setState({ step: 'decline-confirm', id: state.id, reason: state.reason })}
            />
          </ButtonPair>
        </View>
      );
    case 'approve':
      return (
        <View style={{ gap: 16 }}>
          <SummaryCard title={C.approveTitle} rows={base(state.id)} />
          <ButtonPair>
            <ActionButton label={C.cancel} variant="ghost" onPress={back} disabled={sending} />
            <ActionButton
              label={C.approveConfirm}
              loading={sending}
              disabled={busy}
              onPress={() => void send(state.id, 'approved', '')}
            />
          </ButtonPair>
        </View>
      );
    case 'detail':
      return (
        <View style={{ gap: 16 }}>
          <SummaryCard
            title={C.detailTitle}
            titleAccessory={<StatusPill status="pending" label={C.pending} />}
            rows={base(state.id)}
          />
          <ButtonPair>
            <ActionButton
              label={C.declineAction}
              variant="danger"
              onPress={() => setState({ step: 'decline', id: state.id, reason: '' })}
            />
            <ActionButton
              label={C.approveAction}
              onPress={() => setState({ step: 'approve', id: state.id })}
            />
          </ButtonPair>
          <ActionButton label="返回列表" variant="ghost" onPress={back} />
        </View>
      );
    default:
      if (!requests.length)
        return (
          <StatePanel
            testID="club-review-empty"
            kind="empty"
            title={C.empty}
            rows={[{ label: '狀態', value: C.emptyStatus }]}
          />
        );
      return (
        <View style={{ gap: 12 }} testID="club-review-list">
          <EntryGroup>
            {requests.map((r) => (
              <EntryRow
                key={r.id}
                name={r.name}
                icon="person-outline"
                trailing={<StatusPill status="pending" label={C.pending} />}
                accessibilityLabel={`${C.review}：${r.name}`}
                onPress={() => setState({ step: 'detail', id: r.id })}
              />
            ))}
          </EntryGroup>
        </View>
      );
  }
}
