import { fireEvent, render, screen, within } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import type { PuOfficialCreditAudit } from '@campus/shared/src/puOfficialCreditAudit';
import { SchoolOfficialCreditAudit } from './SchoolOfficialCreditAudit';
import { officialAuditFixture } from '@/test/puOfficialCreditAudit';

const state = vi.hoisted(() => ({
  snapshot: null as PuOfficialCreditAudit | null, connected: true, loading: false, updating: false,
  needsLogin: false, error: '', canRefresh: true,
  reloadSaved: vi.fn(async () => true), refresh: vi.fn(async () => true),
}));
vi.mock('@/lib/usePuOfficialCreditAudit', () => ({ usePuOfficialCreditAudit: () => state }));
const page = () => <SchoolOfficialCreditAudit schoolId="pu" returnUrl="/credit-planner?schoolId=pu&campus=pu" />;
beforeEach(() => {
  state.snapshot = officialAuditFixture(); state.connected = true; state.loading = false; state.updating = false;
  state.needsLogin = false; state.error = ''; state.canRefresh = true;
  state.reloadSaved.mockClear(); state.refresh.mockClear();
});

it('shows school subtotals, requirements and school statuses without inventing a graduation remainder', () => {
  const view = render(page());
  const summary = within(screen.getByLabelText('校方列示學分'));
  expect(screen.getByText('已取得學分小計')).toBeTruthy();
  expect(screen.getByText('100 學分')).toBeTruthy();
  expect(screen.getByText('畢業應修總學分')).toBeTruthy();
  expect(screen.getByText('128 學分')).toBeTruthy();
  expect(screen.getByText('小計是及格取得的學分，不等於畢業採計；畢業採計須符合各類學分及畢業條件，校方註明不列入的英文替代學分須排除。')).toBeTruthy();
  expect(screen.queryByText('28 學分')).toBeNull();
  expect(screen.queryByText('102 學分')).toBeNull();
  expect(screen.queryByText(/還差|可畢業|依成績推算通過學分/)).toBeNull();
  expect(screen.getByText('微學分（已含於新制通識）')).toBeTruthy();
  expect(screen.getByRole('row', { name: '輔雙學分 0' })).toBeTruthy();
  expect(screen.getByRole('row', { name: /待確認課程.*校方未提供.*校方尚未確認/ })).toBeTruthy();
  expect(screen.getAllByText('校方尚未確認')).toHaveLength(2);
  expect(summary.getByText('100 學分')).toBeTruthy();
  view.rerender(page());
  expect(state.refresh).not.toHaveBeenCalled();
  expect(state.reloadSaved).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: '更新學分試算' }));
  expect(state.refresh).toHaveBeenCalledTimes(1);
});

it.each([
  ['', '校方尚未確認'],
  ['審核結果：', '校方尚未確認'],
  [' 審核結果 : ', '校方尚未確認'],
  ['等候校方補充說明', '校方尚未確認（等候校方補充說明）'],
  ['校方尚未確認', '校方尚未確認'],
])('makes a saved unknown review explicit while preserving substantive source text: %j', (sourceText, label) => {
  const report = state.snapshot!;
  report.graduationConditions.rows[0].statusText = sourceText;
  report.requiredCourses.rows[2].statusText = sourceText;
  const view = render(page());
  const condition = within(screen.getByRole('heading', { name: '外語能力' }).closest('section')!);
  expect(condition.getByText(label)).toBeTruthy();
  const course = within(screen.getByRole('row', { name: /待確認課程/ }));
  expect(course.getByText(label)).toBeTruthy();
  expect(report.graduationConditions.rows[0].statusText).toBe(sourceText);
  expect(report.requiredCourses.rows[2].statusText).toBe(sourceText);
  view.rerender(page());
  expect(condition.getByText(label)).toBeTruthy();
  expect(state.refresh).not.toHaveBeenCalled();
  expect(state.reloadSaved).not.toHaveBeenCalled();
});

it.each([
  { status: 'waived', text: '免修不計學分' },
  { status: 'in_progress', text: '修習中（尚未取得學分）' },
] as const)('retains the school’s explicit $status wording', ({ status, text }) => {
  state.snapshot!.graduationConditions.rows[0].status = status;
  state.snapshot!.graduationConditions.rows[0].statusText = text;
  render(page());
  const condition = within(screen.getByRole('heading', { name: '外語能力' }).closest('section')!);
  expect(condition.getByText(text)).toBeTruthy();
  expect(condition.queryByText(/校方尚未確認/)).toBeNull();
});

