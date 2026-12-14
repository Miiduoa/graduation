const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { EventEmitter } = require('node:events');
const https = require('node:https');
const { parsePuCourseMeetings } = require('./lib/puCourseTime');
const { parsePuTimetableDocument } = require('./lib/puTimetableDocument');
const { puFetchTimetable, setCampusHttpFetch } = require('./puScraper');
const { isPuEcampusDataFetchEnabled } = require('./generated/shared/puEcampusDataPolicy');

const STUDENT = '412345678';
const fixture = readFileSync(join(__dirname, 'fixtures/alcat-timetable.html'), 'utf8');
const parse = (html) => parsePuTimetableDocument(html, { expectedStudentId: STUDENT });
const identity = `<p>學號(Student No.)：${STUDENT}</p><p>115學年度 第1學期</p>`;
const relayKeys = ['PU_EDGE_RELAY_URL', 'PU_EDGE_RELAY_SECRET', 'PU_EDGE_RELAY_ALT_URL', 'PU_EDGE_RELAY_ALT_SECRET', 'PU_EDGE_RELAY_ALT_HOSTS'];
let previousEnv;

beforeEach(() => {
  previousEnv = Object.fromEntries(relayKeys.map(key => [key, process.env[key]]));
  for (const key of relayKeys) delete process.env[key];
});
afterEach(() => {
  setCampusHttpFetch(null);
  jest.restoreAllMocks();
  for (const key of relayKeys) {
    if (previousEnv[key] === undefined) delete process.env[key];
    else process.env[key] = previousEnv[key];
  }
});

