'use strict';

const { parseFragment } = require('parse5');
const { canonicalizePuStudentId } = require('../puTronClassRefresh');
const { parsePuCourseMeetings } = require('./puCourseTime');
const { readCourseCredit } = require('../generated/shared/courseCredits');

const IGNORED = new Set(['#comment', 'script', 'style', 'template', 'noscript', 'head', 'iframe', 'object', 'input', 'textarea', 'select', 'button']);
const EMPTY = /^(?:本學期|該學期)?(?:尚未選課|(?:目前)?(?:尚無|查無|無)選課資料)[。.!！]?$/;

function hidden(node) {
  return IGNORED.has(node.nodeName) || node.attrs?.some(({ name, value }) =>
    name === 'hidden' || (name === 'aria-hidden' && value.toLowerCase() === 'true') ||
    (name === 'style' && /(?:^|;)\s*(?:display\s*:\s*none|visibility\s*:\s*hidden)\b/i.test(value)));
}

function text(node) {
  if (hidden(node)) return '';
  if (node.nodeName === '#text') return node.value;
  if (node.nodeName === 'br') return '\n';
  return (node.childNodes || []).map(text).join(' ') + ' ';
}

function descendants(node, name) {
  if (hidden(node)) return [];
  return [
    ...(node.nodeName === name ? [node] : []),
    ...(node.childNodes || []).flatMap(child => descendants(child, name)),
  ];
}

/** @returns {{ success: false, code: string, error: string }} */
function failure(code) {
  const error = code === 'session-expired' ? 'E校園連線已失效，請重新連線。'
    : code === 'identity-mismatch' ? 'E校園帳號與目前登入帳號不符。'
      : '目前無法確認E校園課表，請稍後手動更新。';
  return { success: false, code, error };
}

/**
 * Server-only parser. Returns course credits, never grades, profile, email, HTML or cookies.
 * @returns {{ success: false, code: string, error: string } | {
 *   success: true, semester: string | null, partial: boolean,
 *   courses: Array<{ code: string, name: string, credit?: number, meetings: Array<{
 *     dayOfWeek: number, startPeriod: number, endPeriod: number,
 *     startTime: string, endTime: string, location: string
 *   }> }>
 * }}
 */
function parsePuTimetableDocument(html, { expectedStudentId } = {}) {
  const expected = canonicalizePuStudentId(expectedStudentId);
  if (!expected) return failure('identity-mismatch');
  if (typeof html !== 'string' || Buffer.byteLength(html, 'utf8') > 4 * 1024 * 1024) {
    return failure('unavailable');
  }
  const root = parseFragment(html);
  const visible = text(root);
  const login = descendants(root, 'form').some(form =>
    form.attrs?.some(({ name, value }) => name === 'action' && /(?:^|\/)index_check\.php(?:$|\?)/.test(value))) ||
    /尚未登入|not\s*yet\s*logged\s*in/i.test(visible);
  if (login) return failure('session-expired');
  const identities = [...visible.matchAll(/學號\s*\(\s*Student\s+No\.\s*\)\s*[：:]\s*(\S+)/g)];
  if (identities.length !== 1 || !/^\d{7,10}$/.test(identities[0][1])) return failure('unavailable');
  if (identities[0][1] !== expected) return failure('identity-mismatch');
  const semesterMatches = [...visible.matchAll(/(\d{2,3})\s*學年度\s*第\s*([12])\s*學期/g)];
  const semesters = [...new Set(semesterMatches.map(match => `${match[1]}${match[2]}`))];
  if (semesters.length > 1) return failure('unavailable');
  const semester = semesters[0] || null;
  let rows = null;
  for (const table of descendants(root, 'table')) {
    const candidate = descendants(table, 'tr').filter(row => {
      let parent = row.parentNode;
      while (parent && parent.nodeName !== 'table') parent = parent.parentNode;
      return parent === table;
    }).map(row =>
      (row.childNodes || []).filter(cell => !hidden(cell) && ['td', 'th'].includes(cell.nodeName))
        .map(cell => text(cell).replace(/\s+/g, ' ').trim()));
    const header = candidate.findIndex(cells => cells.length >= 7 &&
      /選課代號|課程代碼|course\s*code/i.test(cells[0]) &&
      /科目|課程|course/i.test(cells[2]) && /學分|credits?/i.test(cells[4]));
    if (header >= 0) {
      if (rows !== null) return failure('unavailable');
      rows = candidate.slice(header + 1).filter(cells => cells.some(Boolean));
    }
  }
  const empty = visible.split(/\s+/).some(part => EMPTY.test(part)) ||
    descendants(root, 'p').some(node => EMPTY.test(text(node).replace(/\s+/g, '')));
  if (rows === null && !empty) return failure('unavailable');
  const courses = [];
  const byCode = new Map();
  const conflictingCredits = new Set();
  let partial = semester === null;
  let dataRows = 0;
  for (const cells of rows || []) {
    if (EMPTY.test(cells.join('').replace(/\s+/g, ''))) continue;
    if (cells.length >= 7 && /選課代號|課程代碼|course\s*code/i.test(cells[0])) continue;
    dataRows += 1;
    const code = cells[0];
    const name = cells[2];
    if (cells.length < 7 || !code || code.length > 100 || !name || name.length > 300 ||
      [...code + name].some(char => char.charCodeAt(0) < 32 || char.charCodeAt(0) === 127)) {
      partial = true;
      continue;
    }
    const meetings = parsePuCourseMeetings(cells[5]);
    const credit = readCourseCredit(cells[4]);
    if (!meetings) partial = true;
    const previous = byCode.get(code);
    if (previous) {
      if (previous.name !== name) return failure('unavailable');
      if (credit !== null && !conflictingCredits.has(code)) {
        if (previous.credit !== undefined && previous.credit !== credit) {
          delete previous.credit;
          conflictingCredits.add(code);
        } else previous.credit = credit;
      }
      for (const meeting of meetings || []) {
        if (!previous.meetings.some(value => JSON.stringify(value) === JSON.stringify(meeting))) previous.meetings.push(meeting);
      }
    } else {
      const course = { code, name, ...(credit === null ? {} : { credit }), meetings: meetings || [] };
      courses.push(course);
      byCode.set(code, course);
    }
    if (courses.reduce((count, course) => count + Math.max(1, course.meetings.length), 0) > 500) {
      return failure('unavailable');
    }
  }
  if ((dataRows && !courses.length) || (!dataRows && !empty)) return failure('unavailable');
  return { success: true, semester, courses, partial };
}

module.exports = { parsePuTimetableDocument };
