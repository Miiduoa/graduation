import { fireEvent, render, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { AssistantCardStack } from './AssistantCards';
import type { V2Card } from './types';
import { createAssistantCalendarReceipt } from '@campus/shared/src/assistantExecution';

const eventCard = (id: string, title: string): V2Card => ({
  tool: 'propose_personal_event',
  token: 't-' + id,
  mutationId: id,
  schoolId: 'pu',
  destination: '個人行事曆（無推播提醒）',
  args: {
    title,
    date: '2026-11-04',
    startTime: '20:00',
    endTime: '21:00',
    allDay: false,
  },
});

const verifiedState = (card: V2Card) => ({
  status: 'verified' as const,
  local: 'ready' as const,
  receipt: createAssistantCalendarReceipt({
    schoolId: card.schoolId,
    mutationId: card.mutationId,
    event: card.args,
    storage: 'synced',
    revision: 1,
    verifiedAt: '2026-11-04T11:00:00.000Z',
    record: {
      ...card.args,
      id: card.mutationId,
      batchId: card.mutationId,
      kind: 'events',
      schoolId: card.schoolId,
      academicYear: '',
      semester: '',
      importedAt: '2026-11-04T10:59:00.000Z',
      source: { type: 'paste', line: 1, rawText: '', name: '助理確認' },
    },
  }),
});

const foodCard: V2Card = {
  tool: 'propose_food_order',
  token: 'food',
  mutationId: 'food-1',
  schoolId: 'pu',
  destination: '帶到點餐頁',
  args: {
    reason: '線上點餐尚未開放；帶到點餐頁',
    href: '/food?tenant=fixture-realm&location=dining-a',
    summary: {
      store: '合成蔬食餐廳',
      totalMinor: 8000,
      requestedPickupAt: '2026-11-04T12:00:00+08:00',
      pickupMethod: '自取',
      lines: [{ name: '蔬菜便當', quantity: 1, options: ['標準不辣'], unitMinor: 8000 }],
    },
  },
};

it('shows event time and keeps sequential confirm/cancel actions', () => {
  const onConfirm = vi.fn();
  const onCancel = vi.fn();
  const cards = [eventCard('m1', '寫作業：樹與圖作業'), eventCard('m2', '寫作業：程式練習')];
  render(
    <AssistantCardStack
      cards={cards}
      states={{}}
      pending={false}
      onConfirm={onConfirm}
      onCancel={onCancel}
    />,
  );
  expect(screen.getByText('寫作業：樹與圖作業')).toBeTruthy();
  expect(screen.getAllByText(/20:00–21:00/).length).toBe(2);
  expect(screen.getByRole('button', { name: '依序確認 2 筆個人行程' })).toBeTruthy();
  const confirms = screen.getAllByText('確認');
  expect((confirms[1] as HTMLButtonElement).disabled).toBe(true);
  fireEvent.click(confirms[0]);
  expect(onConfirm).toHaveBeenCalledWith([cards[0]]);
  fireEvent.click(screen.getAllByText('取消')[1]);
  expect(onCancel).toHaveBeenCalledWith(1);
});

it('keeps compact review free of repeated notes and leaves cancellation available when new confirmations are disabled', () => {
  const onCancel = vi.fn();
  render(
    <AssistantCardStack
      compact
      confirmationDisabled
      cards={[
        eventCard('compact-1', '準備作業：期末報告'),
        eventCard('compact-2', '複習測驗：資料庫'),
      ]}
      states={{}}
      pending={false}
      onConfirm={vi.fn()}
      onCancel={onCancel}
    />,
  );
  expect(screen.queryByText('確認後才會寫入帳號的個人行事曆，不會發送推播提醒。')).toBeNull();
  expect(
    screen
      .getAllByRole('button', { name: '確認' })
      .every((button) => (button as HTMLButtonElement).disabled),
  ).toBe(true);
  expect(
    (screen.getByRole('button', { name: '依序確認 2 筆個人行程' }) as HTMLButtonElement).disabled,
  ).toBe(true);
  const cancel = screen.getAllByRole('button', { name: '取消' });
  expect(cancel.every((button) => !(button as HTMLButtonElement).disabled)).toBe(true);
  fireEvent.click(cancel[0]);
  expect(onCancel).toHaveBeenCalledWith(0);
});

it.each(['absent', 'blocked'] as const)(
  'allows retiring a %s proposal while keeping another write unavailable',
  (status) => {
    const card = eventCard('retire-proposal', '準備作業：期末報告');
    const onCancel = vi.fn();
    render(
      <AssistantCardStack
        cards={[card]}
        confirmationDisabled
        pending={false}
        states={{
          [card.mutationId]:
            status === 'absent'
              ? { status, retryable: false, message: '原行程不存在，請撤銷提議後重新安排。' }
              : { status, message: '尚未送出，請先處理本機行事曆。' },
        }}
        onConfirm={vi.fn()}
        onCancel={onCancel}
      />,
    );
    expect(screen.queryAllByRole('button', { name: /^(確認|重試原確認)$/ })
      .every(button => (button as HTMLButtonElement).disabled)).toBe(true);
    const cancel = screen.getByRole('button', { name: '取消' });
    expect((cancel as HTMLButtonElement).disabled).toBe(false);
    fireEvent.click(cancel);
    expect(onCancel).toHaveBeenCalledWith(0);
  },
);

it('shows food store, item, price and a button to the order page', () => {
  render(
    <AssistantCardStack
      cards={[foodCard]}
      states={{}}
      pending={false}
      onConfirm={vi.fn()}
      onCancel={vi.fn()}
    />,
  );
  expect(screen.getByText('合成蔬食餐廳')).toBeTruthy();
  expect(screen.getByText(/蔬菜便當/)).toBeTruthy();
  expect(screen.getByText('80 元')).toBeTruthy();
  expect(screen.getByText('合計 80 元')).toBeTruthy();
  expect(screen.getByRole('link', { name: '前往點餐頁' }).getAttribute('href')).toContain('/food?');
  expect(screen.getByText('確認')).toBeTruthy();
  expect(screen.getByText('取消')).toBeTruthy();
});

it('keeps confirmed calendar copy and page link after write-in', () => {
  const card = eventCard('calendar-event-1', '精確作業安排');
  render(
    <AssistantCardStack
      cards={[card]}
      states={{ [card.mutationId]: verifiedState(card) }}
      pending={false}
      onConfirm={vi.fn()}
      onCancel={vi.fn()}
    />,
  );
  expect(screen.getByText('已核對並加入個人行事曆')).toBeTruthy();
  expect(screen.getByRole('link', { name: '開啟這筆行程' }).getAttribute('href')).toBe(
    '/calendar?schoolId=pu&eventId=calendar-event-1',
  );
  expect(screen.queryByText('確認')).toBeNull();
});

it('only links food and confirmed pages through in-app hrefs', () => {
  const { rerender } = render(
    <AssistantCardStack
      cards={[{ ...foodCard, args: { ...foodCard.args, href: 'https://evil.test/order' } }]}
      states={{}}
      pending={false}
      onConfirm={vi.fn()}
      onCancel={vi.fn()}
    />,
  );
  expect(screen.queryByRole('link', { name: '前往點餐頁' })).toBeNull();
  rerender(
    <AssistantCardStack
      cards={[foodCard]}
      states={{}}
      pending={false}
      onConfirm={vi.fn()}
      onCancel={vi.fn()}
    />,
  );
  expect(screen.getByRole('link', { name: '前往點餐頁' }).getAttribute('href')).toContain('/food?');
  rerender(
    <AssistantCardStack
      cards={[eventCard('m1', '精確作業安排')]}
      states={{
        m1: { status: 'handoff', href: 'https://evil.test/done', message: '外部連結未核對' },
      }}
      pending={false}
      onConfirm={vi.fn()}
      onCancel={vi.fn()}
    />,
  );
  expect(screen.queryByRole('link', { name: '開啟確認的頁面' })).toBeNull();
  expect(screen.getByText('外部連結未核對')).toBeTruthy();
  rerender(
    <AssistantCardStack
      cards={[eventCard('m1', '精確作業安排')]}
      states={{ m1: { status: 'handoff', href: '/calendar?id=evt-1', message: '入口已備妥' } }}
      pending={false}
      onConfirm={vi.fn()}
      onCancel={vi.fn()}
    />,
  );
  expect(screen.getByRole('link', { name: '開啟確認的頁面' }).getAttribute('href')).toBe(
    '/calendar?id=evt-1',
  );
});

it('keeps pending batch confirm disabled without hiding the label', () => {
  render(
    <AssistantCardStack
      cards={[eventCard('m1', '寫作業：樹與圖作業'), eventCard('m2', '寫作業：程式練習')]}
      states={{}}
      pending
      onConfirm={vi.fn()}
      onCancel={vi.fn()}
    />,
  );
  const batch = screen.getByRole('button', { name: '依序確認 2 筆個人行程' }) as HTMLButtonElement;
  expect(batch.disabled).toBe(true);
  expect(batch.textContent).toBe('依序確認 2 筆個人行程');
});

it('offers read-only recovery for uncertain results and blocks the dependent batch', () => {
  const onReconcile = vi.fn();
  const cards = [
    eventCard('calendar-event-1', '英文'),
    eventCard('calendar-event-2', '程式'),
    eventCard('calendar-event-3', '資料庫'),
  ];
  render(
    <AssistantCardStack
      cards={cards}
      states={{ [cards[0].mutationId]: { status: 'unknown', message: '尚未核對執行結果' } }}
      pending={false}
      onConfirm={vi.fn()}
      onCancel={vi.fn()}
      onReconcile={onReconcile}
    />,
  );
  fireEvent.click(screen.getByRole('button', { name: '重新核對結果' }));
  expect(onReconcile).toHaveBeenCalledWith(cards[0]);
  expect(screen.getAllByRole('button', { name: '確認' })).toHaveLength(2);
  expect(
    screen
      .getAllByRole('button', { name: '確認' })
      .every((button) => (button as HTMLButtonElement).disabled),
  ).toBe(true);
  expect(
    (screen.getByRole('button', { name: '依序確認 2 筆個人行程' }) as HTMLButtonElement).disabled,
  ).toBe(true);
  expect(screen.getByLabelText('行程執行進度').textContent).toContain('待核對 1 項');
});

it('keeps service handoff distinct from verified calendar completion', () => {
  render(
    <AssistantCardStack
      cards={[foodCard]}
      states={{
        [foodCard.mutationId]: {
          status: 'handoff',
          href: '/food?tenant=fixture-realm',
          message: '請到點餐頁完成確認與付款。',
        },
      }}
      pending={false}
      onConfirm={vi.fn()}
      onCancel={vi.fn()}
    />,
  );
  expect(screen.getByText('請到點餐頁完成確認與付款。')).toBeTruthy();
  expect(screen.queryByText('已送出訂單')).toBeNull();
  expect(screen.queryByLabelText('行程執行回執')).toBeNull();
});

it('offers only separate ordered confirmations when the owner requires individual decisions', () => {
  const cards = [
    eventCard('selected-first', '保留項目一'),
    eventCard('selected-second', '保留項目二'),
  ];
  const onConfirm = vi.fn(),
    onCancel = vi.fn();
  const view = render(
    <AssistantCardStack
      cards={cards}
      states={{}}
      pending={false}
      allowBatchConfirmation={false}
      onConfirm={onConfirm}
      onCancel={onCancel}
    />,
  );
  expect(screen.queryByRole('button', { name: /依序確認/ })).toBeNull();
  const buttons = screen.getAllByRole('button', { name: '確認' });
  expect((buttons[1] as HTMLButtonElement).disabled).toBe(true);
  fireEvent.click(buttons[0]);
  expect(onConfirm).toHaveBeenCalledExactlyOnceWith([cards[0]]);
  view.rerender(
    <AssistantCardStack
      cards={cards}
      states={{ [cards[0].mutationId]: verifiedState(cards[0]) }}
      pending={false}
      allowBatchConfirmation={false}
      onConfirm={onConfirm}
      onCancel={onCancel}
    />,
  );
  expect(screen.queryByRole('button', { name: /依序確認/ })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: '確認' }));
  expect(onConfirm.mock.calls).toEqual([[[cards[0]]], [[cards[1]]]]);
});

