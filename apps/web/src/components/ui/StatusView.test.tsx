import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { EmptyState, ErrorState, NoDataState, NoSearchResults } from './EmptyState';
import { Skeleton, SkeletonCard, SkeletonTable } from './Skeleton';
import { StatusView, statusViewDefaults } from './StatusView';

const emoji = /\p{Extended_Pictographic}/u;

describe('StatusView', () => {
  it('announces loading politely with an ellipsis and no extra controls', () => {
    render(<StatusView kind="loading" />);
    const status = screen.getByRole('status');
    expect(status.getAttribute('aria-live')).toBe('polite');
    expect(status.textContent).toBe(statusViewDefaults.loading);
    expect(statusViewDefaults.loading.endsWith('…')).toBe(true);
    expect(statusViewDefaults.loading).not.toContain('...');
    expect(screen.queryByRole('button')).toBeNull();
  });

  it('reports an error as an alert and always offers a retry', () => {
    const retry = vi.fn();
    render(<StatusView kind="error" onRetry={retry} />);
    const alert = screen.getByRole('alert');
    expect(screen.getByRole('heading', { name: statusViewDefaults.errorTitle })).toBeTruthy();
    expect(alert.textContent).toContain(statusViewDefaults.errorDescription);
    fireEvent.click(screen.getByRole('button', { name: statusViewDefaults.retry }));
    expect(retry).toHaveBeenCalledTimes(1);
  });

  it('keeps the error specific when the caller knows more', () => {
    const retry = vi.fn();
    const back = vi.fn();
    render(
      <StatusView
        kind="error"
        title="課表沒有更新"
        description="學校系統沒有回應，畫面上是上次同步的課表。"
        onRetry={retry}
        retryLabel="重新同步"
        secondaryAction={{ label: '查看上次同步的課表', onClick: back }}
        headingLevel={3}
      />,
    );
    expect(screen.getByRole('heading', { level: 3, name: '課表沒有更新' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: '重新同步' }));
    fireEvent.click(screen.getByRole('button', { name: '查看上次同步的課表' }));
    expect(retry).toHaveBeenCalledTimes(1);
    expect(back).toHaveBeenCalledTimes(1);
  });

  it('shows an empty state with a primary action and a link', () => {
    const create = vi.fn();
    render(
      <StatusView
        kind="empty"
        title="還沒有待辦"
        description="新增後會依截止時間排列。"
        action={{ label: '新增待辦', onClick: create }}
        secondaryAction={{ label: '匯入課表', href: '/import' }}
      />,
    );
    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.queryByRole('status')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: '新增待辦' }));
    expect(create).toHaveBeenCalledTimes(1);
    expect(screen.getByRole('link', { name: '匯入課表' }).getAttribute('href')).toBe('/import');
  });

  it('distinguishes unavailable from error and empty', () => {
    const { container } = render(
      <StatusView
        kind="unavailable"
        title="這所學校尚未開放校務資料"
        action={{ label: '選擇其他學校', href: '/explore' }}
      />,
    );
    expect(container.firstElementChild?.getAttribute('data-kind')).toBe('unavailable');
    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.getByRole('link', { name: '選擇其他學校' })).toBeTruthy();
  });

  it('opens an external action in a new tab and says so', () => {
    render(
      <StatusView
        kind="unavailable"
        title="校方系統暫停服務"
        action={{ label: '前往學校網站', href: 'https://www.pu.edu.tw/', external: true }}
      />,
    );
    const link = screen.getByRole('link', { name: '前往學校網站（在新分頁開啟）' });
    expect(link.getAttribute('href')).toBe('https://www.pu.edu.tw/');
    expect(link.getAttribute('target')).toBe('_blank');
    expect(link.getAttribute('rel')).toBe('noopener noreferrer');
    // The arrow is decorative; the words carry the meaning.
    expect(link.querySelector('[aria-hidden="true"]')?.textContent).toBe('↗');
    expect(link.textContent).toContain(statusViewDefaults.opensNewTab);
  });

  it('keeps in-app links in the same tab without an external arrow', () => {
    render(
      <StatusView
        kind="empty"
        title="沒有結果"
        secondaryAction={{ label: '回到探索', href: '/explore' }}
      />,
    );
    const link = screen.getByRole('link', { name: '回到探索' });
    expect(link.getAttribute('target')).toBeNull();
    expect(link.textContent).not.toContain('↗');
  });

  it('asks to sign in neutrally, with signing in as the primary action', () => {
    const { container } = render(
      <StatusView
        kind="signin"
        title="登入後查看訊息"
        description="訊息只會顯示給對話成員。"
        action={{ label: '前往登入', href: '/login?returnUrl=%2Fmessages' }}
        secondaryAction={{ label: '先看公開交流', href: '/community' }}
      />,
    );
    const root = container.firstElementChild!;
    expect(root.getAttribute('data-kind')).toBe('signin');
    // Needing an account is not an error or a warning.
    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.queryByRole('status')).toBeNull();
    expect(screen.getByRole('heading', { name: '登入後查看訊息' })).toBeTruthy();
    const signIn = screen.getByRole('link', { name: '前往登入' });
    expect(signIn.className).toContain('primary');
    expect(signIn.getAttribute('href')).toBe('/login?returnUrl=%2Fmessages');
    expect(screen.getByRole('link', { name: '先看公開交流' }).className).not.toContain('primary');
    expect(root.querySelector('svg')?.getAttribute('aria-hidden')).toBe('true');
  });

  it('uses no emoji in any default copy or glyph', () => {
    const { container } = render(
      <>
        <StatusView kind="loading" />
        <StatusView kind="error" onRetry={() => {}} />
        <StatusView kind="empty" title="沒有結果" />
        <StatusView kind="unavailable" title="暫停服務" />
        <StatusView kind="signin" title="請先登入" action={{ label: '登入', href: '/login' }} />
      </>,
    );
    expect(container.textContent).not.toMatch(emoji);
    for (const glyph of container.querySelectorAll('svg')) {
      expect(glyph.getAttribute('aria-hidden')).toBe('true');
    }
  });
});

