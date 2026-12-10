import { useState } from 'react';
import { createRoot } from 'react-dom/client';
import { StudyWorkloadPlannerContent } from '../../../apps/web/src/features/nuni/StudyWorkloadPlanner';
import { courseworkWorkloadSessionTitle, type CourseworkWorkloadRequest } from '../../../packages/shared/src/courseworkWorkload';
import type { NuniStudyTask } from '../../../packages/shared/src/nuniStudyAgenda';
import '../../../apps/web/src/app/globals.css';

// Only the API, account selector and source data are fixtures. Form controls,
// persisted preferences, proof storage, request/result parsers and execution
// lifetime are the actual product modules. No external service is contacted.
const DATE = '2026-12-11';
const ACCOUNT = 'qa-workload';
const task: NuniStudyTask = {
  id: 'cwa_report', courseId: 'cw_database', courseTitle: '資料庫', title: '期末報告',
  kind: 'assignment', dueAt: '2026-12-13T20:00:00+08:00', state: 'open',
  submittedAt: null, feedback: null, reviewedAt: null,
};
const requests: Array<{ action: string; body: Record<string, unknown> }> = [];
const fixture = { requests, writes: [] as unknown[], accountId: ACCOUNT, schoolId: 'pu',
  snapshot: () => ({ requests, writes: fixture.writes, accountId: fixture.accountId, schoolId: fixture.schoolId }) };
Object.assign(window, { __workloadQA: fixture });
const originalFetch = window.fetch.bind(window);
window.fetch = async (input, init) => {
  const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url, location.href);
  if (!url.pathname.startsWith('/api/')) return originalFetch(input, init);
  const body = JSON.parse(String(init?.body || '{}'));
  const action = url.pathname.split('/').at(-1)!;
  requests.push({ action, body });
  if (action !== 'workload') {
    fixture.writes.push({ action });
    return Response.json({ error: 'FIXTURE_WRITE_NOT_ALLOWED' }, { status: 409 });
  }
  if (!body.routeToken) return Response.json({ bootstrap: true, conversationId: 'qa-workload-conversation', routeToken: 'qa-route-token' });
  const request = body.workload as CourseworkWorkloadRequest;
  const target = request.tasks[0];
  const reservedMinutes = Math.min(target.estimatedMinutes, request.existingPlans?.length ? 30 : 0);
  const missing = target.estimatedMinutes - reservedMinutes;
  const plannedMinutes = Math.min(missing, Math.max(0, request.dailyBudgetMinutes - reservedMinutes - 10));
  const unplannedMinutes = missing - plannedMinutes;
  const row = { ...target, title: task.title, courseTitle: task.courseTitle, dueAt: task.dueAt,
    reservedMinutes, plannedMinutes, unplannedMinutes, reasons: unplannedMinutes ? ['capacity'] : [] };
  let cursor = Date.parse(`${DATE}T${request.fromTime}:00+08:00`) + 60 * 60000;
  let remaining = plannedMinutes;
  const sessions: Array<Record<string, unknown>> = [];
  const cards: Array<Record<string, unknown>> = [];
  while (remaining > 0) {
    const minutes = Math.min(request.sessionMinutes, remaining);
    const end = cursor + minutes * 60000;
    const index = sessions.length;
    sessions.push({ workspaceId: target.workspaceId, taskId: target.taskId, kind: target.kind,
      startAt: new Date(cursor).toISOString(), endAt: new Date(end).toISOString(), minutes, cardIndex: index });
    cards.push({ tool: 'propose_personal_event', token: `qa-workload-card-${index}`,
      mutationId: `av2_${String(index + 1).padStart(32, '0')}`, schoolId: body.schoolId,
      coursework: true, destination: '個人行事曆', args: {
        title: courseworkWorkloadSessionTitle(row), allDay: false, date: DATE,
        startTime: new Date(cursor + 28800000).toISOString().slice(11, 16),
        endTime: new Date(end + 28800000).toISOString().slice(11, 16),
      } });
    cursor = end + 5 * 60000;
    remaining -= minutes;
  }
  return Response.json({ version: 2, dataRead: true, modelCalls: 0, simulation: false,
    answer: '固定合成回應，供介面接續驗證。', cards, expiresAt: Date.now() + 300000,
    workload: { version: 1, schoolId: body.schoolId, fromDate: DATE, toDate: '2026-12-17', sourceCoverage: 'complete',
      fromTime: request.fromTime, toTime: request.toTime, dailyBudgetMinutes: request.dailyBudgetMinutes,
      sessionMinutes: request.sessionMinutes, tasks: [row], sessions, reservedMinutes, plannedMinutes, unplannedMinutes } });
};

function seedProof() {
  const scope = { owner: `platform:${ACCOUNT}`, schoolId: 'pu' };
  const key = 'campus.today-agent-followups.v1:' + [scope.owner, scope.schoolId].map(encodeURIComponent).join(':');
  // Deliberately fake signature: the fixed API never verifies provenance. Real
  // signatures and ledger/source matching are exercised by server tests.
  localStorage.setItem(key, JSON.stringify({ version: 1, ...scope, entries: [{
    issuedContext: 'a'.repeat(43), conversationId: 'qa-original-conversation', verifiedAt: '2026-12-10T10:00:00.000Z',
    card: { tool: 'propose_personal_event', token: 'qa-original.fake-proof',
      mutationId: 'av2_' + 'f'.repeat(32), schoolId: 'pu', destination: '個人行事曆',
      args: { title: '準備作業：期末報告', allDay: false, date: DATE, startTime: '18:00', endTime: '18:30' } },
  }] }));
  location.reload();
}

function Fixture() {
  const [accountId, setAccountId] = useState(ACCOUNT);
  const [schoolId, setSchoolId] = useState('pu');
  const [currentTask, setTask] = useState(task);
  fixture.accountId = accountId;
  fixture.schoolId = schoolId;
  const context = (accountId === ACCOUNT ? 'a' : 'b').repeat(43);
  return <>
    <header className="fixture-controls" aria-label="合成情境控制">
      <strong>介面驗收・合成帳號與回應</strong>
      <button onClick={seedProof}>載入已安排三十分鐘</button>
      <button onClick={() => setAccountId(value => value === ACCOUNT ? 'qa-workload-b' : ACCOUNT)}>切換測試帳號</button>
      <button onClick={() => setSchoolId(value => value === 'pu' ? 'fixture-school-b' : 'pu')}>切換測試校園</button>
      <button onClick={() => setTask(value => ({ ...value, dueAt: '2026-12-12T20:00:00+08:00' }))}>更新測試期限</button>
    </header>
    <main><h1>課業待辦</h1>
      <StudyWorkloadPlannerContent key={JSON.stringify([context, accountId, schoolId])}
        scope={{ context, accountId, schoolId }} tasks={[currentTask]} />
    </main>
  </>;
}
createRoot(document.getElementById('root')!).render(<Fixture />);
