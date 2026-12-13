import { getDocFromServer, getDocsFromServer } from 'firebase/firestore';
import { getAuthInstance, isFirebaseMockMode } from '../../firebase';
import { loadCourseHub, courseResourceUrl, type CourseHubScope } from '../../features/courseHub';
import { canSubmitCourseWork } from '../../features/courseSubmissionState';
import { tcFetchCourseDetail } from '../../services/tronClassClient';
import { isTronClassDataFetchEnabled } from '../../services/tronClassDataEnabled';
import { resolveCourseHubTarget } from '../../utils/courseHubRoute';
import { parseTaipeiInstant } from '@campus/shared/src/taipeiTime';

jest.mock('../../firebase', () => ({
  getDb: () => 'db',
  getAuthInstance: jest.fn(),
  isFirebaseMockMode: jest.fn(() => false),
}));
jest.mock('firebase/firestore', () => ({
  doc: jest.fn((...args) => args.slice(1).join('/')),
  collection: jest.fn((...args) => args.slice(1).join('/')),
  getDocFromServer: jest.fn(),
  getDocsFromServer: jest.fn(),
}));
jest.mock('../../services/tronClassClient', () => ({ tcFetchCourseDetail: jest.fn() }));
jest.mock('../../services/tronClassDataEnabled', () => ({
  isTronClassDataFetchEnabled: jest.fn(() => true),
}));
const scope: CourseHubScope = {
  uid: 'alice',
  schoolId: 'pu',
  target: { source: 'group', groupId: 'course-a' },
};
let records: Record<string, Record<string, unknown>>;
const document = (data?: Record<string, unknown>) =>
  ({ exists: () => Boolean(data), data: () => data }) as Awaited<
    ReturnType<typeof getDocFromServer>
  >;
const collectionResult = (rows: Record<string, unknown>[]) =>
  ({ docs: rows.map((data, i) => ({ id: String(i), data: () => data })) }) as Awaited<
    ReturnType<typeof getDocsFromServer>
  >;
