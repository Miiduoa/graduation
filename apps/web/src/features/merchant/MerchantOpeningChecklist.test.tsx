import { fireEvent, render, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import type { MerchantOpeningPlan } from '@campus/shared/src/merchantOpening';
import { MerchantOpeningChecklist } from './MerchantOpeningChecklist';

const plan: MerchantOpeningPlan = {
  preparing: true,
  readyToActivate: false,
  nextStage: 'menu',
  stages: [
    { id: 'settings', label: '營運設定', complete: true, blocked: false },
    { id: 'menu', label: '建立菜單', complete: false, blocked: false },
    { id: 'review', label: '確認開店', complete: false, blocked: true },
  ],
};

it('keeps the saved progress separate from the step being reviewed', () => {
  const onSelect = vi.fn();
  render(<MerchantOpeningChecklist plan={plan} selected="review" onSelect={onSelect} />);
  expect(screen.getByRole('button', { name: '前往營運設定' }).closest('li')?.getAttribute('data-complete')).toBe('true');
  expect(screen.getByRole('button', { name: '前往確認開店' }).getAttribute('aria-current')).toBe('step');
  expect(screen.getByRole('button', { name: '前往確認開店' }).closest('li')?.getAttribute('data-complete')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: '繼續建立菜單' }));
  expect(onSelect).toHaveBeenCalledExactlyOnceWith('menu');
});

it('lets the owner inspect missing opening requirements without marking the blocked step complete', () => {
  const onSelect = vi.fn();
  render(<MerchantOpeningChecklist plan={plan} selected="menu" onSelect={onSelect} />);
  const review = screen.getByRole<HTMLButtonElement>('button', { name: '前往確認開店' });
  expect(review.disabled).toBe(false);
  fireEvent.click(review);
  expect(onSelect).toHaveBeenCalledExactlyOnceWith('review');
  expect(review.closest('li')?.getAttribute('data-complete')).toBeNull();
});

it('does not navigate while the caller is confirming a request', () => {
  const onSelect = vi.fn();
  render(<MerchantOpeningChecklist plan={plan} selected="settings" disabled onSelect={onSelect} />);
  for (const button of screen.getAllByRole<HTMLButtonElement>('button')) {
    expect(button.disabled).toBe(true);
    fireEvent.click(button);
  }
  expect(onSelect).not.toHaveBeenCalled();
});
