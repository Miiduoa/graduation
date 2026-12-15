'use strict';

const { parsePuOfficialCreditAudit } = require('./puOfficialCreditAudit');
const { decodePuOfficialCreditAudit } = require('../generated/shared/puOfficialCreditAudit');

// Synthetic records and amounts. Structure follows the observed MYPU page;
// no student record, name, course or personal credit value is copied here.
const ID = '000000001';
const YEAR = '119';
const TIME = '2027-02-03T04:05:06.000Z';
const light = value => `<span class="grade-light" title="${value}" aria-hidden="true"></span><span class="visually-hidden">${value}</span>`;
function overview() {
  return `<section id="gradeSummary"><h2>修習學分累計</h2>
    <div class="grade-summary-items">
      <span class="grade-summary-item">【必修】：7.25學分</span>
      <span class="grade-summary-item">【選修】：2.5學分</span>
      <span class="grade-summary-item">【外系選修】：1.25學分</span>
      <span class="grade-summary-item">【通識-六大學群】：4學分</span>
      <span class="grade-summary-item">【通識-四大向度】：6學分 <small>【微學分】：0.5學分</small></span>
    </div>
    <div class="grade-summary-total">【小計(成績及格取得之學分，不等於畢業學分)】：<strong>19.75</strong>
      【畢業應修總學分】：137.5 【輔雙】：0學分</div>
  </section>`;
}
function firstTab() {
  return `${overview()}
    <div class="table-responsive"><table id="gradeMust">
      <caption class="grade-caption">尚缺科目</caption>
      <thead><tr><th>應修年級</th><th>應修學期</th><th>科目名稱</th><th>學期屬性</th><th>學分</th></tr></thead>
      <tbody>
        <tr><td>1</td><td>上</td><td>${light('缺修')}合成必修甲</td><td>學期課</td><td>1.25</td></tr>
        <tr><td>1</td><td>下</td><td>${light('通過')}合成替代課乙</td><td>學期課</td><td>2.5</td></tr>
        <tr><td>2</td><td>上</td><td>${light('修習中')}合成在修課丙</td><td>學期課</td><td>0.75</td></tr>
        <tr><td>2</td><td>下</td><td>${light('免修')}合成免修課丁</td><td>學期課</td><td>0</td></tr>
      </tbody>
    </table></div>
    <table id="gradeGenDetail"><caption>合成通識已修明細</caption>
      <thead><tr><th>科目名稱</th><th>學分</th></tr></thead>
      <tbody><tr><td>合成通識甲</td><td>1.5</td></tr></tbody>
    </table>
    <table id="gradeGenDims"><caption>合成舊制入學年度規則<br>合成通識必修與向度</caption>
      <thead><tr><th>通識向度</th><th>學分</th><th colspan="2">科目名稱</th></tr></thead>
      <tbody><tr><td>合成向度甲</td><td>1.5</td><td>合成舊制必修</td><td>${light('通過')}</td></tr></tbody>
      <thead><tr><th colspan="4">合成四向度修習情形</th></tr>
        <tr><th>通識向度</th><th>至少應修學分</th><th>取得學分</th><th>備註</th></tr></thead>
      <tbody><tr><td>合成向度甲</td><td>2.5</td><td>1.5</td><td rowspan="2">合成共用規則</td></tr>
        <tr><td>合成向度乙</td><td>3.5</td><td>0</td></tr></tbody>
    </table>
    <table id="gradeGenNew"><caption>合成新制入學年度規則</caption>
      <thead><tr><th>科目名稱</th><th>要求</th></tr></thead>
      <tbody><tr><td>合成新制課程</td><td>另依此表要求</td></tr></tbody>
      <thead><tr><th colspan="3">合成新制學分分項</th></tr>
        <tr><th>類別</th><th>應修學分</th><th>取得學分</th></tr></thead>
      <tbody><tr><td>合成類別</td><td>5.5</td><td>2.5</td></tr></tbody>
    </table>
    <table id="gradeGenNow"><caption>修習中通識科目</caption>
      <thead><tr><th>學期</th><th>科目名稱</th><th>學分</th></tr></thead>
      <tbody><tr><td>1191</td><td>合成在修通識</td><td>0.5</td></tr></tbody>
    </table>`;
}
function thirdTab() {
  return `<h2>合成畢業條件</h2><div class="table-responsive mb-3">
    <table class="table table-sm table-bordered align-middle grade-frame grade-cond">
      <thead><tr><th>流水號</th><th>項目名稱</th><th>說明</th><th>狀態/功能按鈕</th><th>審核單位</th></tr></thead>
      <tbody><tr><td>1</td><th scope="row">合成門檻甲</th><td>合成條件說明
        <table class="grade-cond-inner"><thead><tr><th>佐證項目</th><th>內容</th></tr></thead>
          <tbody><tr><td>合成佐證甲</td><td>合成條件值</td></tr></tbody>
          <thead><tr><th>其他項目</th><th>說明</th></tr></thead>
          <tbody><tr><td>合成佐證乙</td><td>合成補充文字</td></tr></tbody></table>
      </td><td>審核結果：<button data-target="fixture-private-target">送出審核</button></td><td>合成審核單位甲</td></tr>
      <tr><td>2</td><th scope="row">合成門檻乙</th><td>合成直接條件</td><td>${light('通過')}</td><td>合成審核單位乙</td></tr></tbody>
    </table></div>`;
}
function input(patch = {}) {
  return { studentId: ID, cohortYear: YEAR, fetchedAt: TIME, tabs: {
    1: firstTab(), 2: '<div class="alert">尚無雙主修或輔系身份</div>',
    3: thirdTab(), 4: '<div class="alert">尚無修習任何學程</div>',
  }, ...patch };
}
const parse = patch => parsePuOfficialCreditAudit(input(patch));
const withTab = (tab, html) => ({ ...input().tabs, [tab]: html });

