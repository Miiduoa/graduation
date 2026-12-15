import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { ReactNode } from 'react';
import HealthPage from './page';

const state = vi.hoisted(() => ({
  selectedSchool: { id: 'pu', name: '靜宜大學' } as { id: string; name: string } | null,
  schools: [{ id: 'pu', name: '靜宜大學', code: 'PU' }],
  selectSchool: vi.fn(),
  onRetryCatalog: vi.fn(),
  loading: false,
  catalogStatus: 'ready',
  requestedUnavailable: false,
  isolated: false,
}));
vi.mock('@/components/SelectedSchoolProvider', () => ({
  useOptionalSelectedSchool: () => (state.isolated ? null : state),
}));
vi.mock('@/components/SiteShell', () => ({
  SiteShell: ({ children, title }: { children: ReactNode; title: string }) => (
    <main>
      <h1>{title}</h1>
      {children}
    </main>
  ),
}));

beforeEach(() => {
  vi.clearAllMocks();
  Object.assign(state, {
    selectedSchool: { id: 'pu', name: '靜宜大學' },
    loading: false,
    catalogStatus: 'ready',
    requestedUnavailable: false,
    isolated: false,
  });
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const withTopic = (service: string, campus = 'pu') => (
  <HealthPage searchParams={Promise.resolve({ service, campus })} />
);
const link = (name: string) => screen.getByRole('link', { name });
const externalLink = (name: string) => link(name + '（另開分頁）');

it('links every Providence topic with its campus and keeps the browser address independent of the official URL', () => {
  render(<HealthPage />);
  expect(screen.getAllByRole('link')).toHaveLength(5);
  for (const [label, topic] of [
    ['諮商申請', 'counselling'],
    ['特約醫院', 'hospitals'],
    ['學生健康檢查', 'checkup'],
    ['校園 AED 位置', 'aed'],
    ['諮商暨健康中心', 'center'],
  ]) {
    expect(link(label).getAttribute('href')).toBe(
      '/health?service=' + topic + '&schoolId=pu&campus=pu',
    );
  }
});

it.each([
  ['counselling', '查看諮商申請方式', 'p/412-1067-1754.php?Lang=zh-tw'],
  ['hospitals', '查看特約醫院', 'p/412-1067-1775.php?Lang=zh-tw'],
  ['checkup', '查看健檢公告', 'p/412-1067-1787.php?Lang=zh-tw'],
  ['aed', '開啟校方 AED 分布圖', 'p/412-1067-1797.php?Lang=zh-tw'],
  ['center', '前往中心網站', ''],
])(
  'matches the native school destination for %s without claiming a result',
  async (topic, action, path) => {
    await act(async () => {
      render(withTopic(topic, 'tw-pu'));
    });
    const destination = externalLink(action);
    expect(destination.getAttribute('href')).toBe('https://osachc.pu.edu.tw/' + path);
    expect(destination.getAttribute('target')).toBe('_blank');
    expect(destination.getAttribute('rel')).toBe('noopener noreferrer');
    expect(link('返回校園健康').getAttribute('href')).toBe('/health?schoolId=pu&campus=pu');
    expect(document.body.textContent).not.toMatch(/預約成功|健檢結果已|已完成申請/);
  },
);

it('recovers a blocked external hand-off, detaches the new tab and clears the error when retrying', async () => {
  const replace = vi.fn();
  const child = { opener: window as Window | null, location: { replace } };
  const open = vi
    .spyOn(window, 'open')
    .mockReturnValueOnce(null)
    .mockReturnValue(child as unknown as Window);
  vi.stubGlobal(
    'requestAnimationFrame',
    vi.fn(() => 1),
  );
  vi.stubGlobal('cancelAnimationFrame', vi.fn());
  await act(async () => {
    render(withTopic('counselling'));
  });
  fireEvent.click(externalLink('查看諮商申請方式'));
  expect(screen.getByRole('alert').textContent).toContain('校方網頁無法開啟');
  const url = 'https://osachc.pu.edu.tw/p/412-1067-1754.php?Lang=zh-tw';
  expect(link('在此分頁開啟').getAttribute('href')).toBe(url);
  fireEvent.click(externalLink('查看諮商申請方式'));
  expect(child.opener).toBeNull();
  expect(replace).toHaveBeenCalledWith(url);
  expect(screen.getByRole('status').textContent).toContain('正在開啟校方服務');
  expect(screen.queryByRole('alert')).toBeNull();
  fireEvent.click(externalLink('查看諮商申請方式'));
  expect(open).toHaveBeenCalledTimes(2);
});

it('drops old links and errors when the selected school changes under a stale topic URL', async () => {
  vi.spyOn(window, 'open').mockImplementation(() => {
    throw new Error('blocked');
  });
  const view = render(<HealthPage />);
  await act(async () => {
    view.rerender(withTopic('aed'));
  });
  fireEvent.click(externalLink('開啟校方 AED 分布圖'));
  expect(screen.getByRole('alert')).toBeTruthy();
  state.selectedSchool = { id: 'ntu', name: '國立臺灣大學' };
  await act(async () => {
    view.rerender(withTopic('aed'));
  });
  expect(screen.queryByRole('alert')).toBeNull();
  expect(screen.queryByText(/AED|靜宜/)).toBeNull();
  expect(link('學校健康服務').getAttribute('href')).toContain('campus=ntu');
  await act(async () => {
    view.rerender(withTopic('center', 'ntu'));
  });
  expect(screen.getByText(/在臺大學生專區查找/)).toBeTruthy();
  expect(externalLink('開啟校方網站').getAttribute('href')).toBe('https://www.ntu.edu.tw/student.html');
});

it('unknown school, unselected campus and invalid URLs never show a default university', async () => {
  state.selectedSchool = { id: 'unknown', name: '其他學校' };
  const view = render(<HealthPage />);
  expect(screen.getByText('學校健康服務尚未提供')).toBeTruthy();
  expect(link('查看學校資訊').getAttribute('href')).toContain('campus=unknown');
  state.selectedSchool = null;
  view.rerender(<HealthPage />);
  expect(screen.getByRole('group', { name: '選擇學校' })).toBeTruthy();
  state.isolated = true;
  view.rerender(<HealthPage />);
  expect(screen.queryByText('諮商申請')).toBeNull();
  expect(
    screen.queryByRole('status', { name: '正在讀取學校目錄…' }) ||
      screen.queryByRole('alert') ||
      screen.getByRole('link', { name: '選擇學校' }),
  ).toBeTruthy();
  await act(async () => {
    view.rerender(withTopic('https://untrusted.invalid', 'pu'));
  });
  expect(document.body.innerHTML).not.toContain('untrusted.invalid');
});

it('uses the existing directory loading and retry controls', () => {
  state.loading = true;
  const view = render(<HealthPage />);
  expect(screen.getByRole('status').textContent).toContain('正在讀取學校清單');
  state.loading = false;
  state.catalogStatus = 'error';
  view.rerender(<HealthPage />);
  fireEvent.click(screen.getByRole('button', { name: '重新讀取' }));
  expect(state.onRetryCatalog).toHaveBeenCalledOnce();
  expect(screen.queryByText('諮商申請')).toBeNull();
});
