import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { AdminMerchantGuide, merchantProgramLoader } from './AdminMerchantGuide';
import { OpsCapabilitiesContext } from './capabilities';
import type { OpsCapability } from './operationsApi';

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

it('explains how a store joins and signs in without reading anything by default', () => {
  const fetcher = vi.fn();
  vi.stubGlobal('fetch', fetcher);
  render(<AdminMerchantGuide />);
  expect(screen.getByRole('complementary', { name: '店家怎麼加入與登入' })).toBeTruthy();
  expect(screen.getByText(/店家使用自己的 nuni 帳號/)).toBeTruthy();
  expect(screen.getByText(/店家用申請時使用的帳號回到「我的門市」頁/)).toBeTruthy();
  expect(screen.getByText('/merchant/workspace?view=locations')).toBeTruthy();
  expect(screen.queryByText(/Google 帳號/)).toBeNull();
  expect(screen.getByText(/平台不需要、也不能替店家建立帳號/)).toBeTruthy();
  expect(screen.queryByText('店家現在可以向哪些學校申請')).toBeNull();
  expect(screen.queryByRole('button', { name: '查看已登錄的店家' })).toBeNull();
  expect(fetcher).not.toHaveBeenCalled();
});

it('names the schools that accept store applications', async () => {
  render(<AdminMerchantGuide loadPrograms={async () => ['第一學校', '第二學校']} />);
  expect(screen.getByText('正在確認哪些學校開放店家申請…')).toBeTruthy();
  expect(await screen.findByText(/目前開放店家申請的學校：第一學校、第二學校/)).toBeTruthy();
  expect(screen.getByText(/其他學校的店家還送不出申請/)).toBeTruthy();
});

it('says plainly when no school accepts store applications yet', async () => {
  render(<AdminMerchantGuide loadPrograms={async () => []} />);
  const warning = await screen.findByRole('alert');
  expect(warning.textContent).toContain('目前沒有任何學校開放店家申請，店家到進駐頁也送不出申請。');
  expect(warning.textContent).toContain('要由系統維護人員設定');
});

it('does not guess when the list cannot be read, and reads it again on request', async () => {
  const load = vi
    .fn()
    .mockRejectedValueOnce(new Error('offline'))
    .mockResolvedValueOnce(['第一學校']);
  render(<AdminMerchantGuide loadPrograms={load} />);
  expect((await screen.findByRole('alert')).textContent).toBe('目前無法確認哪些學校開放店家申請。');
  expect(screen.queryByText(/目前沒有任何學校開放/)).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: '重新確認' }));
  expect(await screen.findByText(/目前開放店家申請的學校：第一學校/)).toBeTruthy();
  expect(load).toHaveBeenCalledTimes(2);
});

it('copies the application page address to hand to a store', async () => {
  const writeText = vi.fn().mockResolvedValue(undefined);
  vi.stubGlobal('navigator', { ...navigator, clipboard: { writeText } });
  const onDirectory = vi.fn();
  render(<AdminMerchantGuide onDirectory={onDirectory} />);
  fireEvent.click(screen.getByRole('button', { name: '複製店家申請頁網址' }));
  await screen.findByText('已複製，可以直接貼給店家。');
  expect(writeText).toHaveBeenCalledWith(`${window.location.origin}/merchant/apply`);
  fireEvent.click(screen.getByRole('button', { name: '查看已登錄的店家' }));
  expect(onDirectory).toHaveBeenCalledTimes(1);
});

it('shows the address to copy by hand when the browser refuses', async () => {
  vi.stubGlobal('navigator', {
    ...navigator,
    clipboard: { writeText: vi.fn().mockRejectedValue(new Error('denied')) },
  });
  render(<AdminMerchantGuide />);
  fireEvent.click(screen.getByRole('button', { name: '複製店家申請頁網址' }));
  expect((await screen.findByRole('alert')).textContent).toBe(
    `無法自動複製，請手動複製網址：${window.location.origin}/merchant/apply`,
  );
  expect(screen.queryByText('已複製，可以直接貼給店家。')).toBeNull();
});

it('reads the same list a store sees, with this session only', async () => {
  const fetcher = vi.fn().mockResolvedValue(
    new Response(
      JSON.stringify({
        programs: [{ tenantId: 'school-one', name: '第一學校', note: '', campuses: [] }],
      }),
      { status: 200, headers: { 'content-type': 'application/json' } },
    ),
  );
  vi.stubGlobal('fetch', fetcher);
  const names = await merchantProgramLoader('a'.repeat(43))(new AbortController().signal);
  expect(names).toEqual(['第一學校']);
  const [url, options] = fetcher.mock.calls[0];
  expect(url).toBe('/api/nuni/merchant-onboarding-programs');
  expect(options.method).toBe('GET');
  expect(options.headers['X-Campus-Session']).toBe('a'.repeat(43));
});

it.each([
  ['a refusal', () => new Response('{}', { status: 403 })],
  ['a malformed answer', () => new Response(JSON.stringify({ programs: [{ name: 5 }] }))],
])('treats %s as unknown rather than as an empty list', async (_name, answer) => {
  vi.stubGlobal(
    'fetch',
    vi.fn().mockImplementation(async () => answer()),
  );
  await expect(
    merchantProgramLoader('a'.repeat(43))(new AbortController().signal),
  ).rejects.toBeTruthy();
  await waitFor(() => undefined);
});

function withCapabilities(capabilities: OpsCapability[], guide: React.ReactNode) {
  return render(
    <OpsCapabilitiesContext.Provider value={new Set(capabilities)}>
      {guide}
    </OpsCapabilitiesContext.Provider>,
  );
}

it('sends the operator to the school page when schools can be opened for stores here', async () => {
  const onSchools = vi.fn();
  const view = withCapabilities(
    ['merchant-onboarding'],
    <AdminMerchantGuide loadPrograms={async () => []} onSchools={onSchools} />,
  );
  const warning = await screen.findByRole('alert');
  expect(warning.textContent).toContain('請到要開放的學校頁面，在「店家進駐」按「開放店家申請」。');
  expect(warning.textContent).not.toContain('系統維護人員');
  fireEvent.click(screen.getByRole('button', { name: '前往學校設定店家進駐' }));
  expect(onSchools).toHaveBeenCalledTimes(1);
  // Filing for a store needs its own support; without it the guide does not promise it.
  expect(screen.queryByText(/代店家送出申請/)).toBeNull();
  view.unmount();

  withCapabilities(
    ['merchant-onboarding', 'merchant-application-on-behalf'],
    <AdminMerchantGuide loadPrograms={async () => ['第一學校']} onSchools={onSchools} />,
  );
  expect(await screen.findByText(/其他學校要開放，請到該校頁面的「店家進駐」設定。/)).toBeTruthy();
  expect(screen.getByText(/你可以用這一頁的「代店家送出申請」替他填/)).toBeTruthy();
  expect(screen.getByText(/店家仍要先登入自己的 nuni 帳號/)).toBeTruthy();
  expect(screen.queryByText(/Google 帳號/)).toBeNull();
});
