'use strict';

const { parseFragment } = require('parse5');

const IGNORED = new Set(['#comment', 'script', 'style', 'template', 'noscript', 'head', 'iframe', 'object',
  'input', 'textarea', 'select', 'button']);
const MAX_HTML_BYTES = 4 * 1024 * 1024;
const MAX_REPORT_BYTES = 1_000_000;
const MAX_ROWS = 500;
const MAX_TABLES = 40;
const MAX_COLUMNS = 24;
const CATEGORY_KEYS = new Map([
  ['必修', 'required'], ['選修', 'elective'], ['外系選修', 'externalElective'],
  ['通識-六大學群', 'generalOld'], ['通識-四大向度', 'generalNew'], ['微學分', 'micro'], ['輔雙', 'minorDouble'],
]);
const GENERAL_SECTIONS = [
  ['gradeGenDetail', '通識已修明細'], ['gradeGenDims', '通識向度'], ['gradeGenNew', '通識修習情形'],
  ['gradeGenNow', '修習中通識科目'],
];
const STATUS = new Map([
  ['通過', 'passed'], ['已通過', 'passed'], ['及格', 'passed'], ['合格', 'passed'], ['已符合', 'passed'],
  ['修習中', 'in_progress'], ['審核中', 'in_progress'], ['待審核', 'in_progress'],
  ['缺修', 'missing'], ['尚未修習', 'missing'], ['未修習', 'missing'],
  ['免修', 'waived'], ['免修不計學分', 'waived'], ['免修但不計學分', 'waived'],
  ['未通過', 'failed'], ['不通過', 'failed'], ['不合格', 'failed'], ['不及格', 'failed'], ['未符合', 'failed'],
]);
const EMPTY_COURSES = /^(?:目前)?(?:尚無|無|查無)(?:必修)?(?:尚缺|缺修|待修)?(?:科目|課程|紀錄|資料)[。.!！]?$/;
const EMPTY_GENERAL = /^(?:目前)?(?:尚無|無|查無)(?:通識)?(?:課程|修課)?(?:紀錄|資料)[。.!！]?$/;

function attr(node, name) { return node?.attrs?.find(value => value.name === name)?.value || ''; }
function hasClass(node, name) { return attr(node, 'class').split(/\s+/).includes(name); }
function hidden(node, includeLight = false) {
  return IGNORED.has(node.nodeName) || node.attrs?.some(({ name, value }) =>
    name === 'hidden' || (name === 'aria-hidden' && value.toLowerCase() === 'true' && !(includeLight && hasClass(node, 'grade-light'))) ||
    (name === 'style' && /(?:^|;)\s*(?:display\s*:\s*none|visibility\s*:\s*hidden)\b/i.test(value))) ||
    hasClass(node, 'd-none');
}
function findAll(root, predicate, includeLight = false) {
  const result = [];
  const queue = [root];
  while (queue.length) {
    const node = queue.pop();
    if (!node || hidden(node, includeLight)) continue;
    if (predicate(node)) result.push(node);
    const children = node.childNodes || [];
    for (let index = children.length - 1; index >= 0; index -= 1) queue.push(children[index]);
  }
  return result;
}
const byId = (root, id) => findAll(root, node => attr(node, 'id') === id)[0] || null;
const normalize = value => value.replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/g, '').replace(/\s+/g, ' ').trim();
const labelText = value => normalize(value).normalize('NFKC').replace(/[–—－]/g, '-');