it('carries out calendar and food-order cards from one confirmation, in order', () => {
  const onConfirm = vi.fn();
  const calendar = eventCard('calendar-mixed-valid-1', '讀書：程式設計');
  const { rerender } = render(
    <AssistantCardStack
      cards={[calendar, foodCard]}
      states={{}}
      pending={false}
      onConfirm={onConfirm}
      onCancel={vi.fn()}
    />,
  );
  expect(screen.getByRole('button', { name: '一次確認 2 項，依序代辦' })).toBeTruthy();
  expect(screen.getByText(/確認後依序代辦/)).toBeTruthy();
  const confirm = screen.getAllByRole('button', { name: '確認' });
  expect(confirm).toHaveLength(2);
  // Food cannot advance while a preceding calendar item is not read back.
  expect((confirm[1] as HTMLButtonElement).disabled).toBe(true);
  expect(screen.getByText(/前一筆個人行程尚未確認建立/)).toBeTruthy();
  fireEvent.click(confirm[0]);
  expect(onConfirm).toHaveBeenLastCalledWith([calendar]);
  expect(onConfirm).toHaveBeenCalledTimes(1);
  rerender(
    <AssistantCardStack
      cards={[calendar, foodCard]}
      states={{ [calendar.mutationId]: verifiedState(calendar) }}
      pending={false}
      onConfirm={onConfirm}
      onCancel={vi.fn()}
    />,
  );
  expect(screen.queryByText(/前一筆個人行程尚未確認建立/)).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: '確認' }));
  expect(onConfirm).toHaveBeenLastCalledWith([foodCard]);
  expect(onConfirm).toHaveBeenCalledTimes(2);

  const page: V2Card = {
    tool: 'propose_open_page',
    token: 'page-token',
    mutationId: 'page-1',
    schoolId: 'pu',
    destination: '/map?schoolId=pu',
    args: { page: 'map' },
  };
  rerender(
    <AssistantCardStack
      cards={[calendar, page]}
      states={{}}
      pending={false}
      onConfirm={onConfirm}
      onCancel={vi.fn()}
    />,
  );
  expect(screen.getByRole('button', { name: '一次確認 2 項，依序代辦' })).toBeTruthy();
  expect(screen.getAllByRole('button', { name: '確認' })).toHaveLength(2);
  fireEvent.click(screen.getByRole('button', { name: '一次確認 2 項，依序代辦' }));
  expect(onConfirm).toHaveBeenLastCalledWith([calendar, page]);
});