describe('EmptyState family', () => {
  it('renders the wrappers without emoji and keeps their actions', () => {
    const retry = vi.fn();
    const clear = vi.fn();
    const { container } = render(
      <>
        <EmptyState title="還沒有收藏" description="收藏後會顯示在這裡。" />
        <ErrorState onRetry={retry} />
        <NoDataState />
        <NoSearchResults query="圖書館" onClear={clear} />
      </>,
    );
    expect(container.textContent).not.toMatch(emoji);
    expect(screen.getByRole('heading', { name: '目前沒有資料' })).toBeTruthy();
    expect(screen.getByRole('heading', { name: '找不到「圖書館」' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: statusViewDefaults.retry }));
    fireEvent.click(screen.getByRole('button', { name: '清除搜尋' }));
    expect(retry).toHaveBeenCalledTimes(1);
    expect(clear).toHaveBeenCalledTimes(1);
  });
});

describe('Skeleton', () => {
  it('stays out of the accessibility tree and keeps the requested shape', () => {
    const { container } = render(
      <>
        <Skeleton width={120} height="1rem" borderRadius="50%" />
        <SkeletonCard />
        <SkeletonTable rows={2} columns={3} />
      </>,
    );
    const roots = Array.from(container.children);
    expect(roots).toHaveLength(3);
    for (const root of roots) expect(root.getAttribute('aria-hidden')).toBe('true');
    const single = roots[0] as HTMLElement;
    expect(single.style.width).toBe('120px');
    expect(single.style.height).toBe('1rem');
    expect(single.style.borderRadius).toBe('50%');
    expect(container.textContent).toBe('');
  });
});