describe('MYPU official credit-audit display projection', () => {
  test('reads school subtotal and required total independently, without summing categories or course weights', () => {
    const report = parse();
    expect(report).toMatchObject({ kind: 'pu-official-credit-audit', version: 1,
      source: 'pu_mypu_grade_review', officialAudit: true, studentId: ID, cohortYear: YEAR, fetchedAt: TIME,
      partial: false, summaryAvailability: 'available', earnedCreditsSubtotal: 19.75, requiredGraduationCredits: 137.5 });
    expect(report.categories).toEqual([
      { key: 'required', label: '必修', credits: 7.25 },
      { key: 'elective', label: '選修', credits: 2.5 },
      { key: 'externalElective', label: '外系選修', credits: 1.25 },
      { key: 'generalOld', label: '通識-六大學群', credits: 4 },
      { key: 'generalNew', label: '通識-四大向度', credits: 6 },
      { key: 'micro', label: '微學分', credits: 0.5, includedIn: 'generalNew' },
      { key: 'minorDouble', label: '輔雙', credits: 0 },
    ]);
    expect(decodePuOfficialCreditAudit(report)).toEqual(report);
  });

  test('preserves explicit statuses including a passed replacement course within the missing-course table', () => {
    const report = parse();
    expect(report.requiredCourses).toMatchObject({ availability: 'available', title: '尚缺科目' });
    expect(report.requiredCourses.rows.map(row => [row.name, row.credits, row.status, row.statusText])).toEqual([
      ['合成必修甲', 1.25, 'missing', '缺修'], ['合成替代課乙', 2.5, 'passed', '通過'],
      ['合成在修課丙', 0.75, 'in_progress', '修習中'], ['合成免修課丁', 0, 'waived', '免修'],
    ]);
  });

  test('keeps each cohort table and in-progress section separate, with each thead bound to its own rows', () => {
    const sections = parse().generalEducation;
    expect(sections.map(section => section.id)).toEqual(['gradeGenDetail', 'gradeGenDims', 'gradeGenNew', 'gradeGenNow']);
    const old = sections.find(section => section.id === 'gradeGenDims');
    expect(old.title).toBe('合成舊制入學年度規則 合成通識必修與向度');
    expect(old.tables).toEqual([
      { caption: old.title, columns: ['通識向度', '學分', '科目名稱', '科目名稱'],
        rows: [['合成向度甲', '1.5', '合成舊制必修', '通過']] },
      { caption: '合成四向度修習情形', columns: ['通識向度', '至少應修學分', '取得學分', '備註'], rows: [
        ['合成向度甲', '2.5', '1.5', '合成共用規則'], ['合成向度乙', '3.5', '0', '合成共用規則'],
      ] },
    ]);
    expect(sections.find(section => section.id === 'gradeGenNew').tables[1]).toMatchObject({
      columns: ['類別', '應修學分', '取得學分'], rows: [['合成類別', '5.5', '2.5']],
    });
    expect(sections.find(section => section.id === 'gradeGenNow').tables[0].rows).toEqual([['1191', '合成在修通識', '0.5']]);
  });

  test('does not promote nested description headings into outer conditions or turn a blank review result into failure', () => {
    const report = parse();
    expect(report.graduationConditions.rows).toHaveLength(2);
    expect(report.graduationConditions.rows[0]).toEqual({ number: '1', name: '合成門檻甲', description: '合成條件說明',
      status: 'unknown', statusText: '審核結果：', reviewUnit: '合成審核單位甲', tables: [
        { caption: '', columns: ['佐證項目', '內容'], rows: [['合成佐證甲', '合成條件值']] },
        { caption: '', columns: ['其他項目', '說明'], rows: [['合成佐證乙', '合成補充文字']] },
      ] });
    expect(report.graduationConditions.rows[1].status).toBe('passed');
    expect(JSON.stringify(report)).not.toContain('fixture-private-target');
    expect(JSON.stringify(report)).not.toContain('送出審核');
  });

  test('distinguishes explicit empty minor/program sections from unavailable tabs', () => {
    expect(parse().minorDoubleMajor).toMatchObject({ availability: 'empty', tables: [] });
    expect(parse().programs).toMatchObject({ availability: 'empty', tables: [] });
    const report = parse({ tabs: withTab(4, null) });
    expect(report.programs).toMatchObject({ availability: 'unavailable', text: '', tables: [] });
    expect(report.partial).toBe(true);
    expect(report.earnedCreditsSubtotal).toBe(19.75);
  });

  test.each([null, '', '<p>系統維護中</p>', '<form><div><input type="password" value="fixture-secret"></div></form>',
    '<p>請重新登入</p>', '<h1>其他服務</h1>'])('keeps an unreadable condition tab unknown: %s', html => {
    const report = parse({ tabs: withTab(3, html) });
    expect(report).toMatchObject({ partial: true, summaryAvailability: 'available', earnedCreditsSubtotal: 19.75 });
    expect(report.graduationConditions).toMatchObject({ availability: 'unavailable', rows: [] });
    expect(decodePuOfficialCreditAudit(report)).toEqual(report);
  });

  test.each(['', '未提供', '-1', 'Infinity', '1e2', '0x10', '1/2', '0.123'])('does not convert unknown or malformed credit %s into zero', value => {
    const report = parse({ tabs: withTab(1, firstTab().replace('【必修】：7.25學分', `【必修】：${value}學分`)) });
    expect(report.categories.find(category => category.key === 'required').credits).toBeNull();
    expect(report.partial).toBe(true);
    expect(report.earnedCreditsSubtotal).toBe(19.75);
  });

  test('preserves explicit zero subtotal and does not use missing courses or categories as its fallback', () => {
    const zero = parse({ tabs: withTab(1, firstTab().replace('<strong>19.75</strong>', '<strong>0</strong>')) });
    expect(zero.earnedCreditsSubtotal).toBe(0);
    const unknown = parse({ tabs: withTab(1, firstTab().replace('<strong>19.75</strong>', '<strong>未提供</strong>')) });
    expect(unknown.earnedCreditsSubtotal).toBeNull();
    expect(unknown.partial).toBe(true);
  });

  test('keeps a contradictory repeated category unknown even when another copy repeats the first value', () => {
    const html = firstTab().replace('【選修】：2.5學分', '【必修】：8.25學分 【必修】：7.25學分 【選修】：2.5學分');
    const report = parse({ tabs: withTab(1, html) });
    expect(report.categories.find(category => category.key === 'required').credits).toBeNull();
    expect(report.partial).toBe(true);
  });

  test('never determines status from light colour or the section name', () => {
    const html = firstTab().replace(light('缺修'), '<span class="grade-light text-success" style="color:green"></span>');
    const course = parse({ tabs: withTab(1, html) }).requiredCourses.rows[0];
    expect(course).toMatchObject({ name: '合成必修甲', status: 'unknown', statusText: '' });
  });

  test('ignores hidden values, executable markup and credential fields', () => {
    const html = firstTab().replace('【必修】：7.25學分',
      '<span hidden>【必修】：999學分 fixture-hidden</span>【必修】：7.25學分<script>fixtureExecutable()</script><input value="fixture-private-cookie">');
    const report = parse({ tabs: withTab(1, html) });
    expect(report.categories.find(category => category.key === 'required').credits).toBe(7.25);
    expect(JSON.stringify(report)).not.toMatch(/fixture-hidden|fixtureExecutable|fixture-private-cookie|<script|<input/);
  });

  test('leaves the overview unavailable for a successful HTTP-shaped response without its recognized summary', () => {
    const report = parse({ tabs: withTab(1, '<h1>學分試算</h1><p>暫無可辨識內容</p>') });
    expect(report).toMatchObject({ summaryAvailability: 'unavailable', earnedCreditsSubtotal: null,
      requiredGraduationCredits: null, categories: [], partial: true });
    expect(parse({ tabs: { 1: '<h1>其他服務</h1>', 2: null, 3: null, 4: null } })).toBeNull();
  });

  test('does not infer the applicable year from student identity and retains a missing year as partial', () => {
    expect(parse({ cohortYear: null })).toMatchObject({ cohortYear: null, partial: true });
  });

  test.each([{ studentId: 's000000001' }, { studentId: 'another-person' }, { cohortYear: 119 },
    { fetchedAt: '2027-02-30T04:05:06.000Z' }, { fetchedAt: 'not-a-time' }, { tabs: [] }])('rejects malformed input metadata %j', patch => {
    expect(parse(patch)).toBeNull();
  });

  test('rejects oversized HTML without producing a successful empty report', () => {
    expect(parse({ tabs: { 1: 'x'.repeat(4 * 1024 * 1024 + 1), 2: null, 3: null, 4: null } })).toBeNull();
  });
});

