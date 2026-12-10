import { createRoot } from 'react-dom/client';
import HomePage from '@/app/page';
import CalendarPage from '@/app/calendar/page';
import { NuniApp } from '@/features/nuni/NuniApp';
import { NuniSessionProvider } from '@/features/nuni/Session';
import { TronClassConnectProvider } from '@/components/TronClassConnectProvider';
import { SchoolCourseWorkspace } from '@/features/tronclass/SchoolCourseWorkspace';
import { parseSchoolCourseDestination } from '@/lib/schoolCourseRoutes';
import { useFixtureLocation } from './journey-adapters';
import '@/app/globals.css';

document.documentElement.dataset.theme = matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
function Journey() {
  useFixtureLocation();
  if (location.pathname === '/') return <HomePage />;
  if (location.pathname === '/classroom') return <NuniApp googleLinkEnabled={false} />;
  if (location.pathname === '/calendar') return <CalendarPage />;
  const courseId = /^\/classroom\/school\/([0-9]+)$/.exec(location.pathname)?.[1] ?? '';
  const destination = parseSchoolCourseDestination(courseId, Object.fromEntries(new URLSearchParams(location.search)));
  return destination ? <SchoolCourseWorkspace destination={destination} /> : <main><h1>找不到課程</h1></main>;
}
createRoot(document.getElementById('root')!).render(
  <NuniSessionProvider><TronClassConnectProvider><Journey /></TronClassConnectProvider></NuniSessionProvider>,
);
