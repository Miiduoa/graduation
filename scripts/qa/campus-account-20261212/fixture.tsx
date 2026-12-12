import { createRoot } from 'react-dom/client';
import { CampusAccountEntry } from '@/app/auth/platform/campus/CampusAccountEntry';
import '@/app/globals.css';

const scenario = new URLSearchParams(location.search).get('view') ?? 'form';
Object.assign(window, { __campusLoginProbe: { requests: 0, refresh: 0, accountConsent: null } });
window.fetch = async (url, init) => {
  if (url !== '/auth/platform/campus/start') throw new Error('Unexpected fixture request');
  window.__campusLoginProbe.requests += 1;
  // Preserve only the non-sensitive policy fields for the assertion.
  window.__campusLoginProbe.accountConsent = JSON.parse(String(init?.body)).accountConsent;
  return new Response(JSON.stringify({
    error: scenario === 'conflict' ? 'CAMPUS_LOGIN_CONFLICT' : 'CAMPUS_LOGIN_UNAVAILABLE',
  }), { status: scenario === 'conflict' ? 409 : 503, headers: { 'Content-Type': 'application/json' } });
};

createRoot(document.getElementById('root')!).render(
  <main style={{ maxWidth: 720, margin: '0 auto', padding: 20, minWidth: 0 }}>
    <h1 style={{ fontSize: 20, lineHeight: '30px', margin: '12px 0 24px' }}>學校帳號</h1>
    <CampusAccountEntry
      capability={{ available: scenario !== 'closed', schoolId: 'pu', provider: 'tronclass' }}
      returnUrl="/tronclass?campus=pu#assignments"
    />
  </main>,
);
