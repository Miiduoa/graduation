const { EventEmitter } = require('events');

jest.mock('https', () => ({
  request: jest.fn(),
}));

const https = require('https');
const {
  tcLogin,
  tcFetchCourses,
  normalizeTcCourse,
  tcFetchProfile,
  tcFetchIdentityProfile,
  tcFetchHomeworkActivitiesPage,
  tcFetchActivitiesRaw,
  tcFetchExamsStrict,
  tcFetchExamSubmissionsStrict,
  tcFetchCourseAnnouncementsStrict,
  tcFetchAnnouncementsStrict,
  tcFetchHomeworkActivityStrict,
  tcFetchStudentHomeworkSubmissionList,
  tcFetchMyHomeworkGroup,
  tcFetchGroupHomeworkSubmissionList,
  setCampusHttpFetch,
  runWithTronClassOrigin,
} = require('./tronClassScraper');

function mockHttpsResponse({ status = 200, headers = {}, body = '{}', delayMs, afterEnd }) {
  https.request.mockImplementationOnce((options, callback) => {
    const req = new EventEmitter();
    req.write = jest.fn();
    req.destroy = jest.fn();
    req.end = jest.fn(() => {
      const res = new EventEmitter();
      res.statusCode = status;
      res.headers = headers;
      callback(res);
      const respond = () => {
        res.emit('data', Buffer.from(body));
        res.emit('end');
        afterEnd?.();
      };
      if (delayMs === undefined) process.nextTick(respond);
      else setTimeout(respond, delayMs);
    });
    return req;
  });
}

function mockUnavailableDatedTimetable() {
  for (let day = 0; day < 14; day += 1) mockHttpsResponse({ status: 503 });
}

/** Route synthetic fixtures by the observed request; never call the live school. */
function mockScheduleApi(handler) {
  https.request.mockImplementation((options, callback) => {
    const req = new EventEmitter();
    let body;
    req.write = jest.fn((value) => { body = JSON.parse(value); });
    req.destroy = jest.fn();
    req.end = jest.fn(() => {
      const response = handler({ path: options.path, method: options.method, body });
      const res = new EventEmitter();
      res.statusCode = response.status ?? 200;
      res.headers = response.headers ?? {};
      callback(res);
      if (response.hold) return;
      process.nextTick(() => {
        res.emit('data', Buffer.from(JSON.stringify(response.body ?? {})));
        res.emit('end');
      });
    });
    return req;
  });
}

function mockFailedCasLogin(errorPage, indexPage = '<html>Not signed in</html>') {
  jest.spyOn(console, 'log').mockImplementation(() => {});
  jest.spyOn(console, 'warn').mockImplementation(() => {});
  mockHttpsResponse({ status: 503 }); // Native login falls back to CAS.
  mockHttpsResponse({
    body: '<form action="https://identity.pu.edu.tw/auth/login"><input type="hidden" name="state" value="opaque"></form>',
  });
  mockHttpsResponse({ body: errorPage });
  mockHttpsResponse({ body: indexPage });
  mockHttpsResponse({ status: 401 }); // No authenticated profile exists.
}

