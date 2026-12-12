import { createRoot } from 'react-dom/client';
import { TeacherGradebookWorkspace } from '@/components/teaching/TeacherGradebookWorkspace';
import type { TeacherGradebook } from '@/lib/teacherCourse';
import '@/app/globals.css';

const params = new URLSearchParams(location.search);
document.documentElement.dataset.theme = params.get('theme') || 'light';
if (params.get('text') === '200') document.documentElement.style.fontSize = '200%';
const gradebook: TeacherGradebook = {
  course: { id: 'qa-database', name: '資料庫管理', description: '', role: 'instructor' },
  rows: [
    {
      id: '1',
      uid: 'student-001',
      name: '林同學',
      finalScore: 85,
      result: 'passed',
      published: true,
      publishedAt: '2026-12-11T03:00:00Z',
    },
    {
      id: '2',
      uid: 'student-002',
      name: '陳同學',
      finalScore: 0,
      result: 'failed',
      published: false,
      publishedAt: null,
    },
    {
      id: '3',
      uid: '=SYNTHETIC()',
      name: '=SUM(1,2)',
      finalScore: null,
      result: null,
      published: null,
      publishedAt: null,
    },
    {
      id: '4',
      uid: 'student-with-a-long-identifier-004',
      name: '張同學',
      finalScore: 92,
      result: 'passed',
      published: true,
      publishedAt: '2026-12-11T05:00:00Z',
    },
  ],
};
createRoot(document.getElementById('root')!).render(
  <TeacherGradebookWorkspace gradebook={gradebook} onRefresh={() => {}} />,
);
