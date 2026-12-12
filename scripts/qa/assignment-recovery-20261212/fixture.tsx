import { useState } from 'react';
import { createRoot } from 'react-dom/client';
import { CourseAssignments } from '../../../apps/web/src/features/nuni/CourseAssignments';
import {
  saveAssistantSubmissionJournal,
  readAssistantSubmissionJournal,
} from '../../../apps/web/src/lib/assistantSubmissionJournal';
import type { NuniAssignment, NuniWorkspace } from '../../../packages/shared/src/nuni';
import '../../../apps/web/src/app/globals.css';

const ACCOUNT = 'pa_11111111-1111-4111-8111-111111111111';
const OTHER = 'pa_33333333-3333-4333-8333-333333333333';
const workspace: NuniWorkspace = {
  id: 'cw_11111111-1111-4111-8111-111111111111',
  title: '網頁程式設計',
  memberRole: 'student',
  state: 'active',
};
const item: NuniAssignment = {
  id: 'cwa_22222222-2222-4222-8222-222222222222',
  workspaceId: workspace.id,
  title: '作業三',
  instructions: '完成自己的作業內容。',
  state: 'open',
  dueAt: '2099-12-31T15:59:00.000Z',
  createdAt: '2026-12-01T00:00:00.000Z',
  closedAt: null,
  unitId: null,
  unitTitle: null,
  submissionCount: 0,
  mySubmission: null,
};
const other: NuniAssignment = {
  ...item,
  id: 'cwa_44444444-4444-4444-8444-444444444444',
  title: '其他作業',
};
const card = {
  tool: 'propose_assignment_submission',
  token: 'original_payload.original_signature',
  mutationId: 'av2_aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
  schoolId: 'pu',
  destination: '課程作業',
  args: {
    workspaceId: workspace.id,
    assignmentId: item.id,
    body: '合成學生提供的原始作業文字',
    courseTitle: workspace.title,
    assignmentTitle: item.title,
    bodyHash: 'a'.repeat(64),
    sourceFingerprint: 'b'.repeat(64),
    dueAt: item.dueAt,
  },
};
const receipt = {
  version: 1,
  operation: 'assignment.submit',
  status: 'verified',
  schoolId: 'pu',
  mutationId: card.mutationId,
  workspaceId: workspace.id,
  assignmentId: item.id,
  platformAccountId: ACCOUNT,
  body: card.args.body,
  bodyHash: card.args.bodyHash,
  submittedAt: '2026-12-12T02:00:00.000Z',
  verifiedAt: '2026-12-12T02:01:00.000Z',
  replay: true,
};
const fresh: NuniAssignment = {
  ...item,
  submissionCount: 1,
  mySubmission: {
    assignmentId: item.id,
    platformAccountId: ACCOUNT,
    displayName: '合成學生',
    body: receipt.body,
    state: 'submitted',
    submittedAt: receipt.submittedAt,
    teacherFeedback: null,
    reviewedAt: null,
    files: [],
  },
};
const scope = { owner: 'platform:' + ACCOUNT, context: 'a'.repeat(43), schoolId: 'pu' };
const qa = {
  accountId: ACCOUNT,
  context: 'a'.repeat(43),
  schoolId: 'pu' as string | null,
  fileSubmit: new URLSearchParams(location.search).get('files') === '1',
  mode: 'unknown',
  source: 'same',
  calls: [] as unknown[],
  writes: [] as unknown[],
  reads: [] as unknown[],
  applied: [] as unknown[],
  release: null as (() => void) | null,
  signal: null as AbortSignal | null,
  auth: () => ({
    session: {
      platformAccountId: qa.accountId,
      context: qa.context,
      assignmentFileSubmit: qa.fileSubmit,
    },
    loading: false,
    pendingLogout: false,
    error: '',
    refresh: async () => {},
  }),
  seed: () =>
    saveAssistantSubmissionJournal(
      scope,
      { conversationId: 'original_conversation', card },
      () => true,
    ),
  journal: () => readAssistantSubmissionJournal(scope),
  courseRequest: async (path: string, context: string, input?: unknown) => {
    if (input !== undefined) {
      qa.writes.push({ path, context, input });
      throw new Error('Fixture write blocked');
    }
    qa.reads.push({ path, context });
    if (qa.source === 'failure') throw new Error('Fixture source read failure');
    const source =
      qa.source === 'newer'
        ? {
            ...fresh,
            mySubmission: {
              ...fresh.mySubmission!,
              body: '合成新版繳交內容',
              submittedAt: '2026-12-12T03:00:00.000Z',
            },
          }
        : fresh;
    return { assignments: [source, other] };
  },
  upload: async (...args: unknown[]) => {
    qa.writes.push({ upload: args });
    throw new Error('Fixture upload blocked');
  },
};
Object.assign(window, { __recoveryQA: qa });
if (!sessionStorage.getItem('qa-recovery-seeded')) {
  sessionStorage.setItem('qa-recovery-seeded', '1');
  if (new URLSearchParams(location.search).get('empty') !== '1') qa.seed();
}
const originalFetch = window.fetch.bind(window);
window.fetch = async (input, init) => {
  const url = new URL(
    typeof input === 'string' ? input : input instanceof URL ? input.href : input.url,
    location.href,
  );
  if (!url.pathname.startsWith('/api/')) return originalFetch(input, init);
  const body = JSON.parse(String(init?.body || '{}'));
  qa.calls.push({
    path: url.pathname,
    body,
    context: new Headers(init?.headers).get('X-Campus-Session'),
  });
  qa.signal = init?.signal ?? null;
  if (url.pathname !== '/api/nuni/assistant/reconcile') {
    qa.writes.push({ path: url.pathname, body });
    return Response.json({ error: 'WRITE_BLOCKED' }, { status: 409 });
  }
  if (qa.mode === 'delay')
    await new Promise<void>((resolve) => {
      qa.release = resolve;
    });
  if (qa.mode === 'unknown') return Response.json({ error: 'EXECUTION_UNKNOWN' }, { status: 503 });
  if (qa.mode === 'conflict')
    return Response.json({
      version: 1,
      operation: 'assignment.submit',
      schoolId: 'pu',
      mutationId: card.mutationId,
      workspaceId: workspace.id,
      assignmentId: item.id,
      status: 'conflict',
      checkedAt: receipt.verifiedAt,
      authorizationValid: false,
      retryable: false,
    });
  return Response.json(receipt);
};

