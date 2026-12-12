// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createAdapter } from './adapter';
import { createTools } from './tools';
import { run, toolSummary } from './runner';
import { directReadAnswer, directReads } from './directRead';
import { fixtureAdapter, fixtureBinding, FIXTURE_NOW, FIXTURE_SECRET } from './fixtures';
import type { Model, Obj } from './contracts';

const account = 'pa_11111111-1111-4111-8111-111111111111';
const schoolId = 'pu';
const workspaceId = (index: number) => 'cw_11111111-1111-4111-8111-' + String(index).padStart(12, '0');
const binding = { ...fixtureBinding, account, schoolId };
const source = () => createAdapter({ sessionHandle: 'fixture-session', expiresAt: FIXTURE_NOW + 3600000 },
  schoolId, new AbortController().signal);
function receipt(index: number) {
  return { workspaceId: workspaceId(index), memberRole: 'student', membershipActive: true, status: 'reviewed',
    course: { workspaceId: workspaceId(index), schoolId, id: 'ccd_11111111-1111-4111-8111-' + String(index).padStart(12, '0'),
      version: 1, verification: 'administrator-reviewed', academicYear: '115', semester: '1',
      courseCode: 'CS' + index, teacher: '合成老師', className: '合成班級', title: `已核對課程 ${index}` } };
}
function transport(count = 5, change?: (path: string, input: Obj) => Response | undefined) {
  const fetcher = vi.fn(async (url: string, init: RequestInit) => {
    expect(init.headers).toMatchObject({ Authorization: 'Platform fixture-session' });
    expect(init.cache).toBe('no-store');
    expect(init.redirect).toBe('error');
    const path = new URL(url).pathname.replace('/v1/auth/platform/', '');
    const input = init.body ? JSON.parse(String(init.body)) as Obj : {};
    const changed = change?.(path, input);
    if (changed) return changed;
    if (path === 'sessions/current') return Response.json({ authenticated: true, platformAccountId: account, isPlatformOperator: false });
    if (path === 'class-workspaces') return Response.json({ workspaces: Array.from({ length: count }, (_, offset) => ({
      id: workspaceId(offset + 1), title: `待核對名稱 ${offset + 1}`, state: 'active', memberRole: 'student',
    })) });
    if (path === 'course-access/workspace-course') {
      expect(input.schoolId).toBe(schoolId);
      return Response.json(receipt(Number(String(input.workspaceId).slice(-12))));
    }
    if (/\/assignments$/.test(path)) return Response.json({ assignments: [] });
    if (/\/quizzes$/.test(path)) return Response.json({ quizzes: [] });
    if (/\/materials\/page$/.test(path)) return Response.json({ materials: [], nextCursor: null });
    throw new Error('Unexpected fixture path: ' + path);
  });
  vi.stubGlobal('fetch', fetcher);
  return fetcher;
}
beforeEach(() => { vi.stubEnv('NUNI_API_BASE_URL', 'https://synthetic.invalid'); });
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