it('holds a mixed action until its uncertain prerequisite is read back', () => {
  const calendar = eventCard('calendar-pending-readback', '準備英文');
  const onConfirm = vi.fn();
  const onReconcile = vi.fn();
  const states = {
    [calendar.mutationId]: { status: 'unknown' as const, message: '行程結果尚未讀回' },
  };
  const view = render(
    <AssistantCardStack
      cards={[calendar, foodCard]}
      pending={false}
      states={states}
      onConfirm={onConfirm}
      onCancel={vi.fn()}
      onReconcile={onReconcile}
    />,
  );
  expect(screen.queryByRole('button', { name: /依序確認/ })).toBeNull();
  const food = screen.getByRole('button', { name: '確認' }) as HTMLButtonElement;
  expect(food.disabled).toBe(true);
  expect(screen.getByText(/前一筆個人行程結果尚未核對/)).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: '重新核對前一步行程' }));
  expect(onReconcile).toHaveBeenCalledTimes(1);
  expect(onReconcile).toHaveBeenCalledWith(calendar);
  expect(onConfirm).not.toHaveBeenCalled();

  view.rerender(
    <AssistantCardStack
      cards={[calendar, foodCard]}
      pending
      states={states}
      onConfirm={onConfirm}
      onCancel={vi.fn()}
      onReconcile={onReconcile}
    />,
  );
  const recheck = screen.getByRole('button', { name: '重新核對前一步行程' }) as HTMLButtonElement;
  expect(recheck.disabled).toBe(true);
  fireEvent.click(recheck);
  expect(onReconcile).toHaveBeenCalledTimes(1);
});