beforeEach(() => {
  jest.clearAllMocks();
  jest.mocked(isFirebaseMockMode).mockReturnValue(false);
  jest.mocked(isTronClassDataFetchEnabled).mockReturnValue(true);
  jest
    .mocked(getAuthInstance)
    .mockReturnValue({ currentUser: { uid: 'alice' } } as ReturnType<typeof getAuthInstance>);
  records = {
    'schools/pu/members/alice': { status: 'active' },
    'groups/course-a': {
      name: '資訊倫理',
      type: 'course',
      schoolId: 'pu',
      description: '閱讀與討論',
    },
    'groups/course-a/members/alice': { status: 'active', role: 'member' },
  };
  jest.mocked(getDocFromServer).mockImplementation(async (ref) => document(records[String(ref)]));
  jest.mocked(getDocsFromServer).mockResolvedValue(collectionResult([]));
});
test('course identifiers have explicit provenance and no default course or inferred group', () => {
  expect(resolveCourseHubTarget({ groupId: 'course-a', courseName: 'wrong label' })).toEqual(
    scope.target,
  );
  expect(resolveCourseHubTarget({ courseSpaceId: 'course-a' })).toEqual(scope.target);
  expect(resolveCourseHubTarget({ source: 'tronclass', courseId: 123 })).toEqual({
    source: 'tronclass',
    courseId: 123,
  });
  for (const params of [
    {},
    { courseId: 'CS302' },
    { groupId: '../course' },
    { source: 'tronclass', courseId: '123/4' },
    { source: 'tronclass', courseId: -1 },
  ])
    expect(resolveCourseHubTarget(params)).toBeNull();
});
test('loads authoritative same-course content, hides drafts and rejects unsafe material links', async () => {
  jest.mocked(getDocsFromServer).mockImplementation(async (ref) => {
    const path = String(ref);
    if (path.endsWith('/materials')) return collectionResult([]);
    if (path.endsWith('/modules'))
      return collectionResult([
        {
          title: '第二單元',
          published: true,
          resourceUrl: 'https://school.test/reading',
          order: 2,
        },
        { title: '第一單元', published: true, resourceUrl: 'javascript:alert(1)', order: 1 },
        { title: '草稿教材', published: false },
      ]);
    return collectionResult([
      {
        title: '閱讀心得',
        type: 'assignment',
        published: true,
        status: 'published',
        dueAt: '2026-10-10T10:00:00Z',
      },
      { title: '草稿作業', status: 'draft' },
    ]);
  });
  const result = await loadCourseHub(scope);
  expect(result.name).toBe('資訊倫理');
  expect(result.materials.items.map((item) => item.url)).toEqual([
    null,
    'https://school.test/reading',
  ]);
  expect(result.assignments.items).toHaveLength(1);
  expect(result.assignments.items[0].dueAt).toBe('2026-10-10T10:00:00.000Z');
  expect(getDocsFromServer).toHaveBeenCalledWith('groups/course-a/assignments');
  expect(getDocsFromServer).toHaveBeenCalledWith('groups/course-a/modules');
  expect(getDocsFromServer).toHaveBeenCalledWith('groups/course-a/modules/0/materials');
  expect(getDocsFromServer).toHaveBeenCalledWith('groups/course-a/modules/1/materials');
  expect(getDocsFromServer).not.toHaveBeenCalledWith('groups/course-a/modules/2/materials');
  expect(getDocFromServer).toHaveBeenCalledTimes(13);
  expect(JSON.stringify(result)).not.toMatch(/13\/15|6\/7|88|A-/);
});
test('confirmed empty and rejected sections stay distinct', async () => {
  jest.mocked(getDocsFromServer).mockRejectedValueOnce(new Error('unavailable'));
  const result = await loadCourseHub(scope);
  expect(result.assignments).toEqual({ status: 'error', items: [] });
  expect(result.materials).toEqual({ status: 'ready', items: [] });
});
test.each(['school', 'group', 'member', 'type'])(
  'rejects invalid %s boundary before reading coursework',
  async (kind) => {
    if (kind === 'school') records['schools/pu/members/alice'].status = 'suspended';
    if (kind === 'group') records['groups/course-a'].schoolId = 'other';
    if (kind === 'member') records['groups/course-a/members/alice'].status = 'left';
    if (kind === 'type') records['groups/course-a'].type = 'club';
    await expect(loadCourseHub(scope)).rejects.toThrow();
    expect(getDocsFromServer).not.toHaveBeenCalled();
  },
);
test('revocation during reads cannot expose the loaded content', async () => {
  jest.mocked(getDocsFromServer).mockImplementation(async () => {
    records['groups/course-a/members/alice'].status = 'left';
    return collectionResult([{ title: '私人教材' }]);
  });
  await expect(loadCourseHub(scope)).rejects.toThrow('無法存取');
});
test('a server permission error cannot fall back to names provided by a caller', async () => {
  jest.mocked(getDocFromServer).mockRejectedValueOnce(new Error('permission-denied'));
  await expect(loadCourseHub(scope)).rejects.toThrow('permission-denied');
});
test('account switches, obsolete requests and mock runtime do not return course data', async () => {
  await expect(loadCourseHub(scope, () => false)).rejects.toThrow();
  jest
    .mocked(getAuthInstance)
    .mockReturnValue({ currentUser: { uid: 'bob' } } as ReturnType<typeof getAuthInstance>);
  await expect(loadCourseHub(scope)).rejects.toThrow();
  jest.mocked(isFirebaseMockMode).mockReturnValue(true);
  await expect(loadCourseHub(scope)).rejects.toThrow();
  expect(getDocFromServer).not.toHaveBeenCalled();
});
test('TronClass IDs only reach the detail API and preserve source metadata', async () => {
  jest.mocked(tcFetchCourseDetail).mockResolvedValue({
    id: 321,
    name: '真實校方課程',
    course_code: 'ETH1',
    credit: null,
    instructors: [{ name: '授課教師' }],
  } as Awaited<ReturnType<typeof tcFetchCourseDetail>>);
  const result = await loadCourseHub({ ...scope, target: { source: 'tronclass', courseId: 321 } });
  expect(tcFetchCourseDetail).toHaveBeenCalledWith(321);
  expect(result.name).toBe('真實校方課程');
  expect(result.details).toEqual([
    { label: '課程代碼', value: 'ETH1' },
    { label: '授課教師', value: '授課教師' },
  ]);
  expect(getDocsFromServer).not.toHaveBeenCalled();
  expect(getDocFromServer).not.toHaveBeenCalledWith(expect.stringContaining('groups/'));
});
test.each([null, { id: 123, name: '另一門課' }])(
  'null or mismatching TronClass details fail visibly',
  async (result) => {
    jest
      .mocked(tcFetchCourseDetail)
      .mockResolvedValue(result as Awaited<ReturnType<typeof tcFetchCourseDetail>>);
    await expect(
      loadCourseHub({ ...scope, target: { source: 'tronclass', courseId: 321 } }),
    ).rejects.toThrow('無法確認');
  },
);
test('disabled TronClass never reports an empty course', async () => {
  jest.mocked(isTronClassDataFetchEnabled).mockReturnValue(false);
  await expect(
    loadCourseHub({ ...scope, target: { source: 'tronclass', courseId: 321 } }),
  ).rejects.toThrow();
  expect(tcFetchCourseDetail).not.toHaveBeenCalled();
});
test('attachment URLs exclude executable schemes and embedded credentials', () => {
  expect(courseResourceUrl('https://teacher:password@school.test/a')).toBeNull();
  expect(courseResourceUrl('file:///secret')).toBeNull();
});

