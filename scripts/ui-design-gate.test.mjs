import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import {
  checkAddedCopy,
  checkAddedCss,
  checkAddedHelperCopy,
  checkGlobalUiFoundation,
  checkTodayWelcomeFocusStyles,
  withoutCssComments,
} from './ui-design-gate.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');

test('the real nuni global stylesheet keeps shared font, focus and motion guarantees', () => {
  const css = readFileSync(resolve(root, 'apps/web/src/app/globals.css'), 'utf8');
  assert.deepEqual(checkGlobalUiFoundation(css), []);
});

test('the diff checker catches new transition: all, including multiline declarations', () => {
  const diff = [
    'diff --git a/apps/web/src/app/new.module.css b/apps/web/src/app/new.module.css',
    '--- /dev/null',
    '+++ b/apps/web/src/app/new.module.css',
    '@@ -0,0 +1,5 @@',
    '+.button {',
    '+  transition:',
    '+    all 200ms ease;',
    '+  opacity: 1;',
    '+}',
  ].join('\n');
  assert.deepEqual(checkAddedCss(diff), [
    'apps/web/src/app/new.module.css:2: new CSS must not use transition: all',
  ]);
});

test('deletions, comments, and unrelated file changes are not failures', () => {
  const diff = [
    'diff --git a/apps/web/src/a.css b/apps/web/src/a.css',
    '--- a/apps/web/src/a.css',
    '+++ b/apps/web/src/a.css',
    '@@ -1 +1,2 @@',
    '-  transition: all 200ms ease;',
    '+/* transition: all is a bad pattern */',
    '+  transition: opacity 200ms ease;',
    'diff --git a/apps/mobile/src/a.tsx b/apps/mobile/src/a.tsx',
    '--- a/apps/mobile/src/a.tsx',
    '+++ b/apps/mobile/src/a.tsx',
    '@@ -1 +1 @@',
    '+const message = "transition: all";',
  ].join('\n');
  assert.deepEqual(checkAddedCss(diff), []);
});

test('a missing keyboard focus ring is reported', () => {
  const good = [
    ':root { --font-ui: sans-serif; }',
    'html, body { overflow-x: clip; }',
    'body { font-family: var(--font-ui); }',
    ':where(button, input, textarea, select, summary, a):focus-visible { outline: 3px solid var(--focus-ring); }',
    '@media (prefers-reduced-motion: reduce) { * { transition-duration: 0.01ms; } }',
  ].join('\n');
  assert.deepEqual(checkGlobalUiFoundation(good), []);
  assert.match(checkGlobalUiFoundation(good.replace(':focus-visible', ':focus'))[0], /focus/i);
});

test('comments cannot satisfy or trigger a stylesheet rule', () => {
  assert.equal(
    withoutCssComments('/* transition: all */\ntransition: opacity 140ms;').includes(
      'transition: all',
    ),
    false,
  );
  assert.deepEqual(
    checkAddedCss('+++ b/apps/web/src/a.css\n@@ -0,0 +1 @@\n+/* transition: all 2s; */'),
    [],
  );
});

test('first-use homepage focus remains visible in the real component stylesheet', () => {
  const css = readFileSync(
    resolve(root, 'apps/web/src/components/today/TodayWelcome.module.css'),
    'utf8',
  );
  assert.deepEqual(checkTodayWelcomeFocusStyles(css), []);
});

test('the design gate rejects clipped or absent keyboard focus in first-use hero', () => {
  const safe = [
    '.welcome { display: grid; border-radius: 20px; }',
    '.welcome a:focus-visible { outline: 3px solid var(--focus-ring); outline-offset: 3px; }',
  ].join('\n');
  assert.deepEqual(checkTodayWelcomeFocusStyles(safe), []);

  const clipped = safe.replace('border-radius: 20px;', 'overflow: hidden;');
  assert.match(checkTodayWelcomeFocusStyles(clipped)[0], /clip focus/);

  const hiddenRing = safe.replace('3px solid var(--focus-ring)', 'none');
  assert.match(checkTodayWelcomeFocusStyles(hiddenRing)[0], /keyboard focus ring/);
});

