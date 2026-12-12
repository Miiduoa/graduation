import { createRoot } from 'react-dom/client';
import ProfilePage from '../../../apps/web/src/app/profile/page';
import { SiteShell } from '../../../apps/web/src/components/SiteShell';
import { ToastProvider } from '../../../apps/web/src/components/ui/Toast';
import { SchoolLmsReadonlyProvider } from '../../../apps/web/src/components/SchoolLmsReadonlyProvider';
import { TronClassConnectProvider } from '../../../apps/web/src/components/TronClassConnectProvider';
import Link, { fixtureOptions, usePathname } from './boundaries';
import '../../../apps/web/src/app/globals.css';

document.documentElement.dataset.theme = fixtureOptions.get('theme') === 'dark' ? 'dark' : 'light';
if (fixtureOptions.get('text') === '200') document.documentElement.style.fontSize = '200%';
if (fixtureOptions.get('motion') === 'reduce') document.documentElement.dataset.reducedMotion = 'true';

function Fixture() {
  const pathname = usePathname();
  return (
    <SchoolLmsReadonlyProvider enabled>
      <TronClassConnectProvider enabled>
        <ToastProvider>
          {pathname === '/profile' ? <ProfilePage /> : (
            <SiteShell title="已開啟目的地">
              <p>{pathname}{location.search}{location.hash}</p>
              <Link href="/profile?schoolId=pu&campus=pu">返回我的</Link>
            </SiteShell>
          )}
        </ToastProvider>
      </TronClassConnectProvider>
    </SchoolLmsReadonlyProvider>
  );
}

createRoot(document.getElementById('root')!).render(<Fixture />);