test('only explicitly published text assignments appear; quizzes, withdrawn and foreign data do not', async () => {
  const assignment = {
    title: '正式作業',
    type: 'assignment',
    published: true,
    status: 'published',
  };
  const rows = [
    assignment,
    { ...assignment, title: '已關閉作業', status: 'closed' },
    { ...assignment, type: 'quiz' },
    { ...assignment, type: 'exam' },
    { ...assignment, published: undefined },
    { ...assignment, status: 'draft' },
    { ...assignment, status: 'retracted' },
    { ...assignment, source: 'demo' },
    { ...assignment, isDemo: true },
    { ...assignment, schoolId: 'other' },
    { ...assignment, groupId: 'other' },
  ];
  jest.mocked(getDocsFromServer).mockResolvedValueOnce(collectionResult(rows));
  const result = await loadCourseHub(scope);
  expect(result.assignments.items.map((item) => [item.title, item.closed])).toEqual([
    ['正式作業', false],
    ['已關閉作業', true],
  ]);
});
test('unpublished, withdrawn, sample and wrong-school modules never surface as released materials', async () => {
  const module = { title: '已發布單元', published: true, resourceUrl: 'https://school.test/read' };
  jest
    .mocked(getDocsFromServer)
    .mockResolvedValueOnce(collectionResult([]))
    .mockResolvedValueOnce(
      collectionResult([
        module,
        { ...module, published: undefined },
        { ...module, status: 'draft' },
        { ...module, status: 'retracted' },
        { ...module, source: 'demo' },
        { ...module, isDemo: true },
        { ...module, schoolId: 'other' },
        { ...module, groupId: 'other' },
      ]),
    );
  const result = await loadCourseHub(scope);
  expect(result.materials.items).toHaveLength(1);
});
test('nested module files replace the unit link and drop unsafe or unpublished files', async () => {
  jest.mocked(getDocsFromServer).mockImplementation(async (ref) => {
    const path = String(ref);
    if (path === 'groups/course-a/modules/0/materials')
      return collectionResult([
        { label: '講義 PDF', url: 'https://school.test/week1.pdf' },
        { label: '草稿檔', url: 'https://school.test/draft.pdf', published: false },
        { label: '危險連結', url: 'javascript:alert(1)' },
      ]);
    if (path.endsWith('/modules'))
      return collectionResult([
        {
          title: '第一週',
          published: true,
          resourceUrl: 'https://school.test/week1-overview',
          order: 1,
        },
      ]);
    return collectionResult([]);
  });
  const result = await loadCourseHub(scope);
  expect(result.materials.items).toEqual([
    {
      id: '0:0',
      title: '講義 PDF',
      description: '',
      url: 'https://school.test/week1.pdf',
      order: 1,
    },
  ]);
});