it('refuses to render a confirmation button for an unknown model tool', () => {
  const onConfirm = vi.fn();
  const unsupported: V2Card = {
    tool: 'unrecognized_write',
    token: 'unused',
    mutationId: 'm2',
    schoolId: 'pu',
    destination: '不應信任',
    args: { href: 'https://outside.example' },
  };
  const valid = eventCard('m1', '讀書準備');
  render(
    <AssistantCardStack
      cards={[valid, unsupported]}
      states={{}}
      pending={false}
      onConfirm={onConfirm}
      onCancel={vi.fn()}
    />,
  );
  expect(screen.getByLabelText('無法確認的任務')).toBeTruthy();
  expect(screen.queryByRole('button', { name: /依序確認/ })).toBeNull();
  expect(screen.getAllByRole('button', { name: '確認' })).toHaveLength(1);
  fireEvent.click(screen.getByRole('button', { name: '確認' }));
  expect(onConfirm).toHaveBeenCalledWith([valid]);
  expect(screen.queryByRole('link', { name: /outside/ })).toBeNull();
});

it('warns that order-mode confirmation may submit an order and does not expose a page shortcut', () => {
  const order = { ...foodCard, args: { ...foodCard.args, mode: 'order' } };
  render(
    <AssistantCardStack
      cards={[order]}
      states={{}}
      pending={false}
      onConfirm={vi.fn()}
      onCancel={vi.fn()}
    />,
  );
  expect(screen.getByText(/確認可能直接送出訂單/)).toBeTruthy();
  expect(screen.getByText('合計 80 元')).toBeTruthy();
  expect(screen.queryByRole('link', { name: '前往點餐頁' })).toBeNull();
  expect(screen.getByRole('button', { name: '確認' })).toBeTruthy();
  expect(screen.queryByText('已送出訂單')).toBeNull();
});

