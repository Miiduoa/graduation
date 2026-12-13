import { Suspense } from 'react';
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import ShopStorefrontEditPage from './page';
import { saveShopStorefront } from '@/lib/storefront';

const state = vi.hoisted(() => ({
  user: { uid: 'merchant-1' } as { uid: string } | null,
  shop: {
    id: 'stall',
    name: '校內咖啡店',
    websiteUrl: '',
    orderingUrl: '',
    openingHours: '11:00–14:00',
    location: '學生餐廳',
    intro: '',
    merchantMode: 'info_only' as const,
  },
}));

vi.mock('@/components/AuthGuard', () => ({ useAuth: () => ({ user: state.user }) }));
vi.mock('@/components/SiteShell', () => ({
  SiteShell: ({
    title,
    subtitle,
    children,
  }: {
    title: string;
    subtitle?: string;
    children: React.ReactNode;
  }) => (
    <main>
      <h1>{title}</h1>
      {subtitle ? <p>{subtitle}</p> : null}
      {children}
    </main>
  ),
}));
vi.mock('@/lib/pageContext', () => ({
  resolveSchoolPageContext: () => ({ schoolId: 'pu', schoolName: '靜宜大學' }),
}));
vi.mock('@/lib/storefront', () => ({
  loadStorefront: vi.fn(async () => state.shop),
  saveShopStorefront: vi.fn(async (input: { websiteUrl?: string; orderingUrl?: string }) => ({
    websiteUrl: input.websiteUrl?.trim() ?? '',
    orderingUrl: input.orderingUrl?.trim() ?? '',
  })),
}));

function fieldGroup(label: string) {
  return screen.getByLabelText(label).closest('[data-field]') as HTMLElement;
}

async function mount() {
  await act(async () => {
    render(
      <Suspense fallback={<p>載入店面</p>}>
        <ShopStorefrontEditPage
          params={Promise.resolve({ id: 'stall' })}
          searchParams={Promise.resolve({ schoolId: 'pu' })}
        />
      </Suspense>,
    );
  });
}

beforeEach(() => {
  state.user = { uid: 'merchant-1' };
  state.shop = {
    id: 'stall',
    name: '校內咖啡店',
    websiteUrl: '',
    orderingUrl: '',
    openingHours: '11:00–14:00',
    location: '學生餐廳',
    intro: '',
    merchantMode: 'info_only',
  };
  vi.mocked(saveShopStorefront).mockClear();
});

it('trims surrounding spaces and saves a valid https URL without an error', async () => {
  await mount();
  fireEvent.change(screen.getByLabelText('外連訂餐網址'), {
    target: { value: '  https://shop.example/order  ' },
  });
  fireEvent.click(screen.getByRole('button', { name: '儲存連結' }));
  expect(saveShopStorefront).toHaveBeenCalledWith(
    expect.objectContaining({ orderingUrl: '  https://shop.example/order  ' }),
  );
  expect(await screen.findByRole('heading', { name: '門市連結已儲存' })).toBeTruthy();
  expect(screen.getByText('https://shop.example/order')).toBeTruthy();
  expect(screen.queryByRole('alert')).toBeNull();
});

it('shows the school and shop as rows without standing hints', async () => {
  await mount();
  expect(screen.getByRole('heading', { name: '門市外部連結' })).toBeTruthy();
  expect(screen.getByText('校內咖啡店')).toBeTruthy();
  expect(screen.queryByText(/貼網址時前後空白會自動去掉，不會當成錯誤/)).toBeNull();
  expect(screen.queryByText('訂單和付款仍由店家處理。')).toBeNull();
});

it('keeps the draft when a save fails and only reports saved after re-reading a match', async () => {
  const { loadStorefront } = await import('@/lib/storefront');
  vi.mocked(saveShopStorefront).mockRejectedValueOnce(new Error('連線中斷'));
  await mount();
  fireEvent.change(screen.getByLabelText('外連訂餐網址'), {
    target: { value: 'https://shop.example/order' },
  });
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: '儲存連結' }));
  });
  expect(await screen.findByRole('heading', { name: '門市外部連結未完成' })).toBeTruthy();
  expect(screen.getByText('連線中斷')).toBeTruthy();
  expect((screen.getByLabelText('外連訂餐網址') as HTMLInputElement).value).toBe(
    'https://shop.example/order',
  );
  // The stored record still has the old value: not saved.
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: '查詢目前狀態' }));
  });
  expect(screen.getByText('目前紀錄尚未更新，已保留本次填寫內容。')).toBeTruthy();
  // The write did land after all.
  vi.mocked(loadStorefront).mockResolvedValueOnce({
    ...state.shop,
    orderingUrl: 'https://shop.example/order',
  } as never);
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: '查詢目前狀態' }));
  });
  expect(screen.getByRole('heading', { name: '門市連結已儲存' })).toBeTruthy();
});

