import { createRoot } from 'react-dom/client';
import TeacherOverviewPage from '../../../apps/web/src/app/teacher/page';
import { options } from './boundaries';
import '../../../apps/web/src/app/globals.css';

document.documentElement.dataset.theme = options.get('theme') === 'dark' ? 'dark' : 'light';
if (options.get('text') === '200') document.documentElement.style.fontSize = '200%';
createRoot(document.getElementById('root')!).render(<>
  <style>{`.teacher-fixture-shell{max-width:1264px;margin:auto;padding:32px;min-width:0}body{margin:0}.teacher-fixture-shell>h1{font-size:var(--page-title-size);margin:0 0 24px}@media(max-width:540px){.teacher-fixture-shell{padding:20px}}`}</style>
  <TeacherOverviewPage />
</>);