it('reports cross-service progress without treating a handoff as a finished order', () => {
  const calendar = eventCard('calendar-mixed-1', '資料庫複習');
  const page: V2Card = {
    tool: 'propose_open_page',
    token: 'page-mixed-1',
    mutationId: 'page-mixed-1',
    schoolId: 'pu',
    destination: '/map?schoolId=pu',
    args: { page: 'map' },
  };
  const { rerender } = render(
    <AssistantCardStack
      cards={[calendar, foodCard, page]}
      states={{
        [calendar.mutationId]: verifiedState(calendar),
        [foodCard.mutationId]: {
          status: 'handoff',
          href: '/food?tenant=fixture-realm',
          message: '點餐頁已備妥',
        },
      }}
      pending={false}
      onConfirm={vi.fn()}
      onCancel={vi.fn()}
    />,
  );
  const status = screen.getByLabelText('跨功能任務進度');
  expect(status.textContent).toContain('個人行程已讀回核對 1/1 項');
  expect(status.textContent).toContain('服務入口已備妥 1 項');
  expect(status.textContent).toContain('其他 1 項尚未確認完成');
  expect(status.textContent).toContain('服務入口不代表訂單、付款或作業已完成');
  expect(screen.queryByText('已完成 3/3 項')).toBeNull();
  expect(screen.queryByRole('button', { name: /依序確認/ })).toBeNull();

  rerender(
    <AssistantCardStack
      cards={[calendar, foodCard, page]}
      states={{
        [calendar.mutationId]: { status: 'unknown', message: '回執尚未核對' },
        [foodCard.mutationId]: {
          status: 'handoff',
          href: '/food?tenant=fixture-realm',
          message: '入口已備妥',
        },
      }}
      pending={false}
      onConfirm={vi.fn()}
      onCancel={vi.fn()}
    />,
  );
  expect(screen.getByLabelText('跨功能任務進度').textContent).toContain('待核對或有衝突 1 項');
  expect(screen.getByLabelText('跨功能任務進度').textContent).toContain('其他 1 項尚未確認完成');
});