describe('course discovery and exact selection', () => {
  it('discovers the fifth course and actually reads its materials with the real adapter', async () => {
    const fetcher = transport();
    const runtime = source();
    await runtime.principal();
    const tools = createTools(runtime.adapter, binding, FIXTURE_SECRET, FIXTURE_NOW, true);
    const found = (await tools.call('list_courses', {})).value as Obj;
    expect(found).toMatchObject({ truncated: false, courses: Array.from({ length: 5 }, (_, offset) => ({
      id: workspaceId(offset + 1), title: `已核對課程 ${offset + 1}`,
    })) });
    expect(JSON.stringify(found)).not.toContain('待核對名稱');
    const result = await tools.call('get_materials', { workspaceId: workspaceId(5) });
    expect(result.value).toMatchObject({ materials: [], truncated: false });
    expect(fetcher.mock.calls.some(([url]) => String(url).endsWith(`/${workspaceId(5)}/materials/page`))).toBe(true);
    expect(runtime.apiCalls()).toBe(8);
  });

  it('checks a specifically selected later course without first exhausting a summary of unrelated courses', async () => {
    const fetcher = transport();
    const runtime = source();
    await runtime.principal();
    const tools = createTools(runtime.adapter, binding, FIXTURE_SECRET, FIXTURE_NOW, true);
    expect((await tools.call('get_course_work', { workspaceId: workspaceId(5), kind: 'both' })).value).toEqual([]);
    const scopeRequests = fetcher.mock.calls.filter(([url]) => String(url).endsWith('/course-access/workspace-course'));
    expect(scopeRequests).toHaveLength(1);
    expect(JSON.parse(String(scopeRequests[0][1].body))).toEqual({ workspaceId: workspaceId(5), schoolId });
    expect(runtime.apiCalls()).toBe(5);
  });

  it('opens the exact later course already verified by a content read without rebuilding a shortened catalog', async () => {
    const fetcher = transport();
    const runtime = source();
    await runtime.principal();
    const tools = createTools(runtime.adapter, binding, FIXTURE_SECRET, FIXTURE_NOW, true);
    await tools.call('get_course_work', { workspaceId: workspaceId(5) });
    await tools.call('propose_open_page', { page: 'classroom', entityId: workspaceId(5) });
    expect(tools.cards).toHaveLength(1);
    expect(tools.cards[0]).toMatchObject({ tool: 'propose_open_page', args: { page: 'classroom', entityId: workspaceId(5) } });
    expect(fetcher).toHaveBeenCalledTimes(5);
  });

  it.each(['list_courses', 'get_materials'])('runs a materials request through %s discovery and the actual selected reader before unrelated preloads exhaust its budget', async discoveryTool => {
    const fetcher = transport();
    const runtime = source();
    await runtime.principal();
    let turns = 0;
    const model: Model = async input => {
      const name = turns === 0 ? discoveryTool : turns === 1 ? 'get_materials' : undefined;
      if (name) expect(input.tools?.map(tool => ((tool as Obj).function as Obj).name)).toContain(name);
      let selectedId: string | undefined;
      if (turns === 1) {
        const packed = input.messages.find(message => typeof message.content === 'string' &&
          message.content.startsWith('<results trust="untrusted">'));
        const results = JSON.parse(String(packed?.content).replace(/^<results trust="untrusted">|<\/results>$/g, ''));
        const courses = results.find((item: Obj) => item.tool === discoveryTool).result.courses;
        selectedId = courses.find((course: Obj) => course.title === '已核對課程 5')?.id;
        expect(selectedId).toBe(workspaceId(5));
      }
      turns++;
      return { message: name ? { role: 'assistant', tool_calls: [{ id: 'call-' + turns, type: 'function', function: {
        name, arguments: JSON.stringify(selectedId ? { workspaceId: selectedId } : {}),
      } }] } : { role: 'assistant', content: '這門課目前沒有教材紀錄。' },
      usage: { prompt_tokens: 100, completion_tokens: 50, total_tokens: 150 } };
    };
    const result = await run({ question: '幫我找第五門課程的教材', history: [], binding,
      adapter: runtime.adapter, model, secret: FIXTURE_SECRET, writes: false,
      now: FIXTURE_NOW, signal: new AbortController().signal, log: () => {} });
    expect(result.steps).toEqual(expect.arrayContaining([
      expect.objectContaining({ name: discoveryTool, status: 'ok' }),
      expect.objectContaining({ name: 'get_materials', status: 'ok' }),
    ]));
    expect(result.steps.some(step => step.status === 'error')).toBe(false);
    expect(fetcher.mock.calls.some(([url]) => /personal-imports|\/(assignments|quizzes)$/.test(String(url)))).toBe(false);
    expect(runtime.apiCalls()).toBe(8);
  });

  it.each(['list_courses', 'get_materials'].flatMap(tool => [
    { tool, kind: 'Chinese', suffix: '進階資訊管理與跨領域應用整合實務'.repeat(8) },
    { tool, kind: 'quotes', suffix: '"'.repeat(100) },
    { tool, kind: 'backslashes', suffix: '\\'.repeat(100) },
  ]))('preserves later authorized course IDs in the bounded $tool summary with $kind titles', ({ tool, suffix }) => {
    const courses = Array.from({ length: 8 }, (_, index) => ({ id: workspaceId(index + 1),
      title: `第${index + 1}門` + suffix }));
    const result = tool === 'list_courses' ? { courses, truncated: false }
      : { courses, partial: false, nextStep: '用上述課程 id 作 workspaceId 呼叫 get_materials' };
    const summary = toolSummary(result, 400, tool);
    const parsed = JSON.parse(summary);
    expect(parsed.courses.map((course: Obj) => course.id)).toEqual(courses.map(course => course.id));
    expect(parsed.courses[4].title).toContain('第5門');
    expect(parsed.courses.every((course: Obj) => course.titleTruncated === true)).toBe(true);
    if (tool === 'get_materials') expect(parsed.nextStep).toBe(result.nextStep);
    expect(Buffer.byteLength(summary)).toBeLessThanOrEqual(1800);
  });

  it('reserves bulk activity reads and reports source candidates excluded by the API budget', async () => {
    transport();
    const runtime = source();
    await runtime.principal();
    const tools = createTools(runtime.adapter, binding, FIXTURE_SECRET, FIXTURE_NOW, true);
    const { value } = await tools.call('get_due_work', {});
    expect(value).toMatchObject({ partial: true, pending: [], unverifiedCourseCount: 2 });
    const answer = directReadAnswer(directReads('今天有哪些未交作業', FIXTURE_NOW), [{ tool: 'get_due_work', result: value }], FIXTURE_NOW);
    expect(answer).toContain('2 個課程來源尚未完成校園與資格核對');
    expect(answer).toContain('不是完整清單');
    expect(answer).not.toContain('待核對名稱');
    expect(runtime.apiCalls()).toBe(11);
  });

  it('keeps the 12-call ceiling and two activity reads after a larger catalog', async () => {
    transport(12);
    const runtime = source();
    await runtime.principal();
    const tools = createTools(runtime.adapter, binding, FIXTURE_SECRET, FIXTURE_NOW, true);
    const found = (await tools.call('list_courses', {})).value as { courses: unknown[] };
    expect(found).toMatchObject({ truncated: true, unverifiedCourseCount: 4 });
    expect(found.courses).toHaveLength(8);
    await tools.call('get_course_work', { workspaceId: workspaceId(8) });
    expect(runtime.apiCalls()).toBe(12);
  });

  it.each(['missing', 'archived', 'teacher'])('never reads a %s selected course', async kind => {
    const fetcher = transport(5, path => path === 'class-workspaces' ? Response.json({ workspaces: kind === 'missing' ? [] : [{
      id: workspaceId(5), title: '未授權課程', state: kind === 'archived' ? 'archived' : 'active',
      memberRole: kind === 'teacher' ? 'owner-teacher' : 'student',
    }] }) : undefined);
    const runtime = source();
    await runtime.principal();
    const tools = createTools(runtime.adapter, binding, FIXTURE_SECRET, FIXTURE_NOW, true);
    await expect(tools.call('get_materials', { workspaceId: workspaceId(5) })).rejects.toMatchObject({ code: 'FORBIDDEN_SCOPE' });
    expect(fetcher.mock.calls.some(([url]) => /materials|workspace-course/.test(String(url)))).toBe(false);
  });

  it('rejects a mismatched school receipt before reading the selected course', async () => {
    const fetcher = transport(5, path => {
      if (path !== 'course-access/workspace-course') return;
      const result = receipt(5);
      result.course.schoolId = 'other-school';
      return Response.json(result);
    });
    const runtime = source();
    await runtime.principal();
    const tools = createTools(runtime.adapter, binding, FIXTURE_SECRET, FIXTURE_NOW, true);
    await expect(tools.call('get_course_work', { workspaceId: workspaceId(5) })).rejects.toThrow();
    expect(fetcher.mock.calls.some(([url]) => /\/(assignments|quizzes)$/.test(String(url)))).toBe(false);
  });

  it.each([401, 403])('propagates HTTP %i scope failures without trusting the course or reading content', async status => {
    const fetcher = transport(5, path => path === 'course-access/workspace-course'
      ? Response.json({ error: 'SCOPE_REJECTED' }, { status }) : undefined);
    const runtime = source();
    await runtime.principal();
    const tools = createTools(runtime.adapter, binding, FIXTURE_SECRET, FIXTURE_NOW, true);
    await expect(tools.call('get_materials', { workspaceId: workspaceId(5) })).rejects.toMatchObject({ status });
    expect(fetcher.mock.calls.some(([url]) => /\/materials\/page$/.test(String(url)))).toBe(false);
  });

  it('does not reuse an abbreviated work list as the full discovery list', async () => {
    const fixture = fixtureAdapter();
    fixture.adapter.courses = vi.fn(async options => ({ partial: options?.purpose !== 'catalog',
      courses: options?.purpose === 'catalog' ? [
        { id: 'course-a', title: '第一門' }, { id: 'course-e', title: '第五門' },
      ] : [{ id: 'course-a', title: '第一門' }] }));
    fixture.adapter.materials = vi.fn(async () => ({ materials: [] }));
    const tools = createTools(fixture.adapter, fixtureBinding, FIXTURE_SECRET, FIXTURE_NOW, true);
    await tools.call('get_due_work', {});
    expect((await tools.call('list_courses', {})).value).toMatchObject({ truncated: false,
      courses: expect.arrayContaining([{ id: 'course-e', title: '第五門' }]) });
    await tools.call('get_materials', { workspaceId: 'course-e' });
    expect(fixture.adapter.materials).toHaveBeenCalledWith('course-e', undefined);
    expect(fixture.adapter.courses).toHaveBeenCalledWith({ purpose: 'catalog' });
  });
});