test('nested materials must match their school, course and parent module when those IDs are set', async () => {
  const file = { url: 'https://school.test/reading' };
  jest.mocked(getDocsFromServer).mockImplementation(async (ref) => {
    if (String(ref).endsWith('/materials'))
      return collectionResult([
        { ...file, label: '舊版教材' },
        { ...file, label: '沿用上層', schoolId: null, groupId: null, moduleId: null },
        { ...file, label: '本週教材', schoolId: 'pu', groupId: 'course-a', moduleId: '0' },
        { ...file, label: '別校教材', schoolId: 'other' },
        { ...file, label: '別課教材', groupId: 'course-b' },
        { ...file, label: '別週教材', moduleId: '1' },
        { ...file, label: '錯誤單元型別', moduleId: 0 },
        { ...file, label: '空白學校識別碼', schoolId: '' },
      ]);
    if (String(ref).endsWith('/modules'))
      return collectionResult([{ title: '第一週', published: true }]);
    return collectionResult([]);
  });

  const result = await loadCourseHub(scope);
  expect(result.materials.items.map((item) => item.title)).toEqual([
    '舊版教材', '沿用上層', '本週教材',
  ]);
});

test('student receipts reflect server-acknowledged submissions without leaking unpublished grades', async () => {
  jest.mocked(getDocsFromServer).mockImplementation(async (ref) => (
    String(ref).endsWith('/assignments')
      ? collectionResult([{
          title: '閱讀心得',
          type: 'assignment',
          published: true,
          status: 'published',
          dueAt: '2026-10-28T15:59:00Z',
        }])
      : collectionResult([])
  ));
  records['groups/course-a/assignments/0/submissions/alice'] = {
    status: 'submitted',
    submittedAt: '2026-10-26T08:10:00Z',
    gradePublished: false,
    gradeScore: 99,
    gradeFeedback: '尚未發布的教師回饋',
  };

  const result = await loadCourseHub(scope);
  expect(result.assignments.items).toMatchObject([{
    title: '閱讀心得',
    submission: { kind: 'submitted', submittedAt: '2026-10-26T08:10:00.000Z', grade: null },
  }]);
  expect(JSON.stringify(result)).not.toContain('尚未發布的教師回饋');
  expect(getDocFromServer).toHaveBeenCalledWith(
    'groups/course-a/assignments/0/submissions/alice',
  );

  records['groups/course-a/assignments/0/submissions/alice'].gradePublished = true;
  records['groups/course-a/assignments/0/submissions/alice'].gradeScore = 92;
  const published = await loadCourseHub(scope);
  expect(published.assignments.items[0].submission).toMatchObject({
    kind: 'submitted',
    grade: { score: 92, feedback: '尚未發布的教師回饋' },
  });
});

