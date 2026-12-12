import { createRoot } from 'react-dom/client';
import { AssistantTronClassResult } from '../../../apps/web/src/features/nuni/assistant/AssistantTronClassResult';
import { TronClassWorkspace } from '../../../apps/web/src/features/tronclass/TronClassWorkspace';
import { createTronClassAgentClient } from '../../../apps/web/src/lib/tronClassAgentClient';
import type { TronClassAgentReply } from '../../../apps/web/src/lib/tronClassAgentTypes';
import { fixtureOptions, usePathname, useRouter } from './boundaries';
import '../../../apps/web/src/app/globals.css';

document.documentElement.dataset.theme = fixtureOptions.get('theme') === 'dark' ? 'dark' : 'light';
if (fixtureOptions.get('text') === '200') document.documentElement.style.fontSize = '200%';
const revision = 'a'.repeat(32);
const context = 'c'.repeat(43);
const course = { id: 12, name: '資料庫管理', code: 'DB101', teachers: ['測試教師'], semester: '115-1',
  status: 'ongoing', courseRole: 'student' as const, href: 'https://tronclass.pu.edu.tw/course/12/content' };
const homework = { id: 51, courseId: 12, courseName: course.name, title: '期末報告', deadline: null,
  deadlineLabel: '', submitted: false, description: '', href: 'https://tronclass.pu.edu.tw/course/12/content#/activity/51' };
const snapshot = { revision, fetchedAt: '2026-12-12T01:00:00.000Z', courses: [course], homework: [homework],
  announcements: [], materials: [], errors: [], partial: false };
const preparation = { source: 'tronclass' as const, schoolId: 'pu' as const, courseId: 12, homeworkId: 51,
  revision, title: homework.title, description: '', deadline: null, canSubmit: false, blockedReason: null,
  rules: { status: 'unknown' as const }, maxFiles: 4, maxFileBytes: 10 * 1024 * 1024, allowedContentTypes: [], receipt: null };
const result: TronClassAgentReply = { source: 'tronclass', requestId: '11111111-1111-4111-8111-111111111111', intent: 'prepare',
  revision, grantVersion: 'b'.repeat(32), fetchedAt: snapshot.fetchedAt, answer: '作業準備', selection: null,
  snapshot, preparation, actions: [], capabilities: { readCourseData: true, downloadMaterials: false, prepareHomework: true,
    submitHomework: false, limitations: [] }, steps: [] };
const calls: string[] = [];
Object.assign(window, { handoffFixture: { calls } });
window.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
  const url = String(input), body = JSON.parse(String(init?.body ?? '{}'));
  calls.push(body.action);
  if (url.endsWith('/agent-permissions')) return Response.json({ revision, version: null, updatedAt: null,
    permissions: { readCourseData: false, downloadMaterials: false, prepareHomework: false } });
  if (body.action === 'status') return Response.json({ schoolId: 'pu', connected: true, revision, account: 'synthetic', userName: '測試學生',
    studentKey: 'd'.repeat(64), expiresAt: '2099-12-12T02:00:00.000Z' });
  if (body.action === 'courses') return Response.json({ kind: 'course-index', revision, fetchedAt: snapshot.fetchedAt,
    courses: [course], errors: [], partial: false });
  if (body.action === 'sync') return Response.json(snapshot);
  if (body.action === 'prepare') return Response.json(url.endsWith('/agent') ? preparation : { ...preparation,
    canSubmit: true, rules: { status: 'confirmed', allowsText: true, allowsAttachments: true, maxTotalBytes: 20 * 1024 * 1024 } });
  throw new Error('Unexpected write/action: ' + body.action);
};
const agent = createTronClassAgentClient({ kind: 'platform', context });
const noAction = () => undefined;
function Source() {
  return <main id="source-editor" className="handoff-fixture-shell"><AssistantTronClassResult
    data={{ result }} question="把整理好的報告帶到這份作業。" client={agent} owner="platform:alice" context={context}
    pending={false} onAsk={noAction} onGrantRead={noAction} onAuthorityChanged={noAction} /></main>;
}
function Fixture() {
  const path = usePathname(), router = useRouter();
  const source = path === '/ai-assistant';
  // The conflict scenario models the existing persistent assistant overlay: its
  // underlying workspace keeps the original page draft, without replacing data readers.
  const overlay = fixtureOptions.get('mode') === 'conflict';
  return <>
    <style>{`.handoff-fixture-shell{max-width:1100px;margin:auto;padding:20px;min-width:0}body{margin:0}#source-editor>*{min-width:0}`}</style>
    {!source && overlay && <button className="btn" onClick={() => router.push('/ai-assistant')}>測試：開啟作業準備</button>}
    {source && <Source />}
    {(overlay || !source) && <div id="destination-workspace" hidden={source}><TronClassWorkspace /></div>}
  </>;
}
createRoot(document.getElementById('root')!).render(<Fixture />);
