import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import SchoolInfoPage from './page';
import { isPublicCampusPath, publicCampusServices } from '@/lib/publicCampusServices';

const context = vi.hoisted(() => ({
  status: 'ready' as 'ready' | 'loading' | 'error' | 'unselected',
  schoolId: 'pu' as string | null,
  schoolName: '靜宜大學' as string | null,
  schoolSearch: '?schoolId=pu&campus=pu',
}));

const auth = vi.hoisted(() => ({
  user: null as null | { email: string },
  loading: false,
}));

vi.mock('@/components/AuthGuard', () => ({ useAuth: () => auth }));

vi.mock('@/components/SchoolQuickPicker', () => ({
  SchoolQuickPicker: ({ label }: { label: string }) => <button type="button">{label}</button>,
}));

vi.mock('@/lib/useCampusBrowseContext', () => ({
  useCampusBrowseContext: () => context,
}));

vi.mock('@/components/SiteShell', () => ({
  SiteShell: ({
    children,
    schoolName,
  }: {
    children: React.ReactNode;
    schoolName?: string;
  }) => (
    <main>
      {schoolName ? <p data-testid="shell-school">{schoolName}</p> : null}
      {children}
    </main>
  ),
}));

beforeEach(() => {
  context.status = 'ready';
  context.schoolId = 'pu';
  context.schoolName = '靜宜大學';
  context.schoolSearch = '?schoolId=pu&campus=pu';
  auth.user = null;
  auth.loading = false;
});

afterEach(cleanup);

it('shows the school header, identity card, service entries and official site', () => {
  render(<SchoolInfoPage />);
  expect(screen.getByRole('heading', { name: '靜宜大學' })).toBeTruthy();
  // Without a confirmed campus selection the identity rows never claim a membership.
  expect(screen.getAllByText('尚未確認').length).toBeGreaterThan(0);
  expect(screen.getByRole('link', { name: '連結 TronClass' }).getAttribute('href')).toBe(
    '/login?schoolId=pu&campus=pu',
  );
  expect(screen.getByRole('heading', { name: '服務資訊' })).toBeTruthy();
  expect(screen.getByRole('link', { name: '學校課程' }).getAttribute('href')).toBe(
    '/school-courses?schoolId=pu&campus=pu',
  );
  expect(screen.getByRole('link', { name: '校園服務' }).getAttribute('href')).toBe(
    '/search?schoolId=pu&campus=pu',
  );
  expect(screen.getByRole('link', { name: '學校連線與登入' }).getAttribute('href')).toBe(
    '/login?schoolId=pu&campus=pu',
  );
  expect(screen.getByRole('link', { name: /撥打學校總機/ }).getAttribute('href')).toBe(
    'tel:0426328001',
  );
  expect(screen.getByRole('link', { name: '服務狀態' }).getAttribute('href')).toBe(
    '/school-info?campus=pu&section=services',
  );
  expect(screen.getByRole('button', { name: '複製學校總機' })).toBeTruthy();
  // The number and address stay available to assistive tech on the name-only rows.
  expect(screen.getByRole('button', { name: '複製學校總機' }).getAttribute('aria-describedby')).toBeTruthy();
  expect(
    document.getElementById(screen.getByRole('link', { name: /撥打學校總機/ }).getAttribute('aria-describedby')!)!
      .textContent,
  ).toBe('(04)26328001');
  const mapsLink = screen.getByRole('link', { name: '在地圖開啟（另開分頁）' });
  expect(document.getElementById(mapsLink.getAttribute('aria-describedby')!)!.textContent).toMatch(
    /臺中市沙鹿區臺灣大道七段200號/,
  );
  const maps = new URL(mapsLink.getAttribute('href')!);
  expect(maps.origin + maps.pathname).toBe('https://www.google.com/maps/search/');
  expect(maps.searchParams.get('query')).toContain('靜宜大學');
  expect(maps.searchParams.get('query')).not.toMatch(/-?\d+\.\d+,-?\d+\.\d+/);
  expect(mapsLink.getAttribute('rel')).toBe('noopener noreferrer');
  const site = screen.getByRole('link', { name: '開啟學校官方網站（另開分頁）' });
  expect(site.getAttribute('href')).toBe('http://www.pu.edu.tw');
  expect(site.getAttribute('rel')).toBe('noopener noreferrer');
  expect(site.getAttribute('target')).toBe('_blank');
});

it('does not show removed directory captions, source notes or career blurbs', () => {
  render(<SchoolInfoPage />);
  expect(screen.queryByText(/學年度名錄/)).toBeNull();
  expect(screen.queryByText(/上述為名錄中的機構地址/)).toBeNull();
  expect(screen.queryByText(/此頁提供公開聯絡方式/)).toBeNull();
  expect(screen.queryByText(/快照日期/)).toBeNull();
  expect(screen.queryByRole('heading', { name: '資料來源' })).toBeNull();
  expect(screen.queryByRole('heading', { name: '校方職涯資訊' })).toBeNull();
  expect(screen.queryByText(/職缺、實習與諮詢資訊/)).toBeNull();
  expect(screen.queryByRole('link', { name: /靜宜職涯/ })).toBeNull();
});

it('shows the school account as signed in and links to sign-in methods', () => {
  auth.user = { email: '411012345@pu.edu.tw' };
  render(<SchoolInfoPage />);
  // The auth user alone does not confirm a school identity; SchoolServiceStatus reads it.
  expect(screen.queryByText('已登入')).toBeNull();
  expect(screen.queryByRole('link', { name: '連結 TronClass' })).toBeNull();
  expect(screen.getByRole('link', { name: '學校連線與登入' }).getAttribute('href')).toBe(
    '/account/sign-in-methods',
  );
});

