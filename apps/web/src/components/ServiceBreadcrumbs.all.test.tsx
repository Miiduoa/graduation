import { fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import { ServiceBreadcrumbs } from './ServiceBreadcrumbs';

const state = vi.hoisted(() => ({
  pathname: '/food',
  beginReturn: vi.fn(),
  origin: {
    journey: 'all', serviceHref: '/food', destination: '/food?campus=pu',
    returnHref: '/services?campus=pu&group=campus&q=%E9%A4%90',
    from: '/services?campus=pu&group=campus&q=%E9%A4%90',
    route: '/food?campus=pu', scope: 'account:pu', returning: false,
  },
}));
vi.mock('next/navigation', () => ({
  usePathname: () => state.pathname,
  useSearchParams: () => new URLSearchParams('campus=pu'),
}));
vi.mock('./DirectoryVisit', () => ({
  useDirectoryVisit: () => ({ origin: state.origin, beginReturn: state.beginReturn }),
  backToDirectoryIfAdjacent: () => false,
}));
beforeEach(() => state.beginReturn.mockClear());

it.each(['/food', '/classroom/school/3101', '/admin'])('returns %s to the original all-services filters', (pathname) => {
  state.pathname = pathname;
  render(<ServiceBreadcrumbs title="目前工作" />);
  const back = screen.getByRole('link', { name: '返回全部服務' });
  expect(back.getAttribute('href')).toBe('/services?campus=pu&group=campus&q=%E9%A4%90');
  fireEvent.click(back);
  expect(state.beginReturn).toHaveBeenCalledOnce();
});
