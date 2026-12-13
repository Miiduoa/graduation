import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import LibraryPage from './page';
const context = vi.hoisted(() => ({
  status: 'ready' as 'ready' | 'loading' | 'error' | 'unselected',
  schoolId: 'pu' as string | null,
  schoolName: '靜宜大學',
  schoolSearch: '?schoolId=pu&campus=pu',
}));
vi.mock('@/lib/useCampusBrowseContext', () => ({
  useCampusBrowseContext: () => context,
}));
vi.mock('@/components/AuthGuard', () => ({
  useAuth: () => ({ user: null, loading: false }),
}));
vi.mock('@/components/SiteShell', () => ({
  SiteShell: ({ children }: { children: React.ReactNode }) => <main>{children}</main>,
}));
beforeEach(() => {
  context.status = 'ready';
  context.schoolId = 'pu';
  context.schoolName = '靜宜大學';
  context.schoolSearch = '?schoolId=pu&campus=pu';
});
afterEach(cleanup);
function catalogFormUrl() {
  const form = screen.getByRole('form', { name: '搜尋本校館藏' }) as HTMLFormElement;
  const url = new URL(form.action);
  const data = new FormData(form);
  data.forEach((value, key) => url.searchParams.append(key, String(value)));
  return url;
}
it('opens the Providence catalog form from the scoped library link for its documented alias', () => {
  context.schoolId = 'tw-pu';
  context.schoolSearch = '?schoolId=tw-pu';
  render(<LibraryPage />);
  expect(screen.getByRole('button', { name: '搜尋學校館藏（另開分頁）' }).closest('form')?.action).toBe('https://webpacx.lib.pu.edu.tw/search');
  expect(screen.getByText('蓋夏圖書館')).toBeTruthy();
});

it('searches the official catalog with the chosen field and user input', () => {
  render(<LibraryPage />);
  const input = screen.getByLabelText('關鍵字') as HTMLInputElement;
  const button = screen.getByRole('button', { name: '搜尋學校館藏（另開分頁）' }) as HTMLButtonElement;
  expect(button.disabled).toBe(true);
  fireEvent.change(input, { target: { value: '資料庫 & SQL' } });
  fireEvent.change(screen.getByLabelText('搜尋範圍'), { target: { value: 'Title' } });
  expect(button.disabled).toBe(false);
  const form = button.closest('form')!;
  expect(form.action).toBe('https://webpacx.lib.pu.edu.tw/search');
  expect(form.method).toBe('get');
  expect(form.target).toBe('_blank');
  expect(form.getAttribute('rel')).toBe('noopener noreferrer');
  expect(new FormData(form).get('searchInput')).toBe('資料庫 & SQL');
  expect(new FormData(form).get('searchField')).toBe('Title');
});
it('sends personal borrowing actions to the library instead of reporting local success', () => {
  render(<LibraryPage />);
  expect(screen.getByRole('link', { name: '前往我的借閱紀錄（另開分頁）' }).getAttribute('href')).toBe(
    'https://webpacx.lib.pu.edu.tw/personal/',
  );
  expect(screen.queryByRole('button', { name: /續借/ })).toBeNull();
  expect(screen.queryByText(/^(已借閱|續借成功|逾期罰款)/)).toBeNull();
});
it('does not show another school’s library for an unsupported school', () => {
  context.schoolId = 'other';
  render(<LibraryPage />);
  expect(screen.getByText('館藏入口尚未提供')).toBeTruthy();
  expect(screen.queryByRole('link')).toBeNull();
});
it('clears search input when the selected school changes', () => {
  const { rerender } = render(<LibraryPage />);
  fireEvent.change(screen.getByLabelText('關鍵字'), { target: { value: 'private query' } });
  context.schoolId = 'other';
  rerender(<LibraryPage />);
  context.schoolId = 'pu';
  rerender(<LibraryPage />);
  expect((screen.getByLabelText('關鍵字') as HTMLInputElement).value).toBe('');
});

