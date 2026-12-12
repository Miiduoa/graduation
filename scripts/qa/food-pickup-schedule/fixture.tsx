import { useState } from 'react';
import { createRoot } from 'react-dom/client';
import type { PersonalImportRecord } from '@campus/shared/src/imports/types';
import { FoodMenu } from '../../../apps/web/src/features/food/FoodMenu';
import type { FoodClient } from '../../../apps/web/src/features/food/FoodWorkspace';
import { menuFixture, quoteFixture } from '../../../apps/web/src/features/food/foodTestFixtures';
import '../../../apps/web/src/app/globals.css';

// Real FoodMenu, schedule calculation, draft/mutation persistence, quote reset,
// shared controls and CSS. Only account/data hooks and FoodClient are synthetic.
// This fixture does not contact a merchant, school account, payment service or model.
const query = new URLSearchParams(location.search);
document.documentElement.dataset.theme = query.get('theme') === 'dark' ? 'dark' : 'light';
const accountId = 'qa-food-pickup';
const schoolId = 'pu';
const tenantId = 'qa-food-tenant';
const locationId = 'store-1';
const now = Date.parse('2026-11-30T10:00:00+08:00');
Date.now = () => now;
const base = { schoolId, academicYear: '115', semester: '1', batchId: 'qa-food-synthetic',
  importedAt: '2026-11-29T00:00:00Z', source: { type: 'paste' as const, line: 1, rawText: '' } };
const knownRecords: PersonalImportRecord[] = [
  { ...base, id: 'qa-morning-class', kind: 'timetable', title: '合成上午課', dayOfWeek: 1,
    startTime: '09:00', endTime: '11:00' },
  { ...base, id: 'qa-project-meeting', kind: 'events', title: '合成小組討論', date: '2026-11-30',
    startTime: '12:00', endTime: '13:00', allDay: false },
];
type DataMode = 'ready' | 'wrong-account' | 'wrong-school' | 'unconfirmed' | 'loading' | 'missing' | 'incomplete' | 'error' | 'overlap';
const listeners = new Set<() => void>();
let revision = 0;
let dataMode: DataMode = 'ready';
let dataReads = 0;
let retryCount = 0;
const cache = new Map<string, unknown>();
const calls: { action: string; tenantId: string; input: Record<string, unknown> }[] = [];
const writes: Record<string, unknown>[] = [];
const violations: string[] = [];
const completed: string[] = [];
const quotes = new Map<string, ReturnType<typeof quoteFixture>>();
let releaseOrder: (() => void) | undefined;
let orderPending = false;
const fail = (message: string): never => { violations.push(message); throw new Error(message); };
const change = () => { ++revision; for (const notify of listeners) notify(); };
const scope = () => ({
  scope: { owner: dataMode === 'wrong-account' ? 'platform:other-account' : `platform:${accountId}`,
    schoolId: dataMode === 'wrong-school' ? 'nthu' : schoolId },
  scopeKey: `qa:${dataMode}`,
  loading: false,
  canPrepareSchoolDraft: dataMode !== 'unconfirmed',
});
const api = {
  subscribe(notify: () => void) { listeners.add(notify); return () => listeners.delete(notify); },
  version: () => revision,
  scope,
  records() {
    ++dataReads;
    const records = dataMode === 'missing' ? [] : dataMode === 'incomplete'
      ? [{ ...knownRecords[0], startTime: undefined }] as PersonalImportRecord[]
      : dataMode === 'overlap' ? [...knownRecords, { ...base, id: 'qa-new-event', kind: 'events' as const,
        title: '合成新增會議', date: '2026-11-30', startTime: '11:00', endTime: '11:30', allDay: false }]
      : knownRecords;
    return { context: scope(), schoolId: scope().scope.schoolId,
      imported: { records, ready: dataMode !== 'loading' }, manual: dataMode === 'loading' ? null : [],
      loaded: dataMode !== 'loading', error: dataMode === 'error' ? 'synthetic data read error' : '',
      retry() { ++retryCount; dataMode = 'ready'; change(); } };
  },
  setDataMode(value: DataMode) { dataMode = value; change(); },
  releaseOrder() { releaseOrder?.(); },
  snapshot() {
    return structuredClone({ calls, writes, violations, completed, dataMode, dataReads, retryCount, orderPending,
      cache: Object.fromEntries(cache), pendingKeys: Object.keys(sessionStorage)
        .filter(key => key.startsWith('campus-one:food-pending')) });
  },
};
Object.assign(window, { __foodPickupQA: api });
window.fetch = async (input) => fail('Unexpected network request: ' + String(input));
const client = {
  async getMenu(tenant: string, location: string) {
    if (tenant !== tenantId || location !== locationId) fail('Wrong menu scope');
    calls.push({ action: 'getMenu', tenantId: tenant, input: { locationId: location } });
    return { ...menuFixture(), generatedAt: new Date(now).toISOString() };
  },
  async createQuote(tenant: string, input: Record<string, unknown>) {
    if (tenant !== tenantId || input.locationId !== locationId) fail('Wrong quote scope');
    const items = input.items as { menuItemId: string; quantity: number; selectedOptionIds: string[] }[];
    if (items.length !== 1 || items[0].menuItemId !== 'rice' || items[0].quantity !== 1 ||
        JSON.stringify(items[0].selectedOptionIds) !== '["large"]' || typeof input.idempotencyKey !== 'string')
      fail('Quote does not contain the selected meal and options');
    calls.push({ action: 'createQuote', tenantId: tenant, input: structuredClone(input) });
    const quote = { ...quoteFixture(String(input.requestedPickupAt)), id: `qa-quote-${quotes.size + 1}`,
      expiresAt: new Date(now + 10 * 60_000).toISOString() };
    quotes.set(quote.id, quote);
    return structuredClone(quote);
  },
  async createOrder(tenant: string, input: Record<string, unknown>) {
    if (tenant !== tenantId || input.quoteId !== `qa-quote-${quotes.size}` ||
        typeof input.idempotencyKey !== 'string') fail('Order does not use the latest reviewed quote');
    calls.push({ action: 'createOrder', tenantId: tenant, input: structuredClone(input) });
    if (orderPending || writes.length) fail('A duplicate order was sent');
    orderPending = true;
    await new Promise<void>(resolve => { releaseOrder = resolve; });
    writes.push({ orderId: 'qa-order-1', ...structuredClone(input),
      requestedPickupAt: quotes.get(String(input.quoteId))!.requestedPickupAt });
    orderPending = false;
    return { orderId: 'qa-order-1', state: 'payment-pending' as const,
      updatedAt: new Date(now).toISOString(), replayed: false };
  },
};

function Fixture() {
  const [order, setOrder] = useState('');
  const [showMenu, setShowMenu] = useState(true);
  return <main className="fixture-main">
    <p className="fixture-banner">合成 API 瀏覽器驗證。課表、行程、店家與訂單皆為測試資料，未連接真實帳號或付款。</p>
    {order ? <section aria-label="合成訂單結果"><h1>合成訂單已建立</h1><p role="status">{order} · 待付款</p></section>
      : !showMenu ? <section>
          <h1>店家列表</h1>
          <button type="button" className="btn" onClick={() => setShowMenu(true)}>重新開啟菜單</button>
        </section>
      : <FoodMenu client={client as unknown as FoodClient} cache={cache} accountId={accountId} schoolId={schoolId}
        tenantId={tenantId} locationId={locationId} onBack={() => setShowMenu(false)}
        onOrder={(value) => { completed.push(value); setOrder(value); }} />}
  </main>;
}
createRoot(document.getElementById('root')!).render(<Fixture />);
