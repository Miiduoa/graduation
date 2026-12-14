import { fireEvent, render, screen, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { STATUS_PILL_SPEC } from '@campus/shared/src/statusPill';
import { Button, buttonClassName } from './Button';
import { DataTable } from './DataTable';
import { EntryGroup, EntryRow } from './EntryRow';
import { PageTitle, SectionHeading } from './Headings';
import { NextActionCard } from './NextActionCard';
import { ActionFooter } from './ActionFooter';
import { TaskCard, TimelineRow } from './Rows';
import { SegmentedTabs } from './SegmentedTabs';
import { StatusPill } from './StatusPill';
import { StatusView } from './StatusView';
import { SummaryCard } from './Summary';

describe('Button kit variants', () => {
  it('adds secondary / inverse / onBrand and the 52px action size without changing defaults', () => {
    render(
      <>
        <Button>預設</Button>
        <Button variant="secondary" size="action">
          安排準備時間
        </Button>
      </>,
    );
    const plain = screen.getByRole('button', { name: '預設' });
    const soft = screen.getByRole('button', { name: '安排準備時間' });
    expect(plain.className).toContain('default');
    expect(plain.className).toContain('md');
    expect(soft.className).toContain('secondary');
    expect(soft.className).toContain('action');
  });

  it('buttonClassName gives links the same classes', () => {
    const classes = buttonClassName({ variant: 'primary', size: 'action' });
    expect(classes).toContain('btn');
    expect(classes).toContain('primary');
    expect(classes).toContain('action');
  });
});

describe('StatusPill', () => {
  it('shows words for every status and keeps the tone with a custom label', () => {
    for (const status of Object.keys(STATUS_PILL_SPEC) as (keyof typeof STATUS_PILL_SPEC)[]) {
      const { unmount } = render(<StatusPill status={status} />);
      expect(screen.getByText(STATUS_PILL_SPEC[status].label)).toBeTruthy();
      unmount();
    }
    render(<StatusPill status="pending" label="待繳交" />);
    expect(screen.getByText('待繳交').getAttribute('data-tone')).toBe('warning');
  });

  it('never presents an unconfirmed result as success', () => {
    render(<StatusPill status="unknown" />);
    expect(screen.getByText('待確認').getAttribute('data-tone')).not.toBe('success');
  });
});

describe('EntryRow', () => {
  it('shows only the name and keeps conditions screen-reader only', () => {
    render(<EntryRow href="/settings" name="設定" srHint="需要先登入" />);
    const link = screen.getByRole('link', { name: '設定' });
    expect(link.getAttribute('href')).toBe('/settings');
    const hintId = link.getAttribute('aria-describedby');
    expect(hintId).toBeTruthy();
    expect(document.getElementById(hintId!)?.textContent).toBe('需要先登入');
  });

  it('button rows report selection and fire once', () => {
    const onClick = vi.fn();
    render(
      <EntryGroup label="工作空間">
        <EntryRow name="個人空間" selected onClick={onClick} />
        <EntryRow name="教師空間" onClick={onClick} />
      </EntryGroup>,
    );
    expect(screen.getByRole('list', { name: '工作空間' })).toBeTruthy();
    const current = screen.getByRole('button', { name: '個人空間' });
    expect(current.getAttribute('aria-pressed')).toBe('true');
    fireEvent.click(screen.getByRole('button', { name: '教師空間' }));
    expect(onClick).toHaveBeenCalledOnce();
  });

  it('external rows open safely in a new window', () => {
    render(<EntryRow href="https://example.edu/reset" external name="忘記密碼" />);
    const link = screen.getByRole('link', { name: /忘記密碼/ });
    expect(link.getAttribute('target')).toBe('_blank');
    expect(link.getAttribute('rel')).toContain('noopener');
  });
});

describe('headings, cards and footer', () => {
  it('PageTitle is the h1 and SectionHeading carries a named text action', () => {
    const onClick = vi.fn();
    render(
      <>
        <PageTitle title="行事曆" action={<Button variant="primary">新增行程</Button>} />
        <SectionHeading title="接下來" action={{ label: '看課表', onClick }} />
      </>,
    );
    expect(screen.getByRole('heading', { level: 1, name: '行事曆' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: '接下來，看課表' }));
    expect(onClick).toHaveBeenCalled();
  });

  it('SummaryCard renders a description list', () => {
    render(
      <SummaryCard
        title="驗證選項"
        items={[
          { label: '身分碼效期', value: '60 秒' },
          { label: '狀態', value: '讀取失敗', tone: 'danger' },
        ]}
      />,
    );
    expect(screen.getByRole('heading', { name: '驗證選項' })).toBeTruthy();
    expect(screen.getByText('身分碼效期').tagName).toBe('DT');
    expect(screen.getByText('讀取失敗').getAttribute('data-tone')).toBe('danger');
  });

  it('NextActionCard names its primary action after the task', () => {
    const onClick = vi.fn();
    render(
      <NextActionCard
        title="期末專題報告"
        meta="今晚 23:59 截止"
        action={{ label: '開始準備', onClick }}
        secondaryAction={{ label: '看全部', href: '/assignments' }}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: '開始準備：期末專題報告' }));
    expect(onClick).toHaveBeenCalled();
    expect(screen.getByRole('link', { name: '看全部' }).className).toContain('onBrand');
  });

  it('ActionFooter exposes a named region', () => {
    render(
      <ActionFooter label="繳交動作">
        <Button variant="primary" size="action">
          預覽並送出
        </Button>
      </ActionFooter>,
    );
    const region = screen.getByRole('region', { name: '繳交動作' });
    expect(within(region).getByRole('button', { name: '預覽並送出' })).toBeTruthy();
  });

  it('StatusView can show summary rows instead of a paragraph', () => {
    render(
      <StatusView
        kind="unavailable"
        title="輔導員服務尚未啟用"
        details={[{ label: '狀態', value: '尚未開通' }]}
      />,
    );
    expect(screen.getByText('狀態').tagName).toBe('DT');
    expect(screen.getByText('尚未開通')).toBeTruthy();
  });
});