describe('shared official credit-audit contract', () => {
  test('creates an independent display projection with no credentials or raw data extensions', () => {
    const report = parse();
    const decoded = decodePuOfficialCreditAudit(report);
    report.requiredCourses.rows[0].name = 'changed-after-decoding';
    report.generalEducation[0].tables[0].rows[0][0] = 'changed-after-decoding';
    expect(decoded.requiredCourses.rows[0].name).toBe('合成必修甲');
    expect(decoded.generalEducation[0].tables[0].rows[0][0]).toBe('合成通識甲');
    expect(decodePuOfficialCreditAudit({ ...parse(), cookies: { secret: 'fixture-secret' } })).toBeNull();
  });

  test.each([
    report => { report.version = 2; }, report => { report.source = 'derived-from-grade-rows'; },
    report => { report.officialAudit = false; }, report => { report.earnedCreditsSubtotal = '19.75'; },
    report => { report.requiredGraduationCredits = -1; }, report => { report.requiredCourses.rows[0].credits = NaN; },
    report => { report.requiredCourses.rows[0].status = 'green'; }, report => { report.categories.push(report.categories[0]); },
    report => { report.categories[0].includedIn = 'generalNew'; }, report => { report.generalEducation.push(report.generalEducation[0]); },
    report => { report.minorDoubleMajor.tables = report.generalEducation[0].tables; },
    report => { report.summaryAvailability = 'empty'; },
  ])('rejects a malformed or misleading wire payload %#', mutate => {
    const report = parse(); mutate(report);
    expect(decodePuOfficialCreditAudit(report)).toBeNull();
  });

  test('cannot claim completeness when a primary school amount is unknown', () => {
    const report = parse(); report.earnedCreditsSubtotal = null; report.partial = false;
    expect(decodePuOfficialCreditAudit(report)).toMatchObject({ earnedCreditsSubtotal: null, partial: true });
  });

  test('keeps tab, line feed and carriage return and rejects other ASCII controls', () => {
    const allowed = parse();
    allowed.generalEducation[0].tables[0].rows[0][0] = '合成通識甲\t第二欄\n第三行\r';
    expect(decodePuOfficialCreditAudit(allowed)).toEqual(allowed);
    for (const char of ['\u0000', '\u0008', '\u000b', '\u000c', '\u000e', '\u001f', '\u007f']) {
      const report = parse();
      report.generalEducation[0].tables[0].rows[0][0] = `合成通識甲${char}`;
      expect(decodePuOfficialCreditAudit(report)).toBeNull();
    }
  });
});
