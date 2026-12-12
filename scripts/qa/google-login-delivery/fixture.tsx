import { createRoot } from 'react-dom/client';
import { GoogleLoginComplete } from '@/app/auth/platform/google/complete/GoogleLoginComplete';
import { CampusAccountEntry } from '@/app/auth/platform/campus/CampusAccountEntry';
import '@/app/globals.css';

const params = new URLSearchParams(location.search);
const mode = params.get('mode') || 'google';
const scenario = params.get('scenario') || (mode === 'campus' ? 'failure' : 'hold-body');
const state = 's'.repeat(43);
const destination = '/food?campus=pu#order';
const listeners = new Set<() => void>();
let session = { session: null, loading: false, pendingLogout: false, error: '', refresh: async () => {} };
let release: ((value: unknown) => void) | undefined;
const calls: { path: string; keys: string[]; browserFlow: unknown; signal?: AbortSignal | null }[] = [];
window.googleDeliveryFixture = {
  subscribe(listener: () => void) { listeners.add(listener); return () => listeners.delete(listener); },
  session: () => session,
  changeAccount() {
    session = { ...session, session: { platformAccountId: 'pa_synthetic', context: 'synthetic' } };
    for (const listener of listeners) listener();
  },
  release() { release?.(mode === 'campus' ? { error: 'CAMPUS_LOGIN_UNAVAILABLE' } : { returnUrl: destination }); },
  calls: () => calls.map(call => ({ path: call.path, keys: call.keys, browserFlow: call.browserFlow, aborted: call.signal?.aborted ?? false })),
};
if (scenario === 'signed-in') window.googleDeliveryFixture.changeAccount();
if (scenario === 'pending-logout') session = { ...session, pendingLogout: true };
window.fetch = async (input, init) => {
  const path = String(input);
  if (!['/auth/platform/google/deliver', '/auth/platform/campus/start'].includes(path)) throw new Error('Unexpected fixture request');
  const body = JSON.parse(String(init?.body));
  calls.push({ path, keys: Object.keys(body).sort(), browserFlow: body.browserFlow, signal: init?.signal });
  const headers = new Headers({ 'Content-Type': 'application/json' });
  if (scenario === 'hold-body' || scenario === 'campus-hold') {
    // This body intentionally ignores AbortSignal. The product must retain its
    // actual origin-wide Web Lock until the transport promise settles.
    const pending = new Promise(resolve => { release = resolve; });
    return { ok: scenario === 'hold-body', status: scenario === 'hold-body' ? 200 : 503,
      headers, json: () => pending } as Response;
  }
  const failed = scenario === 'expired' || mode === 'campus';
  return new Response(JSON.stringify(failed ? { error: scenario === 'expired' ? 'GOOGLE_LOGIN_EXPIRED' : 'CAMPUS_LOGIN_UNAVAILABLE' } : { returnUrl: destination }),
    { status: failed ? 409 : 200, headers });
};
if (params.get('theme') === 'dark') document.documentElement.dataset.theme = 'dark';
if (params.get('text') === '200') document.documentElement.style.fontSize = '200%';
createRoot(document.getElementById('root')!).render(
  <main style={{ maxWidth: 720, margin: '0 auto', padding: 20, minWidth: 0 }}>
    {location.pathname === '/food' ? <h1>已返回原任務</h1> : <>
      <h1 style={{ fontSize: 24, lineHeight: '32px', marginBottom: 24 }}>帳號登入</h1>
      {mode === 'campus' ? <CampusAccountEntry capability={{ available: true, schoolId: 'pu', provider: 'tronclass' }} returnUrl={destination} />
        : <GoogleLoginComplete state={state} returnUrl={destination} />}
    </>}
  </main>,
);
