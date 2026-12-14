import { afterEach, expect, it, vi } from 'vitest';
import { installDisclosureFocusReveal, openDetailsInstantly } from './disclosureReveal';

function detailsWithLink() {
  const details = document.createElement('details');
  const summary = document.createElement('summary');
  summary.textContent = '相關服務';
  const link = document.createElement('a');
  link.href = '/classroom/material-bookmarks';
  link.textContent = '教材收藏';
  details.append(summary, link);
  document.body.append(details);
  return { details, link };
}

function stubFrames() {
  vi.useFakeTimers();
  vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) =>
    window.setTimeout(() => callback(performance.now()), 16),
  );
}

afterEach(() => {
  document.body.replaceChildren();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

it('opens a closed disclosure and does not leave the instant attribute', () => {
  const { details } = detailsWithLink();
  expect(details.open).toBe(false);
  openDetailsInstantly(details);
  expect(details.open).toBe(true);
  expect(details.hasAttribute('data-disclosure-instant')).toBe(false);
});

it('leaves an already open disclosure unchanged', () => {
  const { details } = detailsWithLink();
  details.setAttribute('open', '');
  openDetailsInstantly(details);
  expect(details.open).toBe(true);
  expect(details.hasAttribute('data-disclosure-instant')).toBe(false);
});

it('scrolls a focused descendant after disclosure heights stop changing', async () => {
  stubFrames();
  const scroll = vi.fn();
  const { details, link } = detailsWithLink();
  Object.defineProperty(link, 'scrollIntoView', { configurable: true, value: scroll });
  details.setAttribute('open', '');
  const stop = installDisclosureFocusReveal();
  link.focus();
  expect(scroll).not.toHaveBeenCalled();
  await vi.advanceTimersByTimeAsync(47);
  expect(scroll).not.toHaveBeenCalled();
  await vi.advanceTimersByTimeAsync(16);
  expect(scroll).toHaveBeenCalledExactlyOnceWith({
    block: 'nearest',
    inline: 'nearest',
    behavior: 'instant',
  });
  stop();
});

it('scrolls the overflow parent so a focused descendant sits fully inside the client box', async () => {
  stubFrames();
  const scroller = document.createElement('div');
  const { details, link } = detailsWithLink();
  scroller.append(details);
  document.body.append(scroller);
  Object.defineProperty(link, 'scrollIntoView', { configurable: true, value: vi.fn() });
  Object.defineProperty(scroller, 'clientTop', { configurable: true, value: 1 });
  Object.defineProperty(scroller, 'clientHeight', { configurable: true, value: 153 });
  Object.defineProperty(scroller, 'scrollHeight', { configurable: true, value: 3600 });
  scroller.scrollTop = 3429;
  vi.spyOn(window, 'getComputedStyle').mockImplementation(
    (element) => ({ overflowY: element === scroller ? 'auto' : 'visible' }) as CSSStyleDeclaration,
  );
  vi.spyOn(scroller, 'getBoundingClientRect').mockReturnValue(
    DOMRect.fromRect({ x: 0, y: 77, width: 390, height: 155 }),
  );
  vi.spyOn(link, 'getBoundingClientRect').mockReturnValue(
    DOMRect.fromRect({ x: 44, y: 187.39, width: 313, height: 44 }),
  );
  details.setAttribute('open', '');
  const stop = installDisclosureFocusReveal();
  link.focus();
  await vi.advanceTimersByTimeAsync(80);
  expect(scroller.scrollTop).toBe(3430);
  stop();
});

it('does not scroll a focus that is outside every disclosure', async () => {
  stubFrames();
  const scroll = vi.fn();
  const button = document.createElement('button');
  button.textContent = '關閉所有服務';
  Object.defineProperty(button, 'scrollIntoView', { configurable: true, value: scroll });
  document.body.append(button);
  const stop = installDisclosureFocusReveal();
  button.focus();
  await vi.advanceTimersByTimeAsync(400);
  expect(scroll).not.toHaveBeenCalled();
  stop();
});

it('does not scroll a focused field inside a dialog', async () => {
  stubFrames();
  const scroll = vi.fn();
  const dialog = document.createElement('dialog');
  const details = document.createElement('details');
  const field = document.createElement('input');
  field.setAttribute('aria-label', '學年度');
  details.append(field);
  dialog.append(details);
  document.body.append(dialog);
  Object.defineProperty(field, 'scrollIntoView', { configurable: true, value: scroll });
  details.setAttribute('open', '');
  const stop = installDisclosureFocusReveal();
  field.focus();
  await vi.advanceTimersByTimeAsync(400);
  expect(scroll).not.toHaveBeenCalled();
  stop();
});
