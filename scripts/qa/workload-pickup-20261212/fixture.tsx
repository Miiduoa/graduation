import { useState } from 'react';
import { createRoot } from 'react-dom/client';
import { ScopedStudyWorkloadPlanner } from '../../../apps/web/src/features/nuni/StudyWorkloadPlanner';
import { readStudyWorkloadPreferences } from '../../../apps/web/src/features/nuni/studyWorkloadPreferences';
import {
  courseworkWorkloadIdentity,
  courseworkWorkloadSessionTitle,
  type CourseworkWorkloadRequest,
} from '../../../packages/shared/src/courseworkWorkload';
import { notifyTronClassConnectionSettled } from '../../../apps/web/src/lib/tronClassSnapshotContinuity';
import type { NuniStudyTask } from '../../../packages/shared/src/nuniStudyAgenda';
import type { PersonalImportRecord } from '../../../packages/shared/src/imports/types';
import { FoodMenu } from '../../../apps/web/src/features/food/FoodMenu';
import {
  TronClassTimetable,
  TimetablePersonalActions,
} from '../../../apps/web/src/components/timetable/TronClassTimetable';
import { menuFixture, quoteFixture } from '../../../apps/web/src/features/food/foodTestFixtures';
import type { FoodClient } from '../../../apps/web/src/features/food/FoodWorkspace';
import '../../../apps/web/src/app/globals.css';

// Only the API, account selector and source data are fixtures. Form controls,
// persisted preferences, proof storage, request/result parsers and execution
// lifetime are the actual product modules. No external service is contacted.
const DATE = '2026-12-12';
const ACCOUNT = 'qa-workload';
const task: NuniStudyTask = {
  id: '51',
  courseId: '12',
  courseTitle: '資料庫',
  title: '期末報告',
  kind: 'assignment',
  dueAt: '2026-12-13T20:00:00+08:00',
  state: 'open',
  submittedAt: null,
  feedback: null,
  reviewedAt: null,
};
const requests: Array<{ action: string; body: Record<string, unknown> }> = [];
const schoolReads: Array<Record<string, unknown>> = [];
const fixture = {
  requests,
  schoolReads,
  writes: [] as unknown[],
  accountId: ACCOUNT,
  schoolId: 'pu',
  context: 'a'.repeat(43),
  loginRevision: 'a'.repeat(32),
  timetableError: false,
  foodRecords: [] as PersonalImportRecord[],
  refreshFood: () => {},
  foodRefreshes: 0,
  selectedPickup: '',
  foodCalls: [] as unknown[],
  saveExternal: () => seedProof(false),
  readPreferences: () =>
    readStudyWorkloadPreferences({
      owner: 'platform:' + fixture.accountId,
      schoolId: fixture.schoolId,
    }),
  hold: false,
  release: null as (() => void) | null,
  snapshot: () => ({
    requests,
    schoolReads,
    writes: fixture.writes,
    accountId: fixture.accountId,
    schoolId: fixture.schoolId,
  }),
};
const currentRevision = () =>
  localStorage.getItem(`qa-tronclass-revision:${fixture.accountId}`) || 'a'.repeat(32);