test('brand treatments use the shared theme rather than legacy purple', () => {
  const css = withoutCssComments(
    readFileSync(resolve(root, 'apps/web/src/app/globals.css'), 'utf8'),
  );
  // The legacy violet must not come back anywhere in the global stylesheet.
  assert.doesNotMatch(
    css,
    /rgba\(\s*88\s*,\s*86\s*,\s*214\s*,/i,
    'globals.css must not use legacy violet',
  );
  assert.doesNotMatch(css, /#5856d6\b/i, 'globals.css must not use legacy violet');
  // Every brand-tinted treatment derives from the theme brand, so a custom
  // accent recolors primary actions, tints, selection and the focus ring together.
  const declarations = {
    '--accent-soft': /--accent-soft\s*:([^;]*);/,
    '--focus-ring': /--focus-ring\s*:([^;]*);/,
    '--selection': /--selection\s*:([^;]*);/,
  };
  for (const [name, pattern] of Object.entries(declarations)) {
    const match = css.match(pattern);
    assert.ok(match, name + ' must exist');
    assert.match(match[1], /var\(--brand\)/, name + ' must derive from the theme brand');
  }
  const selection = css.match(/::selection\s*\{([^}]*)\}/);
  assert.ok(selection, '::selection must exist');
  assert.match(selection[1], /var\(--selection\)/, '::selection must use the brand-derived tint');
  const primary = css.match(/\.btn\.primary,\s*\.btn-primary\s*\{([^}]*)\}/);
  assert.ok(primary, '.btn.primary must exist');
  assert.match(
    primary[1],
    /background\s*:\s*var\(--brand\)/,
    '.btn.primary must use the theme brand',
  );
});

test('the copy checker flags new captions, disclaimers, AI labels and emoji in UI source', () => {
  const diff = [
    'diff --git a/apps/web/src/components/Row.tsx b/apps/web/src/components/Row.tsx',
    '--- a/apps/web/src/components/Row.tsx',
    '+++ b/apps/web/src/components/Row.tsx',
    '@@ -1,0 +1,6 @@',
    '+<small>可直接瀏覽</small>',
    "+<p>匯入資料不代表學校紀錄。</p>",
    "+<h2>AI 建議先開啟</h2>",
    "+<Text>📍 {room}</Text>",
    '+<span>{service.name}</span>',
    '+// 以學校公告為準 is fine inside a comment',
  ].join('\n');
  assert.deepEqual(checkAddedCopy(diff), [
    'apps/web/src/components/Row.tsx:1: new UI copy adds per-row access caption',
    'apps/web/src/components/Row.tsx:2: new UI copy adds hedging disclaimer ("不代表…")',
    'apps/web/src/components/Row.tsx:3: new UI copy adds AI-branded label',
    'apps/web/src/components/Row.tsx:4: new UI copy adds emoji used as an icon',
  ]);
});

test('the copy checker ignores tests, removed lines, non-UI files and explicit allowances', () => {
  const diff = [
    'diff --git a/apps/mobile/src/__tests__/Row.test.tsx b/apps/mobile/src/__tests__/Row.test.tsx',
    '+++ b/apps/mobile/src/__tests__/Row.test.tsx',
    '@@ -1,0 +1 @@',
    "+expect(view.queryByText('可直接瀏覽')).toBeNull();",
    'diff --git a/apps/mobile/src/screens/Row.tsx b/apps/mobile/src/screens/Row.tsx',
    '+++ b/apps/mobile/src/screens/Row.tsx',
    '@@ -1,2 +1,1 @@',
    '-<Text>儲存在此裝置</Text>',
    "+<Text>{legal}</Text> {/* ui-copy-allow: quoted policy text */}",
    'diff --git a/docs/a.md b/docs/a.md',
    '+++ b/docs/a.md',
    '@@ -1,0 +1 @@',
    '+不代表',
  ].join('\n');
  assert.deepEqual(checkAddedCopy(diff), []);
});

