import { createRoot } from 'react-dom/client';
import HomePage from '@/app/page';
import CalendarPage from '@/app/calendar/page';
import { NuniApp } from '@/features/nuni/NuniApp';
import { NuniSessionProvider } from '@/features/nuni/Session';
import { TronClassConnectProvider } from '@/components/TronClassConnectProvider';
import { TronClassWorkspace } from '@/features/tronclass/TronClassWorkspace';
import { parseTronClassWorkLanding } from '@/lib/tronClassWorkLanding';
import { parseSchoolCourseDestination } from '@/lib/schoolCourseRoutes';
import { useFixtureLocation } from './boundaries';
import '@/app/globals.css';

document.documentElement.dataset.theme = matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
function Journey() {
  useFixtureLocation();
  if (location.pathname === '/') return <HomePage />;
  if (location.pathname === '/classroom') return <NuniApp />;
  if (location.pathname === '/calendar') return <CalendarPage />;
  if (location.pathname === '/tronclass') {
    const search = new URLSearchParams(location.search);
    return <TronClassWorkspace workLanding={parseTronClassWorkLanding(search) ?? parseSchoolCourseDestination(search)} />;
  }
  return <main><h1>找不到課程</h1></main>;
}
createRoot(document.getElementById('root')!).render(
  <NuniSessionProvider><TronClassConnectProvider><Journey /></TronClassConnectProvider></NuniSessionProvider>,
);