it('groups the location label with its input', async () => {
  await mount();
  const group = fieldGroup('地點');
  expect(within(group).getByLabelText('地點')).toBeTruthy();
  expect(group.getAttribute('data-field')).toBe('location');
});

it('shows a non-https error under the website field', async () => {
  await mount();
  fireEvent.change(screen.getByLabelText('店家網站'), {
    target: { value: 'http://shop.example' },
  });
  fireEvent.click(screen.getByRole('button', { name: '儲存連結' }));
  expect(saveShopStorefront).not.toHaveBeenCalled();
  expect(within(fieldGroup('店家網站')).getByRole('alert').textContent).toBe(
    '請貼 https:// 開頭的網址',
  );
  expect(within(fieldGroup('外連訂餐網址')).queryByRole('alert')).toBeNull();
});

it('shows a credentials error under the ordering field', async () => {
  await mount();
  fireEvent.change(screen.getByLabelText('外連訂餐網址'), {
    target: { value: 'https://user:pass@shop.example/order' },
  });
  fireEvent.click(screen.getByRole('button', { name: '儲存連結' }));
  expect(saveShopStorefront).not.toHaveBeenCalled();
  expect(within(fieldGroup('外連訂餐網址')).getByRole('alert').textContent).toBe(
    '網址裡不能有帳號或密碼',
  );
  expect(within(fieldGroup('店家網站')).queryByRole('alert')).toBeNull();
});

it('shows javascript, userinfo and data errors under the website field', async () => {
  await mount();
  fireEvent.change(screen.getByLabelText('店家網站'), {
    target: { value: 'javascript:alert(1)' },
  });
  fireEvent.click(screen.getByRole('button', { name: '儲存連結' }));
  expect(saveShopStorefront).not.toHaveBeenCalled();
  expect(within(fieldGroup('店家網站')).getByRole('alert').textContent).toBe(
    '請貼 https:// 開頭的網址',
  );
  fireEvent.change(screen.getByLabelText('店家網站'), {
    target: { value: 'https://a@evil.com' },
  });
  fireEvent.click(screen.getByRole('button', { name: '儲存連結' }));
  expect(saveShopStorefront).not.toHaveBeenCalled();
  expect(within(fieldGroup('店家網站')).getByRole('alert').textContent).toBe(
    '網址裡不能有帳號或密碼',
  );
  fireEvent.change(screen.getByLabelText('店家網站'), {
    target: { value: 'data:text/html,hi' },
  });
  fireEvent.click(screen.getByRole('button', { name: '儲存連結' }));
  expect(saveShopStorefront).not.toHaveBeenCalled();
  expect(within(fieldGroup('店家網站')).getByRole('alert').textContent).toBe(
    '請貼 https:// 開頭的網址',
  );
});

it('shows a too-long error under the website field', async () => {
  await mount();
  fireEvent.change(screen.getByLabelText('店家網站'), {
    target: { value: `https://shop.example/${'a'.repeat(2048)}` },
  });
  fireEvent.click(screen.getByRole('button', { name: '儲存連結' }));
  expect(saveShopStorefront).not.toHaveBeenCalled();
  expect(within(fieldGroup('店家網站')).getByRole('alert').textContent).toBe(
    '網址太長，請改用店家網站首頁或訂餐頁的網址',
  );
});

it('treats uppercase HTTPS the same as https on save', async () => {
  await mount();
  fireEvent.change(screen.getByLabelText('店家網站'), {
    target: { value: 'HTTPS://shop.example' },
  });
  fireEvent.change(screen.getByLabelText('外連訂餐網址'), {
    target: { value: 'HTTPS://shop.example/order' },
  });
  fireEvent.click(screen.getByRole('button', { name: '儲存連結' }));
  expect(saveShopStorefront).toHaveBeenCalled();
  expect(within(fieldGroup('店家網站')).queryByRole('alert')).toBeNull();
  expect(within(fieldGroup('外連訂餐網址')).queryByRole('alert')).toBeNull();
});

it('shows a NUL URL error under the website field', async () => {
  await mount();
  fireEvent.change(screen.getByLabelText('店家網站'), {
    target: { value: 'https://shop.example/order\u0000' },
  });
  fireEvent.click(screen.getByRole('button', { name: '儲存連結' }));
  expect(saveShopStorefront).not.toHaveBeenCalled();
  expect(within(fieldGroup('店家網站')).getByRole('alert').textContent).toBe(
    '請貼 https:// 開頭的網址',
  );
});