it('opens the chosen university library without showing Providence links or a simulated catalog', () => {
  context.schoolId = 'nthu';
  context.schoolName = '國立清華大學';
  render(<LibraryPage />);
  expect(screen.getByText('國立清華大學圖書館')).toBeTruthy();
  expect(screen.getByRole('link', { name: '前往官方館藏入口（另開分頁）' }).getAttribute('href')).toBe(
    'https://nthu.primo.exlibrisgroup.com/discovery/search?vid=886UST_NTHU:886UST_NTHU',
  );
  expect(screen.getByRole('link', { name: '前往我的借閱紀錄（另開分頁）' }).getAttribute('href')).toBe(
    'https://nthu.primo.exlibrisgroup.com/discovery/account?section=overview&vid=886UST_NTHU:886UST_NTHU',
  );
  expect(screen.queryByRole('button', { name: '搜尋學校館藏（另開分頁）' })).toBeNull();
  expect(screen.queryByText('蓋夏圖書館')).toBeNull();
});

it('searches NCUE WebPACX directly with translated fields and no clipboard detour', () => {
  context.schoolId = 'ncue';
  context.schoolName = '國立彰化師範大學';
  render(<LibraryPage />);
  expect(screen.getByRole('link', { name: '前往官方館藏入口（另開分頁）' }).getAttribute('href')).toBe(
    'https://webpacx.ncue.edu.tw/',
  );
  fireEvent.change(screen.getByLabelText('想找的書或關鍵字'), {
    target: { value: '資料庫 & SQL' },
  });
  fireEvent.change(screen.getByLabelText('搜尋範圍'), { target: { value: 'Title' } });
  const url = catalogFormUrl();
  expect(url.hostname).toBe('webpacx.ncue.edu.tw');
  expect(url.pathname).toBe('/search');
  expect(url.searchParams.get('searchField')).toBe('TI');
  expect(url.searchParams.get('searchInput')).toBe('資料庫 & SQL');
  expect(screen.queryByRole('button', { name: '複製關鍵字' })).toBeNull();
  expect(screen.queryByRole('button', { name: '搜尋學校館藏（另開分頁）' })).toBeNull();
});

it('keeps clipboard handoff for schools without a verified search format', () => {
  context.schoolId = 'cgu';
  context.schoolName = '長庚大學';
  render(<LibraryPage />);
  fireEvent.change(screen.getByLabelText('想找的書或關鍵字'), {
    target: { value: '護理' },
  });
  expect(screen.getByRole('link', { name: '前往官方館藏入口（另開分頁）' }).getAttribute('href')).toBe(
    'https://web20.lib.cgu.edu.tw/',
  );
  expect((screen.getByRole('button', { name: '複製關鍵字' }) as HTMLButtonElement).disabled).toBe(false);
  expect(screen.queryByRole('form', { name: '搜尋本校館藏' })).toBeNull();
  expect(screen.queryByRole('button', { name: '直接搜尋本校館藏（另開分頁）' })).toBeNull();
  expect(screen.getByText('請前往校方館藏網站搜尋。可先在這裡輸入並複製關鍵字，開啟後再貼上。')).toBeTruthy();
});

it('opens Fu Jen Sierra results with the official 75-character limit', () => {
  context.schoolId = 'fju';
  context.schoolName = '輔仁大學';
  render(<LibraryPage />);
  const input = screen.getByLabelText('想找的書或關鍵字') as HTMLInputElement;
  expect(input.maxLength).toBe(75);
  expect(screen.getByText('此校官方館藏關鍵字上限為 75 字。')).toBeTruthy();
  fireEvent.change(input, { target: { value: '資料庫' } });
  const url = catalogFormUrl();
  expect(url.origin).toBe('https://library.lib.fju.edu.tw:444');
  expect(url.pathname).toBe('/search~S0*cht/');
  expect(url.searchParams.get('searchtype')).toBe('Y');
  expect(url.searchParams.get('searcharg')).toBe('資料庫');
  expect(screen.getByRole('link', { name: '前往我的借閱紀錄（另開分頁）' }).getAttribute('href')).toBe(
    'https://library.lib.fju.edu.tw:444/patroninfo*cht',
  );
  expect(screen.queryByRole('button', { name: '複製關鍵字' })).toBeNull();
});


