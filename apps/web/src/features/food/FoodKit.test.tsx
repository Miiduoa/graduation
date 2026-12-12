import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { OrderProgressSteps, RestaurantCard, locationPill, pickupWindow } from './FoodKit';
import { customerOrderPill } from './FoodOrders';

describe('food kit', () => {
  it('restaurant card is one button with a composed name and no walking time', () => {
    const onClick = vi.fn();
    render(
      <RestaurantCard name="米飯店" place="一樓" status={locationPill({ state: 'paused', merchantMode: 'full' })} onClick={onClick} />,
    );
    fireEvent.click(screen.getByRole('button', { name: '米飯店，一樓，暫停接單' }));
    expect(onClick).toHaveBeenCalledTimes(1);
    expect(screen.queryByText(/步行/)).toBeNull();
  });

  it('maps location states and pickup windows honestly', () => {
    expect(locationPill({ state: 'open', merchantMode: 'info_only' }).label).toBe('僅供瀏覽');
    expect(locationPill({ state: 'closed', merchantMode: 'full' }).label).toBe('休息中');
    expect(pickupWindow(undefined, '2026-12-12T04:00:00Z')).toBeUndefined();
    expect(pickupWindow('2026-12-12T03:00:00Z', '2026-12-12T11:30:00Z')).toBe('11:00–19:30');
  });

  it('order steps mark the current step and never claim a missing time', () => {
    render(
      <OrderProgressSteps
        steps={[
          { label: '已接單', glyph: 'check', state: 'done' },
          { label: '餐點準備中', glyph: 'clock', state: 'current' },
          { label: '可取餐', glyph: 'bag', state: 'pending' },
        ]}
      />,
    );
    expect(screen.getByText('餐點準備中').closest('li')?.getAttribute('aria-current')).toBe('step');
    expect(screen.getByText('尚未開始')).toBeTruthy();
  });

  it('order pills never read success for unknown or cancelled states', () => {
    expect(customerOrderPill('ready')).toEqual({ label: '可取餐', tone: 'success' });
    expect(customerOrderPill('canceled').tone).toBe('neutral');
    expect(customerOrderPill('payment-pending').label).toBe('待付款');
  });
});
