// 仿靜宜大學校務系統版面的課表樣本與標準答案。
// 這些是依靜宜節次表（第 1–13 節）與常見校務系統版型重建的樣本，不是真實學生截圖。
// 真實截圖請放在 scripts/import-ai/pu-eval/real/（不進版控），run.mjs 會一併評測。

export const PERIODS = [
  ['08:10', '09:00'], ['09:10', '10:00'], ['10:10', '11:00'], ['11:10', '12:00'],
  ['13:10', '14:00'], ['14:10', '15:00'], ['15:10', '16:00'], ['16:10', '17:00'],
  ['17:10', '18:00'], ['18:05', '18:55'], ['19:00', '19:50'], ['19:55', '20:45'], ['20:50', '21:40'],
];
const DAY = ['一', '二', '三', '四', '五', '六', '日'];

/** 一位資管系學生的一學期課程；day 1=星期一。 */
export const COURSES = [
  { title: '英文（二）', teacher: '陳美玲', room: '主顧205', day: 1, start: 1, end: 2, code: 'GE1021', credits: 2 },
  { title: '程式設計（二）', teacher: '林建宏', room: '資訊301', day: 1, start: 6, end: 8, code: 'IM1203', credits: 3 },
  { title: '管理學', teacher: '張志豪', room: '任垣206', day: 2, start: 2, end: 3, code: 'IM1101', credits: 2 },
  { title: '系統分析與設計', teacher: '黃淑芬', room: '資訊401', day: 2, start: 5, end: 6, code: 'IM2305', credits: 2 },
  { title: '日文（一）', teacher: '佐藤健', room: '靜安103', day: 2, start: 10, end: 11, code: 'LA2011', credits: 2 },
  { title: '統計學（一）', teacher: '吳俊賢', room: '任垣210', day: 3, start: 3, end: 4, code: 'IM2101', credits: 3 },
  { title: '服務學習（二）', teacher: '李欣怡', room: '主顧101', day: 3, start: 7, end: 7, code: 'SL1002', credits: 0 },
  { title: '微積分', teacher: '王國華', room: '格倫105', day: 4, start: 1, end: 2, code: 'MA1001', credits: 3 },
  { title: '體育', teacher: '劉家豪', room: '體育館', day: 4, start: 5, end: 6, code: 'PE1002', credits: 0 },
  { title: '資料庫管理', teacher: '王志明', room: '資訊302', day: 5, start: 2, end: 4, code: 'IM2201', credits: 3 },
  { title: '哲學與人生', teacher: '蔡宗翰', room: '伯鐸117', day: 5, start: 7, end: 8, code: 'GE2105', credits: 2 },
];

export const gold = (courses = COURSES) =>
  courses.map(({ title, teacher, room, day, start, end }) => ({
    title, teacher, location: room, dayOfWeek: day, startPeriod: start, endPeriod: end,
  }));

const css = `
  * { box-sizing: border-box; }
  body { margin: 0; padding: 24px; background: #fff; color: #222; font-family: "Noto Sans CJK TC", "Noto Sans TC", "PingFang TC", "Microsoft JhengHei", sans-serif; }
  h1 { font-size: 20px; margin: 0 0 6px; }
  .info { font-size: 14px; margin: 0 0 12px; color: #333; }
  table { border-collapse: collapse; }
  th, td { border: 1px solid #9aa3ad; text-align: center; vertical-align: middle; }
`;

const cellAt = (courses, day, period) => courses.find((c) => c.day === day && c.start <= period && period <= c.end);

/** 版型 A：電腦版 e 校園個人課表。節次｜時間｜星期一…星期日，每節重複列出課程，格內三行。 */
function portalGrid({ days = 7, headerStyle = 'full', timeColumn = true, fontSize = 13, cellWidth = 118, courses = COURSES } = {}) {
  const head = Array.from({ length: days }, (_, i) => headerStyle === 'full' ? `星期${DAY[i]}` : DAY[i]);
  const rows = PERIODS.map(([from, to], index) => {
    const period = index + 1;
    const label = timeColumn ? `<td>${period}</td><td class="t">${from}<br>${to}</td>` : `<td>第${period}節<br><span class="t">${from}~${to}</span></td>`;
    const cells = head.map((_, d) => {
      const course = cellAt(courses, d + 1, period);
      return course ? `<td class="c">${course.title}<br>${course.teacher}<br>${course.room}</td>` : '<td></td>';
    });
    return `<tr>${label}${cells.join('')}</tr>`;
  });
  return `<style>${css}
    td, th { padding: 6px 4px; font-size: ${fontSize}px; line-height: 1.35; }
    th { background: #e9eef3; font-weight: 600; }
    td.c { width: ${cellWidth}px; background: #fdf6e3; }
    td.t { font-size: ${fontSize - 1}px; color: #444; }
  </style>
  <h1>115學年度第1學期 個人課表</h1>
  <p class="info">學號：411012345　姓名：王小明　系級：資訊管理學系二年級</p>
  <table><tr><th>節次</th>${timeColumn ? '<th>時間</th>' : ''}${head.map((h) => `<th>${h}</th>`).join('')}</tr>${rows.join('')}</table>`;
}