describe('tronClassScraper', () => {
  beforeEach(() => {
    https.request.mockReset();
    setCampusHttpFetch(null);
  });

  afterEach(() => {
    jest.restoreAllMocks();
    jest.useRealTimers();
    setCampusHttpFetch(null);
  });

  test('reads another school only inside its own TronClass origin and keeps PU as the default', async () => {
    const cookies = { session: 'fixture' };
    mockHttpsResponse({ body: JSON.stringify({ exams: [{ id: 11 }], total: 1 }) });
    await expect(runWithTronClassOrigin('https://ilearn.thu.edu.tw',
      () => tcFetchExamsStrict(cookies, 101))).resolves.toEqual([{ id: 11 }]);
    expect(https.request.mock.calls[0][0].hostname).toBe('ilearn.thu.edu.tw');
    expect(https.request.mock.calls[0][0].path).toBe('/api/courses/101/exams');

    // The origin does not leak past the read that asked for it.
    mockHttpsResponse({ body: JSON.stringify({ exams: [], total: 0 }) });
    await expect(tcFetchExamsStrict(cookies, 101)).resolves.toEqual([]);
    expect(https.request.mock.calls[1][0].hostname).toBe('tronclass.pu.edu.tw');

    for (const origin of ['http://ilearn.thu.edu.tw', 'https://ilearn.thu.edu.tw/', 'https://user@ilearn.thu.edu.tw',
      'https://ilearn.thu.edu.tw:8443', 'https://ilearn.thu.edu.tw/api', 'localhost', '', null]) {
      expect(() => runWithTronClassOrigin(origin, () => tcFetchExamsStrict(cookies, 101))).toThrow('TronClass origin is invalid');
    }
    expect(https.request).toHaveBeenCalledTimes(2);
  });

  test('reads exams only for a numeric course and rejects incomplete school responses', async () => {
    const cookies = { session: 'fixture' };
    await expect(tcFetchExamsStrict(cookies, '101')).rejects.toThrow();
    expect(https.request).not.toHaveBeenCalled();
    mockHttpsResponse({ body: JSON.stringify({ exams: [{ id: 11 }], total: 1 }) });
    await expect(tcFetchExamsStrict(cookies, 101)).resolves.toEqual([{ id: 11 }]);
    expect(https.request.mock.calls[0][0].path).toBe('/api/courses/101/exams');
    for (const extra of [{ total: 2 }, { has_next: true }, { next_page: 2 }, { error: 'unavailable' }]) {
      mockHttpsResponse({ body: JSON.stringify({ exams: [], ...extra }) });
      await expect(tcFetchExamsStrict(cookies, 101)).rejects.toThrow();
    }
    mockHttpsResponse({ status: 503 });
    await expect(tcFetchExamsStrict(cookies, 101)).rejects.toThrow();
  });

  test('reads the authenticated student submissions for one numeric exam', async () => {
    await expect(tcFetchExamSubmissionsStrict({}, '../profile')).rejects.toThrow();
    expect(https.request).not.toHaveBeenCalled();
    mockHttpsResponse({ body: '{"exam_score":0,"submissions":[]}' });
    await expect(tcFetchExamSubmissionsStrict({ session: 'fixture' }, 202)).resolves.toMatchObject({ exam_score: 0 });
    expect(https.request.mock.calls[0][0]).toMatchObject({
      hostname: 'tronclass.pu.edu.tw', path: '/api/exams/202/submissions', method: 'GET', headers: { Cookie: 'session=fixture' },
    });
  });

  test.each([
    ['nested elements', '<span id="error-message">請<span>稍後</span>再試<br>聯絡管理員</span>', '請稍後再試 聯絡管理員'],
    ['HTML entities', '<span id="error-message">請稍後&nbsp;重試 &amp; 通知管理員</span>', '請稍後 重試 & 通知管理員'],
    ['non-visible content', '<span id="error-message"><script>script-private</script><style>style-private</style><template>template-private</template><noscript>noscript-private</noscript><textarea>form-private</textarea>請<span hidden>hidden-private</span><span aria-hidden="true">aria-private</span><span style="display: none">display-private</span><span style="visibility: hidden">visibility-private</span>稍後重試</span>', '請稍後重試'],
    ['hidden ancestor', '<div hidden><span id="error-message">hidden-private</span></div><span id="error-message">請稍後重試</span>', '請稍後重試'],
    ['encoded tag-like text', '<span id="error-message">&lt;script&gt;alert(1)&lt;/script&gt;</span>', 'scriptalert(1)/script'],
    ['numeric entities', '<span id="error-message">&#60;img src=x onerror=alert(1)&#62;</span>', 'img src=x onerror=alert(1)'],
    ['one-time entity decoding', '<span id="error-message">&amp;lt;script&amp;gt;</span>', '&lt;script&gt;'],
  ])('returns only CAS error text from %s', async (_label, html, expected) => {
    mockFailedCasLogin(html);
    await expect(tcLogin('student', 'test-password')).resolves.toEqual({
      success: false, cookies: {}, session: null, error: `TronClass CAS：${expected}`,
    });
    expect(https.request).toHaveBeenCalledTimes(5);
  });

  test.each([
    '<span id="error-message">請重試 <scr<script>ipt>alert(1)</scr</script>ipt></span>',
    '<span id="error-message">請重試 <</>script>alert(1)<</>/script></span>',
  ])('never reconstructs markup from malformed CAS HTML: %s', async html => {
    mockFailedCasLogin(html);
    const result = await tcLogin('student', 'test-password');
    expect(result).toMatchObject({ success: false, cookies: {}, session: null });
    expect(result.error).toContain('TronClass CAS：請重試');
    expect(result.error).not.toMatch(/[<>]/);
  });

  test.each([
    ['<span id="error-message">Invalid credentials</span>', '<html>Not signed in</html>', 'TronClass CAS 帳號或密碼錯誤'],
    ['<span id="error-message"><script>private()</script></span>', '<a href="/auth/realms/pu">Sign in</a>', 'TronClass CAS session 未建立'],
    ['<div>No error message</div>', '<html>Not signed in</html>', 'TronClass CAS 登入失敗，無法取得使用者 ID'],
  ])('preserves credential and session failure results', async (errorPage, indexPage, expected) => {
    mockFailedCasLogin(errorPage, indexPage);
    await expect(tcLogin('student', 'test-password')).resolves.toEqual({
      success: false, cookies: {}, session: null, error: expected,
    });
  });

  test('fetches courses through current my-courses endpoint first', async () => {
    mockHttpsResponse({
      body: JSON.stringify({
        courses: [
          {
            id: 123,
            name: '資料結構',
            course_code: 'CS101',
            department: { id: 7, name: '資工系' },
            instructors: [{ id: 1, name: '王老師' }],
            credit: '3',
            course_attributes: { student_count: 42 },
            role: 'student',
          },
        ],
        paging: { pages: 1 },
      }),
    });

    const courses = await tcFetchCourses({ session: 'cookie' });

    expect(https.request).toHaveBeenCalledTimes(1);
    expect(https.request.mock.calls[0][0]).toMatchObject({
      method: 'POST',
      path: '/api/my-courses',
    });
    expect(courses[0]).toMatchObject({
      id: 123,
      name: '資料結構',
      course_code: 'CS101',
      department_name: '資工系',
      credit: 3,
      student_count: 42,
      role: 'student',
    });
    expect(courses[0]).not.toHaveProperty('enroll_role');
  });

  test.each([
    [{}, {}],
    [{ enroll_role: 'teacher' }, { role: 'teacher', enroll_role: 'teacher' }],
    [{ role: 'student', enroll_role: 'teacher' }, { role: 'student', enroll_role: 'teacher' }],
    [{ role: 'student', enroll_role: null }, { role: 'student', enroll_role: null }],
    [{ role: 'assistant' }, { role: 'assistant' }],
  ])('preserves raw course role fields without inventing student: %j', async (patch, expected) => {
    mockHttpsResponse({
      body: JSON.stringify({
        courses: [{ id: 9, name: '角色核對課程', ...patch }],
        paging: { pages: 1 },
      }),
    });
    const [course] = await tcFetchCourses({ session: 'cookie' });
    expect(course).toMatchObject({ id: 9, name: '角色核對課程', ...expected });
    if (!Object.hasOwn(expected, 'role')) expect(course).not.toHaveProperty('role');
    if (!Object.hasOwn(expected, 'enroll_role')) expect(course).not.toHaveProperty('enroll_role');
    expect(normalizeTcCourse({ id: 9, name: '角色核對課程', ...patch }, 'ongoing')).toEqual(course);
  });

  test.each([
    [{ teachers: [], instructors: [{ id: 501 }] }, { teachers: [], instructors: [{ id: 501 }] }],
    [{ instructors: [{ id: 501 }], teachers: [] }, { teachers: [], instructors: [{ id: 501 }] }],
    [{ instructors: [{ id: 7 }] }, { teachers: [{ id: 7 }], instructors: [{ id: 7 }] }],
    [{ teachers: [{ id: 7 }], instructors: null }, { teachers: [{ id: 7 }], instructors: [{ id: 7 }] }],
    [{}, { teachers: [], instructors: [] }],
  ])('keeps each instructor alias as its own role evidence: %j', async (patch, expected) => {
    mockHttpsResponse({ body: JSON.stringify({ courses: [{ id: 9, name: '教師核對課程', ...patch }], paging: { pages: 1 } }) });
    const [course] = await tcFetchCourses({ session: 'cookie' });
    expect(course).toMatchObject(expected);
  });

  test.each([
    { teachers: 'unreadable' },
    { instructors: { id: 7 } },
    { teachers: [], instructors: 3 },
  ])('fails the course read closed on an instructor alias that is not a list: %j', async (patch) => {
    mockHttpsResponse({ body: JSON.stringify({ courses: [{ id: 9, name: '教師核對課程', ...patch }], paging: { pages: 1 } }) });
    await expect(tcFetchCourses({ session: 'cookie' })).rejects.toMatchObject({ code: 'TC_COURSES_INVALID' });
  });

  test('treats unauthorized profile responses as expired TronClass sessions', async () => {
    mockHttpsResponse({
      status: 401,
      body: JSON.stringify({ message: '' }),
    });

    await expect(tcFetchProfile({ session: 'expired' })).rejects.toThrow(
      'TronClass session 已失效，請重新登入',
    );
  });

  test.each(['https://tronclass.pu.edu.tw', 'https://ilearn.thu.edu.tw'])(
    'keeps school profile details and resolves its avatar against the selected origin %s', async origin => {
    mockHttpsResponse({ body: JSON.stringify({
      id: 57, user_no: '410123456', role: 'student', department: { id: 3, name: '資訊管理學系' },
      grade_name: '四年級', klass: '資管四B', program_name: '學士班',
      user: { name: '校方姓名', email: 'Student@PU.EDU.TW', avatar_url: '/uploads/avatar.png' },
    }) });
    await expect(runWithTronClassOrigin(origin, () => tcFetchProfile({ session: 'fixture' }))).resolves.toEqual({
      id: 57, name: '校方姓名', login_name: '410123456', user_no: '410123456', role: 'student',
      email: 'student@pu.edu.tw', avatar_url: `${origin}/uploads/avatar.png`,
      department: '資訊管理學系', grade: '四年級', className: '資管四B', program: '學士班',
    });
    expect(https.request).toHaveBeenCalledTimes(1);
    expect(https.request.mock.calls[0][0].hostname).toBe(new URL(origin).hostname);
  });

  test('does not fill absent profile identity fields from a login name or class label', async () => {
    mockHttpsResponse({ body: JSON.stringify({ id: 57, login_name: '410123456', klass: '資管四B' }) });
    await expect(tcFetchProfile({ session: 'fixture' })).resolves.toMatchObject({
      id: 57, user_no: null, role: 'unknown', className: '資管四B', department: null, grade: null,
    });
  });

  test.each(['https://tronclass.pu.edu.tw', 'https://ilearn.thu.edu.tw'])(
    'enriches missing course times only on the selected origin %s and retains structured schedule data', async origin => {
    const schedule = [{ day_of_week: 3, start_time: '18:00', end_time: '20:50', classroom: '任垣210' }];
    mockHttpsResponse({ body: JSON.stringify({ courses: [
      { id: 101, name: '資料庫', classroom_schedule: [] },
      { id: 102, name: '統計學', classroom_schedule: '週一 09:10-12:00' },
    ] }) });
    mockUnavailableDatedTimetable();
    mockHttpsResponse({ status: 404 });
    mockHttpsResponse({ body: JSON.stringify({ id: 101, classroom_schedule: schedule, role: 'teacher', name: '不應覆蓋課名' }) });
    const courses = await runWithTronClassOrigin(origin,
      () => tcFetchCourses({ session: 'fixture' }, { userId: 57, includeSchedule: true }));
    expect(courses[0]).toMatchObject({ id: 101, name: '資料庫', classroom_schedule: schedule });
    expect(courses[0]).not.toHaveProperty('role');
    expect(courses[0]).not.toHaveProperty('scheduleReadError');
    expect(courses[1]).toMatchObject({ classroom_schedule: '週一 09:10-12:00' });
    const paths = https.request.mock.calls.map(([options]) => options.path);
    expect(paths[0]).toBe('/api/my-courses');
    expect(new URL(paths[15], 'https://tronclass.pu.edu.tw').pathname).toBe('/api/courses/lesson-timetable');
    expect(JSON.parse(new URL(paths[15], 'https://tronclass.pu.edu.tw').searchParams.get('conditions')))
      .toEqual({ course_ids: [101] });
    expect(paths[16]).toBe('/api/courses/101?fields=id,classroom_schedule,timetables');
    expect(https.request.mock.calls.every(([options]) => options.hostname === new URL(origin).hostname)).toBe(true);
  });

  test('does not fetch optional course details for permission-scoped course reads', async () => {
    mockHttpsResponse({ body: JSON.stringify({ courses: [{ id: 101, name: '資料庫' }] }) });
    const courses = await tcFetchCourses({ session: 'fixture' }, { userId: 57 });
    expect(courses[0]).toMatchObject({ classroom_schedule: null });
    expect(https.request).toHaveBeenCalledTimes(1);
  });

  test.each([
    { id: 102, classroom_schedule: '週一 09:10-12:00' },
    { classroom_schedule: '週一 09:10-12:00' },
    { id: '101/other', classroom_schedule: '週一 09:10-12:00' },
  ])('does not assign a timetable from a different or unidentified course: %j', async detail => {
    mockHttpsResponse({ body: JSON.stringify({ courses: [{ id: 101, name: '資料庫' }] }) });
    mockUnavailableDatedTimetable();
    mockHttpsResponse({ status: 404 });
    mockHttpsResponse({ body: JSON.stringify(detail) });
    const courses = await tcFetchCourses({ session: 'fixture' }, { userId: 57, includeSchedule: true });
    expect(courses[0]).toMatchObject({ id: 101, classroom_schedule: null, scheduleReadError: 'invalid-response' });
  });

  test('keeps a course visible when its optional detail is unavailable', async () => {
    mockHttpsResponse({ body: JSON.stringify({ courses: [{ id: 101, name: '資料庫' }] }) });
    mockUnavailableDatedTimetable();
    mockHttpsResponse({ status: 503 });
    mockHttpsResponse({ status: 503 });
    await expect(tcFetchCourses({ session: 'fixture' }, { userId: 57, includeSchedule: true }))
      .resolves.toEqual([expect.objectContaining({ id: 101, name: '資料庫', classroom_schedule: null,
        scheduleReadError: 'unavailable' })]);
  });

  test('invalidates a course read when the session expires while fetching its timetable', async () => {
    mockHttpsResponse({ body: JSON.stringify({ courses: [{ id: 101, name: '資料庫' }] }) });
    mockHttpsResponse({ status: 401 });
    await expect(tcFetchCourses({ session: 'expired' }, { userId: 57, includeSchedule: true }))
      .rejects.toThrow('TronClass session 已失效，請重新登入');
  });

  test.each(['https://tronclass.pu.edu.tw', 'https://ilearn.thu.edu.tw'])(
    'reads this and next Taipei week on the selected origin %s without inventing recurrence', async origin => {
    // Sunday UTC is already Monday in Taipei. This must start on December 14.
    jest.spyOn(Date, 'now').mockReturnValue(Date.parse('2026-12-13T17:00:00Z'));
    const queriedDates = [];
    mockScheduleApi(({ path, body }) => {
      expect(path).toBe('/api/my-courses');
      const date = body.conditions.course_date;
      if (!date) return { body: { courses: [
        { id: 101, name: '資料庫', role: 'student', course_code: 'CS101' },
        { id: 102, name: '統計學', classroom_schedule: '週一 09:10-12:00' },
      ] } };
      queriedDates.push(date);
      expect(body.conditions.sort_rule).toBe('time_table_sort_rule');
      expect(body.fields).toContain('id,name,course_code,department(id,name),grade(id,name),klass(id,name)');
      expect(body.fields).toContain('course_attributes(teaching_class_name,is_during_publish_period,copy_status,tip,data,audience_type,graduate_method)');
      expect(body.fields).not.toContain('classroom_schedule');
      return { body: { courses: date === '2026-12-14' || date === '2026-12-21' ? [{
        id: 101, name: '不得覆蓋原課名', role: 'teacher', lesson_info_lst: [
          { lesson_slot_info: { name: '第一節', start_time: '09:10', end_time: '10:00:00' } },
          { lesson_slot_info: { name: '第三節', start_time: '11:10:00', end_time: '12:00' } },
        ],
      }] : [] } };
    });
    const courses = await runWithTronClassOrigin(origin,
      () => tcFetchCourses({ session: 'fixture' }, { userId: 57, includeSchedule: true }));
    expect(queriedDates.sort()).toEqual(Array.from({ length: 14 }, (_, index) => `2026-12-${14 + index}`));
    expect(courses[0]).toMatchObject({ id: 101, name: '資料庫', role: 'student', course_code: 'CS101',
      scheduleWindow: { startDate: '2026-12-14', endDate: '2026-12-27' },
      datedMeetings: [
        { date: '2026-12-14', startTime: '09:10', endTime: '10:00' },
        { date: '2026-12-14', startTime: '11:10', endTime: '12:00' },
        { date: '2026-12-21', startTime: '09:10', endTime: '10:00' },
        { date: '2026-12-21', startTime: '11:10', endTime: '12:00' },
      ],
    });
    expect(courses[0]).not.toHaveProperty('scheduleReadError');
    expect(courses[0].classroom_schedule).toBeNull();
    expect(courses[1]).toMatchObject({ classroom_schedule: '週一 09:10-12:00' });
    expect(courses[1].datedMeetings).toEqual([]);
    expect(courses[1].scheduleWindow).toEqual({ startDate: '2026-12-14', endDate: '2026-12-27' });
    expect(https.request).toHaveBeenCalledTimes(15);
    expect(https.request.mock.calls.every(([options]) => options.hostname === new URL(origin).hostname)).toBe(true);
  });

  test('accepts an explicit instant only when its Taipei date agrees with the queried school date', async () => {
    jest.spyOn(Date, 'now').mockReturnValue(Date.parse('2026-12-14T02:00:00Z'));
    mockScheduleApi(({ path, body }) => {
      if (path !== '/api/my-courses') return { status: 503 };
      if (!body.conditions.course_date) return { body: { courses: [{ id: 101, name: '資料庫' }] } };
      return { body: { courses: body.conditions.course_date === '2026-12-14' ? [{ id: 101, name: '資料庫', lesson_info_lst: [
        { lesson_slot_info: { start_time: '2026-12-14T01:10:00Z', end_time: '2026-12-14T02:00:00+00:00' } },
        { lesson_slot_info: { start_time: '2026-12-15T01:10:00Z', end_time: '2026-12-15T02:00:00Z' } },
      ] }] : [] } };
    });
    const [course] = await tcFetchCourses({ session: 'fixture' }, { userId: 57, includeSchedule: true });
    expect(course.datedMeetings).toEqual([{ date: '2026-12-14', startTime: '09:10', endTime: '10:00' }]);
    expect(course).toHaveProperty('scheduleReadError');
  });

  test.each([
    undefined, null, '第1節', [{ lesson_slot_info: { name: '第1節', start_time: '09:10' } }],
    [{ lesson_slot_info: { start_time: '0910', end_time: '1000' } }],
    [{ lesson_slot_info: { start_time: '09:10:30', end_time: '10:00:00' } }],
    [{ lesson_slot_info: { start_time: '2026-12-14T09:10:00', end_time: '2026-12-14T10:00:00' } }],
    [{ lesson_slot_info: { start_time: '10:00', end_time: '09:10' } }],
    [{ course_id: 999, lesson_slot_info: { start_time: '09:10', end_time: '10:00' } }],
  ])('keeps unknown or incomplete lesson slots partial instead of making up times: %j', async lessons => {
    mockScheduleApi(({ path, body }) => {
      if (path !== '/api/my-courses') return { status: 503 };
      return { body: { courses: [{ id: 101, name: '資料庫',
        ...(body.conditions.course_date ? { lesson_info_lst: lessons } : {}) }] } };
    });
    const [course] = await tcFetchCourses({ session: 'fixture' }, { userId: 57, includeSchedule: true });
    expect(course).toHaveProperty('scheduleReadError');
    expect(course).not.toHaveProperty('datedMeetings');
  });

  test('treats an explicitly complete empty date window as empty and never calls fallback APIs', async () => {
    mockScheduleApi(({ path, body }) => {
      expect(path).toBe('/api/my-courses');
      return { body: { courses: body.conditions.course_date ? [] : [{ id: 101, name: '資料庫' }] } };
    });
    const [course] = await tcFetchCourses({ session: 'fixture' }, { userId: 57, includeSchedule: true });
    expect(course.datedMeetings).toEqual([]);
    expect(course).not.toHaveProperty('scheduleReadError');
    expect(course.scheduleWindow).toBeDefined();
    expect(https.request).toHaveBeenCalledTimes(15);
  });

  test.each([{ error: 'unavailable' }, { success: false }, { status: 503 }])(
    'does not turn a 200 error envelope into a successful empty date window: %j', async failure => {
      mockScheduleApi(({ path, body }) => {
        if (path !== '/api/my-courses') return { status: 503 };
        return { body: body.conditions.course_date ? { courses: [], ...failure } :
          { courses: [{ id: 101, name: '資料庫' }] } };
      });
      const [course] = await tcFetchCourses({ session: 'fixture' }, { userId: 57, includeSchedule: true });
      expect(course).toHaveProperty('scheduleReadError');
      expect(course).not.toHaveProperty('datedMeetings');
    });

  test('does not import another course returned by a date lookup as a successful empty timetable', async () => {
    mockScheduleApi(({ path, body }) => {
      if (path !== '/api/my-courses') return { status: 503 };
      return { body: { courses: body.conditions.course_date ? [{ id: 999, name: '其他課程',
        lesson_info_lst: [{ lesson_slot_info: { start_time: '09:10', end_time: '10:00' } }] }] :
        [{ id: 101, name: '資料庫' }] } };
    });
    const [course] = await tcFetchCourses({ session: 'fixture' }, { userId: 57, includeSchedule: true });
    expect(course).toMatchObject({ id: 101, name: '資料庫' });
    expect(course).toHaveProperty('scheduleReadError');
    expect(course).not.toHaveProperty('datedMeetings');
  });

  test('recovers the general course timetable only for already-authorized course IDs', async () => {
    jest.spyOn(Date, 'now').mockReturnValue(Date.parse('2026-12-14T02:00:00Z'));
    mockScheduleApi(({ path, body }) => {
      if (path === '/api/my-courses') return body.conditions.course_date ? { status: 503 } :
        { body: { courses: [{ id: 101, name: '資料庫' }] } };
      const url = new URL(path, 'https://tronclass.pu.edu.tw');
      expect(url.pathname).toBe('/api/courses/lesson-timetable');
      expect(JSON.parse(url.searchParams.get('conditions'))).toEqual({ course_ids: [101] });
      return { body: { course_id_timetables: { 101: [{ course_id: 101,
        start_time: '2026-12-14T01:10:00Z', end_time: '2026-12-14T02:00:00Z', room: { room_name: '任垣210' },
      }] } } };
    });
    const [course] = await tcFetchCourses({ session: 'fixture' }, { userId: 57, includeSchedule: true });
    expect(course.datedMeetings).toEqual([{ date: '2026-12-14', startTime: '09:10', endTime: '10:00', location: '任垣210' }]);
    expect(course).not.toHaveProperty('scheduleReadError');
    expect(https.request).toHaveBeenCalledTimes(16);
  });

  test('recovers explicit dated rows from the checked course-detail timetables field', async () => {
    jest.spyOn(Date, 'now').mockReturnValue(Date.parse('2026-12-14T02:00:00Z'));
    mockScheduleApi(({ path, body }) => {
      if (path === '/api/my-courses') return body.conditions.course_date ? { status: 503 } :
        { body: { courses: [{ id: 101, name: '資料庫' }] } };
      if (path.startsWith('/api/courses/lesson-timetable')) return { status: 503 };
      expect(path).toBe('/api/courses/101?fields=id,classroom_schedule,timetables');
      return { body: { id: 101, timetables: [{ start_time: '2026-12-14T09:10:00+08:00', end_time: '2026-12-14T10:00:00+08:00' }] } };
    });
    const [course] = await tcFetchCourses({ session: 'fixture' }, { userId: 57, includeSchedule: true });
    expect(course.datedMeetings).toEqual([{ date: '2026-12-14', startTime: '09:10', endTime: '10:00' }]);
    expect(course).not.toHaveProperty('scheduleReadError');
  });

  test.each([false, true])('preserves known date occurrences and only accepts a complete superset fallback: %s', async superset => {
    jest.spyOn(Date, 'now').mockReturnValue(Date.parse('2026-12-14T02:00:00Z'));
    const monday = { start_time: '2026-12-14T09:10:00+08:00', end_time: '2026-12-14T10:00:00+08:00' };
    const wednesday = { start_time: '2026-12-16T11:10:00+08:00', end_time: '2026-12-16T12:00:00+08:00' };
    mockScheduleApi(({ path, body }) => {
      if (path.startsWith('/api/courses/lesson-timetable')) return { body: {
        course_id_timetables: { 101: superset ? [monday, wednesday] : [wednesday] },
      } };
      if (path !== '/api/my-courses') return { status: 503 };
      const date = body.conditions.course_date;
      if (!date) return { body: { courses: [{ id: 101, name: '資料庫' }] } };
      if (date === '2026-12-15') return { status: 503 };
      return { body: { courses: date === '2026-12-14' ? [{ id: 101, name: '資料庫',
        lesson_info_lst: [{ lesson_slot_info: { start_time: '09:10', end_time: '10:00' } }],
      }] : [] } };
    });
    const [course] = await tcFetchCourses({ session: 'fixture' }, { userId: 57, includeSchedule: true });
    expect(course.datedMeetings).toEqual([
      { date: '2026-12-14', startTime: '09:10', endTime: '10:00' },
      { date: '2026-12-16', startTime: '11:10', endTime: '12:00' },
    ]);
    if (superset) expect(course).not.toHaveProperty('scheduleReadError');
    else expect(course.scheduleReadError).toBe('invalid-response');
  });

  test.each([
    '週一 09:10-10:00',
    { day_of_week: 1, start_time: '09:10' },
    ['週一 09:10-10:00', '週三 09:10'],
  ])('uses actual dated lessons before old or incomplete weekly text: %j', async classroomSchedule => {
    jest.spyOn(Date, 'now').mockReturnValue(Date.parse('2026-12-14T02:00:00Z'));
    mockScheduleApi(({ path, body }) => {
      expect(path).toBe('/api/my-courses');
      const date = body.conditions.course_date;
      if (!date) return { body: { courses: [{ id: 101, name: '資料庫', classroom_schedule: classroomSchedule }] } };
      return { body: { courses: date === '2026-12-14' ? [{ id: 101, name: '資料庫',
        lesson_info_lst: [{ lesson_slot_info: { start_time: '13:10', end_time: '14:00' } }],
      }] : [] } };
    });
    const [course] = await tcFetchCourses({ session: 'fixture' }, { userId: 57, includeSchedule: true });
    expect(course.datedMeetings).toEqual([{ date: '2026-12-14', startTime: '13:10', endTime: '14:00' }]);
    expect(course).not.toHaveProperty('scheduleReadError');
    expect(https.request).toHaveBeenCalledTimes(15);
  });

  test.each([
    ['週一 09:10-10:00', '週三 09:10'],
    '週一 09:10-10:00；週三 09:10',
  ])('does not declare a partial weekly fallback complete after a date failure: %j', async classroomSchedule => {
    mockScheduleApi(({ path, body }) => {
      if (path === '/api/my-courses') return body.conditions.course_date ? { status: 503 } :
        { body: { courses: [{ id: 101, name: '資料庫', classroom_schedule: classroomSchedule }] } };
      if (path.startsWith('/api/courses/lesson-timetable')) return { status: 503 };
      return { body: { id: 101, classroom_schedule: classroomSchedule } };
    });
    const [course] = await tcFetchCourses({ session: 'fixture' }, { userId: 57, includeSchedule: true });
    expect(course).toHaveProperty('scheduleReadError');
    expect(course).not.toHaveProperty('datedMeetings');
  });

  test('does not request a present date window for ended courses', async () => {
    mockHttpsResponse({ body: JSON.stringify({ courses: [{ id: 101, name: '舊課程' }] }) });
    const [course] = await tcFetchCourses({ session: 'fixture' }, { userId: 57, status: 'ended', includeSchedule: true });
    expect(https.request).toHaveBeenCalledTimes(1);
    expect(course).not.toHaveProperty('datedMeetings');
    expect(course).not.toHaveProperty('scheduleWindow');
  });

  test('returns already-read courses as partial within the schedule-only twelve-second budget', async () => {
    jest.useFakeTimers({ doNotFake: ['nextTick'] });
    mockScheduleApi(({ path, body }) => {
      expect(path).toBe('/api/my-courses');
      return body.conditions.course_date ? { hold: true } : { body: { courses: [{ id: 101, name: '資料庫' }] } };
    });
    const pending = tcFetchCourses({ session: 'fixture' }, { userId: 57, includeSchedule: true });
    await jest.advanceTimersByTimeAsync(12_000);
    const [course] = await pending;
    expect(course).toMatchObject({ id: 101, name: '資料庫', scheduleReadError: 'timeout' });
    expect(course).not.toHaveProperty('datedMeetings');
    // Four in-flight dates, one bounded retry round. No optional detail starts after the deadline.
    expect(https.request).toHaveBeenCalledTimes(9);
    const calls = https.request.mock.calls.length;
    await jest.advanceTimersByTimeAsync(20_000);
    expect(https.request).toHaveBeenCalledTimes(calls);
  });

  test('still rejects caller cancellation during the optional date read', async () => {
    jest.useFakeTimers({ doNotFake: ['nextTick'] });
    const controller = new AbortController();
    mockScheduleApi(({ body }) => body.conditions.course_date ? { hold: true } :
      { body: { courses: [{ id: 101, name: '資料庫' }] } });
    const pending = expect(tcFetchCourses({ session: 'fixture' }, { userId: 57, includeSchedule: true },
      { signal: controller.signal })).rejects.toMatchObject({ name: 'AbortError', code: 'ABORT_ERR' });
    await jest.advanceTimersByTimeAsync(1);
    controller.abort();
    await pending;
    expect(https.request).toHaveBeenCalledTimes(5);
  });

  test('marks courses beyond the detail fallback limit instead of silently dropping their coverage', async () => {
    const listed = Array.from({ length: 41 }, (_, index) => ({ id: index + 1, name: `課程${index + 1}` }));
    mockScheduleApi(({ path, body }) => {
      if (path === '/api/my-courses') return body.conditions.course_date ? { status: 503 } : { body: { courses: listed } };
      if (path.startsWith('/api/courses/lesson-timetable')) {
        const { course_ids } = JSON.parse(new URL(path, 'https://tronclass.pu.edu.tw').searchParams.get('conditions'));
        expect(course_ids).toEqual(listed.slice(0, 40).map(course => course.id));
        return { body: { course_id_timetables: Object.fromEntries(course_ids.map(id => [id, []])) } };
      }
      const id = Number(/^\/api\/courses\/(\d+)\?/.exec(path)?.[1]);
      expect(id).toBeLessThan(41);
      return { body: { id, timetables: [] } };
    });
    const courses = await tcFetchCourses({ session: 'fixture' }, { userId: 57, includeSchedule: true });
    expect(courses).toHaveLength(41);
    expect(courses[40]).toMatchObject({ id: 41, name: '課程41', scheduleReadError: 'course-limit' });
    expect(courses.slice(0, 40).every(course => !course.scheduleReadError)).toBe(true);
  });

  test.each([['2.5', 2.5], ['0', 0]])('requests semester, timetable and credit on the bound user course fallback: %s', async (credit, expectedCredit) => {
    jest.spyOn(console, 'warn').mockImplementation(() => {});
    mockScheduleApi(({ path }) => {
      if (path === '/api/my-courses') return { status: 404 };
      const url = new URL(path, 'https://tronclass.pu.edu.tw/');
      expect(url.pathname).toBe('/api/users/12/courses');
      expect(JSON.parse(url.searchParams.get('conditions'))).toEqual({ status: ['ended'] });
      const fields = url.searchParams.get('fields');
      expect(fields).toContain('semester(id,name,code)');
      expect(fields).toContain('classroom_schedule');
      // A selected-field endpoint only returns a course weight when requested.
      return { body: { courses: [{ id: 101, name: '資料庫', classroom_schedule: ['週三 11:00'],
        semester: { id: 19, name: '113-1' }, ...(fields.split(',').includes('credit') ? { credit } : {}) }] } };
    });
    const rows = await tcFetchCourses({ session: 'fixture' }, { userId: 12, status: 'ended' });
    expect(rows[0]).toMatchObject({ id: 101, semester: { name: '113-1' }, classroom_schedule: ['週三 11:00'], credit: expectedCredit });
    expect(https.request).toHaveBeenCalledTimes(2);
  });

  test.each([
    [{}, {}],
    [{ role: 'student' }, { role: 'student' }],
    [{ enroll_role: 'teacher' }, { role: 'teacher', enroll_role: 'teacher' }],
    [{ role: 'teacher', enroll_role: 'student' }, { role: 'teacher', enroll_role: 'student' }],
    [{ role: null, enroll_role: 'teacher' }, { role: null, enroll_role: 'teacher' }],
    [{ role: 'ta' }, { role: 'ta' }],
  ])('preserves role evidence for the course-context parser: %j', async (fields, expected) => {
    mockHttpsResponse({ body: JSON.stringify({ courses: [{ id: 123, name: '資料結構', ...fields }] }) });
    const [course] = await tcFetchCourses({ session: 'cookie' });
    expect(course).toMatchObject(expected);
    if (!Object.hasOwn(fields, 'role') && !Object.hasOwn(fields, 'enroll_role')) expect(course).not.toHaveProperty('role');
    if (!Object.hasOwn(fields, 'enroll_role')) expect(course).not.toHaveProperty('enroll_role');
  });

  test('reads fresh identity proof and preserves profile cookie rotation for linking', async () => {
    const profile = { id: 57, login_name: 's411234567' };
    mockHttpsResponse({
      body: JSON.stringify(profile),
      headers: { 'set-cookie': ['session=rotated; Secure; HttpOnly'] },
    });
    await expect(tcFetchIdentityProfile({ session: 'old', other: 'retained' })).resolves.toEqual({
      profile, cookies: { session: 'rotated', other: 'retained' },
    });
    expect(https.request.mock.calls[0][0]).toMatchObject({
      hostname: 'tronclass.pu.edu.tw', path: '/api/profile', method: 'GET',
    });
  });

  test.each([302, 401, 403, 404, 503])('never fabricates identity proof after profile HTTP %s', async (status) => {
    mockHttpsResponse({ status });
    await expect(tcFetchIdentityProfile({ session: 'cookie' })).rejects.toThrow();
    expect(https.request).toHaveBeenCalledTimes(1);
  });

  test('bounds a nonresponding identity check without attempting an HTML fallback', async () => {
    jest.useFakeTimers();
    https.request.mockImplementation(() => {
      const req = new EventEmitter();
      req.end = jest.fn();
      req.destroy = jest.fn();
      return req;
    });
    const pending = expect(tcFetchIdentityProfile({ session: 'cookie' })).rejects.toThrow('timed out');
    await jest.advanceTimersByTimeAsync(8000);
    await pending;
    expect(https.request).toHaveBeenCalledTimes(1);
    expect(https.request.mock.results[0].value.destroy).toHaveBeenCalledTimes(1);
  });

  test('accepts a verified empty course list without making a second account lookup', async () => {
    mockHttpsResponse({ body: JSON.stringify({ courses: [], paging: { pages: 0 } }) });
    await expect(tcFetchCourses({ session: 'cookie' })).resolves.toEqual([]);
    expect(https.request).toHaveBeenCalledTimes(1);
  });

  test.each([
    {}, { courses: null }, { courses: {} },
    { courses: [null] }, { courses: [{ id: 1 }] },
    { courses: [{ id: '../other', name: '課程' }] },
    { courses: [{ id: 1, name: '課程' }], pages: 1_000_000 },
    { courses: [{ id: 1, name: '課程' }], pages: -1 },
    { courses: [{ id: 1, name: '課程' }], pages: 1.5 },
    { courses: [], pages: 2 },
  ])('rejects malformed or incomplete course responses instead of displaying no courses: %j', async (response) => {
    mockHttpsResponse({ body: JSON.stringify(response) });
    await expect(tcFetchCourses({ session: 'cookie' }, { userId: 1 })).rejects.toMatchObject({ code: 'TC_COURSES_INVALID' });
    expect(https.request).toHaveBeenCalledTimes(1);
  });

  test('loads all explicitly declared pages, including a numeric string page count', async () => {
    mockHttpsResponse({ body: JSON.stringify({ courses: [{ id: 1, name: '課程一' }], paging: { pages: '2' } }) });
    mockHttpsResponse({ body: JSON.stringify({ courses: [{ id: 2, name: '課程二' }], paging: { pages: '2' } }) });
    const courses = await tcFetchCourses({ session: 'cookie' });
    expect(courses.map(course => course.id)).toEqual([1, 2]);
    const secondBody = https.request.mock.results[1].value.write.mock.calls[0][0].toString();
    expect(JSON.parse(secondBody)).toMatchObject({ page: 2, page_size: 50 });
  });

  test('does not truncate at the first full page when pagination metadata is absent', async () => {
    mockHttpsResponse({ body: JSON.stringify({ courses: Array.from({ length: 50 }, (_, i) => ({ id: i + 1, name: `課程${i + 1}` })) }) });
    mockHttpsResponse({ body: JSON.stringify({ courses: [{ id: 51, name: '課程51' }] }) });
    const courses = await tcFetchCourses({ session: 'cookie' });
    expect(courses).toHaveLength(51);
    expect(https.request).toHaveBeenCalledTimes(2);
  });

  test('rejects a server repeating a page instead of accumulating duplicate courses', async () => {
    const page = JSON.stringify({ courses: [{ id: 1, name: '課程' }], pages: 2 });
    mockHttpsResponse({ body: page });
    mockHttpsResponse({ body: page });
    await expect(tcFetchCourses({ session: 'cookie' })).rejects.toThrow('repeated course page');
    expect(https.request).toHaveBeenCalledTimes(2);
  });

  test('uses the same validation on the legacy course endpoint', async () => {
    jest.spyOn(console, 'warn').mockImplementation(() => {});
    mockHttpsResponse({ status: 404 });
    mockHttpsResponse({ body: JSON.stringify({ courses: [{ id: 3, name: '舊版課程', credit: '0' }], pages: 1 }) });
    const courses = await tcFetchCourses({ session: 'cookie' }, { userId: 9, status: 'upcoming' });
    expect(courses[0]).toMatchObject({ id: 3, credit: 0 });
    const requested = new URL(https.request.mock.calls[1][0].path, 'https://tronclass.pu.edu.tw');
    expect(requested.pathname).toBe('/api/users/9/courses');
    expect(JSON.parse(requested.searchParams.get('conditions'))).toEqual({ status: ['notStarted'] });
  });

  test('rejects malformed legacy data instead of falling back to an empty course list', async () => {
    jest.spyOn(console, 'warn').mockImplementation(() => {});
    mockHttpsResponse({ status: 404 });
    mockHttpsResponse({ body: JSON.stringify({ message: 'temporarily unavailable' }) });
    await expect(tcFetchCourses({ session: 'cookie' }, { userId: 9 })).rejects.toMatchObject({ code: 'TC_COURSES_INVALID' });
  });

  test('preserves zero and fractional credits without coercing invalid values', async () => {
    const credits = ['0', 0, '0.5', '', '3units', -1, null];
    mockHttpsResponse({ body: JSON.stringify({ courses: credits.map((credit, i) => ({ id: i + 1, name: '課程', credit })), pages: 1 }) });
    const courses = await tcFetchCourses({ session: 'cookie' });
    expect(courses.map(course => course.credit)).toEqual([0, 0, 0.5, null, null, null, null]);
  });

  test('bounds a nonresponding course read and its legacy fallback', async () => {
    jest.useFakeTimers();
    jest.spyOn(console, 'warn').mockImplementation(() => {});
    https.request.mockImplementation(() => {
      const req = new EventEmitter();
      req.write = jest.fn();
      req.end = jest.fn();
      req.destroy = jest.fn();
      return req;
    });
    const pending = expect(tcFetchCourses({ session: 'cookie' }, { userId: 9 })).rejects.toThrow('timed out');
    await jest.advanceTimersByTimeAsync(16_000);
    await pending;
    expect(https.request).toHaveBeenCalledTimes(2);
  });

  test('legacy homework page keeps HTTP 200 when the activities array is missing', async () => {
    mockHttpsResponse({ status: 200, body: JSON.stringify({ total: 1 }) });
    await expect(tcFetchHomeworkActivitiesPage({ session: 'cookie' }, 10001, 1)).rejects.toMatchObject({
      status: 200,
    });
  });

  test('integration homework page rejects a 200 body without an activities array', async () => {
    mockHttpsResponse({ status: 200, body: JSON.stringify({ total: 1 }) });
    await expect(tcFetchHomeworkActivitiesPage({ session: 'cookie' }, 10001, 1, 50, {})).rejects.toMatchObject({
      code: 'TC_HOMEWORK_RESPONSE_INVALID', status: 502,
    });
  });

  test('reads a homework page without inventing rows', async () => {
    mockHttpsResponse({
      body: JSON.stringify({
        homework_activities: [{ id: 20001, title: '期末專題提案', submitted: false }],
        total: 1,
        page: 1,
        page_size: 50,
      }),
    });
    await expect(tcFetchHomeworkActivitiesPage({ session: 'cookie' }, 10001, 1)).resolves.toMatchObject({
      total: 1,
      homework_activities: [{ id: 20001, title: '期末專題提案', submitted: false }],
    });
    expect(https.request.mock.calls[0][0].path).toBe('/api/courses/10001/homework-activities?page=1&page_size=50');
  });

  test.each([false, true, [], [1], {}, '', ' ', '1e2', '0x10', '-1', '1.5', 'invalid', -1, 1.5, Number.MAX_SAFE_INTEGER + 1])(
    'rejects malformed homework totals instead of converting a short page into a complete list: %p', async total => {
      mockHttpsResponse({ body: JSON.stringify({ homework_activities: [], total }) });
      await expect(tcFetchHomeworkActivitiesPage({}, 10001, 1, 50, {})).rejects.toMatchObject({
        code: 'TC_HOMEWORK_RESPONSE_INVALID', status: 502,
      });
      expect(https.request).toHaveBeenCalledTimes(1);
    },
  );

  test.each([
    { page: 2 }, { page: '2' }, { page: 0 }, { page: [1] }, { page: true },
  ])('rejects mismatched homework page numbers before returning its rows: %p', async metadata => {
    mockHttpsResponse({ body: JSON.stringify({ homework_activities: [{ id: 20001 }], total: 1, ...metadata }) });
    await expect(tcFetchHomeworkActivitiesPage({}, 10001, 1, 50, {})).rejects.toMatchObject({
      code: 'TC_HOMEWORK_RESPONSE_INVALID', status: 502,
    });
    expect(https.request).toHaveBeenCalledTimes(1);
  });

  test.each([
    { page_size: 20 }, { page_size: '20' }, { page_size: false }, { page_size: [50] },
  ])('keeps homework rows when echoed page_size does not match the request: %p', async metadata => {
    mockHttpsResponse({ body: JSON.stringify({ homework_activities: [{ id: 20001 }], total: 1, page: 1, ...metadata }) });
    await expect(tcFetchHomeworkActivitiesPage({}, 10001, 1, 50, {})).resolves.toMatchObject({
      homework_activities: [{ id: 20001 }],
      total: 1,
    });
    expect(https.request).toHaveBeenCalledTimes(1);
  });

  test('treats an empty homework list with page 0 as no homework', async () => {
    mockHttpsResponse({
      body: JSON.stringify({ total: 0, page: 0, page_size: 50, homework_activities: [] }),
    });
    await expect(tcFetchHomeworkActivitiesPage({}, 10001, 1, 50, {})).resolves.toMatchObject({
      homework_activities: [],
      total: 0,
    });
  });

  test('integration rejects a homework page longer than the requested page size', async () => {
    const homework = Array.from({ length: 51 }, (_, index) => ({ id: 20001 + index }));
    mockHttpsResponse({ body: JSON.stringify({ homework_activities: homework, total: 51 }) });
    await expect(tcFetchHomeworkActivitiesPage({}, 10001, 1, 50, {})).rejects.toMatchObject({
      code: 'TC_HOMEWORK_RESPONSE_INVALID', status: 502,
    });
  });

  test('integration homework page rejects an array longer than the reported total', async () => {
    mockHttpsResponse({
      body: JSON.stringify({ homework_activities: [{ id: 20001 }], total: 0, page: 1, page_size: 50 }),
    });
    await expect(tcFetchHomeworkActivitiesPage({ session: 'cookie' }, 10001, 1, 50, {})).rejects.toMatchObject({
      code: 'TC_HOMEWORK_RESPONSE_INVALID', status: 502,
    });
  });

  test('integration accepts an empty homework list when the school reports page 0', async () => {
    mockHttpsResponse({
      body: JSON.stringify({ total: 0, page: 0, page_size: 50, homework_activities: [] }),
    });
    await expect(tcFetchHomeworkActivitiesPage({}, 10001, 1, 50, {})).resolves.toEqual({
      homework_activities: [], total: 0, page: 0, page_size: 50,
    });
  });

  test('integration homework page rejects a school page number that differs from the request', async () => {
    mockHttpsResponse({
      body: JSON.stringify({ homework_activities: [{ id: 20001 }], total: 1, page: 1, page_size: 50 }),
    });
    await expect(tcFetchHomeworkActivitiesPage({ session: 'cookie' }, 10001, 2, 50, {})).rejects.toMatchObject({
      code: 'TC_HOMEWORK_RESPONSE_INVALID', status: 502,
    });
  });

  test.each([
    [{ total: '1', page: '1', page_size: '50' }, 1, '1', '50'],
    [{ total: '002', page: '1', page_size: '50' }, 2, '1', '50'],
    [{ total: '', page: '1', page_size: '50' }, 0, '1', '50'],
    [{ total: '  ', page: '1', page_size: '50' }, 0, '1', '50'],
    [{ total: false, page: '1', page_size: '50' }, 0, '1', '50'],
    [{ total: [], page: '1', page_size: '50' }, 0, '1', '50'],
    [{ total: [50], page: '1', page_size: '50' }, 50, '1', '50'],
    [{ total: [[50]], page: '1', page_size: '50' }, 50, '1', '50'],
    [{ total: 1, page: 1, page_size: 50 }, 1, 1, 50],
    [{}, null, 1, 50],
    [{ total: null, page: null, page_size: null }, null, 1, 50],
  ])('preserves supported numeric and absent homework pagination metadata: %p', async (metadata, total, page, pageSize) => {
    const homework = [{ id: 20001, title: '期末專題提案', submitted: false }];
    mockHttpsResponse({ body: JSON.stringify({ homework_activities: homework, ...metadata }) });
    await expect(tcFetchHomeworkActivitiesPage({}, 10001, 1)).resolves.toEqual({
      homework_activities: homework, total, page, page_size: pageSize,
    });
  });

  test('integration homework page still rejects a padded numeric string total', async () => {
    mockHttpsResponse({
      body: JSON.stringify({ homework_activities: [{ id: 20001 }], total: '002', page: 1, page_size: 50 }),
    });
    await expect(tcFetchHomeworkActivitiesPage({}, 10001, 1, 50, {})).rejects.toMatchObject({
      code: 'TC_HOMEWORK_RESPONSE_INVALID', status: 502,
    });
  });

  test.each([0, '0'])('preserves an explicit empty homework list with total %p', async total => {
    mockHttpsResponse({ body: JSON.stringify({ homework_activities: [], total }) });
    await expect(tcFetchHomeworkActivitiesPage({}, 10001, 1)).resolves.toMatchObject({
      homework_activities: [], total: 0,
    });
  });

  test('keeps school 500 on homework instead of returning an empty list', async () => {
    mockHttpsResponse({ status: 500, body: '{}' });
    await expect(tcFetchHomeworkActivitiesPage({ session: 'cookie' }, 10001, 1)).rejects.toMatchObject({
      status: 500,
    });
  });

  describe('caller cancellation and read budgets', () => {
    const reads = [
      ['courses', options => tcFetchCourses({}, { userId: 9 }, options)],
      ['homework page', options => tcFetchHomeworkActivitiesPage({}, 10001, 1, 50, options)],
      ['activity', options => tcFetchHomeworkActivityStrict({}, 20001, options)],
      ['student history', options => tcFetchStudentHomeworkSubmissionList({}, 20001, 123, options)],
      ['course activities', options => tcFetchActivitiesRaw({}, 10001, '', options)],
      ['course announcements', options => tcFetchCourseAnnouncementsStrict({}, 10001, options)],
      ['site announcements', options => tcFetchAnnouncementsStrict({}, options)],
      ['course exams', options => tcFetchExamsStrict({}, 10001, options)],
      ['own exam submissions', options => tcFetchExamSubmissionsStrict({}, 40001, options)],
    ];

    test.each(reads)('does not start an already cancelled %s read', async (_name, read) => {
      const controller = new AbortController();
      controller.abort(new Error('private-reason'));
      await expect(read({ signal: controller.signal })).rejects.toMatchObject({ name: 'AbortError', code: 'ABORT_ERR' });
      expect(https.request).not.toHaveBeenCalled();
    });

    test.each(reads)('destroys an active direct %s request when its caller aborts', async (_name, read) => {
      const controller = new AbortController();
      https.request.mockImplementation(() => {
        const request = new EventEmitter();
        request.write = jest.fn(); request.end = jest.fn(); request.destroy = jest.fn();
        return request;
      });
      const pending = expect(read({ signal: controller.signal })).rejects.toMatchObject({ name: 'AbortError', code: 'ABORT_ERR' });
      await Promise.resolve(); await Promise.resolve();
      expect(https.request).toHaveBeenCalledTimes(1);
      controller.abort(new Error('private-reason'));
      await pending;
      expect(https.request.mock.results[0].value.destroy).toHaveBeenCalledTimes(1);
      expect(https.request).toHaveBeenCalledTimes(1); // no course fallback
    });

    test.each(reads)('shortens the actual %s transport deadline from caller options', async (_name, read) => {
      jest.useFakeTimers();
      https.request.mockImplementation(() => {
        const request = new EventEmitter();
        request.write = jest.fn(); request.end = jest.fn(); request.destroy = jest.fn();
        return request;
      });
      const pending = expect(read({ timeoutMs: 100 })).rejects.toThrow('timed out');
      await jest.advanceTimersByTimeAsync(100);
      await pending;
      expect(https.request).toHaveBeenCalledTimes(1);
      expect(https.request.mock.results[0].value.destroy).toHaveBeenCalledTimes(1);
    });

    test.each([0, -1, 1.5, NaN, Infinity])('rejects an invalid timeout before transport: %p', async timeoutMs => {
      await expect(tcFetchCourses({}, {}, { timeoutMs })).rejects.toMatchObject({ code: 'TC_READ_INVALID_OPTIONS' });
      await expect(tcFetchHomeworkActivitiesPage({}, 10001, 1, 50, { timeoutMs })).rejects.toMatchObject({ code: 'TC_READ_INVALID_OPTIONS' });
      expect(https.request).not.toHaveBeenCalled();
    });

    test('bounds a homework page by default and does not allow options to remove its eight-second limit', async () => {
      jest.useFakeTimers();
      https.request.mockImplementation(() => {
        const request = new EventEmitter();
        request.end = jest.fn(); request.destroy = jest.fn();
        return request;
      });
      const pending = expect(tcFetchHomeworkActivitiesPage({}, 10001, 1, 50, { timeoutMs: 60_000 })).rejects.toThrow('timed out');
      await jest.advanceTimersByTimeAsync(8_000);
      await pending;
      expect(https.request.mock.results[0].value.destroy).toHaveBeenCalledTimes(1);
    });

    test('bounds a homework page response before JSON parsing', async () => {
      mockHttpsResponse({ body: 'x'.repeat(2 * 1024 * 1024 + 1) });
      await expect(tcFetchHomeworkActivitiesPage({}, 10001, 1, 50, {})).rejects.toThrow('response is too large');
      expect(https.request.mock.results[0].value.destroy).toHaveBeenCalledTimes(1);
    });

    test('does not start another course page or fallback after cancellation at the first response', async () => {
      const controller = new AbortController();
      mockHttpsResponse({ body: JSON.stringify({ courses: [{ id: 1, name: '課程' }], pages: 2 }),
        afterEnd: () => controller.abort() });
      await expect(tcFetchCourses({}, { userId: 9 }, { signal: controller.signal })).rejects.toMatchObject({ code: 'ABORT_ERR' });
      expect(https.request).toHaveBeenCalledTimes(1);
    });

    test('destroys a direct request whose headers arrived but body never finished, ignoring late body events', async () => {
      const controller = new AbortController();
      let response;
      https.request.mockImplementation((_options, callback) => {
        const request = new EventEmitter();
        request.destroy = jest.fn();
        request.end = jest.fn(() => {
          response = new EventEmitter();
          response.statusCode = 200; response.headers = {};
          callback(response);
          response.emit('data', Buffer.from('{"list":'));
        });
        return request;
      });
      const pending = expect(tcFetchStudentHomeworkSubmissionList({}, 20001, 123, { signal: controller.signal }))
        .rejects.toMatchObject({ code: 'ABORT_ERR' });
      await Promise.resolve(); await Promise.resolve();
      expect(response).toBeDefined();
      controller.abort();
      await pending;
      expect(https.request.mock.results[0].value.destroy).toHaveBeenCalledTimes(1);
      response.emit('data', Buffer.from('[]}'));
      response.emit('end');
      expect(https.request).toHaveBeenCalledTimes(1);
    });

    test('uses one total budget across internal course pages and discards a late second page', async () => {
      jest.useFakeTimers();
      mockHttpsResponse({ delayMs: 600, body: JSON.stringify({ courses: [{ id: 1, name: '第一頁' }], pages: 2 }) });
      mockHttpsResponse({ delayMs: 600, body: JSON.stringify({ courses: [{ id: 2, name: '第二頁' }], pages: 2 }) });
      const pending = expect(tcFetchCourses({}, { userId: 9 }, { timeoutMs: 1_000 })).rejects.toThrow('timed out');
      await jest.advanceTimersByTimeAsync(1_000);
      await pending;
      expect(https.request).toHaveBeenCalledTimes(2);
      expect(https.request.mock.results[1].value.destroy).toHaveBeenCalledTimes(1);
      await jest.advanceTimersByTimeAsync(1_000);
      expect(https.request).toHaveBeenCalledTimes(2);
    });

    test('shares the remaining course budget across profile and HTML fallback instead of renewing it', async () => {
      jest.useFakeTimers();
      jest.spyOn(console, 'warn').mockImplementation(() => {});
      mockHttpsResponse({ delayMs: 300, status: 404 });
      mockHttpsResponse({ delayMs: 300, body: '{}' });
      mockHttpsResponse({ delayMs: 600, body: '<html>late profile</html>' });
      const pending = expect(tcFetchCourses({}, {}, { timeoutMs: 1_000 })).rejects.toThrow('timed out');
      await jest.advanceTimersByTimeAsync(1_000);
      await pending;
      expect(https.request.mock.calls.map(([options]) => options.path)).toEqual(['/api/my-courses', '/api/profile', '/user/index']);
      expect(https.request.mock.results[2].value.destroy).toHaveBeenCalledTimes(1);
      await jest.advanceTimersByTimeAsync(1_000);
      expect(https.request).toHaveBeenCalledTimes(3);
    });

    test('passes caller cancellation through injected relay fetch without falling back to HTTPS', async () => {
      const controller = new AbortController();
      let upstream;
      setCampusHttpFetch(jest.fn((_url, init) => new Promise((_resolve, reject) => {
        upstream = init.signal;
        init.signal.addEventListener('abort', () => reject(Object.assign(new Error('private-reason'), { name: 'AbortError' })), { once: true });
      })));
      const pending = expect(tcFetchCourses({}, { userId: 9 }, { signal: controller.signal })).rejects.toMatchObject({ code: 'ABORT_ERR' });
      controller.abort();
      await pending;
      expect(upstream.aborted).toBe(true);
      expect(https.request).not.toHaveBeenCalled();
    });

    test('removes its caller listener when direct request construction throws', async () => {
      const controller = new AbortController();
      const remove = jest.spyOn(controller.signal, 'removeEventListener');
      https.request.mockImplementation(() => { throw new Error('synthetic socket creation failure'); });
      await expect(tcFetchHomeworkActivitiesPage({}, 10001, 1, 50, { signal: controller.signal })).rejects.toThrow('synthetic socket creation failure');
      expect(remove).toHaveBeenCalledWith('abort', expect.any(Function));
    });
  });

  test('reads the course exam list from the fixed read-only endpoint', async () => {
    mockHttpsResponse({ body: JSON.stringify({ exams: [{ id: 40001, title: '期中考', exam_submissions: [] }] }) });
    await expect(tcFetchExamsStrict({ session: 'cookie' }, 10001)).resolves.toEqual([
      { id: 40001, title: '期中考', exam_submissions: [] },
    ]);
    expect(https.request.mock.calls[0][0].path).toBe('/api/courses/10001/exams');
    expect(https.request.mock.calls[0][0].method).toBe('GET');
  });

  test('rejects an exam list without the exams array instead of reporting no exams', async () => {
    mockHttpsResponse({ body: JSON.stringify({ message: 'ok' }) });
    await expect(tcFetchExamsStrict({ session: 'cookie' }, 10001)).rejects.toMatchObject({ code: 'TC_HTTP' });
  });

  test('reads only the signed-in student\'s own exam submissions', async () => {
    mockHttpsResponse({ body: JSON.stringify({ exam_score: 80, exam_final_score: null, submissions: [] }) });
    await expect(tcFetchExamSubmissionsStrict({ session: 'cookie' }, 40001)).resolves.toEqual(
      { exam_score: 80, exam_final_score: null, submissions: [] });
    expect(https.request.mock.calls[0][0].path).toBe('/api/exams/40001/submissions');
    expect(https.request.mock.calls[0][0].method).toBe('GET');
  });

  test('reads activities without a courseware_activity-only filter', async () => {
    mockHttpsResponse({
      body: JSON.stringify({ activities: [{ id: 30001, title: '講義', type: 'material' }] }),
    });
    await expect(tcFetchActivitiesRaw({ session: 'cookie' }, 10001, '')).resolves.toEqual([
      { id: 30001, title: '講義', type: 'material' },
    ]);
    expect(https.request.mock.calls[0][0].path).toBe('/api/courses/10001/activities');
  });

  test('reads course notices from the bulletins endpoint the student page uses', async () => {
    mockHttpsResponse({
      body: JSON.stringify({ bulletins: [{ id: 50001, title: '期末報告繳交方式', content: '<p>內容</p>' }] }),
    });
    await expect(tcFetchCourseAnnouncementsStrict({ session: 'cookie' }, 10001)).resolves.toEqual([
      { id: 50001, title: '期末報告繳交方式', content: '<p>內容</p>' },
    ]);
    expect(https.request.mock.calls[0][0].path).toBe('/api/courses/10001/bulletins');
  });


  test('legacy homework page keeps rows within the requested page size when school page_size is smaller', async () => {
    const homework = [{ id: 20001 }, { id: 20002 }];
    mockHttpsResponse({
      body: JSON.stringify({ homework_activities: homework, total: 2, page: 1, page_size: 1 }),
    });
    await expect(tcFetchHomeworkActivitiesPage({ session: 'cookie' }, 10001, 1, 50)).resolves.toEqual({
      homework_activities: homework, total: 2, page: 1, page_size: 1,
    });
  });

  test('legacy homework page still accepts more rows than a downsized school page_size when within the request', async () => {
    const homework = Array.from({ length: 21 }, (_, index) => ({ id: 20001 + index }));
    mockHttpsResponse({
      body: JSON.stringify({ homework_activities: homework, total: 21, page: 1, page_size: 20 }),
    });
    await expect(tcFetchHomeworkActivitiesPage({ session: 'cookie' }, 10001, '1', 50)).resolves.toEqual({
      homework_activities: homework, total: 21, page: 1, page_size: 20,
    });
  });

  test.each([2, '2'])('legacy homework page truncates an oversized response to the requested size %s', async (pageSize) => {
    const homework = [{ id: 20001 }, { id: 20002 }, { id: 20003 }];
    mockHttpsResponse({
      body: JSON.stringify({ homework_activities: homework, total: 5, page: 2, page_size: 3 }),
    });
    await expect(tcFetchHomeworkActivitiesPage({}, 10001, 2, pageSize)).resolves.toEqual({
      homework_activities: homework.slice(0, 2), total: 5, page: 2, page_size: 3,
    });
  });

  test('integration homework page keeps rows when school page_size does not match the request', async () => {
    mockHttpsResponse({
      body: JSON.stringify({ homework_activities: [{ id: 20001 }, { id: 20002 }], total: 2, page: 1, page_size: 1 }),
    });
    await expect(tcFetchHomeworkActivitiesPage({}, 10001, 1, 50, {})).resolves.toMatchObject({
      homework_activities: [{ id: 20001 }, { id: 20002 }],
      total: 2,
    });
  });

  test('legacy homework page keeps a valid array when the school page number differs from the request', async () => {
    const homework = [{ id: 20001, title: '期末專題提案', submitted: false }];
    mockHttpsResponse({
      body: JSON.stringify({ homework_activities: homework, total: 1, page: 1, page_size: 50 }),
    });
    await expect(tcFetchHomeworkActivitiesPage({ session: 'cookie' }, 10001, 2, 50)).resolves.toEqual({
      homework_activities: homework, total: 1, page: 1, page_size: 50,
    });
  });

  test('legacy homework page keeps a valid array longer than the reported total', async () => {
    const homework = [{ id: 20001 }, { id: 20002 }];
    mockHttpsResponse({
      body: JSON.stringify({ homework_activities: homework, total: 1, page: 1, page_size: 50 }),
    });
    await expect(tcFetchHomeworkActivitiesPage({ session: 'cookie' }, 10001, 1, 50)).resolves.toEqual({
      homework_activities: homework, total: 1, page: 1, page_size: 50,
    });
  });

  test('legacy homework page accepts a numeric school page when the caller passed a decimal string', async () => {
    const homework = [{ id: 20001, title: '期末專題提案', submitted: false }];
    mockHttpsResponse({
      body: JSON.stringify({ homework_activities: homework, total: 1, page: 1, page_size: 50 }),
    });
    await expect(tcFetchHomeworkActivitiesPage({ session: 'cookie' }, 10001, '1')).resolves.toEqual({
      homework_activities: homework, total: 1, page: 1, page_size: 50,
    });
  });

  test('legacy homework page accepts a school page_size below the requested size when the array is valid', async () => {
    const homework = [{ id: 20001, title: '期末專題提案', submitted: false }];
    mockHttpsResponse({
      body: JSON.stringify({ homework_activities: homework, total: 1, page: 1, page_size: 20 }),
    });
    await expect(tcFetchHomeworkActivitiesPage({ session: 'cookie' }, 10001, 1)).resolves.toEqual({
      homework_activities: homework, total: 1, page: 1, page_size: 20,
    });
  });

  test('legacy homework page keeps an object page value instead of throwing', async () => {
    const homework = [{ id: 20001, title: '期末專題提案', submitted: false }];
    const page = { toString: null };
    mockHttpsResponse({ body: JSON.stringify({ homework_activities: homework, total: 1, page, page_size: 50 }) });
    await expect(tcFetchHomeworkActivitiesPage({ session: 'cookie' }, 10001, 1)).resolves.toEqual({
      homework_activities: homework, total: 1, page, page_size: 50,
    });
  });

  test('legacy homework page keeps an array page whose toString would throw', async () => {
    const homework = [{ id: 20001, title: '期末專題提案', submitted: false }];
    const page = [{ toString: null }];
    mockHttpsResponse({ body: JSON.stringify({ homework_activities: homework, total: 1, page, page_size: 50 }) });
    await expect(tcFetchHomeworkActivitiesPage({ session: 'cookie' }, 10001, 1)).resolves.toEqual({
      homework_activities: homework, total: 1, page, page_size: 50,
    });
  });

  test.each(['invalid', {}, { toString: null }, [{ toString: null }], [[{ toString: null }]]].map(total => [total]))(
    'legacy homework page treats an unusable total as absent instead of rejecting a valid array: %p',
    async total => {
      const homework = [{ id: 20001, title: '期末專題提案', submitted: false }];
      mockHttpsResponse({ body: JSON.stringify({ homework_activities: homework, total, page: 1, page_size: 50 }) });
      await expect(tcFetchHomeworkActivitiesPage({ session: 'cookie' }, 10001, 1)).resolves.toEqual({
        homework_activities: homework, total: null, page: 1, page_size: 50,
      });
    },
  );

  test('keeps the legacy homework page free of the new 8 second and 2 MiB limits', async () => {
    jest.useFakeTimers();
    https.request.mockImplementation(() => {
      const request = new EventEmitter();
      request.write = jest.fn(); request.end = jest.fn(); request.destroy = jest.fn();
      return request;
    });
    const pending = tcFetchHomeworkActivitiesPage({ session: 'cookie' }, 10001, 1);
    pending.catch(() => {});
    await jest.advanceTimersByTimeAsync(9_000);
    expect(https.request).toHaveBeenCalledTimes(1);
    expect(https.request.mock.results[0].value.destroy).not.toHaveBeenCalled();
    jest.useRealTimers();
  });

  test('keeps the legacy course activity read free of the new 8 second deadline', async () => {
    jest.useFakeTimers();
    https.request.mockImplementation(() => {
      const request = new EventEmitter();
      request.write = jest.fn(); request.end = jest.fn(); request.destroy = jest.fn();
      return request;
    });
    const pending = tcFetchActivitiesRaw({ session: 'cookie' }, 10001, '');
    pending.catch(() => {});
    await jest.advanceTimersByTimeAsync(9_000);
    expect(https.request).toHaveBeenCalledTimes(1);
    expect(https.request.mock.results[0].value.destroy).not.toHaveBeenCalled();
    jest.useRealTimers();
  });

  test.each([
    { announcements: [], errors: [] },
    { announcements: [{ id: 1, title: '校園日' }], errors: [], error: null },
  ])('keeps a successful site announcement envelope that includes an empty errors list: %j', async body => {
    mockHttpsResponse({ body: JSON.stringify(body) });
    await expect(tcFetchAnnouncementsStrict({ session: 'fixture' }, { timeoutMs: 1_000 }))
      .resolves.toEqual(body.announcements);
    expect(https.request).toHaveBeenCalledTimes(1);
    expect(https.request.mock.calls[0][0].path).toBe('/api/announcement');
  });

  test('treats an empty site announcement list with page 0 as no announcements', async () => {
    mockHttpsResponse({
      body: JSON.stringify({ announcements: [], total: 0, page: 0, page_size: 50 }),
    });
    await expect(tcFetchAnnouncementsStrict({ session: 'fixture' }, { timeoutMs: 1_000 }))
      .resolves.toEqual([]);
  });

  test('reads remaining site announcement pages instead of treating pagination as a failed source', async () => {
    mockHttpsResponse({ body: JSON.stringify({
      announcements: [{ id: 1, title: '一' }], has_next: true, total: 2, page: 1,
    }) });
    mockHttpsResponse({ body: JSON.stringify({
      announcements: [{ id: 2, title: '二' }], has_next: false, total: 2, page: 2,
    }) });
    await expect(tcFetchAnnouncementsStrict({ session: 'fixture' }, { timeoutMs: 1_000 }))
      .resolves.toEqual([{ id: 1, title: '一' }, { id: 2, title: '二' }]);
    expect(https.request.mock.calls[0][0].path).toBe('/api/announcement');
    expect(https.request.mock.calls[1][0].path).toBe('/api/announcement?page=2&page_size=50');
  });

  test('reports a stuck site announcement page as a failed source instead of rereading it', async () => {
    let n = 0;
    https.request.mockImplementation((options, callback) => {
      n += 1;
      const req = new EventEmitter();
      req.write = jest.fn();
      req.destroy = jest.fn();
      req.end = jest.fn(() => {
        const res = new EventEmitter();
        res.statusCode = 200;
        res.headers = {};
        callback(res);
        process.nextTick(() => {
          res.emit('data', Buffer.from(JSON.stringify({
            announcements: [{ id: n, title: `公告${n}` }], has_next: true, page: 1,
          })));
          res.emit('end');
        });
      });
      return req;
    });
    await expect(tcFetchAnnouncementsStrict({ session: 'fixture' }, { timeoutMs: 1_000 }))
      .rejects.toMatchObject({ status: 502 });
    expect(n).toBeLessThanOrEqual(20);
    expect(n).toBeGreaterThan(0);
  });

  test.each([{ total: 2 }, { has_next: true }])(
    'reports an incomplete site announcement response when later pages cannot be read: %j', async extra => {
      mockHttpsResponse({ body: JSON.stringify({ announcements: [], ...extra }) });
      mockHttpsResponse({ body: JSON.stringify({ announcements: [], ...extra }) });
      await expect(tcFetchAnnouncementsStrict({ session: 'fixture' }, { timeoutMs: 1_000 }))
        .rejects.toMatchObject({ status: 502 });
      expect(https.request.mock.calls[0][0].path).toBe('/api/announcement');
    },
  );

  test.each([{ error: 'unavailable' }, { errors: ['private'] }, { success: false }])(
    'still reports a failed site announcement envelope during a campus overview: %j', async extra => {
      mockHttpsResponse({ body: JSON.stringify({ announcements: [{ id: 1, title: '校園日' }], ...extra }) });
      await expect(tcFetchAnnouncementsStrict({ session: 'fixture' }, { timeoutMs: 1_000 }))
        .rejects.toMatchObject({ status: 502 });
      expect(https.request).toHaveBeenCalledTimes(1);
    },
  );

  test('keeps the legacy site announcement read free of the new 8 second deadline', async () => {
    jest.useFakeTimers();
    https.request.mockImplementation(() => {
      const request = new EventEmitter();
      request.write = jest.fn(); request.end = jest.fn(); request.destroy = jest.fn();
      return request;
    });
    const pending = tcFetchAnnouncementsStrict({ session: 'cookie' });
    pending.catch(() => {});
    await jest.advanceTimersByTimeAsync(9_000);
    expect(https.request).toHaveBeenCalledTimes(1);
    expect(https.request.mock.results[0].value.destroy).not.toHaveBeenCalled();
    jest.useRealTimers();
  });

  test('does not treat course announcement 404 as an empty success', async () => {
    mockHttpsResponse({ status: 404, body: '{}' });
    await expect(tcFetchCourseAnnouncementsStrict({ session: 'cookie' }, 10001)).rejects.toMatchObject({
      status: 404,
    });
  });

  describe('official student homework read endpoints', () => {
    test('reads the direct activity object with one fixed GET and leaves scope validation to the caller', async () => {
      const raw = { id: 20001, course_id: 10001, type: 'homework', data: { homework_type: 'file_upload' }, published: true };
      mockHttpsResponse({ body: JSON.stringify(raw) });
      await expect(tcFetchHomeworkActivityStrict({ session: 'private-fixture' }, 20001)).resolves.toEqual(raw);
      expect(https.request).toHaveBeenCalledTimes(1);
      expect(https.request.mock.calls[0][0]).toMatchObject({
        hostname: 'tronclass.pu.edu.tw', method: 'GET', path: '/api/activities/20001', family: 4,
        headers: { Accept: 'application/json', Cookie: 'session=private-fixture' },
      });
      expect(https.request.mock.results[0].value.write).not.toHaveBeenCalled();
    });

    test('preserves the student list envelope, order and draft/final fields without inventing pages', async () => {
      const raw = {
        list: [
          { id: 901, student_id: 123, status: 'draft', submitted_at: null, content: 'draft-fixture' },
          { id: 902, student_id: 123, status: 'submitted', submitted_at: '2026-11-16T01:00:00Z', content: 'final-fixture' },
        ],
        paging: { pages: 3 },
      };
      mockHttpsResponse({ body: JSON.stringify(raw) });
      await expect(tcFetchStudentHomeworkSubmissionList({ session: 'private-fixture' }, 20001, 123)).resolves.toEqual(raw);
      expect(https.request).toHaveBeenCalledTimes(1);
      expect(https.request.mock.calls[0][0]).toMatchObject({
        hostname: 'tronclass.pu.edu.tw', method: 'GET', path: '/api/activities/20001/students/123/submission_list',
      });
      expect(https.request.mock.results[0].value.write).not.toHaveBeenCalled();
    });

    test('uses the bound session to request its group and then the fixed group submission list', async () => {
      const cookies = { session: 'private-fixture' };
      mockHttpsResponse({ body: '{"group":{"id":702}}' });
      mockHttpsResponse({ body: '{"list":[]}' });
      const membership = await tcFetchMyHomeworkGroup(cookies, 701);
      await expect(tcFetchGroupHomeworkSubmissionList(cookies, 20001, membership.group.id)).resolves.toEqual({ list: [] });
      expect(https.request.mock.calls.map(([options]) => [options.method, options.path, options.headers.Cookie])).toEqual([
        ['GET', '/api/group-sets/701/group', 'session=private-fixture'],
        ['GET', '/api/activities/20001/groups/702/submission_list', 'session=private-fixture'],
      ]);
    });

    test('distinguishes an explicit empty list from a missing list', async () => {
      mockHttpsResponse({ body: '{"list":[]}' });
      await expect(tcFetchStudentHomeworkSubmissionList({}, 20001, 123)).resolves.toEqual({ list: [] });
      expect(https.request).toHaveBeenCalledTimes(1);
    });

    test.each([0, -1, 1.5, NaN, Infinity, Number.MAX_SAFE_INTEGER + 1, '20001', '../profile', '1?student=2', null, undefined, true, {}])(
      'rejects non-numeric or unsafe identifiers before any school request: %p', async (id) => {
        await expect(tcFetchHomeworkActivityStrict({}, id)).rejects.toMatchObject({ code: 'TC_HOMEWORK_INVALID_ID', status: 400 });
        await expect(tcFetchStudentHomeworkSubmissionList({}, id, 123)).rejects.toMatchObject({ code: 'TC_HOMEWORK_INVALID_ID', status: 400 });
        await expect(tcFetchStudentHomeworkSubmissionList({}, 20001, id)).rejects.toMatchObject({ code: 'TC_HOMEWORK_INVALID_ID', status: 400 });
        await expect(tcFetchMyHomeworkGroup({}, id)).rejects.toMatchObject({ code: 'TC_HOMEWORK_INVALID_ID', status: 400 });
        await expect(tcFetchGroupHomeworkSubmissionList({}, 20001, id)).rejects.toMatchObject({ code: 'TC_HOMEWORK_INVALID_ID', status: 400 });
        expect(https.request).not.toHaveBeenCalled();
      },
    );

    describe.each([
      ['activity', () => tcFetchHomeworkActivityStrict({ session: 'private-fixture' }, 20001)],
      ['student history', () => tcFetchStudentHomeworkSubmissionList({ session: 'private-fixture' }, 20001, 123)],
    ])('%s failures', (_name, read) => {
      test.each([301, 302, 303, 307, 308, 401, 403, 404, 503])('rejects HTTP %s without redirecting or probing a fallback', async (status) => {
        mockHttpsResponse({ status, headers: { location: 'https://other.test/credential-target' }, body: '{}' });
        const pending = read();
        if ([302, 401, 403].includes(status)) await expect(pending).rejects.toThrow('session 已失效');
        else await expect(pending).rejects.toMatchObject({ status, code: 'TC_HTTP' });
        expect(https.request).toHaveBeenCalledTimes(1);
        expect(https.request.mock.calls[0][0]).toMatchObject({ hostname: 'tronclass.pu.edu.tw', method: 'GET' });
        expect(https.request.mock.results[0].value.write).not.toHaveBeenCalled();
      });

      test('recognizes an HTML login page and never reports no submissions', async () => {
        mockHttpsResponse({ body: '<html><form>private-login-response</form></html>' });
        await expect(read()).rejects.toThrow('session 已失效');
        expect(https.request).toHaveBeenCalledTimes(1);
      });

      test('does not include source text in malformed JSON errors', async () => {
        mockHttpsResponse({ body: '{"private-source-content":' });
        await expect(read()).rejects.toMatchObject({ code: 'TC_HOMEWORK_RESPONSE_INVALID', message: 'TC_HOMEWORK_RESPONSE_INVALID', status: 502 });
        expect(https.request).toHaveBeenCalledTimes(1);
      });

      test('bounds a stalled read to eight seconds and does not retry', async () => {
        jest.useFakeTimers();
        https.request.mockImplementation(() => {
          const req = new EventEmitter();
          req.end = jest.fn();
          req.destroy = jest.fn();
          return req;
        });
        const pending = expect(read()).rejects.toThrow('timed out');
        await jest.advanceTimersByTimeAsync(8000);
        await pending;
        expect(https.request).toHaveBeenCalledTimes(1);
        expect(https.request.mock.results[0].value.destroy).toHaveBeenCalledTimes(1);
      });

      test('destroys an oversized response instead of parsing or returning a truncated list', async () => {
        mockHttpsResponse({ body: 'x'.repeat(1024 * 1024 + 1) });
        await expect(read()).rejects.toThrow('response is too large');
        expect(https.request).toHaveBeenCalledTimes(1);
        expect(https.request.mock.results[0].value.destroy).toHaveBeenCalledTimes(1);
      });
    });

    test.each([null, [], {}, { activity: { id: 20001 } }, { id: 0 }, { id: '20001/other' }, { message: 'unavailable' }])(
      'rejects an invalid direct activity envelope: %p', async (raw) => {
        mockHttpsResponse({ body: JSON.stringify(raw) });
        await expect(tcFetchHomeworkActivityStrict({}, 20001)).rejects.toMatchObject({ code: 'TC_HOMEWORK_RESPONSE_INVALID', status: 502 });
        expect(https.request).toHaveBeenCalledTimes(1);
      },
    );

    test.each([null, [], {}, { list: null }, { list: {} }, { submissions: [] }, { data: { list: [] } }])(
      'rejects an invalid submission_list envelope instead of returning empty history: %p', async (raw) => {
        mockHttpsResponse({ body: JSON.stringify(raw) });
        await expect(tcFetchStudentHomeworkSubmissionList({}, 20001, 123)).rejects.toMatchObject({ code: 'TC_HOMEWORK_RESPONSE_INVALID', status: 502 });
        expect(https.request).toHaveBeenCalledTimes(1);
      },
    );

    test('rejects a list above the item limit without truncating it or requesting another page', async () => {
      mockHttpsResponse({ body: JSON.stringify({ list: Array.from({ length: 1001 }, (_, id) => ({ id })) }) });
      await expect(tcFetchStudentHomeworkSubmissionList({}, 20001, 123)).rejects.toMatchObject({ code: 'TC_HOMEWORK_RESPONSE_INVALID', status: 502 });
      expect(https.request).toHaveBeenCalledTimes(1);
    });
  });
});
