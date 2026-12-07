import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { PageSkeleton } from './PageSkeleton';

describe('PageSkeleton', () => {
  it('announces only its label; the shapes are decorative', () => {
    const { container } = render(<PageSkeleton label="正在載入公車資訊…" />);

    const status = screen.getByRole('status');
    expect(status.getAttribute('aria-live')).toBe('polite');
    expect(status.textContent).toBe('正在載入公車資訊…');
    // Everything except the label is hidden from assistive technology.
    const visibleParts = Array.from(status.children).filter(
      (child) => child.getAttribute('aria-hidden') !== 'true',
    );
    expect(visibleParts).toHaveLength(1);
    expect(container.querySelector('[data-shape="list"]')).toBe(status);
  });

  it('draws as many rows as asked so the list does not jump when results arrive', () => {
    const { container } = render(<PageSkeleton label="載入中" rows={2} toolbar={false} />);

    const rows = container.querySelectorAll('[data-shape="list"] > [aria-hidden="true"] > span');
    expect(rows).toHaveLength(2);
    // No toolbar: only the label and the rows.
    expect(screen.getByRole('status').children).toHaveLength(2);
  });

  it('draws one card for the panel shape and keeps layout classes', () => {
    render(
      <PageSkeleton label="正在確認登入狀態…" shape="panel" toolbar={false} className="narrow" />,
    );

    const status = screen.getByRole('status');
    expect(status.getAttribute('data-shape')).toBe('panel');
    expect(status.classList.contains('narrow')).toBe(true);
    expect(status.children).toHaveLength(2);
  });
});
