import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const globalStyles = 'apps/web/src/app/globals.css';

export function withoutCssComments(source) {
  return source.replace(/\/\*[\s\S]*?\*\//g, (comment) => comment.replace(/[^\n]/g, ' '));
}

export function checkGlobalUiFoundation(source) {
  const css = withoutCssComments(source);
  const issues = [];
  if (!/--font-ui\s*:/.test(css) || !/\bfont-family\s*:\s*var\(--font-ui\)\s*;/.test(css)) {
    issues.push(globalStyles + ': the shared UI font must be a design token');
  }
  const focus = css.match(/:where\([^)]*\):focus-visible\s*\{([^}]*)\}/m);
  if (!focus || !/\boutline\s*:\s*3px\s+solid\s+var\(--focus-ring\)/.test(focus[1])) {
    issues.push(globalStyles + ': keyboard focus must retain a visible ring');
  }
  if (!/@media\s*\(\s*prefers-reduced-motion\s*:\s*reduce\s*\)/.test(css)) {
    issues.push(globalStyles + ': reduced-motion preference must remain supported');
  }
  if (/\btransition\s*:\s*all(?=[\s;,])/i.test(css)) {
    issues.push(globalStyles + ': replace transition: all with explicit properties');
  }
  return issues;
}


const welcomeStyles = 'apps/web/src/components/today/TodayWelcome.module.css';

export function checkTodayWelcomeFocusStyles(source) {
  const css = withoutCssComments(source);
  const issues = [];
  const root = css.match(/(?:^|\})\s*\.welcome\s*\{([^}]*)\}/m);
  if (!root || /\boverflow(?:-x|-y)?\s*:\s*(?:hidden|clip)\b/i.test(root[1])) {
    issues.push(welcomeStyles + ': first-use hero must not clip focus outlines');
  }
  const focus = css.match(/\.welcome\s+a:focus-visible\s*\{([^}]*)\}/m);
  if (!focus || !/\boutline\s*:\s*3px\s+solid\s+var\(--focus-ring\)\s*;/i.test(focus[1])) {
    issues.push(welcomeStyles + ': first-use links must retain a keyboard focus ring');
  }
  return issues;
}

export function checkAddedCss(diff) {
  const issues = [];
  let file = null;
  let nextLine = 0;
  let added = [];

  function flush() {
    if (file && file.startsWith('apps/web/') && file.endsWith('.css') && added.length) {
      const source = withoutCssComments(added.map((entry) => entry.text).join('\n'));
      const forbidden = /\btransition\s*:\s*all(?=[\s;,])/gi;
      for (const match of source.matchAll(forbidden)) {
        const offset = (source.slice(0, match.index).match(/\n/g) || []).length;
        const line = added[Math.min(offset, added.length - 1)].line;
        issues.push(file + ':' + line + ': new CSS must not use transition: all');
      }
    }
    added = [];
  }

  for (const row of diff.split('\n')) {
    if (row.startsWith('+++ ')) {
      flush();
      file = row.startsWith('+++ b/') ? row.slice(6) : null;
    } else if (row.startsWith('@@ ')) {
      flush();
      const match = row.match(/\+(\d+)/);
      nextLine = match ? Number(match[1]) : 0;
    } else if (row.startsWith('+') && !row.startsWith('+++')) {
      added.push({ text: row.slice(1), line: nextLine });
      nextLine += 1;
    } else if (row.startsWith(' ')) {
      flush();
      nextLine += 1;
    } else {
      flush();
    }
  }
  flush();
  return issues;
}

const helperCopyAllow = 'ui-gate: allow-helper-copy';
const cjk = /[㐀-鿿豈-﫿]/;
const helperClass =
  /^(?:sub(?:title|line)|desc(?:ription)?|hint|helper|help(?:Text)?|note|footnote|caption|lead|intro(?:duction)?|explainer|disclaimer|blurb|tagline|rowDetail)$|^(?:note|hint|help|caption|description|subtitle|footnote|helper|muted)(?:Text|Note|Line)$|(?:Subtitle|Description|Hint|Helper|Note|Footnote|Disclaimer)$/;