Object.assign(window, { __workloadQA: fixture });
const originalFetch = window.fetch.bind(window);
window.fetch = async (input, init) => {
  const url = new URL(
    typeof input === 'string' ? input : input instanceof URL ? input.href : input.url,
    location.href,
  );
  if (!url.pathname.startsWith('/api/')) return originalFetch(input, init);
  const body = JSON.parse(String(init?.body || '{}'));
  if (url.pathname === '/api/tronclass') {
    schoolReads.push(body);
    const revision = currentRevision();
    if (body.action === 'status')
      return Response.json({
        schoolId: 'pu',
        connected: true,
        revision,
        account: 'qa-student',
        userName: '合成同學',
        studentKey: 'd'.repeat(64),
        expiresAt: '2026-12-18T00:00:00.000Z',
      });
    if (body.action === 'courses' && body.revision === revision) {
      if (fixture.timetableError)
        return Response.json({ error: 'TRONCLASS_SOURCE_UNAVAILABLE' }, { status: 503 });
      return Response.json({
        kind: 'course-index',
        revision,
        fetchedAt: new Date().toISOString(),
        partial: false,
        errors: [],
        courses:
          fixture.accountId !== ACCOUNT
            ? []
            : [
                {
                  id: 12,
                  name: '資料庫管理',
                  code: 'DB',
                  teachers: ['合成教師'],
                  semester: '115-1',
                  schedule: '星期五 09:10–12:00',
                  status: 'ongoing',
                  courseRole: 'student',
                  href: 'https://tronclass.pu.edu.tw/course/12/content',
                },
                {
                  id: 14,
                  name: '程式設計',
                  code: 'CS',
                  teachers: [],
                  semester: '114-2',
                  status: 'finished',
                  courseRole: 'student',
                  href: 'https://tronclass.pu.edu.tw/course/14/content',
                },
              ],
      });
    }
    if (body.action === 'sync' && body.revision === revision)
      return Response.json({
        revision,
        fetchedAt: new Date().toISOString(),
        partial: false,
        errors: [],
        announcements: [],
        materials: [],
        courses: [
          {
            id: 12,
            name: '資料庫',
            code: 'DB101',
            teachers: ['合成教師'],
            semester: '115-1',
            status: 'ongoing',
            courseRole: 'student',
            href: 'https://tronclass.pu.edu.tw/course/12/content',
          },
        ],
        homework: [
          {
            id: 51,
            courseId: 12,
            courseName: '資料庫',
            title: '校方期末報告',
            deadline: '2026-12-13T20:00:00+08:00',
            deadlineLabel: '12/13 截止',
            submitted: false,
            description: '合成來源，供來源整合驗收。',
            href: 'https://tronclass.pu.edu.tw/course/12/learning-activity#/51',
          },
        ],
      });
    return Response.json({ error: 'TRONCLASS_BINDING_CHANGED' }, { status: 409 });
  }
  const action = url.pathname.split('/').at(-1)!;
  requests.push({ action, body });
  if (action !== 'workload') {
    fixture.writes.push({ action });
    return Response.json({ error: 'FIXTURE_WRITE_NOT_ALLOWED' }, { status: 409 });
  }
  if (!body.routeToken)
    return Response.json({
      bootstrap: true,
      conversationId: 'qa-workload-conversation',
      routeToken: 'qa-route-token',
    });
  const request = body.workload as CourseworkWorkloadRequest;
  if (fixture.hold)
    await new Promise<void>((resolve) => {
      fixture.release = resolve;
    });
  const rows = request.tasks.map((target) => ({
    ...target,
    title: target.source === 'tronclass' ? '校方期末報告' : task.title,
    courseTitle: task.courseTitle,
    dueAt: task.dueAt,
    reservedMinutes: Math.min(
      target.estimatedMinutes,
      target.source !== 'tronclass' && request.existingPlans?.length ? 30 : 0,
    ),
    plannedMinutes: 0,
    unplannedMinutes: 0,
    reasons: [] as string[],
  }));
  const reservedMinutes = rows.reduce((sum, row) => sum + row.reservedMinutes, 0);
  let available = Math.max(
    0,
    request.dailyBudgetMinutes - (request.existingPlans?.length ? 30 : 0) - 10,
  );
  let cursor = Date.parse(`${DATE}T${request.fromTime}:00+08:00`) + 60 * 60000;
  const sessions: Array<Record<string, unknown>> = [];
  const cards: Array<Record<string, unknown>> = [];
  for (const row of rows) {
    const missing = row.estimatedMinutes - row.reservedMinutes;
    row.plannedMinutes = Math.min(missing, available);
    available -= row.plannedMinutes;
    row.unplannedMinutes = missing - row.plannedMinutes;
    row.reasons = row.unplannedMinutes ? ['capacity'] : [];
    let remaining = row.plannedMinutes;
    while (remaining > 0) {
      const minutes = Math.min(request.sessionMinutes, remaining);
      const end = cursor + minutes * 60000;
      const index = sessions.length;
      sessions.push({
        ...courseworkWorkloadIdentity(row),
        startAt: new Date(cursor).toISOString(),
        endAt: new Date(end).toISOString(),
        minutes,
        cardIndex: new URLSearchParams(location.search).has('readOnly') ? null : index,
      });
      cards.push({
        tool: 'propose_personal_event',
        token: `qa-workload-card-${index}`,
        mutationId: `av2_${String(index + 1).padStart(32, '0')}`,
        schoolId: body.schoolId,
        coursework: true,
        destination: '個人行事曆',
        args: {
          title: courseworkWorkloadSessionTitle(row),
          allDay: false,
          date: DATE,
          startTime: new Date(cursor + 28800000).toISOString().slice(11, 16),
          endTime: new Date(end + 28800000).toISOString().slice(11, 16),
        },
      });
      cursor = end + 5 * 60000;
      remaining -= minutes;
    }
  }
  const plannedMinutes = rows.reduce((sum, row) => sum + row.plannedMinutes, 0);
  const unplannedMinutes = rows.reduce((sum, row) => sum + row.unplannedMinutes, 0);
  return Response.json({
    version: 2,
    dataRead: true,
    modelCalls: 0,
    simulation: false,
    answer: '固定合成回應，供介面接續驗證。',
    cards: new URLSearchParams(location.search).has('readOnly') ? [] : cards,
    expiresAt: Date.now() + 300000,
    workload: {
      version: 1,
      schoolId: body.schoolId,
      fromDate: DATE,
      toDate: '2026-12-18',
      sourceCoverage: 'complete',
      fromTime: request.fromTime,
      toTime: request.toTime,
      dailyBudgetMinutes: request.dailyBudgetMinutes,
      sessionMinutes: request.sessionMinutes,
      tasks: rows,
      sessions,
      reservedMinutes,
      plannedMinutes,
      unplannedMinutes,
    },
  });
};