it('does not show an irrelevant zero-calendar count for multiple service-only actions', () => {
  const page: V2Card = {
    tool: 'propose_open_page',
    token: 'service-entry',
    mutationId: 'service-entry',
    schoolId: 'pu',
    destination: '/map?schoolId=pu',
    args: { page: 'map' },
  };
  render(
    <AssistantCardStack
      cards={[foodCard, page]}
      states={{}}
      pending={false}
      onConfirm={vi.fn()}
      onCancel={vi.fn()}
    />,
  );
  const status = screen.getByLabelText('跨功能任務進度');
  expect(status.textContent).not.toContain('0/0');
  expect(status.textContent).toContain('服務入口已備妥 0 項');
  expect(status.textContent).toContain('其他 2 項尚未確認完成');
  expect(screen.queryByRole('button', { name: /依序確認/ })).toBeNull();
});

it.each(['cancelled', 'superseded'] as const)(
  'does not encourage retrying downstream cards after a %s prerequisite',
  (status) => {
    const first = eventCard('calendar-aborted-plan', '報告準備');
    render(
      <AssistantCardStack
        cards={[first, foodCard]}
        states={{ [first.mutationId]: { status } }}
        pending={false}
        onConfirm={vi.fn()}
        onCancel={vi.fn()}
      />,
    );
    expect(screen.getByText(/舊計畫不能繼續，請重新規劃後續步驟/)).toBeTruthy();
    expect((screen.getByRole('button', { name: '確認' }) as HTMLButtonElement).disabled).toBe(true);
    expect(screen.queryByRole('button', { name: /依序確認/ })).toBeNull();
  },
);

it('distinguishes an uncertain prior write from a confirmed failure and blocks automatic continuation', () => {
  const first = eventCard('calendar-unknown-step', '程式複習');
  const { rerender } = render(
    <AssistantCardStack
      cards={[first, foodCard]}
      states={{ [first.mutationId]: { status: 'unknown', message: '讀回中斷' } }}
      pending={false}
      onConfirm={vi.fn()}
      onCancel={vi.fn()}
    />,
  );
  expect(screen.getByText(/前一筆個人行程結果尚未核對/)).toBeTruthy();
  expect(screen.getByText(/不會自動繼續或重新送出/)).toBeTruthy();
  rerender(
    <AssistantCardStack
      cards={[first, foodCard]}
      states={{ [first.mutationId]: { status: 'conflict', message: '來源已改變' } }}
      pending={false}
      onConfirm={vi.fn()}
      onCancel={vi.fn()}
    />,
  );
  expect(screen.getByText(/前一筆個人行程與現有紀錄不一致/)).toBeTruthy();
  expect(screen.getByText(/避免重複建立/)).toBeTruthy();
  expect((screen.getByRole('button', { name: '確認' }) as HTMLButtonElement).disabled).toBe(true);
});

it('labels each card state with a chip and keeps 已完成 for a verified receipt only', () => {
  const card = eventCard('calendar-event-chip', '專題討論');
  const chip = () =>
    screen
      .getByRole('article', { name: '行程確認卡' })
      .querySelector('[data-card-phase]:not(article)')!;
  const view = render(
    <AssistantCardStack
      cards={[card]}
      states={{}}
      pending={false}
      onConfirm={vi.fn()}
      onCancel={vi.fn()}
    />,
  );
  expect(chip().textContent).toBe('待確認');
  // Nothing is written before confirmation and no push reminder follows: both stay visible.
  expect(screen.getByText('確認後才會寫入帳號的個人行事曆，不會發送推播提醒。')).toBeTruthy();
  expect(screen.getByText('詳細說明')).toBeTruthy();
  const states: Array<[Parameters<typeof AssistantCardStack>[0]['states'][string], string]> = [
    [{ status: 'executing' }, '處理中'],
    [{ status: 'checking' }, '核對中'],
    [{ status: 'unknown', message: '結果不明，請重新核對。' }, '結果不明'],
    [{ status: 'conflict', message: '帳號中的行程與提議不同。' }, '結果不明'],
    [{ status: 'cancelled' }, '已取消'],
    [{ status: 'superseded' }, '已取消'],
    [verifiedState(card), '已完成'],
  ];
  for (const [state, label] of states) {
    view.rerender(
      <AssistantCardStack
        cards={[card]}
        states={{ [card.mutationId]: state }}
        pending={false}
        onConfirm={vi.fn()}
        onCancel={vi.fn()}
      />,
    );
    // The outgoing label fades from an attribute; the card's text is only the current state.
    expect(chip().textContent).toBe(label);
    if (label !== '已完成') expect(screen.queryByText('已完成')).toBeNull();
    expect(screen.queryByText('確認後才會寫入帳號的個人行事曆，不會發送推播提醒。')).toBeNull();
  }
  expect(screen.getByLabelText('行程執行回執').textContent).toContain('已核對並加入個人行事曆');
});

