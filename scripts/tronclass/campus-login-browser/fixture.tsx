import { createRoot } from 'react-dom/client';
import { CampusAccountEntry } from '@/app/auth/platform/campus/CampusAccountEntry';
import { NuniSessionProvider } from '@/features/nuni/Session';
import home from '@/app/home.module.css';
import '@/app/globals.css';

// This entry is built only by the local acceptance helper, never by Next.js.
const query = new URLSearchParams(window.location.search);
document.documentElement.dataset.theme = query.get('theme') === 'dark' ? 'dark' : 'light';
document.documentElement.dataset.reducedMotion = 'true';
if (query.get('text') === '200') document.documentElement.style.fontSize = '200%';

const entry = window.location.pathname === '/auth/platform/campus';
createRoot(document.getElementById('root')!).render(
  <div className={home.page}>
    <main className={home.main}>
      <header className={home.heading}>
        <div><h1>{entry ? '靜宜校園帳號' : '合成返回頁'}</h1></div>
      </header>
      {entry ? (
        <NuniSessionProvider>
          <CampusAccountEntry
            capability={{ available: true, schoolId: 'pu', provider: 'tronclass' }}
            returnUrl={query.get('returnUrl') ?? '/classroom'}
          />
        </NuniSessionProvider>
      ) : (
        <output data-testid="destination-path">{window.location.pathname + window.location.search}</output>
      )}
    </main>
  </div>,
);
