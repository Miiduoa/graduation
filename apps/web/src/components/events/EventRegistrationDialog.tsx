'use client';

import { useRef } from 'react';
import { Button } from '@/components/ui/Button';
import { Modal } from '@/components/ui/Modal';
import type { CampusEvent } from '@/lib/campusEvents';
import type { EventRegistrationState } from '@/lib/campusEventRegistration';
import { EventFacts, EventTime, eventDayLabel } from './EventFacts';
import { formatCampusEventDateTime } from './eventPresentation';
import styles from './events.module.css';

export function EventRegistrationDialog({ event, action, state, onDismiss, onConfirm }: {
  event: CampusEvent;
  action: 'register' | 'cancel';
  state: EventRegistrationState;
  onDismiss: () => void;
  onConfirm: () => void;
}) {
  const cancel = action === 'cancel';
  const back = useRef<HTMLButtonElement>(null);
  const title = useRef<HTMLHeadingElement>(null);
  return (
    <Modal
      isOpen
      title={cancel ? '取消活動報名' : '確認活動報名'}
      initialFocusRef={cancel ? back : title}
      onClose={onDismiss}
      footer={
        <>
          <Button ref={back} type="button" variant="ghost" onClick={onDismiss}>
            {cancel ? '保留報名' : '返回'}
          </Button>
          <Button type="button" variant={cancel ? 'danger' : 'primary'}
            onClick={onConfirm}>
            {cancel ? '確認取消報名' : '確認報名'}
          </Button>
        </>
      }
    >
      <div className={styles.review}>
        <h3 ref={title} tabIndex={-1}>{event.title}</h3>
        {cancel ? (
          <>
            <dl className={styles.facts}>
              <div><dt>活動時間</dt><dd>{eventDayLabel(event.startsAt, 'full')} <EventTime event={event} /></dd></div>
              {state.cancellationClosesAt && <div><dt>取消截止</dt><dd>{formatCampusEventDateTime(state.cancellationClosesAt)}</dd></div>}
            </dl>
            <p>取消後會釋出你的名額，這份報名憑證將失效。</p>
          </>
        ) : (
          <>
            <EventFacts event={event} free={state.policyConfirmed} />
            <dl className={styles.facts}>
              {state.closesAt && <div><dt>報名截止</dt><dd>{formatCampusEventDateTime(state.closesAt)}</dd></div>}
              <div><dt>取消期限</dt><dd>{state.cancellationClosesAt
                ? formatCampusEventDateTime(state.cancellationClosesAt) : '不開放線上取消'}</dd></div>
            </dl>
            <p>送出後將建立這場活動的報名紀錄。</p>
          </>
        )}
      </div>
    </Modal>
  );
}
