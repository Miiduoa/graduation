import { afterEach, describe, expect, it, vi } from 'vitest';
import { isActiveTabRetap, scrollPageToTop } from './activeTabRetap';

afterEach(() => {
  delete document.documentElement.dataset.reducedMotion;
});

describe('isActiveTabRetap', () => {
  it('matches only the same path and query', () => {
    expect(isActiveTabRetap({ pathname: '/study', search: '' }, { pathname: '/study', search: '' })).toBe(true);
    expect(isActiveTabRetap({ pathname: '/study', search: '' }, { pathname: '/study/a', search: '' })).toBe(false);
    expect(
      isActiveTabRetap({ pathname: '/', search: '?campus=pu' }, { pathname: '/', search: '' }),
    ).toBe(false);
  });
});

describe('scrollPageToTop', () => {
  it('scrolls smoothly by default', () => {
    const scrollTo = vi.fn();
    scrollPageToTop({ scrollTo });
    expect(scrollTo).toHaveBeenCalledWith({ top: 0, behavior: 'smooth' });
  });

  it('scrolls instantly when the account setting reduces motion', () => {
    document.documentElement.dataset.reducedMotion = 'true';
    const scrollTo = vi.fn();
    scrollPageToTop({ scrollTo });
    expect(scrollTo).toHaveBeenCalledWith({ top: 0, behavior: 'auto' });
  });
});
