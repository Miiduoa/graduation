import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { PersonalImportRecord } from '@campus/shared/src/imports/types';
import { FoodPickupSchedule } from './FoodPickupSchedule';
import { FoodMenu } from './FoodMenu';
import type { FoodClient } from './FoodWorkspace';
import { menuFixture, quoteFixture } from './foodTestFixtures';

const state = vi.hoisted(() => ({
  owner: 'platform:account-a',
  schoolId: 'pu',
  loading: false,
  confirmed: true,
  loaded: true,
  error: '',
  importedReady: true,
  records: [] as PersonalImportRecord[],
  manual: [] as PersonalImportRecord[] | null,
  read: vi.fn(),
  retry: vi.fn(),
}));
vi.mock('@/lib/usePersonalImports', () => ({
  usePersonalImportScope: () => ({
    scope: { owner: state.owner, schoolId: state.schoolId },
    loading: state.loading,
    canPrepareSchoolDraft: state.confirmed,
    scopeKey: state.owner + ':' + state.schoolId,
  }),
}));
vi.mock('@/lib/usePersonalTodayRecords', () => ({
  usePersonalTodayRecords: () => {
    state.read();
    return {
      context: {
        scope: { owner: state.owner, schoolId: state.schoolId },
        loading: state.loading,
        canPrepareSchoolDraft: state.confirmed,
      },
      imported: { records: state.records, ready: state.importedReady },
      manual: state.manual,
      loaded: state.loaded,
      schoolId: state.schoolId,
      error: state.error,
      retry: state.retry,
    };
  },
}));
const now = Date.parse('2026-11-30T10:00:00+08:00');
const base = {
  schoolId: 'pu',
  academicYear: '115',
  semester: '1',
  batchId: 'test',
  importedAt: '2026-11-29T00:00:00Z',
  source: { type: 'paste' as const, line: 1, rawText: '' },
};
const props = { accountId: 'account-a', schoolId: 'pu', pickup: '', now, disabled: false };

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(now);
  state.owner = 'platform:account-a';
  state.schoolId = 'pu';
  state.loading = false;
  state.confirmed = true;
  state.loaded = true;
  state.error = '';
  state.importedReady = true;
  state.manual = [];
  state.records = [
    {
      ...base,
      id: 'morning',
      kind: 'timetable',
      title: '上午課',
      dayOfWeek: 1,
      startTime: '09:00',
      endTime: '11:00',
    },
  ];
  state.read.mockClear();
  state.retry.mockClear();
  sessionStorage.clear();
});
afterEach(() => vi.useRealTimers());

function expand() {
  fireEvent.click(screen.getByRole('button', { name: '依課表找取餐時間' }));
}
function choice(time = '11:10') {
  return screen.getByRole('button', { name: `改成 2026-11-30 ${time} 取餐，預留 15 分鐘` });
}

it('reads schedule only when requested and only applies a selected time', () => {
  const select = vi.fn();
  render(<FoodPickupSchedule {...props} onSelect={select} />);
  expect(state.read).not.toHaveBeenCalled();
  expand();
  expect(choice()).toBeTruthy();
  expect(select).not.toHaveBeenCalled();
  fireEvent.click(choice());
  expect(select).toHaveBeenCalledExactlyOnceWith('2026-11-30T11:10');
});

it.each(['owner', 'school', 'unconfirmed'])(
  'does not read or offer another scope: %s',
  (reason) => {
    if (reason === 'owner') state.owner = 'platform:account-b';
    if (reason === 'school') state.schoolId = 'nthu';
    if (reason === 'unconfirmed') state.confirmed = false;
    const select = vi.fn();
    render(<FoodPickupSchedule {...props} onSelect={select} />);
    expand();
    expect(screen.getByText('尚未確認這個帳號與校園的課表。')).toBeTruthy();
    expect(state.read).not.toHaveBeenCalled();
    expect(screen.queryByRole('button', { name: /改成/ })).toBeNull();
    expect(select).not.toHaveBeenCalled();
  },
);

it('withdraws old suggestions immediately while switching account or school', () => {
  const select = vi.fn();
  const view = render(<FoodPickupSchedule {...props} onSelect={select} />);
  expand();
  expect(choice()).toBeTruthy();
  state.owner = 'platform:account-b';
  view.rerender(<FoodPickupSchedule {...props} onSelect={select} />);
  expect(screen.queryByRole('button', { name: /改成/ })).toBeNull();
  expect(select).not.toHaveBeenCalled();
});