it('offers copy instead of dial for ambiguous range telephone rows', async () => {
  const writeText = vi.fn(async () => undefined);
  Object.defineProperty(navigator, 'clipboard', {
    configurable: true,
    value: { writeText },
  });
  context.schoolId = 'chu';
  context.schoolName = '中華大學';
  render(<SchoolInfoPage />);
  expect(screen.queryByRole('link', { name: /撥打學校總機/ })).toBeNull();
  const plaque = screen.getByTestId('school-info-plaque');
  const copy = screen.getByRole('button', { name: /複製學校總機/ });
  expect(document.getElementById(copy.getAttribute('aria-describedby')!)!.textContent).toBe('(03)5374281~5');
  copy.focus();
  copy.click();
  expect(writeText).toHaveBeenCalledWith('(03)5374281~5');
  expect(await screen.findByText('已複製學校總機號碼。')).toBeTruthy();
  expect(screen.getByTestId('school-info-plaque')).toBe(plaque);
  expect(document.activeElement).toBe(copy);
});

it('shows loading, error, and unselected states without foreign school content', () => {
  context.status = 'loading';
  context.schoolId = null;
  const { rerender } = render(<SchoolInfoPage />);
  expect(screen.getByText('正在讀取所選校園…')).toBeTruthy();
  expect(screen.queryByText('靜宜大學')).toBeNull();
  expect(screen.queryByTestId('shell-school')).toBeNull();

  context.status = 'error';
  rerender(<SchoolInfoPage />);
  expect(screen.getByText('目前無法確認學校')).toBeTruthy();
  expect(screen.getByText('校園目錄讀取失敗')).toBeTruthy();

  context.status = 'unselected';
  rerender(<SchoolInfoPage />);
  expect(screen.getByRole('button', { name: '選擇學校' })).toBeTruthy();
  expect(screen.queryByText('選好學校，即可查看該校公開的聯絡與來源資訊。')).toBeNull();
  expect(screen.queryByRole('link', { name: '開啟學校官方網站（另開分頁）' })).toBeNull();
  expect(screen.queryByRole('heading', { name: '校方職涯資訊' })).toBeNull();
});

it('keeps unknown or conflicting identities unavailable', () => {
  context.schoolId = 'unknown-campus';
  context.schoolName = '未知學校';
  const { rerender } = render(<SchoolInfoPage />);
  expect(screen.getByText('學校資料尚未提供')).toBeTruthy();
  expect(screen.queryByRole('link', { name: '開啟學校官方網站（另開分頁）' })).toBeNull();

  context.schoolId = 'pu';
  context.schoolName = '國立清華大學';
  rerender(<SchoolInfoPage />);
  expect(screen.getByText('學校資料尚未提供')).toBeTruthy();
  expect(screen.queryByText('靜宜大學')).toBeNull();
  expect(screen.queryByTestId('shell-school')).toBeNull();

  context.schoolId = 'nthu';
  context.schoolName = '靜宜大學';
  rerender(<SchoolInfoPage />);
  expect(screen.queryByText('靜宜大學')).toBeNull();
  expect(screen.queryByTestId('shell-school')).toBeNull();
});

it('clears previous school content when the selection switches', () => {
  const { rerender } = render(<SchoolInfoPage />);
  expect(screen.getByRole('heading', { name: '靜宜大學' })).toBeTruthy();
  const plaque = screen.getByTestId('school-info-plaque');
  rerender(<SchoolInfoPage />);
  expect(screen.getByTestId('school-info-plaque')).toBe(plaque);

  context.schoolId = 'nthu';
  context.schoolName = '國立清華大學';
  rerender(<SchoolInfoPage />);
  expect(screen.getByTestId('school-info-plaque')).not.toBe(plaque);
  expect(screen.getByRole('heading', { name: '國立清華大學' })).toBeTruthy();
  expect(screen.queryByRole('heading', { name: '靜宜大學' })).toBeNull();
  expect(screen.getByTestId('shell-school').textContent).toBe('國立清華大學');
  expect(screen.getByRole('link', { name: '開啟學校官方網站（另開分頁）' }).getAttribute('href')).toBe(
    'http://www.nthu.edu.tw',
  );
});

it('registers school-info as a public campus entry that preserves selection', () => {
  expect(isPublicCampusPath('/school-info')).toBe(true);
  expect(publicCampusServices.some((service) => service.href === '/school-info')).toBe(true);
});

it('falls back to a selectable number with retry when copy is rejected (SV978D)', async () => {
  const writeText = vi
    .fn<(value: string) => Promise<void>>()
    .mockRejectedValueOnce(new Error('denied'))
    .mockResolvedValueOnce(undefined);
  Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } });
  context.schoolId = 'chu';
  context.schoolName = '中華大學';
  render(<SchoolInfoPage />);
  screen.getByRole('button', { name: /複製學校總機/ }).click();
  expect(await screen.findByText('請手動複製學校總機')).toBeTruthy();
  expect(screen.getByRole('status', { name: '學校總機' }).textContent).toBe('(03)5374281~5');
  expect(screen.queryByText('已複製學校總機號碼。')).toBeNull();
  screen.getByRole('button', { name: '重試複製' }).click();
  expect(await screen.findByText('已複製學校總機號碼。')).toBeTruthy();
  expect(screen.queryByText('請手動複製學校總機')).toBeNull();
});

it('offers another school when the directory has no record (SV979D)', () => {
  context.schoolId = 'unknown-campus';
  context.schoolName = '未知學校';
  render(<SchoolInfoPage />);
  expect(screen.getByText('學校資料尚未提供')).toBeTruthy();
  expect(screen.getByRole('button', { name: '重新選擇學校' })).toBeTruthy();
});
