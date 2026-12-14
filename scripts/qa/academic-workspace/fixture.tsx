import { createRoot } from 'react-dom/client';
import { WorkspaceList } from '@/features/nuni/WorkspaceList';
import { fixtureOptions, fixtureSchoolCoursework, usePathname } from './boundaries';
import '@/app/globals.css';

document.documentElement.dataset.theme = fixtureOptions.get('theme') || 'light';
document.documentElement.dataset.academicWorkspaceFixture = 'synthetic';

function Fixture() {
  const pathname = usePathname();
  return (
    <main className="fixture-workspace">
      {pathname === '/classroom' ? <WorkspaceList schoolCoursework={fixtureSchoolCoursework} /> : (
        <section data-qa-destination={pathname}>
          <h1>合成目的地</h1>
          <button type="button" onClick={() => history.back()}>回到課務</button>
        </section>
      )}
    </main>
  );
}

createRoot(document.getElementById('root')!).render(<Fixture />);