describe('timetable-only document parser', () => {
  test('retains all meetings, weekends and real gaps while excluding unrelated fields', () => {
    const result = parse(fixture);
    expect(result).toEqual({
      success: true, semester: '1151', partial: false,
      courses: [
        { code: 'IM201', name: '資料庫', credit: 3, meetings: [
          { dayOfWeek: 2, startPeriod: 3, endPeriod: 4, startTime: '10:10', endTime: '12:00', location: 'PH303' },
          { dayOfWeek: 4, startPeriod: 7, endPeriod: 8, startTime: '15:10', endTime: '17:00', location: 'PH301' },
        ] },
        { code: 'IM202', name: '週末專題', credit: 2, meetings: [
          { dayOfWeek: 6, startPeriod: 1, endPeriod: 1, startTime: '08:10', endTime: '09:00', location: '圖資101' },
          { dayOfWeek: 6, startPeriod: 3, endPeriod: 3, startTime: '10:10', endTime: '11:00', location: '圖資101' },
          { dayOfWeek: 7, startPeriod: 10, endPeriod: 11, startTime: '18:05', endTime: '19:50', location: '資訊202' },
        ] },
      ],
    });
    expect(JSON.stringify(result)).not.toMatch(/412345678|測試同學|資管三A|@|earnedCredits|grade|studentInfo|teacher/);
  });

  test.each([
    ['一', 'Mon', 1], ['二', 'Tue', 2], ['三', 'Wed', 3], ['四', 'Thu', 4],
    ['五', 'Fri', 5], ['六', 'Sat', 6], ['日', 'Sun', 7],
  ])('supports source weekday %s (%s)', (day, english, dayOfWeek) => {
    expect(parsePuCourseMeetings(`${day}(${english}) 2, 3:`)).toEqual([
      { dayOfWeek, startPeriod: 2, endPeriod: 3, startTime: '09:10', endTime: '11:00', location: '' },
    ]);
  });

  test('deduplicates exact source meetings without losing different rooms', () => {
    expect(parsePuCourseMeetings('六(Sat) 3:A 六(Sat) 3:A 六(Sat) 3:B')).toHaveLength(2);
  });

  test.each(['另行公告', '一(Tue) 2:A', '一(Mon) 14:A', '一(Mon) 1,99:A', '一(Mon) 1-3:A',
    '一(Mon) 3:A / 7:B', '一(Mon) 3:A 週四 7:B'])('does not guess unsupported times: %s', raw => {
    expect(parsePuCourseMeetings(raw)).toBeNull();
  });

  test('keeps a course with unknown time as partial without inventing a meeting', () => {
    const result = parse(fixture.replace('二(Tue) 3, 4:PH303<br>四(Thu) 7, 8:PH301', '另行公告'));
    expect(result).toMatchObject({ success: true, partial: true });
    expect(result.courses[0]).toEqual({ code: 'IM201', name: '資料庫', credit: 3, meetings: [] });
    expect(result.courses[1].meetings).toHaveLength(3);
  });

  test('requires a visible matching unique student identifier', () => {
    expect(parse(fixture.replace(STUDENT, '499999999'))).toMatchObject({ success: false, code: 'identity-mismatch' });
    expect(parse(fixture.replace(STUDENT, ''))).toMatchObject({ success: false, code: 'unavailable' });
    expect(parse(fixture + identity)).toMatchObject({ success: false, code: 'unavailable' });
    expect(parse(fixture.replace(STUDENT, '499999999') + `<span hidden>學號(Student No.)：${STUDENT}</span>`))
      .toMatchObject({ success: false, code: 'identity-mismatch' });
    expect(parse(fixture + '<script>學號(Student No.)：499999999</script>')).toMatchObject({ success: true });
  });

  test.each([['0', 0], ['2.5', 2.5], ['３．０', 3], ['', undefined], ['未提供', undefined],
    ['1e1', undefined], ['40.000000000000000001', undefined]])(
    'reads the credit column %s without inferring earned credits', (raw, expected) => {
      const result = parse(fixture.replace('<td>3</td>', `<td>${raw}</td>`));
      expect(result.success).toBe(true);
      expect(result.courses[0].credit).toBe(expected);
      expect(result.courses[0].meetings).toHaveLength(2);
      expect(result.courses[0]).not.toHaveProperty('score');
    });

  test('merges duplicate meetings once and leaves conflicting course credits unknown', () => {
    const row = '<tr><td>IM201</td><td></td><td>資料庫</td><td></td><td>4</td><td>五(Fri) 3:A</td><td></td></tr>';
    const result = parse(fixture.replace('</table>', row + row.replace('<td>4</td>', '<td>3</td>') + '</table>'));
    expect(result.courses).toHaveLength(2);
    expect(result.courses[0]).not.toHaveProperty('credit');
    expect(result.courses[0].meetings).toHaveLength(3);
  });

  test('marks a missing semester partial and never chooses the current semester', () => {
    expect(parse(fixture.replace('115學年度 第1學期', '課程查詢'))).toMatchObject({ success: true, semester: null, partial: true });
  });

  test('accepts explicit empty enrollment but not changed or empty table markup', () => {
    expect(parse(identity + '<p>本學期無選課資料。</p>')).toEqual({ success: true, semester: '1151', courses: [], partial: false });
    expect(parse(identity + '<table><tr><td>版型更新</td></tr></table>')).toMatchObject({ success: false, code: 'unavailable' });
    expect(parse(fixture.replace(/<tr><td>[\s\S]*<\/tr>/, ''))).toMatchObject({ success: false, code: 'unavailable' });
  });

  test('supports a course table inside a layout table without duplicating it', () => {
    expect(parse(`<table><tr><td>${fixture}</td></tr></table>`)).toEqual(parse(fixture));
  });

  test('keeps malformed rows partial instead of reporting a complete reduced timetable', () => {
    expect(parse(fixture.replace('<td>IM202</td>', '<td></td>'))).toMatchObject({ success: true, partial: true, courses: [expect.objectContaining({ code: 'IM201' })] });
  });

  test('keeps an unbounded room as an unresolved meeting and rejects oversized row collections', () => {
    expect(parsePuCourseMeetings(`一(Mon) 1:${'A'.repeat(301)}`)).toBeNull();
    const many = fixture.replace(/<tr><td>[\s\S]*<\/tr>/,
      Array.from({ length: 501 }, (_, index) => `<tr><td>C${index}</td><td></td><td>課程${index}</td><td></td><td>1</td><td>一(Mon) 1:A</td><td></td></tr>`).join(''));
    expect(parse(many)).toMatchObject({ success: false, code: 'unavailable' });
  });

  test('recognizes a login page and never returns its markup', () => {
    expect(parse('<form action="index_check.php"><input name="upassword"></form>'))
      .toMatchObject({ success: false, code: 'session-expired' });
  });
});