describe('SegmentedTabs', () => {
  it('uses tablist semantics and arrow keys', () => {
    const onSelect = vi.fn();
    render(
      <SegmentedTabs
        label="作業狀態"
        idPrefix="assignments"
        tabs={[
          { id: 'todo', label: '待完成' },
          { id: 'done', label: '已繳交' },
        ]}
        selected="todo"
        onSelect={onSelect}
      />,
    );
    const list = screen.getByRole('tablist', { name: '作業狀態' });
    const first = screen.getByRole('tab', { name: '待完成' });
    expect(first.getAttribute('aria-selected')).toBe('true');
    expect(first.getAttribute('aria-controls')).toBe('assignments-panel-todo');
    expect(screen.getByRole('tab', { name: '已繳交' }).tabIndex).toBe(-1);
    fireEvent.keyDown(list, { key: 'ArrowRight' });
    expect(onSelect).toHaveBeenCalledWith('done');
    fireEvent.click(first);
    expect(onSelect).toHaveBeenCalledTimes(1);
  });

  it('slides one measured pill to the selected tab', () => {
    const width = vi
      .spyOn(HTMLElement.prototype, 'offsetWidth', 'get')
      .mockReturnValue(120);
    const left = vi
      .spyOn(HTMLElement.prototype, 'offsetLeft', 'get')
      .mockImplementation(function (this: HTMLElement) {
        return this.getAttribute('role') === 'tab' && this.textContent?.includes('已繳交')
          ? 128
          : 4;
      });
    try {
      const tabs = [
        { id: 'todo', label: '待完成' },
        { id: 'done', label: '已繳交' },
      ] as const;
      const { rerender, container } = render(
        <SegmentedTabs label="作業狀態" tabs={tabs} selected="todo" onSelect={vi.fn()} />,
      );
      const list = screen.getByRole('tablist', { name: '作業狀態' });
      expect(list.getAttribute('data-pill')).toBe('measured');
      const pill = container.querySelector('[aria-hidden="true"]') as HTMLElement;
      expect(pill.style.getPropertyValue('--tab-pill-left')).toBe('4px');
      expect(pill.style.getPropertyValue('--tab-pill-width')).toBe('120px');
      rerender(
        <SegmentedTabs label="作業狀態" tabs={tabs} selected="done" onSelect={vi.fn()} />,
      );
      expect(pill.style.getPropertyValue('--tab-pill-left')).toBe('128px');
    } finally {
      width.mockRestore();
      left.mockRestore();
    }
  });
});

describe('rows and table', () => {
  it('TaskCard and TimelineRow are named from their data', () => {
    render(
      <>
        <TaskCard
          title="期末專題報告"
          meta="資料庫系統・今天 23:59 截止"
          status={<StatusPill status="pending" label="待繳交" />}
          href="/assignments/1"
        />
        <TimelineRow time="10:10" title="資料庫系統" meta="主顧樓 306" href="/courses/db" />
      </>,
    );
    expect(screen.getByRole('link', { name: /期末專題報告/ })).toBeTruthy();
    expect(screen.getByRole('link', { name: '10:10，資料庫系統，主顧樓 306' })).toBeTruthy();
  });

  type Row = { id: string; name: string };
  const columns = [
    { key: 'name', header: '課程', render: (row: Row) => row.name, rowHeader: true },
    { key: 'state', header: '狀態', render: () => <StatusPill label="開課中" /> },
  ];

  it('DataTable renders rows and opens a row with Enter', () => {
    const onRowClick = vi.fn();
    render(
      <DataTable
        caption="課程"
        columns={columns}
        rows={[{ id: 'a', name: '資料庫系統' }]}
        getRowKey={(row) => row.id}
        onRowClick={onRowClick}
        selectedKey="a"
      />,
    );
    const table = screen.getByRole('table', { name: '課程' });
    expect(within(table).getByRole('rowheader', { name: '資料庫系統' })).toBeTruthy();
    const row = within(table).getAllByRole('row')[1];
    expect(row.getAttribute('aria-selected')).toBe('true');
    fireEvent.keyDown(row, { key: 'Enter' });
    expect(onRowClick).toHaveBeenCalledWith({ id: 'a', name: '資料庫系統' });
  });

  it('DataTable keeps loading, error and empty distinct', () => {
    const onRetry = vi.fn();
    const { rerender } = render(
      <DataTable
        caption="名冊"
        columns={columns}
        rows={[]}
        getRowKey={(row) => row.id}
        state={{ kind: 'loading' }}
      />,
    );
    expect(screen.getByRole('status')).toBeTruthy();
    rerender(
      <DataTable
        caption="名冊"
        columns={columns}
        rows={[]}
        getRowKey={(row) => row.id}
        state={{ kind: 'error', onRetry }}
      />,
    );
    fireEvent.click(within(screen.getByRole('alert')).getByRole('button'));
    expect(onRetry).toHaveBeenCalled();
    rerender(
      <DataTable
        caption="名冊"
        columns={columns}
        rows={[]}
        getRowKey={(row) => row.id}
        state={{ kind: 'empty', title: '還沒有學生' }}
      />,
    );
    expect(screen.getByRole('heading', { name: '還沒有學生' })).toBeTruthy();
  });
});
