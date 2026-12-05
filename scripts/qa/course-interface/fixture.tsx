import { Suspense } from 'react';
import { createRoot } from 'react-dom/client';
import CoursePage from '../../../apps/web/src/app/course/[courseId]/page';
import { applyWebAppearancePreferences, defaultWebPreferences } from '../../../apps/web/src/lib/webPreferences';
import { fixtureOptions } from './boundaries';
import '../../../apps/web/src/app/globals.css';

applyWebAppearancePreferences(document, {
  ...defaultWebPreferences.appearance,
  theme: fixtureOptions.get('theme') === 'dark' ? 'dark' : 'light',
  fontSize: fixtureOptions.get('font') === 'large' ? 'large' : defaultWebPreferences.appearance.fontSize,
  animations: false,
});
if (fixtureOptions.get('text') === '200') document.documentElement.style.fontSize = '200%';
const params = Promise.resolve({ courseId: 'synthetic-course' });
createRoot(document.getElementById('root')!).render(
  <Suspense fallback={<p>載入合成課程…</p>}><CoursePage params={params} /></Suspense>,
);
