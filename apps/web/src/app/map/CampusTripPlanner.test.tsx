import { fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { CampusTripPlanner } from './CampusTripPlanner';
import type { MapLocation } from './mapService';

vi.mock('./MapCanvas', () => ({
  default: ({
    locations,
    onSelect,
  }: {
    locations: MapLocation[];
    onSelect: (place: MapLocation) => void;
  }) => (
    <div aria-label="校園地圖">
      {locations.map((place) => (
        <button key={place.id} onClick={() => onSelect(place)}>
          {place.name}
        </button>
      ))}
    </div>
  ),
}));
const gate = {
  id: 'gate',
  name: '正門',
  lat: 24.12,
  lng: 120.51,
  category: '入口',
  description: '',
};
const library = { ...gate, id: 'library', name: '蓋夏圖書館', lat: 24.15 };
const props = {
  locations: [gate, library],
  ambiguousIds: new Set<string>(),
  status: 'ready' as const,
  mapUrl: '/map?schoolId=pu',
  schoolName: '靜宜大學',
  onRetry: vi.fn(),
};
afterEach(() => vi.restoreAllMocks());

it.each([
  ['大眾運輸', 'transit'],
  ['開車', 'driving'],
  ['自行車', 'bicycling'],
  ['步行', 'walking'],
])(
  'reviews the selected endpoints and opens %s directions only on explicit confirmation',
  (label, mode) => {
    const replace = vi.fn();
    const popup = { opener: {}, location: { replace } };
    const open = vi.spyOn(window, 'open').mockReturnValue(popup as unknown as Window);
    render(<CampusTripPlanner {...props} />);
    fireEvent.click(screen.getByRole('button', { name: '在地圖中選擇' }));
    fireEvent.click(
      within(screen.getByLabelText('校園地圖')).getByRole('button', { name: '正門' }),
    );
    fireEvent.change(screen.getByRole('searchbox', { name: '目的地' }), {
      target: { value: '圖書館' },
    });
    fireEvent.click(screen.getByRole('button', { name: library.name }));
    fireEvent.click(screen.getByRole('radio', { name: label }));
    fireEvent.click(screen.getByRole('button', { name: '規劃行程' }));
    expect(screen.getByRole('heading', { name: '確認行程地點' })).toBe(document.activeElement);
    expect(open).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: '在 Google 地圖規劃' }));
    expect(popup.opener).toBeNull();
    const params = new URL(replace.mock.calls[0][0]).searchParams;
    expect(params.get('origin')).toBe('24.12,120.51');
    expect(params.get('destination')).toBe('24.15,120.51');
    expect(params.get('travelmode')).toBe(mode);
  },
);

it('keeps the reviewed trip after a blocked handoff and permits another attempt or edit', () => {
  const open = vi.spyOn(window, 'open').mockReturnValue(null);
  render(<CampusTripPlanner {...props} initialDestination={library.id} />);
  fireEvent.click(screen.getByRole('button', { name: '規劃行程' }));
  fireEvent.click(screen.getByRole('button', { name: '在 Google 地圖規劃' }));
  expect(screen.getByRole('heading', { name: '無法開啟地圖服務' })).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: '重試' }));
  expect(open).toHaveBeenCalledTimes(2);
  fireEvent.click(screen.getByRole('button', { name: '返回行程' }));
  expect(screen.getByRole('searchbox')).toHaveProperty('value', library.name);
});

it('rejects co-located, changed or invalid markers before handing off', () => {
  const view = render(<CampusTripPlanner {...props} initialDestination={library.id} />);
  fireEvent.change(screen.getByLabelText('起點'), { target: { value: library.id } });
  expect(screen.getByRole('button', { name: '規劃行程' })).toHaveProperty('disabled', true);
  fireEvent.change(screen.getByLabelText('起點'), { target: { value: gate.id } });
  fireEvent.click(screen.getByRole('button', { name: '規劃行程' }));
  view.rerender(<CampusTripPlanner {...props} locations={[gate, { ...library, lat: 25 }]} />);
  expect(screen.getByRole('button', { name: '規劃行程' })).toHaveProperty('disabled', true);
  expect(screen.queryByRole('button', { name: '在 Google 地圖規劃' })).toBeNull();
});

it('shows the empty state, source error and retry without carrying stale markers', () => {
  const retry = vi.fn();
  const view = render(<CampusTripPlanner {...props} locations={[]} />);
  expect(screen.getByRole('status').textContent).toBe('尚無可選目的地');
  view.rerender(<CampusTripPlanner {...props} status="error" onRetry={retry} />);
  expect(screen.getByRole('alert').textContent).toBe('無法讀取行程地點');
  fireEvent.click(screen.getByRole('button', { name: '重新讀取' }));
  expect(retry).toHaveBeenCalledOnce();
  expect(screen.queryByRole('button', { name: library.name })).toBeNull();
});