it('searches the selected university catalog directly without carrying another campus view', () => {
  context.schoolId = 'nthu';
  context.schoolName = '國立清華大學';
  const { rerender } = render(<LibraryPage />);
  fireEvent.change(screen.getByLabelText('想找的書或關鍵字'), {
    target: { value: '分散式系統 & AI' },
  });
  const url = catalogFormUrl();
  expect(url.hostname).toBe('nthu.primo.exlibrisgroup.com');
  expect(url.searchParams.get('vid')).toBe('886UST_NTHU:886UST_NTHU');
  expect(url.searchParams.get('query')).toBe('any,contains,分散式系統 & AI');
  expect(screen.queryByRole('button', { name: '複製關鍵字' })).toBeNull();

  context.schoolId = 'ncku';
  context.schoolName = '國立成功大學';
  rerender(<LibraryPage />);
  const switched = screen.getByRole('link', { name: '前往官方館藏入口（另開分頁）' });
  expect(switched.getAttribute('href')).toContain('ncku.primo.exlibrisgroup.com');
  expect(switched.getAttribute('href')).not.toContain('分散式系統');
  expect(screen.getByRole('link', { name: '前往我的借閱紀錄（另開分頁）' }).getAttribute('href')).toContain(
    'ncku.primo.exlibrisgroup.com',
  );
  expect(screen.queryByText('國立清華大學圖書館')).toBeNull();
});


it('uses Soochow Primo with the university view and never opens the previous campus', () => {
  context.schoolId = 'scu';
  context.schoolName = '東吳大學';
  render(<LibraryPage />);
  fireEvent.change(screen.getByLabelText('想找的書或關鍵字'), {
    target: { value: '現代文學' },
  });
  const url = catalogFormUrl();
  expect(url.hostname).toBe('uco-scu.primo.exlibrisgroup.com');
  expect(url.searchParams.get('vid')).toBe('886UCO_SCU:886SCU_INST');
  expect(url.searchParams.get('query')).toBe('any,contains,現代文學');
  expect(screen.queryByText('蓋夏圖書館')).toBeNull();
});

it('lets verified catalogs submit a real GET form and keeps the university view parameters', () => {
  context.schoolId = 'ntu';
  context.schoolName = '國立臺灣大學';
  render(<LibraryPage />);
  const input = screen.getByLabelText('想找的書或關鍵字') as HTMLInputElement;
  const button = screen.getByRole('button', { name: '直接搜尋本校館藏（另開分頁）' }) as HTMLButtonElement;
  const form = screen.getByRole('form', { name: '搜尋本校館藏' }) as HTMLFormElement;
  expect(button.disabled).toBe(true);
  expect(fireEvent.submit(form)).toBe(false);
  fireEvent.change(input, { target: { value: '  作業系統 & 網路  ' } });
  expect(button.disabled).toBe(false);
  expect(button.type).toBe('submit');
  expect(input.form).toBe(form);
  expect(button.form).toBe(form);
  expect(form.method).toBe('get');
  expect(form.target).toBe('_blank');
  expect(form.getAttribute('rel')).toBe('noopener noreferrer');
  expect(fireEvent.submit(form)).toBe(true);
  const destination = catalogFormUrl();
  expect(destination.origin).toBe('https://ntu.primo.exlibrisgroup.com');
  expect(destination.pathname).toBe('/discovery/search');
  expect(Object.fromEntries(destination.searchParams)).toEqual({
    tab: 'LibraryCatalog',
    search_scope: 'MyInstitution',
    vid: '886NTU_INST:886NTU_INST',
    lang: 'zh-tw',
    offset: '0',
    query: 'any,contains,作業系統 & 網路',
  });
});