describe('scoped timetable transport', () => {
  test('reads exactly the course page while the broad policy remains paused', async () => {
    expect(isPuEcampusDataFetchEnabled()).toBe(false);
    const fetch = jest.fn(async () => new Response(fixture, { headers: { 'content-type': 'text/html' } }));
    setCampusHttpFetch(fetch);
    await expect(puFetchTimetable({ SID: 'fixture-only' }, { expectedStudentId: STUDENT })).resolves.toEqual(parse(fixture));
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(fetch.mock.calls[0][0]).toBe('https://alcat.pu.edu.tw/stu_query/query_course.html');
  });

  test.each([
    'https://mypu.pu.edu.tw/score_query/score_all.php',
    'https://alcat.pu.edu.tw/index_ToNewPlt.php?sysID=score_query',
    'https://alcat.pu.edu.tw/announcements',
    'https://alcat.pu.edu.tw/index_menu.php',
    'https://evil.example/steal',
    '/stu_query/query_course.html?next=grades',
  ])('rejects a redirect outside the timetable scope before sending cookies: %s', async location => {
    const fetch = jest.fn(async () => new Response('', { status: 302, headers: { location } }));
    setCampusHttpFetch(fetch);
    await expect(puFetchTimetable({ SID: 'fixture-only' }, { expectedStudentId: STUDENT }))
      .resolves.toMatchObject({ success: false, code: 'unavailable' });
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  test('recognizes a login redirect without requesting another school page', async () => {
    const fetch = jest.fn(async () => new Response('', { status: 302, headers: { location: '/index_check.php' } }));
    setCampusHttpFetch(fetch);
    await expect(puFetchTimetable({ SID: 'fixture-only' }, { expectedStudentId: STUDENT }))
      .resolves.toMatchObject({ success: false, code: 'session-expired' });
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  test('separates wrong owner, expired session, and unavailable school without leaking errors', async () => {
    const fetch = jest.fn().mockResolvedValueOnce(new Response(fixture.replace(STUDENT, '499999999')))
      .mockResolvedValueOnce(new Response('<p>尚未登入系統</p>'))
      .mockRejectedValueOnce(new Error('private-cookie-and-student-data'));
    setCampusHttpFetch(fetch);
    for (const code of ['identity-mismatch', 'session-expired', 'unavailable']) {
      const result = await puFetchTimetable({ SID: 'fixture-only' }, { expectedStudentId: STUDENT });
      expect(result).toMatchObject({ success: false, code });
      expect(JSON.stringify(result)).not.toMatch(/private-cookie|499999999|<p>/);
    }
  });

  test('does not start a read for absent credentials, malformed owner or cancellation', async () => {
    const fetch = jest.fn();
    setCampusHttpFetch(fetch);
    await puFetchTimetable({}, { expectedStudentId: STUDENT });
    await puFetchTimetable({ SID: 'fixture' }, { expectedStudentId: 'invalid' });
    await puFetchTimetable({ SID: 'fixture' }, { expectedStudentId: STUDENT, signal: AbortSignal.abort() });
    expect(fetch).not.toHaveBeenCalled();
  });

  test('uses the same scoped path and cancellation boundary with direct transport', async () => {
    const controller = new AbortController();
    const request = new EventEmitter();
    request.end = jest.fn();
    request.destroy = jest.fn();
    const direct = jest.spyOn(https, 'request').mockReturnValue(request);
    const pending = puFetchTimetable({ SID: 'fixture' }, { expectedStudentId: STUDENT, signal: controller.signal });
    await Promise.resolve();
    controller.abort();
    await expect(pending).resolves.toMatchObject({ success: false, code: 'unavailable' });
    expect(direct).toHaveBeenCalledWith(expect.objectContaining({ hostname: 'alcat.pu.edu.tw', path: '/stu_query/query_course.html' }), expect.any(Function));
    expect(request.destroy).toHaveBeenCalledTimes(1);
  });
});