function addedTsx(file, lines, start = 1) {
  return [
    'diff --git a/' + file + ' b/' + file,
    '--- a/' + file,
    '+++ b/' + file,
    '@@ -0,0 +' + start + ',' + lines.length + ' @@',
    ...lines.map((line) => '+' + line),
  ].join('\n');
}

test('new grey helper copy under a feature is rejected on web and mobile', () => {
  const diff = [
    addedTsx(
      'apps/mobile/src/screens/Print.tsx',
      [
        '<EntryRow title="校內列印" subtitle="送出前會先確認檔案與份數" onPress={open} />',
        '<DetailScreen',
        "  subtitle={ready ? '依據你的課表整理' : undefined}",
        '/>',
        '<Text style={s.note}>登入後才會顯示</Text>',
      ],
      10,
    ),
    addedTsx('apps/web/src/app/print/page.tsx', [
      '<p className={styles.description}>資料來自學校公告</p>',
      '<small>僅供參考</small>',
      '<Card description={`${campus} · 資料來自學校`} />',
    ]),
  ].join('\n');
  assert.deepEqual(checkAddedHelperCopy(diff), [
    'apps/mobile/src/screens/Print.tsx:10: new subtitle copy adds a grey helper line; keep the title or use a tag',
    'apps/mobile/src/screens/Print.tsx:12: new subtitle copy adds a grey helper line; keep the title or use a tag',
    'apps/mobile/src/screens/Print.tsx:14: new helper-styled text (note) adds a grey annotation',
    'apps/web/src/app/print/page.tsx:1: new helper-styled text (description) adds a grey annotation',
    'apps/web/src/app/print/page.tsx:2: new <small> note adds a grey annotation',
    'apps/web/src/app/print/page.tsx:3: new description copy adds a grey helper line; keep the title or use a tag',
  ]);
});

test('names, data-driven subtitles, tags, tests and documented exceptions pass', () => {
  const diff = [
    addedTsx('apps/mobile/src/screens/Career.tsx', [
      '<DetailScreen title="職涯" subtitle={school.name}>',
      '<EntryRow title="線上儲值" tag="未開放" static />',
      '<EntryRow title="助理權限" hint="逐項開關助理動作" onPress={open} />',
      '{/* ui-gate: allow-helper-copy 車輛位置不是即時資料 */}',
      '<Section title={route.name} subtitle="非即時車輛位置">',
      "const subtitleText = '說明';",
    ]),
    addedTsx('apps/mobile/src/__tests__/Career.test.tsx', [
      'render(<EntryRow title="x" subtitle="測試用說明" />);',
    ]),
    addedTsx('apps/web/src/app/x/page.test.tsx', ['<p className={styles.description}>測試</p>']),
    addedTsx('apps/web/src/features/x/__fixtures__/base/Panel.tsx', ['<small>測試基準</small>']),
    addedTsx('apps/web/src/app/x/page.tsx', [
      '<span className={styles.tag} aria-hidden="true">未開放</span>',
      '<span id={id} className={styles.srOnly}>{description}</span>',
      '<Card subtitle="Beta" />',
    ]),
  ].join('\n');
  assert.deepEqual(checkAddedHelperCopy(diff), []);
});

test('removed helper copy and unchanged context lines are not failures', () => {
  const diff = [
    'diff --git a/apps/mobile/src/a.tsx b/apps/mobile/src/a.tsx',
    '--- a/apps/mobile/src/a.tsx',
    '+++ b/apps/mobile/src/a.tsx',
    '@@ -4,2 +4,1 @@',
    '-<EntryRow title="列印" subtitle="送出前會先確認" onPress={open} />',
    '+<EntryRow title="列印" onPress={open} />',
    ' <Text style={s.note}>既有說明</Text>',
  ].join('\n');
  assert.deepEqual(checkAddedHelperCopy(diff), []);
});

