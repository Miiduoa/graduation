'use strict';

// PU's existing period timetable. Unknown periods must not acquire a default time.
const PERIOD_TIMES = {
  1: ['08:10', '09:00'],
  2: ['09:10', '10:00'],
  3: ['10:10', '11:00'],
  4: ['11:10', '12:00'],
  5: ['13:10', '14:00'],
  6: ['14:10', '15:00'],
  7: ['15:10', '16:00'],
  8: ['16:10', '17:00'],
  9: ['17:10', '18:00'],
  10: ['18:05', '18:55'],
  11: ['19:00', '19:50'],
  12: ['19:55', '20:45'],
  13: ['20:50', '21:40'],
};
const WEEKDAYS = ['一', '二', '三', '四', '五', '六', '日'];
const ENGLISH_WEEKDAYS = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'];

/**
 * Parse one complete meeting in the source's bilingual weekday format.
 * The course contract has one weekday and one room. Multiple meetings return
 * null so callers retain timePlaceRaw instead of displaying just one meeting.
 */
function parsePuCourseTime(raw) {
  if (typeof raw !== 'string' || !raw.trim()) return null;
  const source = raw.replace(/\u3000/g, ' ').trim();
  const match = /^([一二三四五六日])\s*[（(]([A-Za-z]+)[)）]\s*(\d+(?:\s*[,，]\s*\d+)*)(?:\s*[:：]\s*(.*))?$/s.exec(source);
  if (!match) return null;
  const dayIndex = WEEKDAYS.indexOf(match[1]);
  if (ENGLISH_WEEKDAYS[dayIndex] !== match[2].toLowerCase()) return null;

  const periods = [...new Set(match[3].split(/[,，]/).map((value) => Number(value.trim())))].sort((a, b) => a - b);
  if (!periods.length || periods.some((period) => !Object.hasOwn(PERIOD_TIMES, period))) return null;

  const location = (match[4] || '').trim();
  // Table extraction flattens <br> to whitespace. Further meeting markers must
  // not be swallowed as a room, even after that conversion.
  if (
    /[一二三四五六日]\s*[（(]|\b(?:Mon|Tue|Wed|Thu|Fri|Sat|Sun)\b|(?:星期|週)[一二三四五六日]/i.test(location) ||
    /\d\s*[:：]/.test(location) ||
    /[;；\r\n]/.test(location)
  ) return null;

  return {
    dayOfWeek: dayIndex + 1,
    periods,
    location,
    startTime: PERIOD_TIMES[periods[0]][0],
    endTime: PERIOD_TIMES[periods[periods.length - 1]][1],
  };
}

/** All documented bilingual meetings, split at real gaps instead of filling them. */
function parsePuCourseMeetings(raw) {
  if (typeof raw !== 'string' || !raw.trim() || raw.length > 4000) return null;
  const source = raw.replace(/\u3000/g, ' ').trim();
  const markers = [...source.matchAll(/[一二三四五六日]\s*[（(][A-Za-z]+[)）]/g)];
  if (!markers.length || markers.length > 40 || markers[0].index !== 0) return null;
  const meetings = [];
  const seen = new Set();
  for (let index = 0; index < markers.length; index += 1) {
    const segment = source.slice(markers[index].index, markers[index + 1]?.index ?? source.length)
      .replace(/[\s;；]+$/, '').trim();
    const parsed = parsePuCourseTime(segment);
    if (!parsed || parsed.location.length > 300 ||
      [...parsed.location].some(char => char.charCodeAt(0) < 32 || char.charCodeAt(0) === 127)) return null;
    const runs = [];
    for (const period of parsed.periods) {
      const previous = runs[runs.length - 1];
      if (previous && period === previous.endPeriod + 1) previous.endPeriod = period;
      else runs.push({ startPeriod: period, endPeriod: period });
    }
    for (const run of runs) {
      const meeting = {
        dayOfWeek: parsed.dayOfWeek,
        ...run,
        startTime: PERIOD_TIMES[run.startPeriod][0],
        endTime: PERIOD_TIMES[run.endPeriod][1],
        location: parsed.location,
      };
      const key = JSON.stringify(meeting);
      if (!seen.has(key)) { seen.add(key); meetings.push(meeting); }
    }
  }
  return meetings;
}

module.exports = { parsePuCourseTime, parsePuCourseMeetings };