it('provides Chiayi University official catalog and opening hours as separate links', () => {
  context.schoolId = 'ncyu';
  context.schoolName = '國立嘉義大學';
  render(<LibraryPage />);
  expect(screen.getByRole('link', { name: '前往官方館藏入口（另開分頁）' }).getAttribute('href'))
    .toBe('https://libaleph.ncyu.edu.tw/F');
  expect(screen.getByRole('link', { name: '開館時間（另開分頁）' }).getAttribute('href'))
    .toBe('https://www.ncyu.edu.tw/lib/Contents?nodeId=41764');
});


it('shows Taipei University official catalog, reader services and room booking without PU links', () => {
  context.schoolId = 'ntpu';
  context.schoolName = '國立臺北大學';
  render(<LibraryPage />);
  expect(screen.getByRole('link', { name: '前往官方館藏入口（另開分頁）' }).getAttribute('href'))
    .toBe('https://wpac.lib.ntpu.edu.tw/webpac/search.cfm');
  expect(screen.getByRole('link', { name: '前往我的借閱紀錄（另開分頁）' }).getAttribute('href'))
    .toBe('https://wpac.lib.ntpu.edu.tw/webpac/search.cfm?type=shelf_user');
  expect(screen.getByRole('link', { name: '空間與座位（另開分頁）' }).getAttribute('href'))
    .toBe('https://ireserve.lib.ntpu.edu.tw/sm/home_web.do');
  expect(screen.queryByText('蓋夏圖書館')).toBeNull();
});

it('shows TMU verified catalog and electronic resources without fabricating personal account access', () => {
  context.schoolId = 'tmu';
  context.schoolName = '臺北醫學大學';
  render(<LibraryPage />);
  expect(screen.getByRole('link', { name: '前往官方館藏入口（另開分頁）' }).getAttribute('href'))
    .toBe('https://libelis.tmu.edu.tw/webpacIndex.jsp');
  expect(screen.getByRole('link', { name: '電子資源（另開分頁）' }).getAttribute('href'))
    .toBe('https://jumper.tmu.edu.tw/');
  expect(screen.queryByRole('link', { name: '前往我的借閱紀錄（另開分頁）' })).toBeNull();
});

it('asks for the library school before any catalog appears', () => {
  context.status = 'unselected';
  context.schoolId = null;
  render(<LibraryPage />);
  expect(screen.getByRole('heading', { name: '選擇圖書館所屬學校' })).toBeTruthy();
  expect(screen.queryByLabelText('關鍵字')).toBeNull();
});

it.each([
  ['copies', true],
  ['cannot copy', false],
] as const)('reports clipboard result honestly when it %s', async (_label, works) => {
  context.schoolId = 'cgu';
  context.schoolName = '長庚大學';
  const writeText = works ? vi.fn().mockResolvedValue(undefined) : vi.fn().mockRejectedValue(new Error('denied'));
  Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } });
  render(<LibraryPage />);
  fireEvent.change(screen.getByLabelText('想找的書或關鍵字'), { target: { value: ' 護理 ' } });
  fireEvent.click(screen.getByRole('button', { name: '複製關鍵字' }));
  if (works) {
    expect(await screen.findByText('查詢字詞已複製')).toBeTruthy();
    expect(screen.queryByText('目前無法自動複製')).toBeNull();
  } else {
    expect(await screen.findByRole('heading', { name: '目前無法自動複製' })).toBeTruthy();
    expect(screen.getByLabelText('查詢字詞').textContent).toBe('護理');
    expect(screen.queryByText('查詢字詞已複製')).toBeNull();
  }
});