it('never shows a service handoff as completed', () => {
  render(
    <AssistantCardStack
      cards={[foodCard]}
      states={{ 'food-1': { status: 'handoff', href: '/food', message: '已備妥點餐頁。' } }}
      pending={false}
      onConfirm={vi.fn()}
      onCancel={vi.fn()}
    />,
  );
  expect(screen.queryByText('已完成')).toBeNull();
  expect(screen.getByText('入口已備妥')).toBeTruthy();
  expect(screen.getByText('這份內容只會帶到點餐頁，沒有送出訂單或付款。')).toBeTruthy();
});

it.each(['local unavailable', 'verification warning', 'mismatched receipt'] as const)(
  'changes a verified chip to 待核對 for %s while preserving receipt and recovery',
  (reason) => {
    const card = eventCard('calendar-review-chip', '待核對的專題討論');
    const ready = verifiedState(card);
    const state = reason === 'local unavailable'
      ? { ...ready, local: 'unavailable' as const, localMessage: '請核對本機更新結果。' }
      : reason === 'verification warning'
        ? { ...ready, verificationWarning: '安排追蹤仍待核對。' }
        : verifiedState(eventCard('calendar-other-receipt', '另一筆行程'));
    const onConfirm = vi.fn();
    const onCancel = vi.fn();
    const onReconcile = vi.fn();
    const props = { cards: [card], pending: false, onConfirm, onCancel, onReconcile };
    const chip = () => screen.getByRole('article', { name: '行程確認卡' })
      .querySelector('[data-card-phase]:not(article)')!;
    const view = render(<AssistantCardStack {...props} states={{ [card.mutationId]: ready }} />);
    expect(chip().textContent).toBe('已完成');

    view.rerender(<AssistantCardStack {...props} states={{ [card.mutationId]: state }} />);
    expect(chip().getAttribute('data-card-phase')).toBe('pending');
    expect(chip().textContent).toBe('待核對');
    expect(screen.queryByText('已完成')).toBeNull();
    expect(screen.queryByText('核對中')).toBeNull();
    expect(screen.queryByText('結果不明')).toBeNull();
    expect(screen.getByLabelText('行程執行回執').textContent).toContain('已核對並加入個人行事曆');
    if (reason === 'local unavailable') {
      expect(screen.getByText(/帳號中已儲存，此裝置尚未更新/)).toBeTruthy();
      expect(screen.getByRole('link', { name: '開啟個人行事曆' }).getAttribute('href'))
        .toBe('/calendar?schoolId=pu');
    }
    if (reason === 'verification warning') expect(screen.getByText('安排追蹤仍待核對。')).toBeTruthy();
    expect(screen.queryByRole('button', { name: '確認' })).toBeNull();
    expect(screen.queryByRole('button', { name: '重試原確認' })).toBeNull();
    expect(onConfirm).not.toHaveBeenCalled();
    expect(onCancel).not.toHaveBeenCalled();
    expect(onReconcile).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', {
      name: reason === 'local unavailable' ? '重新核對並更新此裝置' : '重新核對結果',
    }));
    expect(onReconcile).toHaveBeenCalledExactlyOnceWith(card);
    expect(onConfirm).not.toHaveBeenCalled();
    expect(onCancel).not.toHaveBeenCalled();
  },
);
