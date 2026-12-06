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

  it('gives a school editor a direct entry to announcement management', () => {
    view({ schoolRole: 'editor' });
    const section = screen.getByRole('region', { name: '校方工作' });
    expect(
      within(section)
        .getByRole('link', { name: /校園公告管理/ })
        .getAttribute('href'),
    ).toBe('/admin/announcements');
    expect(
      within(section)
        .getByRole('link', { name: /課務申訴審核/ })
        .getAttribute('href'),
    ).toBe('/teacher');
  });

  it('gives a school teacher appeals review without announcement management', () => {
    view({ schoolRole: 'teacher' });
    expect(screen.getByRole('link', { name: /課務申訴審核/ })).toBeTruthy();
    expect(screen.queryByRole('link', { name: /校園公告管理/ })).toBeNull();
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