test('receipt failures remain explicit and an enrollment revocation blocks the entire response', async () => {
  jest.mocked(getDocsFromServer).mockImplementation(async (ref) => (
    String(ref).endsWith('/assignments')
      ? collectionResult([{
          title: '期末作業',
          type: 'assignment',
          published: true,
          status: 'published',
          dueAt: '2026-10-28T16:00:00Z',
        }])
      : collectionResult([])
  ));
  jest.mocked(getDocFromServer).mockImplementation(async (ref) => {
    if (String(ref).endsWith('/submissions/alice')) throw new Error('permission-denied');
    return document(records[String(ref)]);
  });
  const result = await loadCourseHub(scope);
  expect(result.assignments.items[0].submission).toEqual({ kind: 'unavailable' });

  jest.mocked(getDocFromServer).mockImplementation(async (ref) => {
    if (String(ref).endsWith('/submissions/alice')) {
      records['groups/course-a/members/alice'].status = 'left';
      return document();
    }
    return document(records[String(ref)]);
  });
  await expect(loadCourseHub(scope)).rejects.toThrow('無法存取');
});

test.each(['owner', 'admin', 'instructor', 'moderator'])('%s sees teaching actions instead of personal student receipts', async (role) => {
  records['groups/course-a/members/alice'].role = role;
  jest.mocked(getDocsFromServer)
    .mockResolvedValueOnce(collectionResult([{
      title: '進行中的作業',
      type: 'assignment',
      published: true,
      status: 'published',
    }]))
    .mockResolvedValueOnce(collectionResult([]));
  const result = await loadCourseHub(scope);
  expect(result.canTeach).toBe(true);
  expect(result.assignments.items[0].submission).toEqual({ kind: 'instructor' });
  expect(getDocFromServer).not.toHaveBeenCalledWith(expect.stringContaining('/submissions/'));
});

test('loader keeps missing deadlines open and blocks present but unreadable deadlines before policy', async () => {
  jest.mocked(getDocsFromServer).mockImplementation(async (ref) => (
    String(ref).endsWith('/assignments')
      ? collectionResult([
          {
            title: '未設截止',
            type: 'assignment',
            published: true,
            status: 'published',
            dueAt: null,
          },
          {
            title: '壞掉的截止',
            type: 'assignment',
            published: true,
            status: 'published',
            dueAt: 'not-a-real-deadline',
            allowLateSubmission: true,
          },
          {
            title: '台北牆鐘截止',
            type: 'assignment',
            published: true,
            status: 'published',
            dueAt: '2026-10-28T23:59:00',
          },
        ])
      : collectionResult([])
  ));

  const result = await loadCourseHub(scope);
  const [missing, malformed, taipeiWall] = result.assignments.items;
  const now = new Date('2026-10-26T12:00:00+08:00');

  expect(missing.dueAt).toBeNull();
  expect(canSubmitCourseWork({ ...missing, submission: { kind: 'not_submitted' } }, now)).toBe(true);

  expect(malformed.dueAt).toBeTruthy();
  expect(parseTaipeiInstant(malformed.dueAt!)).toBeNull();
  expect(
    canSubmitCourseWork(
      { ...malformed, submission: { kind: 'not_submitted' }, allowLateSubmission: true },
      now,
    ),
  ).toBe(false);

  expect(taipeiWall.dueAt).toBe('2026-10-28T15:59:00.000Z');
  expect(parseTaipeiInstant(taipeiWall.dueAt!)).toBe(parseTaipeiInstant('2026-10-28T23:59:00+08:00'));
  expect(canSubmitCourseWork({ ...taipeiWall, submission: { kind: 'not_submitted' } }, now)).toBe(true);
});


test.each(['', '   ', 1793023200000, { unexpected: true }])('malformed present deadline %j is never unrestricted', async (dueAt) => {
  jest.mocked(getDocsFromServer).mockResolvedValueOnce(collectionResult([{
    title: '截止時間待確認', type: 'assignment', published: true, status: 'published',
    dueAt, allowLateSubmission: true,
  }]));
  const result = await loadCourseHub(scope);
  expect(result.assignments.items[0].dueAt).not.toBeNull();
  expect(canSubmitCourseWork(result.assignments.items[0])).toBe(false);
});