/** 版型 B：合併儲存格（rowspan），課程色塊，表頭只有「一 二 三」。 */
function mergedGrid({ courses = COURSES } = {}) {
  const colors = ['#dcecf9', '#e5f3e1', '#fbe9d7', '#efe3f6', '#f8e0e4'];
  const skip = new Set();
  const rows = PERIODS.map(([from, to], index) => {
    const period = index + 1;
    const cells = [];
    for (let d = 1; d <= 5; d++) {
      if (skip.has(`${d}:${period}`)) continue;
      const course = cellAt(courses, d, period);
      if (course) {
        for (let p = course.start + 1; p <= course.end; p++) skip.add(`${d}:${p}`);
        const color = colors[courses.indexOf(course) % colors.length];
        cells.push(`<td rowspan="${course.end - course.start + 1}" style="background:${color}">${course.title}<br>${course.room}<br>${course.teacher}</td>`);
      } else cells.push('<td></td>');
    }
    return `<tr><td>${period}<br><span class="t">${from}</span></td>${cells.join('')}</tr>`;
  });
  return `<style>${css}
    td, th { padding: 6px; font-size: 14px; line-height: 1.4; min-width: 120px; height: 44px; }
    th { background: #2f5d50; color: #fff; }
    .t { font-size: 12px; color: #555; }
  </style>
  <h1>我的課表</h1>
  <table><tr><th>節</th>${['一', '二', '三', '四', '五'].map((h) => `<th>${h}</th>`).join('')}</tr>${rows.join('')}</table>`;
}

/** 版型 C：選課結果清單。 */
function courseList({ courses = COURSES } = {}) {
  const rows = courses.map((c) => {
    const when = c.start === c.end ? `(${DAY[c.day - 1]})${c.start}` : `(${DAY[c.day - 1]})${c.start}-${c.end}`;
    return `<tr><td>${c.code}</td><td class="l">${c.title}</td><td>${c.credits}</td><td>${c.credits ? '必' : '選'}</td><td>${c.teacher}</td><td>${when}</td><td>${c.room}</td><td>選上</td></tr>`;
  });
  return `<style>${css}
    td, th { padding: 7px 10px; font-size: 14px; }
    td.l { text-align: left; }
    th { background: #eef2ee; }
  </style>
  <h1>115學年度第1學期 選課結果</h1>
  <p class="info">學號：411012345　姓名：王小明</p>
  <table><tr><th>課程代碼</th><th>課程名稱</th><th>學分</th><th>必選修</th><th>授課教師</th><th>上課時間</th><th>教室</th><th>狀態</th></tr>${rows.join('')}</table>`;
}

/** 版型 D：沒有格線的 App 風格週課表（色塊、節次在左、只到第 11 節）。 */
function blockGrid({ courses = COURSES } = {}) {
  const top = 48, rowH = 58, left = 70, colW = 150;
  const blocks = courses.filter((c) => c.day <= 5 && c.end <= 11).map((c, i) => {
    const colors = ['#d6e9dd', '#dde7f4', '#f4e6d6', '#ece0f2'];
    return `<div class="b" style="left:${left + (c.day - 1) * colW + 4}px;top:${top + (c.start - 1) * rowH + 3}px;height:${(c.end - c.start + 1) * rowH - 6}px;background:${colors[i % 4]}"><b>${c.title}</b><span>${c.room}</span></div>`;
  });
  const labels = PERIODS.slice(0, 11).map(([from], i) =>
    `<div class="p" style="top:${top + i * rowH + 8}px">${i + 1}<small>${from}</small></div>`);
  const heads = ['一', '二', '三', '四', '五'].map((d, i) =>
    `<div class="h" style="left:${left + i * colW}px;width:${colW}px">週${d}</div>`);
  return `<style>${css}
    body { padding: 0; background: #f5f6f1; }
    .w { position: relative; width: ${left + colW * 5 + 10}px; height: ${top + rowH * 11 + 10}px; }
    .h { position: absolute; top: 12px; text-align: center; font-size: 15px; font-weight: 600; }
    .p { position: absolute; left: 10px; width: 50px; text-align: center; font-size: 15px; color: #333; }
    .p small { display: block; font-size: 11px; color: #666; }
    .b { position: absolute; width: ${colW - 8}px; border-radius: 10px; padding: 8px; font-size: 14px; display: flex; flex-direction: column; gap: 4px; color: #1f2a24; }
    .b span { font-size: 13px; color: #445; }
  </style><div class="w">${heads.join('')}${labels.join('')}${blocks.join('')}</div>`;
}

const fiveDay = COURSES.filter((c) => c.day <= 5);
const blockCourses = fiveDay.filter((c) => c.end <= 11);

/** id, html, viewport, gold, encoding. */
export const SAMPLES = [
  { id: 'portal-desktop', html: portalGrid(), viewport: { width: 1280, height: 900 }, gold: gold() },
  { id: 'portal-short-header', html: portalGrid({ days: 5, headerStyle: 'short', timeColumn: false }), viewport: { width: 1100, height: 900 }, gold: gold(fiveDay) },
  { id: 'portal-jpeg-scaled', html: portalGrid(), viewport: { width: 1280, height: 900 }, scale: 0.8, jpeg: 70, gold: gold() },
  { id: 'portal-phone', html: portalGrid({ days: 5, fontSize: 11, cellWidth: 60 }), viewport: { width: 390, height: 844 }, deviceScaleFactor: 3, gold: gold(fiveDay) },
  { id: 'merged-cells', html: mergedGrid(), viewport: { width: 1000, height: 900 }, gold: gold(fiveDay).map(({ teacher, ...row }) => ({ ...row, teacher })) },
  { id: 'course-list', html: courseList(), viewport: { width: 1100, height: 700 }, gold: gold() },
  { id: 'app-blocks', html: blockGrid(), viewport: { width: 900, height: 760 }, gold: gold(blockCourses).map(({ teacher, ...row }) => row) },
];
