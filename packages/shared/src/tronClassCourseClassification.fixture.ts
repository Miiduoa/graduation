/** Sanitized PU TronClass `/api/my-courses` shape: names and structure only. */

export const PU_TRONCLASS_CURRENT_SEMESTER = {
  id: 68,
  name: '1151',
  code: '115-1',
} as const;

export const PU_TRONCLASS_CURRENT_ACADEMIC_YEAR = {
  code: 115,
  id: 17,
} as const;

const currentCourse = (name: string, credit: string) => ({
  name,
  semester: PU_TRONCLASS_CURRENT_SEMESTER,
  credit,
  academic_year: PU_TRONCLASS_CURRENT_ACADEMIC_YEAR,
  classroom_schedule: null,
  timetables: [] as const,
  start_date: '2026-09-14',
  end_date: '2027-01-03',
  course_type: 1,
  status: 'ongoing',
});

const space = (name: string, startDate: string) => ({
  name,
  semester: null,
  academic_year: null,
  classroom_schedule: null,
  timetables: [] as const,
  start_date: startDate,
  status: 'ongoing',
});

/** Nine current-term courses. Credits 2+3+3+3+3+1+2+2+2 = 21. */
export const PU_TRONCLASS_CURRENT_COURSES = [
  currentCourse('藝術經典與美學素養', '2.0'),
  currentCourse('智慧互動設計實務', '3.0'),
  currentCourse('資訊安全技術應用實務', '3.0'),
  currentCourse('統計學(一)', '3.0'),
  currentCourse('資料庫系統實作', '3.0'),
  currentCourse('資管生涯講座', '1.0'),
  currentCourse('專案實作(二)', '2.0'),
  currentCourse('職場簡報技巧', '2.0'),
  currentCourse('旅遊英語與文化', '2.0'),
] as const;

export const PU_TRONCLASS_NON_COURSE_SPACES = [
  space('115-1 旅遊英語與文化 文化認知前後測', '2026-08-31'),
  space('115(1) 學生學習社群', '2026-08-20'),
  space('112-2 英文(二)重要通知', '2024-01-15'),
  space('112 業師教學影片', '2023-09-01'),
  space('112-1 英文(一)自學', '2023-09-01'),
  space('112 大一英文分級測驗', '2023-08-01'),
  space('ICDL 教學影片', '2023-02-01'),
  space('109(1) 營養代謝', '2022-01-15'),
  space('109 教師研習', '2022-01-01'),
] as const;

export const PU_TRONCLASS_ONGOING_MY_COURSES = [
  ...PU_TRONCLASS_CURRENT_COURSES,
  ...PU_TRONCLASS_NON_COURSE_SPACES,
];
