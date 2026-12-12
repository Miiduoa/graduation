import { createRoot } from 'react-dom/client';
import { SchoolCourseWorkspace } from '@/features/tronclass/SchoolCourseWorkspace';
import { parseSchoolCourseDestination } from '@/lib/schoolCourseRoutes';
import '@/app/globals.css';

document.documentElement.dataset.theme = matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
const courseId = /^\/classroom\/school\/([0-9]+)$/.exec(window.location.pathname)?.[1] ?? '';
const destination = parseSchoolCourseDestination(courseId, Object.fromEntries(new URLSearchParams(window.location.search)));
createRoot(document.getElementById('root')!).render(destination
  ? <SchoolCourseWorkspace destination={destination} />
  : <main><h1>找不到課程</h1></main>);