function Fixture() {
  const [accountId, setAccount] = useState(ACCOUNT);
  const [schoolId, setSchool] = useState<string | null>(
    () => new URLSearchParams(location.search).get('campus') || 'pu',
  );
  const [target, setTarget] = useState(
    new URLSearchParams(location.search).get('submitted') === '1' ? fresh : item,
  );
  qa.accountId = accountId;
  qa.context = (accountId === ACCOUNT ? 'a' : 'b').repeat(43);
  qa.schoolId = schoolId;
  return (
    <>
      <header className="fixture-controls" aria-label="合成情境控制">
        <strong>驗收用合成帳號與回應</strong>
        <button
          onClick={() => {
            setAccount((value) => (value === ACCOUNT ? OTHER : ACCOUNT));
            setTarget(item);
          }}
        >
          切換測試帳號
        </button>
        <button onClick={() => setSchool((value) => (value === 'pu' ? 'nthu' : 'pu'))}>
          切換測試校園
        </button>
        <button onClick={() => setSchool(null)}>選擇全部校園</button>
      </header>
      <main>
        <h1>nuni 作業繳交紀錄</h1>
        <CourseAssignments
          key={JSON.stringify([accountId, qa.context])}
          workspace={workspace}
          assignments={[target, other]}
          reload={() => {}}
          onConfirmed={(value) => {
            qa.applied.push(value);
            if (value.id === item.id) setTarget(value);
          }}
        />
      </main>
    </>
  );
}
createRoot(document.getElementById('root')!).render(<Fixture />);