test('a failed file list keeps the module overview and files from readable siblings', async () => {
  jest.mocked(getDocsFromServer).mockImplementation(async (ref) => {
    switch (String(ref)) {
      case 'groups/course-a/modules':
        return collectionResult([
          { title: '第一週', published: true, order: 1 },
          { title: '第二週', published: true, order: 2, resourceUrl: 'https://school.test/week2' },
        ]);
      case 'groups/course-a/modules/0/materials':
        return collectionResult([{ label: '第一週講義', url: 'https://school.test/week1.pdf' }]);
      case 'groups/course-a/modules/1/materials':
        throw new Error('unavailable');
      default:
        return collectionResult([]);
    }
  });

  const { materials } = await loadCourseHub(scope);
  expect(materials.status).toBe('partial');
  expect(materials.items).toMatchObject([
    { title: '第一週講義', url: 'https://school.test/week1.pdf' },
    { title: '第二週', url: null },
  ]);
});

test('a confirmed empty file list keeps the module overview and marks materials ready', async () => {
  jest.mocked(getDocsFromServer).mockImplementation(async (ref) =>
    collectionResult(String(ref).endsWith('/modules') ? [{ title: '課程導讀', published: true }] : []),
  );

  const { materials } = await loadCourseHub(scope);
  expect(getDocsFromServer).toHaveBeenCalledWith('groups/course-a/modules/0/materials');
  expect(materials.status).toBe('ready');
  expect(materials.items).toMatchObject([{ title: '課程導讀', url: null }]);
});

test('an unreadable module list marks materials unavailable without loading files', async () => {
  jest.mocked(getDocsFromServer).mockImplementation(async (ref) => {
    if (String(ref).endsWith('/modules')) throw new Error('unavailable');
    return collectionResult([]);
  });

  const { assignments, materials } = await loadCourseHub(scope);
  expect(materials).toEqual({ status: 'error', items: [] });
  expect(assignments).toEqual({ status: 'ready', items: [] });
  expect(getDocsFromServer).not.toHaveBeenCalledWith(expect.stringMatching(/\/materials$/));
});

test('losing course membership during a failed file read hides the module overview', async () => {
  jest.mocked(getDocsFromServer).mockImplementation(async (ref) => {
    if (String(ref).endsWith('/materials')) {
      records['groups/course-a/members/alice'].status = 'left';
      throw new Error('permission-denied');
    }
    return collectionResult(
      String(ref).endsWith('/modules') ? [{ title: '課內講義', published: true }] : [],
    );
  });

  await expect(loadCourseHub(scope)).rejects.toThrow('無法存取');
});

test.each([
  { published: false },
  { published: 'false' },
  { status: 'retracted' },
  { groupId: 'another-course' },
  { moduleId: 'another-module' },
])('the overview cannot reopen a hidden attachment with the same URL (%j)', async (hidden) => {
  const url = 'https://school.test/week1.pdf';
  jest.mocked(getDocsFromServer).mockImplementation(async (ref) => {
    if (String(ref).endsWith('/modules'))
      return collectionResult([{ title: '第一週', published: true, resourceUrl: url }]);
    if (String(ref).endsWith('/materials'))
      return collectionResult([{ label: '舊附件', url, ...hidden }]);
    return collectionResult([]);
  });

  const { materials } = await loadCourseHub(scope);
  expect(materials).toMatchObject({ status: 'ready', items: [{ title: '第一週', url: null }] });
});

test('an overview with its own URL stays available when an unrelated file is hidden', async () => {
  const overview = 'https://school.test/overview';
  jest.mocked(getDocsFromServer).mockImplementation(async (ref) => {
    if (String(ref).endsWith('/modules'))
      return collectionResult([{ title: '第一週', published: true, resourceUrl: overview }]);
    if (String(ref).endsWith('/materials'))
      return collectionResult([{ url: 'https://school.test/draft', status: 'draft' }]);
    return collectionResult([]);
  });

  expect((await loadCourseHub(scope)).materials.items[0].url).toBe(overview);
});