test('inline grey prose and differently named helper styles are rejected', () => {
  const diff = addedTsx('apps/mobile/src/screens/Help.tsx', [
    '<Text style={{ color: theme.colors.muted, lineHeight: 21 }}>',
    '  此頁不會直接建立出席紀錄。',
    '</Text>',
    '<Text style={adminStyles.mutedNote}>若你是管理員，請用管理員帳號登入。</Text>',
    '<Text style={s.noteText}>參考用</Text>',
    '<p className={styles.muted}>資料每天早上八點自動更新一次。</p>',
  ]);
  assert.deepEqual(checkAddedHelperCopy(diff), [
    'apps/mobile/src/screens/Help.tsx:1: new grey prose adds an annotation; keep only data, state or errors',
    'apps/mobile/src/screens/Help.tsx:4: new helper-styled text (mutedNote) adds a grey annotation',
    'apps/mobile/src/screens/Help.tsx:5: new helper-styled text (noteText) adds a grey annotation',
    'apps/mobile/src/screens/Help.tsx:6: new grey prose adds an annotation; keep only data, state or errors',
  ]);
});

test('grey styling of data, state and English text is allowed', () => {
  const diff = addedTsx('apps/mobile/src/screens/Grades.tsx', [
    '<Text style={{ color: theme.colors.muted }}>{formatUpdatedAt(updatedAt)}</Text>',
    "<Text style={{ color: theme.colors.textSecondary }}>{`${course.code} · ${course.teacher}`}</Text>",
    '<Text style={{ color: theme.colors.text }}>本學期成績</Text>',
    '<p className={styles.muted}>GPA</p>',
    '<p className={styles.muted}>尚未選擇學校。</p>',
    '<Text style={{ color: theme.colors.muted, fontSize: 13 }}>標題 *</Text>',
    '<Text style={{ color: theme.colors.muted }}>開始：{formatDate(startedAt)}</Text>',
    '<TextInput placeholder="搜尋" style={{ color: theme.colors.muted }} />',
  ]);
  assert.deepEqual(checkAddedHelperCopy(diff), []);
});

test('rewording or re-indenting existing helper copy is not new copy, growing it is', () => {
  const edit = (before, after) =>
    [
      'diff --git a/apps/web/src/a.tsx b/apps/web/src/a.tsx',
      '--- a/apps/web/src/a.tsx',
      '+++ b/apps/web/src/a.tsx',
      '@@ -10,1 +10,1 @@',
      '-' + before,
      '+' + after,
    ].join('\n');
  const long = '<p className={styles.note}>點名進行中，請等老師結束點名後再回來核定缺席或請假。</p>';
  const short = '  <p className={styles.note}>點名進行中，結束後才能核定缺席或請假。</p>';
  assert.deepEqual(checkAddedHelperCopy(edit(long, short)), []);
  assert.deepEqual(checkAddedHelperCopy(edit(short, long)), [
    'apps/web/src/a.tsx:10: new helper-styled text (note) adds a grey annotation',
  ]);
  assert.deepEqual(checkAddedHelperCopy(edit('<p>標題</p>', short)), [
    'apps/web/src/a.tsx:10: new helper-styled text (note) adds a grey annotation',
  ]);
});

test('screen-reader copy via srOnly, describedby and accessibilityHint is allowed', () => {
  const diff = addedTsx('apps/web/src/components/Row.tsx', [
    '<Link aria-labelledby={nameId} aria-describedby={accessId}>',
    '  <strong id={nameId}>失物招領</strong>',
    '  <small id={accessId} className={styles.srOnly}>需登入 Google 帳號</small>',
    '</Link>',
    '<p id="service-search-help" className={styles.srOnly}>輸入服務名稱或想做的事，按 Enter 查看結果。</p>',
    '<span id={descriptionId} className={styles.srOnly}>確認後只會存成個人備忘</span>',
    '<button accessibilityLabel="失物招領" accessibilityHint="需登入 Google 帳號" />',
    '<SectionHeading title="學校帳號通知" description="選擇要接收的內容，儲存到目前的學校帳號。" />',
    '<Toggle label="存成宿舍報修備忘" description="確認後只會存成個人備忘" />',
    '<Text accessibilityLiveRegion="polite" style={s.resultCaption}>{matches.length} 所學校</Text>',
  ]);
  assert.deepEqual(checkAddedHelperCopy(diff), []);
  assert.deepEqual(checkAddedCopy(diff), []);
});
