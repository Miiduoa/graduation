import { render, screen, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { AccountWorkspaces } from './AccountWorkspaces';

const confirmed = {
  teaching: { status: 'ok' as const, items: [] },
  stores: { status: 'ok' as const, items: [] },
  applications: { status: 'ok' as const, items: [] },
};

function view(props: Partial<Parameters<typeof AccountWorkspaces>[0]> = {}) {
  return render(
    <AccountWorkspaces
      data={confirmed}
      loading={false}
      isPlatformOperator={false}
      onRetry={vi.fn()}
      {...props}
    />,
  );
}

describe('AccountWorkspaces', () => {
  it('stays hidden for a confirmed student-only account', () => {
    const { container } = view({ schoolRole: 'student' });
    expect(container.firstChild).toBeNull();
  });

  it('gives a school editor announcement management but not appeals they cannot open', () => {
    view({ schoolRole: 'editor' });
    const section = screen.getByRole('region', { name: '校方工作' });
    expect(
      within(section)
        .getByRole('link', { name: /校園公告管理/ })
        .getAttribute('href'),
    ).toBe('/admin/announcements');
    // 伺服器只讓管理員或有授課指派的成員審核申訴。
    expect(within(section).queryByRole('link', { name: /課務申訴審核/ })).toBeNull();
    expect(within(section).queryByRole('link', { name: /課程認證/ })).toBeNull();
  });

  it('retains the selected campus when an admin opens course verification', () => {
    view({ schoolRole: 'admin', switcher: { search: 'campus=pu', settled: true } });
    expect(screen.getByRole('link', { name: /課程認證/ }).getAttribute('href')).toBe(
      '/admin/course-verifications?campus=pu',
    );
  });

  it('gives an assigned teacher appeals review without announcement management', () => {
    view({ schoolRole: 'member', appealsAssigned: true });
    expect(screen.getByRole('link', { name: /課務申訴審核/ }).getAttribute('href')).toBe('/teacher/appeals');
    expect(screen.queryByRole('link', { name: /校園公告管理/ })).toBeNull();
  });

  it('does not offer appeals to a member without a teaching assignment', () => {
    const { container } = view({ schoolRole: 'member' });
    expect(container.firstChild).toBeNull();
  });

  it('names the platform operator entry the same way as the header menu', () => {
    view({ isPlatformOperator: true });
    expect(screen.getByRole('heading', { name: '我的工作' })).toBeTruthy();
    const section = screen.getByRole('region', { name: '平台管理' });
    expect(
      within(section)
        .getByRole('link', { name: /開啟平台管理/ })
        .getAttribute('href'),
    ).toBe('/admin');
  });
});
