import { createRoot } from 'react-dom/client';
import { TeacherReviewWorkspace } from '@/features/nuni/TeacherReviewWorkspace';
import { CourseAssignments } from '@/features/nuni/CourseAssignments';
import { CourseQuizzes } from '@/features/nuni/CourseQuizzes';
import '@/app/globals.css';

const params = new URLSearchParams(location.search);
document.documentElement.dataset.theme = params.get('theme') || 'light';
if (params.get('text') === '200') document.documentElement.style.fontSize = '200%';
const workspace = {
  id: 'cw_11111111-1111-4111-8111-111111111111',
  title: '資料庫系統與跨領域服務設計',
  state: 'active' as const,
  memberRole: 'owner-teacher' as const,
};
const assignment = {
  id: 'cwa_11111111-1111-4111-8111-111111111111',
  workspaceId: workspace.id,
  title: '校園資料庫期末專題',
  instructions: '請說明資料表關聯。',
  state: 'open' as const,
  createdAt: '2026-12-01T00:00:00Z',
  closedAt: null,
  dueAt: '2026-12-15T15:59:00Z',
  unitId: null,
  unitTitle: null,
  submissionCount: 2,
  mySubmission: null,
};
createRoot(document.getElementById('root')!).render(
  location.pathname.startsWith('/classroom/course/') ? (
    <main>
      <a className="btn" href="/classroom/review?campus=pu">
        返回批閱工作台
      </a>
      <h1>{workspace.title}</h1>
      {location.hash.startsWith('#quiz-') ? (
        <CourseQuizzes workspace={workspace} />
      ) : (
        <CourseAssignments
          workspace={workspace}
          assignments={[assignment]}
          reload={() => {}}
          onConfirmed={() => {}}
        />
      )}
    </main>
  ) : (
    <TeacherReviewWorkspace />
  ),
);