function plainText(root, { excludeTables = false, excludeStatus = false } = {}) {
  const parts = [];
  const visit = node => {
    if (!node || hidden(node) || (excludeTables && node.nodeName === 'table') ||
        (excludeStatus && (hasClass(node, 'grade-light') || hasClass(node, 'visually-hidden')))) return;
    if (node.nodeName === '#text') { parts.push(node.value); return; }
    for (const child of node.childNodes || []) visit(child);
    parts.push(' ');
  };
  visit(root);
  return normalize(parts.join(' '));
}
function bounded(value, max, context) {
  if (value.length <= max) return value;
  context.partial = true;
  return value.slice(0, max);
}
function textOf(node, context, max = 8_000, options) {
  return bounded(plainText(node, options), max, context);
}
function titleOf(node, document, fallback, context) {
  if (!node) return fallback;
  const caption = (node.childNodes || []).find(value => value.nodeName === 'caption');
  if (caption) return textOf(caption, context, 500);
  const label = attr(node, 'aria-labelledby').split(/\s+/).filter(Boolean)
    .map(id => byId(document, id)).filter(Boolean).map(value => plainText(value)).join(' ');
  if (label) return bounded(label, 500, context);
  const header = findAll(node, value => /^h[1-6]$/.test(value.nodeName) ||
    hasClass(value, 'grade-section-title') || hasClass(value, 'card-header'))[0];
  if (header) return textOf(header, context, 500);
  const siblings = node.parentNode?.childNodes || [];
  const index = siblings.indexOf(node);
  for (let previous = index - 1; previous >= 0; previous -= 1) {
    const candidate = siblings[previous];
    if (candidate.nodeName === '#text' || candidate.nodeName === '#comment') continue;
    if (/^h[1-6]$/.test(candidate.nodeName) || hasClass(candidate, 'grade-section-title'))
      return textOf(candidate, context, 500);
    break;
  }
  return fallback;
}
function numeric(value) {
  const clean = labelText(value);
  if (!/^\d+(?:\.\d+)?$/.test(clean)) return null;
  const parsed = Number(clean);
  if (!Number.isFinite(parsed) || parsed < 0 || parsed > 10_000 || Math.round(parsed * 100) / 100 !== parsed) return null;
  return parsed === 0 ? 0 : parsed;
}
function leadingCredit(value) {
  const match = labelText(value).match(/^(\d+(?:\.\d+)?)(?:\s*學分)?(?=\s|$)/);
  return match ? numeric(match[1]) : null;
}
function page(html) {
  if (typeof html !== 'string' || !html.trim() || Buffer.byteLength(html, 'utf8') > MAX_HTML_BYTES) return null;
  const root = parseFragment(html);
  const visible = plainText(root);
  if (/尚未登入|請重新登入|登入已逾時|連線已逾時|not\s*(?:yet\s*)?logged\s*in|session\s*expired|系統維護中|系統暫停服務|maintenance\s*(?:mode|in\s*progress)/i.test(visible) ||
      findAll(root, node => node.nodeName === 'form').some(form =>
        /(?:^|\/)(?:index_check\.php|login|signin)(?:[/?#]|$)/i.test(attr(form, 'action')) || passwordField(form))) return null;
  return root;
}
function passwordField(root) {
  const queue = [root];
  while (queue.length) {
    const node = queue.pop();
    if (node.nodeName === 'input' && attr(node, 'type').toLowerCase() === 'password') return true;
    if (node.nodeName !== 'script' && node.nodeName !== 'template') queue.push(...(node.childNodes || []));
  }
  return false;
}

/** Only rows belonging to this table, never nested condition-table cells. */
function ownRows(table) {
  return findAll(table, node => node.nodeName === 'tr').filter(row => {
    let parent = row.parentNode;
    while (parent && parent.nodeName !== 'table') parent = parent.parentNode;
    return parent === table;
  }).map(row => ({ node: row, cells: (row.childNodes || [])
    .filter(cell => !hidden(cell) && (cell.nodeName === 'td' || cell.nodeName === 'th')) }));
}
function isHeader(cells) {
  return cells.length > 0 && cells.every(cell => cell.nodeName === 'th' && attr(cell, 'scope') !== 'row');
}
function span(cell, name, maximum, context) {
  const source = attr(cell, name);
  if (!source) return 1;
  const value = Number(source);
  if (!/^\d+$/.test(source) || !Number.isSafeInteger(value) || value < 1 || value > maximum) {
    context.partial = true; return 1;
  }
  return value;
}
function expandedCells(cells, pending, context) {
  const values = [];
  for (const [column, saved] of pending) {
    values[column] = saved.text;
    if (saved.left <= 1) pending.delete(column);
    else pending.set(column, { ...saved, left: saved.left - 1 });
  }
  let column = 0;
  for (const cell of cells) {
    while (values[column] !== undefined) column += 1;
    const width = span(cell, 'colspan', MAX_COLUMNS, context);
    const height = span(cell, 'rowspan', MAX_ROWS, context);
    if (column + width > MAX_COLUMNS) { context.partial = true; return null; }
    const text = textOf(cell, context, 8_000, { excludeTables: true });
    for (let offset = 0; offset < width; offset += 1) {
      if (values[column + offset] !== undefined) { context.partial = true; return null; }
      values[column + offset] = text;
      if (height > 1) pending.set(column + offset, { text, left: height - 1 });
    }
    column += width;
  }
  return Array.from({ length: values.length }, (_, index) => values[index] || '');
}
function extractTables(root, context) {
  const result = [];
  let count = 0;
  for (const table of findAll(root, node => node.nodeName === 'table')) {
    const caption = (table.childNodes || []).find(node => node.nodeName === 'caption');
    const originalCaption = caption ? textOf(caption, context, 500) : '';
    let current = { caption: originalCaption, columns: [], rows: [] };
    let headerGroup = null;
    let pending = new Map();
    const flush = () => {
      if (!current.rows.length && !current.columns.length) return;
      if (result.length >= MAX_TABLES) context.partial = true;
      else result.push(current);
    };
    for (const row of ownRows(table)) {
      if (!row.cells.length) continue;
      if (row.cells.length > MAX_COLUMNS) { context.partial = true; continue; }
      const heading = isHeader(row.cells);
      const group = row.node.parentNode?.nodeName === 'thead' ? row.node.parentNode : null;
      if (heading && (current.rows.length || (group && headerGroup && group !== headerGroup))) {
        flush(); current = { caption: originalCaption, columns: [], rows: [] }; pending = new Map();
      }
      if (group) headerGroup = group;
      // MYPU uses a full-width header as the next subsection's title.
      if (heading && row.cells.length === 1 && span(row.cells[0], 'colspan', MAX_COLUMNS, context) > 1) {
        current.caption = textOf(row.cells[0], context, 500); pending = new Map(); continue;
      }
      const cells = expandedCells(row.cells, pending, context);
      if (!cells) continue;
      if (!cells.some(Boolean)) continue;
      if (heading) {
        current.columns = cells.map((cell, index) => current.columns[index] && current.columns[index] !== cell
          ? `${current.columns[index]} / ${cell}` : cell || current.columns[index] || '');
        continue;
      }
      if (count >= MAX_ROWS) { context.partial = true; break; }
      const width = Math.max(cells.length, current.columns.length);
      current.rows.push(Array.from({ length: width }, (_, index) => cells[index] || '')); count += 1;
    }
    flush();
    if (result.length >= MAX_TABLES) { context.partial = true; break; }
  }
  return result;
}

function readStatus(root, fallback = '') {
  const labels = findAll(root, node => hasClass(node, 'grade-light'), true)
    .map(node => normalize(attr(node, 'title'))).filter(Boolean);
  if (!labels.length) {
    labels.push(...findAll(root, node => hasClass(node, 'visually-hidden'))
      .map(node => plainText(node)).filter(value => STATUS.has(labelText(value))));
  }
  const unique = [...new Set(labels)];
  if (unique.length) {
    const parsed = [...new Set(unique.map(value => STATUS.get(labelText(value)) || 'unknown'))];
    return { status: parsed.length === 1 ? parsed[0] : 'unknown', statusText: unique.join(' / ') };
  }
  const raw = normalize(fallback);
  const value = labelText(raw).replace(/^審核結果\s*[:：]\s*/, '').replace(/[。.!！]+$/, '').trim();
  return { status: STATUS.get(value) || 'unknown', statusText: raw };
}
function explicitEmpty(root, expression) {
  return findAll(root, node => ['p', 'div', 'td', 'li', 'span'].includes(node.nodeName))
    .some(node => expression.test(plainText(node).replace(/\s+/g, '')));
}
const unavailableSection = title => ({ availability: 'unavailable', title, text: '', tables: [] });

function summary(root, context) {
  const container = root && byId(root, 'gradeSummary');
  const empty = { summaryAvailability: 'unavailable', earnedCreditsSubtotal: null, requiredGraduationCredits: null, categories: [] };
  if (!container) return empty;
  const scopes = findAll(container, node => hasClass(node, 'grade-summary-items') || hasClass(node, 'grade-summary-total'));
  if (!scopes.length) return empty;
  const values = new Map();
  const conflicts = new Set();
  const nestedMicro = findAll(container, node => hasClass(node, 'grade-summary-item'))
    .some(node => /【通識[-–—－]四大向度】/.test(plainText(node)) && /【微學分】/.test(plainText(node)));
  let recognized = false;
  for (const block of scopes) {
    const source = labelText(plainText(block));
    for (const match of source.matchAll(/【([^】]+)】\s*[:：]\s*([^【]*)(?=【|$)/g)) {
      const label = match[1].trim();
      const key = CATEGORY_KEYS.get(label) || (/^小計(?:[（(]|$)/.test(label) ? 'subtotal' :
        label === '畢業應修總學分' ? 'graduationRequired' : null);
      if (!key) continue;
      recognized = true;
      const credits = leadingCredit(match[2]);
      if (credits === null) context.partial = true;
      const previous = values.get(key);
      if (conflicts.has(key)) continue;
      if (previous && previous.credits !== null && credits !== null && previous.credits !== credits) {
        values.set(key, { label: previous.label, credits: null });
        conflicts.add(key); context.partial = true;
      } else if (!previous || (previous.credits === null && credits !== null)) values.set(key, { label, credits });
    }
  }
  if (!recognized) return empty;
  return {
    summaryAvailability: 'available',
    earnedCreditsSubtotal: values.get('subtotal')?.credits ?? null,
    requiredGraduationCredits: values.get('graduationRequired')?.credits ?? null,
    categories: [...CATEGORY_KEYS.values()].filter(key => values.has(key)).map(key => ({
      key, ...values.get(key), ...(key === 'micro' && nestedMicro ? { includedIn: 'generalNew' } : {}),
    })),
  };
}

function requiredCourses(root, context) {
  const container = root && byId(root, 'gradeMust');
  const title = titleOf(container, root, '必修科目', context);
  const unavailable = { availability: 'unavailable', title, rows: [] };
  if (!container) return unavailable;
  const rows = [];
  let found = false;
  for (const table of findAll(container, node => node.nodeName === 'table')) {
    const sourceRows = ownRows(table);
    const header = sourceRows.findIndex(row => {
      const cells = row.cells.map(cell => labelText(plainText(cell)));
      return cells.includes('應修年級') && cells.includes('應修學期') &&
        cells.some(value => /^(?:科目|課程)名稱$/.test(value)) && cells.includes('學期屬性') &&
        cells.some(value => /^學分(?:數)?$/.test(value));
    });
    if (header < 0) continue;
    found = true;
    const headers = sourceRows[header].cells.map(cell => labelText(plainText(cell)));
    const indexes = {
      grade: headers.indexOf('應修年級'), semester: headers.indexOf('應修學期'),
      name: headers.findIndex(value => /^(?:科目|課程)名稱$/.test(value)), termAttribute: headers.indexOf('學期屬性'),
      credits: headers.findIndex(value => /^學分(?:數)?$/.test(value)),
    };
    for (const row of sourceRows.slice(header + 1)) {
      if (isHeader(row.cells)) continue;
      if (EMPTY_COURSES.test(plainText(row.node).replace(/\s+/g, ''))) continue;
      if (row.cells.length !== headers.length) { context.partial = true; continue; }
      const name = plainText(row.cells[indexes.name], { excludeStatus: true });
      if (!name || name.length > 500) { context.partial = true; continue; }
      if (rows.length >= MAX_ROWS) { context.partial = true; break; }
      const credits = numeric(plainText(row.cells[indexes.credits]).replace(/學分\s*$/, '').trim());
      if (credits === null) context.partial = true;
      const state = readStatus(row.node);
      rows.push({ grade: textOf(row.cells[indexes.grade], context, 100), semester: textOf(row.cells[indexes.semester], context, 100),
        name, termAttribute: textOf(row.cells[indexes.termAttribute], context, 500), credits,
        status: state.status, statusText: bounded(state.statusText, 1000, context) });
    }
  }
  if (rows.length) return { availability: 'available', title, rows };
  if (explicitEmpty(container, EMPTY_COURSES)) return { availability: 'empty', title, rows: [] };
  if (found) context.partial = true;
  return unavailable;
}

function generalEducation(root, context) {
  return GENERAL_SECTIONS.map(([id, fallback]) => {
    const node = root && byId(root, id);
    const title = titleOf(node, root, fallback, context);
    if (!node) return { id, ...unavailableSection(title) };
    const tables = extractTables(node, context);
    const text = textOf(node, context, 40_000, { excludeTables: true });
    const hasRows = tables.some(table => table.rows.some(row => row.some(cell => cell && !EMPTY_GENERAL.test(cell.replace(/\s+/g, '')))));
    if (!hasRows && explicitEmpty(node, EMPTY_GENERAL)) return { id, availability: 'empty', title, text, tables: [] };
    if (!hasRows) return { id, ...unavailableSection(title) };
    return { id, availability: 'available', title, text, tables };
  });
}

function graduationConditions(root, context) {
  const title = titleOf(root, root, '畢業條件', context);
  const unavailable = { availability: 'unavailable', title, rows: [] };
  if (!root) return unavailable;
  const rows = [];
  for (const table of findAll(root, node => node.nodeName === 'table')) {
    const sourceRows = ownRows(table);
    const header = sourceRows.findIndex(row => {
      const cells = row.cells.map(cell => labelText(plainText(cell, { excludeTables: true })));
      return cells.includes('流水號') && cells.includes('項目名稱') && cells.includes('說明') &&
        cells.some(value => /狀態/.test(value)) && cells.includes('審核單位');
    });
    if (header < 0) continue;
    const headers = sourceRows[header].cells.map(cell => labelText(plainText(cell)));
    const indexes = { number: headers.indexOf('流水號'), name: headers.indexOf('項目名稱'),
      description: headers.indexOf('說明'), state: headers.findIndex(value => /狀態/.test(value)), reviewUnit: headers.indexOf('審核單位') };
    for (const row of sourceRows.slice(header + 1)) {
      if (isHeader(row.cells)) continue;
      if (row.cells.length !== headers.length) { context.partial = true; continue; }
      const name = plainText(row.cells[indexes.name]);
      if (!name || name.length > 500) { context.partial = true; continue; }
      if (rows.length >= MAX_ROWS) { context.partial = true; break; }
      const statusCell = row.cells[indexes.state];
      const state = readStatus(statusCell, plainText(statusCell));
      rows.push({ number: textOf(row.cells[indexes.number], context, 100), name,
        description: textOf(row.cells[indexes.description], context, 40_000, { excludeTables: true }),
        status: state.status, statusText: bounded(state.statusText, 2000, context),
        reviewUnit: textOf(row.cells[indexes.reviewUnit], context, 500),
        tables: extractTables(row.cells[indexes.description], context) });
    }
  }
  if (rows.length) return { availability: 'available', title, rows };
  if (explicitEmpty(root, /^(?:目前)?(?:尚無|無|查無)畢業條件(?:紀錄|資料)?[。.!！]?$/))
    return { availability: 'empty', title, rows: [] };
  return unavailable;
}

function auxiliary(root, kind, context) {
  const fallback = kind === 'minor' ? '輔系、雙主修' : '學程';
  const title = titleOf(root, root, fallback, context);
  if (!root) return unavailableSection(title);
  const empty = kind === 'minor'
    ? /^(?:目前)?尚無雙主修或輔系身[分份][。.!！]?$/
    : /^(?:目前)?尚無修習任何學程[。.!！]?$/;
  const text = textOf(root, context, 40_000, { excludeTables: true });
  if (explicitEmpty(root, empty)) return { availability: 'empty', title, text, tables: [] };
  const tables = extractTables(root, context);
  const matching = kind === 'minor' ? /輔系|雙主修/ : /學程/;
  if (!matching.test(plainText(root)) || !tables.some(table => table.rows.length)) return unavailableSection(title);
  return { availability: 'available', title, text, tables };
}

/**
 * Pure MYPU grade-review HTML projection. Identity/cohort must come from the
 * verified school config; this parser never authorizes a user, fetches a URL,
 * calculates earned credits, or interprets a light's colour as an outcome.
 * Failed/missing tabs are null. A completely unrecognized response returns null.
 */
function parsePuOfficialCreditAudit({ studentId, cohortYear, fetchedAt, tabs } = {}) {
  try {
    if (typeof studentId !== 'string' || !/^\d{7,10}$/.test(studentId) ||
        !(cohortYear === null || (typeof cohortYear === 'string' && /^\d{2,3}$/.test(cohortYear))) ||
        typeof fetchedAt !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(fetchedAt) ||
        !Number.isFinite(Date.parse(fetchedAt)) || new Date(fetchedAt).toISOString() !== fetchedAt ||
        !tabs || typeof tabs !== 'object' || Array.isArray(tabs)) return null;
    const context = { partial: false };
    const first = page(tabs[1]);
    const report = {
      kind: 'pu-official-credit-audit', version: 1, source: 'pu_mypu_grade_review', officialAudit: true,
      studentId, cohortYear, fetchedAt, partial: false,
      ...summary(first, context), requiredCourses: requiredCourses(first, context),
      generalEducation: generalEducation(first, context),
      graduationConditions: graduationConditions(page(tabs[3]), context),
      minorDoubleMajor: auxiliary(page(tabs[2]), 'minor', context), programs: auxiliary(page(tabs[4]), 'program', context),
    };
    const sections = [report.requiredCourses, ...report.generalEducation, report.graduationConditions,
      report.minorDoubleMajor, report.programs];
    if (report.summaryAvailability === 'unavailable' && sections.every(section => section.availability === 'unavailable')) return null;
    report.partial = context.partial || cohortYear === null || report.summaryAvailability === 'unavailable' ||
      report.earnedCreditsSubtotal === null || report.requiredGraduationCredits === null ||
      report.categories.some(row => row.credits === null) || sections.some(section => section.availability === 'unavailable');
    if (Buffer.byteLength(JSON.stringify(report), 'utf8') > MAX_REPORT_BYTES) return null;
    return report;
  } catch {
    return null;
  }
}

module.exports = { parsePuOfficialCreditAudit };
