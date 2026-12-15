import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, render, screen, within } from '@testing-library/react';
import {
  CONTEXT_ACTIONS_LEAD,
  contextActionHref,
  contextActions,
  type ContextScreen,
} from '@campus/shared/src/contextActions';
import { ContextActions } from './ContextActions';

const SCREENS: ContextScreen[] = ['timetable', 'assignments', 'credits', 'ordering', 'campusInfo'];

function parse(href: string) {
  const url = new URL(href, 'http://localhost');
  return {
    path: url.pathname,
    q: url.searchParams.get('q') ?? '',
    from: url.searchParams.get('from') ?? '',
  };
}

describe('ContextActions', () => {
  afterEach(() => cleanup());

  it.each(SCREENS)('renders real links with the prompt and from=%s', (name) => {
    render(<ContextActions screen={name} />);

    const nav = screen.getByRole('navigation', { name: CONTEXT_ACTIONS_LEAD });
    const links = within(nav).getAllByRole('link');
    const expected = contextActions(name);

    expect(links).toHaveLength(expected.length);
    expect(links.length).toBeGreaterThanOrEqual(2);
    expect(links.length).toBeLessThanOrEqual(3);

    links.forEach((link, index) => {
      const href = link.getAttribute('href') ?? '';
      expect(href).toBe(contextActionHref(expected[index], name));

      const parsed = parse(href);
      expect(parsed.path).toBe('/ai-assistant');
      expect(parsed.from).toBe(name);
      expect(parsed.q).toBe(expected[index].prompt);
      expect(link.textContent).toBe(expected[index].label);
      expect(link.getAttribute('data-kind')).toBe(expected[index].kind);
    });
  });

  it('keeps labels short and marks write actions', () => {
    for (const name of SCREENS) {
      for (const action of contextActions(name, { shopName: '麥當勞', topic: '宿舍', courseName: '微積分' })) {
        expect(Array.from(action.label).length).toBeLessThanOrEqual(12);
      }
    }
    const write = contextActions('timetable').find((a) => a.kind === 'write');
    expect(write?.prompt).toContain('確認');
  });

  it('uses the lead text only as the accessible name, not as visible text', () => {
    render(<ContextActions screen="timetable" />);
    const nav = screen.getByRole('navigation', { name: CONTEXT_ACTIONS_LEAD });
    expect(nav.getAttribute('aria-label')).toBe(CONTEXT_ACTIONS_LEAD);
    expect(screen.queryByText(CONTEXT_ACTIONS_LEAD)).toBeNull();
    expect(nav.textContent).not.toContain(CONTEXT_ACTIONS_LEAD);
  });

  it('exposes a list inside the labelled navigation', () => {
    render(<ContextActions screen="credits" />);
    const nav = screen.getByRole('navigation', { name: CONTEXT_ACTIONS_LEAD });
    expect(within(nav).getByRole('list')).toBeTruthy();
    expect(within(nav).getAllByRole('listitem')).toHaveLength(contextActions('credits').length);
  });

  it('renders nothing when there are no actions', () => {
    const { container } = render(<ContextActions screen={'unknown' as ContextScreen} />);
    expect(container.innerHTML).toBe('');
    expect(screen.queryByRole('navigation')).toBeNull();
  });

  it('sanitizes context strings before they reach the prompt', () => {
    render(
      <ContextActions
        screen="assignments"
        ctx={{ assignmentTitle: '  期中\n\t報告 \u0000\u200b  ', courseName: '  資料   結構 ' }}
      />,
    );

    const plan = screen.getByRole('link', { name: '幫我排時間寫作業' });
    const { q } = parse(plan.getAttribute('href') ?? '');
    expect(q).toContain('「期中 報告」');
    expect(q).not.toMatch(/[\u0000-\u0008\u000E-\u001F\u200B]/);
    expect(q).not.toContain('  ');

    const summary = screen.getByRole('link', { name: '整理這門課要交的' });
    expect(parse(summary.getAttribute('href') ?? '').q).toContain('「資料 結構」');
  });

  it('caps context strings at 60 characters', () => {
    render(<ContextActions screen="assignments" ctx={{ assignmentTitle: 'a'.repeat(100) }} />);
    const plan = screen.getByRole('link', { name: '幫我排時間寫作業' });
    const { q } = parse(plan.getAttribute('href') ?? '');
    expect(q).toContain('a'.repeat(60));
    expect(q).not.toContain('a'.repeat(61));
  });

  it('formats the due time in Taiwan time', () => {
    const [plan] = contextActions('assignments', {
      assignmentTitle: '報告',
      dueAt: '2026-12-20T15:59:00Z',
    });
    expect(plan.prompt).toContain('12/20 23:59');
  });

  it('caps the prompt at 4000 characters in the href', () => {
    const href = contextActionHref(
      { id: 'x', label: '測試', prompt: '字'.repeat(5000), kind: 'read' },
      'timetable',
    );
    expect(Array.from(parse(href).q)).toHaveLength(4000);
  });
});