it('preserves each school section and its separate tables rather than applying one cohort to another', () => {
  render(page());
  expect(screen.getByText('舊制通識修習紀錄')).toBeTruthy();
  const section = screen.getByText('115 學年度新制通識向度').closest('details')!;
  fireEvent.click(within(section).getByText('115 學年度新制通識向度'));
  expect(within(section).getByRole('table', { name: '向度學分' })).toBeTruthy();
  expect(within(section).getByRole('table', { name: '課程明細' })).toBeTruthy();
  expect(within(section).getByRole('row', { name: '科技與社會 已修習' })).toBeTruthy();
  const current = screen.getByText('修習中通識課程').closest('details')!;
  fireEvent.click(within(current).getByText('修習中通識課程'));
  expect(within(current).getByRole('row', { name: '環境議題 3' })).toBeTruthy();
  expect(screen.getByText('100 學分')).toBeTruthy();
  expect(screen.queryByText('103 學分')).toBeNull();
});

it('keeps unknown summary values distinct from an explicit zero', () => {
  state.snapshot = officialAuditFixture({ earnedCreditsSubtotal: null, requiredGraduationCredits: 0, cohortYear: null });
  render(page());
  const total = screen.getByText('已取得學分小計').closest('div')!;
  expect(within(total).getByText('校方未提供')).toBeTruthy();
  expect(screen.getByText('0 學分')).toBeTruthy();
  expect(screen.queryByText('100 學分')).toBeNull();
  expect(screen.getByText('適用學年度：校方未提供')).toBeTruthy();
});

it('offers a first manual refresh when no school report has been saved', () => {
  state.snapshot = null;
  render(page());
  expect(screen.getByText('尚未保存校方學分試算。')).toBeTruthy();
  expect(screen.getByRole('button', { name: '更新學分試算' })).toBeTruthy();
  expect(screen.queryByText('0 學分')).toBeNull();
  expect(state.refresh).not.toHaveBeenCalled();
});

it('offers the existing school login flow with the current credit-planner return destination', () => {
  state.snapshot = null; state.connected = false; state.needsLogin = true; state.canRefresh = false;
  render(page());
  const destination = new URL(screen.getByRole('link', { name: '登入學校帳號' }).getAttribute('href')!, 'https://nuni.test');
  expect(destination.pathname).toBe('/auth/platform/campus');
  expect(destination.searchParams.get('school')).toBe('pu');
  expect(destination.searchParams.get('returnUrl')).toBe('/credit-planner?schoolId=pu&campus=pu');
  expect(screen.queryByRole('button', { name: '更新學分試算' })).toBeNull();
});

it('keeps the saved report and its real timestamp visible after a failed refresh', () => {
  state.error = 'PU_CREDIT_AUDIT_UNAVAILABLE';
  render(page());
  expect(screen.getByRole('alert').textContent).toContain('已保留上次讀取');
  expect(screen.getByText('100 學分')).toBeTruthy();
  expect(document.querySelector('time')?.getAttribute('dateTime')).toBe(state.snapshot!.fetchedAt);
  expect(screen.queryByText(/更新完成|更新成功/)).toBeNull();
});

it('rechecks a changed connection instead of showing the previous report or a false zero', () => {
  state.snapshot = null; state.connected = false; state.needsLogin = true;
  state.error = 'PU_CREDIT_AUDIT_REVISION_MISMATCH'; state.canRefresh = false;
  render(page());
  expect(screen.queryByText('100 學分')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: '重新載入學分試算' }));
  expect(state.reloadSaved).toHaveBeenCalledTimes(1);
  expect(state.refresh).not.toHaveBeenCalled();
});

it('shows a saved-data loading state and disables duplicate school updates', () => {
  state.snapshot = null; state.connected = false; state.loading = true; state.canRefresh = false;
  const view = render(page());
  expect(screen.getByText('正在讀取已保存的學分試算…')).toBeTruthy();
  expect(screen.queryByRole('link', { name: '登入學校帳號' })).toBeNull();
  state.snapshot = officialAuditFixture(); state.connected = true; state.loading = false; state.updating = true;
  view.rerender(page());
  expect((screen.getByRole('button', { name: '更新中…' }) as HTMLButtonElement).disabled).toBe(true);
  expect(screen.getByText('100 學分')).toBeTruthy();
});

it.each([false, true])('does not present an audit as a complete semester history (partial=%s)', (partial) => {
  state.snapshot = officialAuditFixture({ partial });
  render(page());
  expect(screen.getByText('這是校方學分試算，不是逐學期修課清單；目前無法確認歷年各學期的學分是否完整。')).toBeTruthy();
  expect(Boolean(screen.queryByText('部分校方欄位尚未取得，請更新學分試算。'))).toBe(partial);
  expect(screen.getByText('100 學分')).toBeTruthy();
  expect(state.refresh).not.toHaveBeenCalled();
});