const greyStyle =
  /\bcolor\s*:\s*[\w$.]*\.(?:muted|textSecondary|textMuted|textTertiary|secondaryText|subtle)\b|\b(?:className|style)=\{[^}]*\.(?:muted|subtle|faint|dim|secondary)\b/;

function openingTagEnd(source, start) {
  let depth = 0;
  let quote = null;
  for (let index = start; index < source.length; index += 1) {
    const char = source[index];
    if (quote) {
      if (char === quote && source[index - 1] !== '\\') quote = null;
    } else if (char === '"' || char === "'" || char === '`') {
      quote = char;
    } else if (char === '{') {
      depth += 1;
    } else if (char === '}') {
      depth -= 1;
    } else if (char === '>' && depth === 0) {
      return index;
    }
  }
  return -1;
}

function isProductTsx(file) {
  return (
    /^apps\/(?:web|mobile)\/src\/.+\.tsx$/.test(file) &&
    !/(?:^|\/)__(?:tests|fixtures|mocks)__\//.test(file) &&
    !/\.(?:test|spec|stories)\.tsx$/.test(file)
  );
}

function quotedCjk(source) {
  for (const match of source.matchAll(/'(?:[^'\\\n]|\\.)*'|"(?:[^"\\\n]|\\.)*"|`(?:[^`\\]|\\.)*`/g)) {
    const text = match[0].replace(/\$\{[^}]*\}/g, '');
    if (cjk.test(text)) return true;
  }
  return false;
}

function propValue(source, start) {
  const first = source[start];
  if (first === '"' || first === "'") {
    const end = source.indexOf(first, start + 1);
    return source.slice(start, end === -1 ? undefined : end + 1);
  }
  if (first !== '{') return '';
  let depth = 0;
  for (let index = start; index < source.length; index += 1) {
    if (source[index] === '{') depth += 1;
    if (source[index] === '}') {
      depth -= 1;
      if (depth === 0) return source.slice(start, index + 1);
    }
  }
  return source.slice(start);
}

function containingOpenTag(source, offset) {
  const start = source.lastIndexOf('<', offset);
  if (start < 0) return '';
  const end = openingTagEnd(source, start + 1);
  return end === -1 ? source.slice(start) : source.slice(start, end + 1);
}

function isScreenReaderSurface(tag) {
  return /\.srOnly\b/.test(tag) || /\baccessibilityHint\s*=/.test(tag);
}

function isEntryRowProp(tag) {
  const name = tag.match(/^<([A-Za-z][\w.]*)/)?.[1] ?? '';
  return !/(?:Heading|Toggle|Switch)$/.test(name);
}

function cjkCount(text) {
  return (text.match(/[㐀-鿿]/g) || []).length;
}

/**
 * Feature entries show a name and icon. New TSX must not bring back the grey
 * explanatory line under each entry: literal subtitle/description props,
 * helper-styled text, or <small> notes. Screen-reader copy (`.srOnly`,
 * `aria-describedby` targets, `accessibilityHint`) is allowed. Opt out with
 * `ui-gate: allow-helper-copy` and a reason.
 */