it('waits for both sources and offers retry after a real read failure', () => {
  state.loaded = false;
  const view = render(<FoodPickupSchedule {...props} onSelect={vi.fn()} />);
  expand();
  expect(screen.getByText('正在核對課表與個人行程…')).toBeTruthy();
  expect(screen.queryByRole('button', { name: /改成/ })).toBeNull();
  state.loaded = true;
  state.error = 'read failed';
  view.rerender(<FoodPickupSchedule {...props} onSelect={vi.fn()} />);
  fireEvent.click(screen.getByRole('button', { name: '重新讀取課表與行程' }));
  expect(state.retry).toHaveBeenCalledOnce();
  expect(screen.queryByRole('button', { name: /改成/ })).toBeNull();
});

it('warns when the chosen pickup window now overlaps a newly read event', () => {
  const view = render(
    <FoodPickupSchedule {...props} pickup="2026-11-30T11:10" onSelect={vi.fn()} />,
  );
  expand();
  state.records = [
    ...state.records,
    {
      ...base,
      id: 'new-event',
      kind: 'events',
      title: '討論',
      date: '2026-11-30',
      startTime: '11:00',
      endTime: '12:00',
      allDay: false,
    },
  ];
  view.rerender(<FoodPickupSchedule {...props} pickup="2026-11-30T11:10" onSelect={vi.fn()} />);
  expect(screen.getByRole('heading', { name: '重新確認取餐時間' })).toBeTruthy();
  expect(screen.getByText('所選時間與課表、行程或前後預留時間重疊。請重新選擇。')).toBeTruthy();
  expect(screen.queryByRole('button', { name: /改成 2026-11-30 11:10/ })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: '重新讀取課表與行程' }));
  expect(state.retry).toHaveBeenCalledOnce();
  expect(choice('12:10')).toBeTruthy();
});

it('does not apply a candidate after time moves beyond it', () => {
  const select = vi.fn();
  render(<FoodPickupSchedule {...props} onSelect={select} />);
  expand();
  vi.setSystemTime(Date.parse('2026-11-30T12:00:00+08:00'));
  fireEvent.click(choice());
  expect(select).not.toHaveBeenCalled();
  expect(screen.getByText('時段已更新，請重新選擇取餐時間。')).toBeTruthy();
});

it('keeps schedule controls disabled during a pending food operation', () => {
  const select = vi.fn();
  const view = render(<FoodPickupSchedule {...props} onSelect={select} />);
  expand();
  view.rerender(<FoodPickupSchedule {...props} disabled onSelect={select} />);
  fireEvent.click(choice());
  expect((choice() as HTMLButtonElement).disabled).toBe(true);
  expect(select).not.toHaveBeenCalled();
});

