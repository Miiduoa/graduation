import { afterEach, expect, it, vi } from 'vitest';
import { followSamePageHashLink } from './samePageHashLink';
import { LOCATION_HASH_CHANGE_EVENT } from './locationHashEvents';
import { writeAdminLocation, readAdminLocation } from '@/features/admin/adminNav';

function link(href: string) {
  const anchor = document.createElement('a');
  anchor.setAttribute('href', href);
  return anchor;
}

function click(overrides: Partial<MouseEvent> = {}) {
  return {
    defaultPrevented: false,
    button: 0,
    altKey: false,
    ctrlKey: false,
    metaKey: false,
    shiftKey: false,
    preventDefault: vi.fn(),
    ...overrides,
  };
}

afterEach(() => {
  window.history.replaceState(null, '', '/');
});

it('moves a same-page hash link itself and tells hash listeners', () => {
  window.history.replaceState(null, '', '/admin#overview');
  const heard: string[] = [];
  const onHash = () => heard.push(window.location.hash);
  window.addEventListener('hashchange', onHash);
  const event = click();
  expect(followSamePageHashLink(event, link('/admin#schools'))).toBe(true);
  window.removeEventListener('hashchange', onHash);
  expect(event.preventDefault).toHaveBeenCalled();
  expect(window.location.hash).toBe('#schools');
  expect(heard).toEqual(['#schools']);
});

it('leaves other pages, new tabs and modified clicks to the browser and Next', () => {
  window.history.replaceState(null, '', '/admin#overview');
  for (const [event, href] of [
    [click(), '/school/admin'],
    [click(), '/teacher#grading'],
    [click({ metaKey: true }), '/admin#schools'],
    [click({ button: 1 }), '/admin#schools'],
    [click({ defaultPrevented: true }), '/admin#schools'],
  ] as const) {
    expect(followSamePageHashLink(event, link(href))).toBe(false);
    expect(event.preventDefault).not.toHaveBeenCalled();
  }
  expect(window.location.hash).toBe('#overview');
});

it('announces workbench moves so the desktop rail can mark the current item', () => {
  window.history.replaceState(null, '', '/admin#overview');
  const heard = vi.fn();
  window.addEventListener(LOCATION_HASH_CHANGE_EVENT, heard);
  writeAdminLocation({ ...readAdminLocation(), section: 'audit' });
  window.removeEventListener(LOCATION_HASH_CHANGE_EVENT, heard);
  expect(window.location.hash).toBe('#audit');
  expect(heard).toHaveBeenCalledTimes(1);
});