function scanHelperCopy(source) {
  const found = [];
  const flag = (offset, kind, message) => found.push({ offset, kind, message });
  for (const match of source.matchAll(/\b(subtitle|description)=/g)) {
    const tag = containingOpenTag(source, match.index);
    if (isScreenReaderSurface(tag) || !isEntryRowProp(tag)) continue;
    const value = propValue(source, match.index + match[0].length);
    if (quotedCjk(value)) {
      flag(
        match.index,
        'prop',
        'new ' + match[1] + ' copy adds a grey helper line; keep the title or use a tag',
      );
    }
  }
  for (const match of source.matchAll(/\b(?:className|style)=\{\[?\s*[A-Za-z_$][\w$]*\.([A-Za-z]+)/g)) {
    if (!helperClass.test(match[1])) continue;
    const tag = containingOpenTag(source, match.index);
    if (isScreenReaderSurface(tag)) continue;
    flag(match.index, 'style', 'new helper-styled text (' + match[1] + ') adds a grey annotation');
  }
  for (const match of source.matchAll(/<small\b[^>]*>/g)) {
    if (isScreenReaderSurface(match[0])) continue;
    const inner = source.slice(match.index + match[0].length).match(/^[^<]*/)?.[0] ?? '';
    if (cjk.test(inner)) flag(match.index, 'small', 'new <small> note adds a grey annotation');
  }
  for (const match of source.matchAll(/<(?:Text|p|span|div)\b/g)) {
    const end = openingTagEnd(source, match.index + 1);
    if (end === -1 || source[end - 1] === '/') continue;
    const attributes = source.slice(match.index, end);
    if (isScreenReaderSurface(attributes)) continue;
    const prose = source.slice(end + 1).match(/^[^<{]*/)[0].trim();
    const length = cjkCount(prose);
    const sentence = length >= 10 && (/[。；！？]/.test(prose) || length >= 14);
    if (greyStyle.test(attributes) && cjk.test(prose) && sentence) {
      flag(match.index, 'prose', 'new grey prose adds an annotation; keep only data, state or errors');
    }
  }
  return found;
}

export function checkAddedHelperCopy(diff) {
  const issues = [];
  let file = null;
  let nextLine = 0;
  let added = [];
  let removed = [];

  function flush() {
    const found = [];
    if (file && isProductTsx(file) && added.length) {
      const allowed = new Set();
      added.forEach((entry, index) => {
        if (entry.text.includes(helperCopyAllow)) {
          allowed.add(index);
          allowed.add(index + 1);
        }
      });
      const source = added.map((entry) => entry.text).join('\n');
      // Rewording or re-indenting helper copy that already existed in the same
      // hunk is not new copy, as long as the edit does not make it longer.
      const before = removed.join('\n');
      const existingKinds = new Set(scanHelperCopy(before).map((entry) => entry.kind));
      const notLonger = cjkCount(source) <= cjkCount(before);
      const seen = new Set();
      for (const entry of scanHelperCopy(source)) {
        const index = (source.slice(0, entry.offset).match(/\n/g) || []).length;
        const line = added[Math.min(index, added.length - 1)].line;
        if (allowed.has(index) || seen.has(line + entry.message)) continue;
        if (notLonger && existingKinds.has(entry.kind)) continue;
        seen.add(line + entry.message);
        found.push({ line, message: entry.message });
      }
    }
    found.sort((a, b) => a.line - b.line);
    for (const entry of found) issues.push(file + ':' + entry.line + ': ' + entry.message);
    added = [];
    removed = [];
  }

  for (const row of diff.split('\n')) {
    if (row.startsWith('+++ ')) {
      flush();
      file = row.startsWith('+++ b/') ? row.slice(6) : null;
    } else if (row.startsWith('@@ ')) {
      flush();
      const match = row.match(/\+(\d+)/);
      nextLine = match ? Number(match[1]) : 0;
    } else if (row.startsWith('+')) {
      added.push({ text: row.slice(1), line: nextLine });
      nextLine += 1;
    } else if (row.startsWith('-') && !row.startsWith('--- ')) {
      if (added.length) flush();
      removed.push(row.slice(1));
    } else if (row.startsWith(' ')) {
      flush();
      nextLine += 1;
    } else {
      flush();
    }
  }
  flush();
  return issues;
}

function isScreenReaderCopyLine(text, previous) {
  const window = (previous || []).concat(text).join('\n');
  return (
    /\.srOnly\b/.test(window) ||
    /\bsrOnly\b/.test(window) ||
    /\baccessibilityHint\b/.test(window)
  );
}

// Interface copy rules (docs/design/CAMPUS_ONE_INTERFACE.md): entries show a name,
// not a grey caption; no standing disclaimers; no filler copy or emoji icons.
// Only added lines are checked, so existing screens are cleaned up gradually.
const COPY_RULES = [
  [/不代表/, 'hedging disclaimer ("不代表…")'],
  [/不會(?:寫入|同步|上傳|直接|自動)/, 'reassurance disclaimer ("不會…")'],
  [/以[^。，、\s"'`]{1,12}為準/, 'hedging disclaimer ("以…為準")'],
  [/可直接瀏覽|儲存在此裝置|僅存於此|存在這台裝置/, 'per-row access caption'],
  [/先確認再送出|送出前可以修改|檢查後再送出/, 'standing composer disclaimer'],
  [/AI\s*(?:建議|理解|正在|暫時)|用\s*(?:雲端\s*)?AI\s/, 'AI-branded label'],
  [/繼續加油|好好休息|從這裡開始|快速開始/, 'filler copy'],
  [/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/u, 'emoji used as an icon'],
];

export function checkAddedCopy(diff) {
  const issues = [];
  let file = null;
  let nextLine = 0;
  let recentAdded = [];
  for (const row of diff.split('\n')) {
    if (row.startsWith('+++ ')) {
      file = row.startsWith('+++ b/') ? row.slice(6) : null;
      recentAdded = [];
      continue;
    }
    if (row.startsWith('@@ ')) {
      const match = row.match(/\+(\d+)/);
      nextLine = match ? Number(match[1]) : 0;
      recentAdded = [];
      continue;
    }
    const checked =
      file &&
      /^apps\/(?:web|mobile)\/src\/.+\.tsx$/.test(file) &&
      !/(?:\.test\.tsx$|\/__tests__\/)/.test(file);
    if (row.startsWith('+') && !row.startsWith('+++')) {
      const text = row.slice(1);
      const trimmed = text.trim();
      const comment = trimmed.startsWith('//') || trimmed.startsWith('*') || trimmed.startsWith('/*');
      if (
        checked &&
        !comment &&
        !text.includes('ui-copy-allow') &&
        !isScreenReaderCopyLine(text, recentAdded)
      ) {
        for (const [pattern, label] of COPY_RULES) {
          if (pattern.test(text)) issues.push(file + ':' + nextLine + ': new UI copy adds ' + label);
        }
      }
      recentAdded.push(text);
      if (recentAdded.length > 3) recentAdded.shift();
      nextLine += 1;
    } else if (row.startsWith(' ')) {
      recentAdded = [];
      nextLine += 1;
    }
  }
  return issues;
}

function run() {
  const css = readFileSync(resolve(root, globalStyles), 'utf8');
  const problems = checkGlobalUiFoundation(css);
  const welcome = readFileSync(resolve(root, welcomeStyles), 'utf8');
  problems.push(...checkTodayWelcomeFocusStyles(welcome));
  const baseIndex = process.argv.indexOf('--base');
  if (baseIndex !== -1) {
    const base = process.argv[baseIndex + 1];
    if (!base || base.startsWith('-')) throw new Error('Missing Git base for --base');
    const diff = execFileSync(
      'git',
      ['diff', '--no-ext-diff', '--unified=0', base, 'HEAD', '--', 'apps/web/src', 'apps/mobile/src'],
      { cwd: root, encoding: 'utf8', maxBuffer: 32 * 1024 * 1024 },
    );
    problems.push(...checkAddedCss(diff), ...checkAddedCopy(diff), ...checkAddedHelperCopy(diff));
  }
  if (problems.length) {
    for (const issue of problems) console.error('[nuni UI] ' + issue);
    process.exitCode = 1;
  } else {
    console.log('[nuni UI] Foundation, changed CSS, interface copy and helper copy checks passed.');
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  run();
}