function seedProof(reload = true) {
  const scope = { owner: `platform:${ACCOUNT}`, schoolId: 'pu' };
  const key =
    'campus.today-agent-followups.v1:' +
    [scope.owner, scope.schoolId].map(encodeURIComponent).join(':');
  // Deliberately fake signature: the fixed API never verifies provenance. Real
  // signatures and ledger/source matching are exercised by server tests.
  localStorage.setItem(
    key,
    JSON.stringify({
      version: 1,
      ...scope,
      entries: [
        {
          issuedContext: 'a'.repeat(43),
          conversationId: 'qa-original-conversation',
          verifiedAt: '2026-12-10T10:00:00.000Z',
          card: {
            tool: 'propose_personal_event',
            token: 'qa-original.fake-proof',
            mutationId: 'av2_' + 'f'.repeat(32),
            schoolId: 'pu',
            destination: '個人行事曆',
            args: {
              title: '準備作業：期末報告',
              allDay: false,
              date: DATE,
              startTime: '18:00',
              endTime: '18:30',
            },
          },
        },
      ],
    }),
  );
  if (reload) location.reload();
}

function Fixture() {
  const [accountId, setAccountId] = useState(ACCOUNT);
  const [schoolId, setSchoolId] = useState('pu');
  const [currentTask, setTask] = useState(task);
  const [nativeAvailable, setNativeAvailable] = useState(true);
  const [foodConflict, setFoodConflict] = useState(false);
  const [, setFoodReads] = useState(0);
  const [restaurantList, setRestaurantList] = useState(false);
  const [foodCache] = useState(() => new Map());
  const [foodClient] = useState(
    () =>
      ({
        getMenu: async () => menuFixture(),
        createQuote: async (_tenant: string, input: { requestedPickupAt: string }) => {
          fixture.foodCalls.push({ action: 'quote', input });
          return quoteFixture(input.requestedPickupAt);
        },
        createOrder: async (_tenant: string, input: unknown) => {
          fixture.foodCalls.push({ action: 'order', input });
          return {
            orderId: 'qa-order',
            state: 'payment-pending',
            updatedAt: new Date().toISOString(),
            replayed: false,
          };
        },
      }) as unknown as FoodClient,
  );
  fixture.accountId = accountId;
  fixture.schoolId = schoolId;
  const base = {
    schoolId,
    academicYear: '115',
    semester: '1',
    batchId: 'qa',
    importedAt: '2026-12-11T00:00:00.000Z',
    source: { type: 'paste' as const, line: 1, rawText: '' },
  };
  fixture.foodRecords = [
    {
      ...base,
      id: 'qa-class',
      kind: 'timetable',
      title: '測試課程',
      dayOfWeek: 6,
      startTime: '09:00',
      endTime: '12:00',
    },
    ...(foodConflict
      ? [
          {
            ...base,
            id: 'qa-meeting',
            kind: 'events' as const,
            title: '測試討論',
            date: DATE,
            startTime: '12:00',
            endTime: '13:30',
            allDay: false,
          },
        ]
      : []),
  ];
  fixture.refreshFood = () => {
    fixture.foodRefreshes += 1;
    setFoodReads((value) => value + 1);
  };
  const foodMode = new URLSearchParams(location.search).get('mode') === 'food';
  const timetableMode = new URLSearchParams(location.search).get('mode') === 'timetable';
  const context = (accountId === ACCOUNT ? 'a' : 'b').repeat(43);
  fixture.context = context;
  fixture.loginRevision = currentRevision();
  return (
    <>
      <header className="fixture-controls" aria-label="合成情境控制">
        <strong>介面驗收・合成帳號與回應</strong>
        <button onClick={() => seedProof()}>載入已安排三十分鐘</button>
        <button onClick={() => setFoodConflict(true)}>新增取餐衝突行程</button>
        <button
          onClick={() => setAccountId((value) => (value === ACCOUNT ? 'qa-workload-b' : ACCOUNT))}
        >
          切換測試帳號
        </button>
        <button
          onClick={() => setSchoolId((value) => (value === 'pu' ? 'fixture-school-b' : 'pu'))}
        >
          切換測試校園
        </button>
        <button
          onClick={() => setTask((value) => ({ ...value, dueAt: '2026-12-12T20:00:00+08:00' }))}
        >
          更新測試期限
        </button>
        <button onClick={() => setNativeAvailable((value) => !value)}>切換站內來源失敗</button>
        <button
          onClick={() => {
            localStorage.setItem(
              `qa-tronclass-revision:${accountId}`,
              String.fromCharCode(currentRevision().charCodeAt(0) + 1).repeat(32),
            );
            notifyTronClassConnectionSettled({
              kind: 'platform',
              accountId,
              context,
              schoolId: 'pu',
            });
          }}
        >
          重新綁定測試學校
        </button>
      </header>
      <main>
        {timetableMode ? (
          <div style={{ display: 'grid', gap: 16 }}>
            <h1 style={{ fontSize: '1.25rem', lineHeight: 1.5, margin: 0 }}>課表與個人行程</h1>
            <TronClassTimetable />
            <TimetablePersonalActions
              calendarHref="/calendar?campus=pu"
              importHref="/import?kind=timetable&campus=pu"
            />
            <div id="timetable-share" tabIndex={-1}>
              合成個人課表分享入口
            </div>
          </div>
        ) : foodMode ? (
          restaurantList ? (
            <h1>店家列表</h1>
          ) : (
            <FoodMenu
              key={JSON.stringify([accountId, schoolId])}
              client={foodClient}
              cache={foodCache}
              accountId={accountId}
              schoolId={schoolId}
              tenantId="campus-one"
              locationId="store-1"
              onBack={() => setRestaurantList(true)}
              onOrder={() => {}}
            />
          )
        ) : (
          <ScopedStudyWorkloadPlanner
            key={JSON.stringify([context, accountId, schoolId])}
            scope={{ context, accountId, schoolId }}
            tasks={nativeAvailable ? [currentTask] : []}
            platformIncomplete={!nativeAvailable}
            onSessionInvalidated={() => {}}
          />
        )}
      </main>
    </>
  );
}
createRoot(document.getElementById('root')!).render(<Fixture />);
