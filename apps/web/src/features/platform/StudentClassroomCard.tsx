'use client';

import {
  CLASSROOM_RECORD_SCOPE,
  CLASSROOM_STATE_TITLES,
  classroomSessionPill,
  classroomStudentState,
  type ClassroomCheckInSession,
} from '@campus/shared/src/classroomCheckInState';
import { Button, Input, StatusPill, SummaryCard } from '@/components/ui';

type Session = ClassroomCheckInSession & { id: string; title: string };
export type MakeupStep = 'idle' | 'review' | 'sending' | 'unconfirmed' | 'failed';

type Props = {
  session: Session;
  live: boolean;
  busy: boolean;
  code: string;
  onCode(value: string): void;
  checkInFailed: boolean;
  makeupStep: MakeupStep;
  onCheckIn(): void;
  onRetype(): void;
  onMakeupReview(): void;
  onMakeupCancel(): void;
  onMakeupSend(): void;
  onRefresh(): void;
};

const actions = { display: 'flex', gap: 12, flexWrap: 'wrap' } as const;

/** LA552D–LA562D: one card per derived state; success only after a confirming read. */
export function StudentClassroomCard(props: Props) {
  const { session, busy } = props;
  const state = classroomStudentState(session, true);
  const classRow = { label: '課堂', value: session.title };
  const scopeRow = { label: '記錄範圍', value: CLASSROOM_RECORD_SCOPE };

  if (state === 'check-in') {
    const title = busy
      ? '正在簽到'
      : props.checkInFailed
        ? '簽到沒有成功'
        : CLASSROOM_STATE_TITLES['check-in'];
    return (
      <SummaryCard title={title} headingLevel={3} items={[classRow, scopeRow]}>
        <form
          onSubmit={(event) => {
            event.preventDefault();
            props.onCheckIn();
          }}
          style={{ display: 'grid', gap: 12 }}
        >
          <Input
            label="簽到碼（若老師有提供）"
            inputSize="xl"
            value={props.code}
            onChange={(event) => props.onCode(event.target.value)}
            maxLength={6}
            autoCapitalize="characters"
            disabled={busy}
            aria-invalid={props.checkInFailed || undefined}
          />
          <div style={actions}>
            {props.checkInFailed ? (
              <Button type="button" size="action" variant="default" disabled={busy} onClick={props.onRetype}>
                重新填寫
              </Button>
            ) : null}
            <Button type="submit" size="action" variant="primary" disabled={busy} loading={busy}>
              簽到
            </Button>
          </div>
        </form>
      </SummaryCard>
    );
  }

  if (state === 'checked-in' || state === 'makeup-accepted')
    return (
      <SummaryCard
        title={CLASSROOM_STATE_TITLES[state]}
        headingLevel={3}
        items={[classRow, { label: '簽到狀態', value: '已簽到' }, scopeRow]}
      />
    );

  if (state === 'makeup-pending' || state === 'makeup-rejected')
    return (
      <SummaryCard
        title={CLASSROOM_STATE_TITLES[state]}
        headingLevel={3}
        items={[
          classRow,
          state === 'makeup-pending'
            ? { label: '補簽狀態', value: '已請老師補簽' }
            : { label: '補簽結果', value: '未通過', tone: 'danger' },
        ]}
      >
        <Button size="action" variant="default" disabled={busy} onClick={props.onRefresh}>
          更新狀態
        </Button>
      </SummaryCard>
    );

  if (state !== 'closed-absent') return null;

  if (props.makeupStep === 'unconfirmed')
    return (
      <SummaryCard
        title="補簽結果待確認"
        headingLevel={3}
        items={[classRow, { label: '狀態', value: '尚未查到補簽請求', tone: 'warning' }]}
      >
        <Button size="action" variant="primary" disabled={busy} onClick={props.onRefresh}>
          更新狀態
        </Button>
      </SummaryCard>
    );

  if (props.makeupStep === 'failed')
    return (
      <SummaryCard
        title="補簽沒有送出"
        headingLevel={3}
        items={[classRow, { label: '狀態', value: '補簽請求未完成', tone: 'danger' }]}
      >
        <div style={actions}>
          <Button size="action" variant="default" disabled={busy} onClick={props.onRefresh}>
            更新狀態
          </Button>
          <Button size="action" variant="primary" disabled={busy} onClick={props.onMakeupSend}>
            重新送出補簽請求
          </Button>
        </div>
      </SummaryCard>
    );

  if (props.makeupStep === 'review' || props.makeupStep === 'sending')
    return (
      <SummaryCard
        title="請老師補簽"
        headingLevel={3}
        items={[classRow, { label: '處理方式', value: '由這堂課的老師審核補簽' }]}
      >
        <div style={actions}>
          <Button size="action" variant="default" disabled={busy} onClick={props.onMakeupCancel}>
            取消
          </Button>
          <Button
            size="action"
            variant="primary"
            disabled={busy}
            loading={props.makeupStep === 'sending'}
            onClick={props.onMakeupSend}
          >
            送出補簽請求
          </Button>
        </div>
      </SummaryCard>
    );

  return (
    <SummaryCard
      title={CLASSROOM_STATE_TITLES['closed-absent']}
      headingLevel={3}
      items={[classRow, { label: '簽到狀態', value: '尚未簽到', tone: 'warning' }]}
    >
      <Button size="action" variant="primary" disabled={busy} onClick={props.onMakeupReview}>
        請老師補簽
      </Button>
    </SummaryCard>
  );
}

/** LA551D / LA560D: session list with a status pill; read-only for archived courses. */
export function ClassroomSessionList({
  sessions,
  courseActive,
  focusId,
  onFocus,
}: {
  sessions: readonly Session[];
  courseActive: boolean;
  focusId?: string;
  onFocus(id: string): void;
}) {
  return (
    <section aria-labelledby="classroom-session-list">
      <h3 id="classroom-session-list">
        {courseActive ? '全部課堂' : CLASSROOM_STATE_TITLES['read-only']}
      </h3>
      <ul style={{ listStyle: 'none', padding: 0, margin: 0, display: 'grid', gap: 8 }}>
        {sessions.map((session) => {
          const pill = classroomSessionPill(session, courseActive);
          const content = (
            <>
              <span style={{ flex: 1 }}>{session.title}</span>
              <StatusPill label={pill.label} tone={pill.tone} />
            </>
          );
          const rowStyle = {
            minHeight: 60,
            display: 'flex',
            alignItems: 'center',
            gap: 12,
            padding: '0 16px',
            borderRadius: 16,
            border: '1px solid var(--border)',
            background: session.id === focusId && courseActive ? 'var(--accent-soft)' : 'var(--surface)',
            width: '100%',
            textAlign: 'start' as const,
            font: 'inherit',
            color: 'inherit',
          };
          return (
            <li key={session.id}>
              {courseActive ? (
                <button
                  type="button"
                  aria-pressed={session.id === focusId}
                  onClick={() => onFocus(session.id)}
                  style={{ ...rowStyle, cursor: 'pointer' }}
                >
                  {content}
                </button>
              ) : (
                <div style={rowStyle}>{content}</div>
              )}
            </li>
          );
        })}
      </ul>
    </section>
  );
}