it('requires a selected pickup time, requotes a changed slot, and never orders without final confirmation', async () => {
  const client = {
    getMenu: vi.fn(async () => menuFixture()),
    createQuote: vi.fn(async (_tenant, input) => quoteFixture(input.requestedPickupAt)),
    createOrder: vi.fn(async () => ({
      orderId: 'new-order',
      state: 'payment-pending',
      updatedAt: '2026-11-30T02:00:00Z',
      replayed: false,
    })),
  };
  const onOrder = vi.fn();
  render(
    <FoodMenu
      client={client as unknown as FoodClient}
      cache={new Map()}
      accountId="account-a"
      schoolId="pu"
      tenantId="campus-one"
      locationId="store-1"
      onBack={vi.fn()}
      onOrder={onOrder}
    />,
  );
  const count = await screen.findByLabelText('蔬菜便當 數量');
  const time = screen.getByLabelText('預計取餐時間（台灣時間）') as HTMLInputElement;
  expect(time.value).toBe('');
  fireEvent.change(count, { target: { value: '1' } });
  fireEvent.click(screen.getByLabelText('加飯（+NT$20）'));
  fireEvent.click(screen.getByRole('button', { name: '計算金額與確認庫存' }));
  expect(screen.getByText('請選擇尚未過去的取餐時間。')).toBeTruthy();
  expect(client.createQuote).not.toHaveBeenCalled();
  expand();
  fireEvent.click(choice());
  expect((screen.getByLabelText('預計取餐時間（台灣時間）') as HTMLInputElement).value).toBe(
    '2026-11-30T11:10',
  );
  expect(client.createQuote).not.toHaveBeenCalled();
  expect(client.createOrder).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: '計算金額與確認庫存' }));
  const first = await screen.findByRole('region', { name: '送出前確認' });
  await waitFor(() =>
    expect(
      (screen.getByRole('button', { name: '依課表找取餐時間' }) as HTMLButtonElement).disabled,
    ).toBe(false),
  );
  expect(client.createQuote).toHaveBeenLastCalledWith(
    'campus-one',
    expect.objectContaining({
      requestedPickupAt: '2026-11-30T03:10:00.000Z',
    }),
  );
  fireEvent.click(within(first).getByRole('checkbox'));
  expand();
  fireEvent.click(choice('11:40'));
  expect((screen.getByLabelText('預計取餐時間（台灣時間）') as HTMLInputElement).value).toBe(
    '2026-11-30T11:40',
  );
  expect(screen.queryByRole('region', { name: '送出前確認' })).toBeNull();
  expect(client.createOrder).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: '計算金額與確認庫存' }));
  const second = await screen.findByRole('region', { name: '送出前確認' });
  await waitFor(() =>
    expect((within(second).getByRole('checkbox') as HTMLInputElement).disabled).toBe(false),
  );
  expect((within(second).getByRole('checkbox') as HTMLInputElement).checked).toBe(false);
  expect((screen.getByRole('button', { name: '確認送出訂單' }) as HTMLButtonElement).disabled).toBe(
    true,
  );
  fireEvent.click(within(second).getByRole('checkbox'));
  fireEvent.click(screen.getByRole('button', { name: '確認送出訂單' }));
  await waitFor(() => expect(onOrder).toHaveBeenCalledExactlyOnceWith('new-order'));
  expect(client.createOrder).toHaveBeenCalledOnce();
}, 15000);

it('updates the selected date and duration without choosing a slot or sending an order', () => {
  const select = vi.fn();
  render(<FoodPickupSchedule {...props} onSelect={select} />);
  expand();
  fireEvent.click(screen.getByRole('button', { name: '30 分鐘' }));
  expect(screen.getByRole('button', { name: '30 分鐘' }).getAttribute('aria-pressed')).toBe('true');
  expect(
    screen.getByRole('button', { name: '改成 2026-11-30 11:10 取餐，預留 30 分鐘' }).textContent,
  ).toBe('11:10–11:40');
  fireEvent.change(screen.getByLabelText('日期'), { target: { value: '2026-12-01' } });
  expect(
    screen.getByRole('button', { name: '改成 2026-12-01 08:00 取餐，預留 30 分鐘' }),
  ).toBeTruthy();
  fireEvent.change(screen.getByLabelText('日期'), { target: { value: '2026-12-07' } });
  expect(screen.getByText('請選擇今天起七天內的取餐日期。')).toBeTruthy();
  expect(screen.queryByRole('button', { name: /改成/ })).toBeNull();
  expect(select).not.toHaveBeenCalled();
});

it('refreshes real sources without forcing a conflict or automatically selecting a slot', () => {
  const select = vi.fn();
  render(<FoodPickupSchedule {...props} onSelect={select} />);
  expand();
  fireEvent.click(screen.getByRole('button', { name: '重新讀取課表與行程' }));
  expect(state.retry).toHaveBeenCalledOnce();
  expect(screen.getByRole('heading', { name: '找取餐空檔' })).toBeTruthy();
  expect(choice()).toBeTruthy();
  expect(select).not.toHaveBeenCalled();
});

it('returns from conflict to current choices, then back to the restaurant list', () => {
  state.manual = [
    {
      ...base,
      id: 'meeting',
      kind: 'events',
      title: '討論',
      date: '2026-11-30',
      startTime: '11:00',
      endTime: '12:00',
      allDay: false,
    },
  ];
  const back = vi.fn();
  render(
    <FoodPickupSchedule
      {...props}
      pickup="2026-11-30T11:10"
      initiallyExpanded
      onBack={back}
      onSelect={vi.fn()}
    />,
  );
  expect(screen.getByRole('heading', { name: '重新確認取餐時間' })).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: '返回' }));
  expect(back).not.toHaveBeenCalled();
  expect(choice('12:10')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: '返回' }));
  expect(back).toHaveBeenCalledOnce();
});
