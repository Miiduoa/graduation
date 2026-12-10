/**
 * 學伴 — Study Buddy Engine
 *
 * 目前實際有的資料來源，以及各自能說的話：
 *   - 課程名冊（玩課雲）：只知道某位同學出現在哪幾門課的名冊。名冊同學的配對
 *     就只列這些課，不計分，也不拿使用者自己的課表、成績替對方推估強項或空堂。
 *   - 示範配對：虛構的同學，只給示範帳號與示範模式，才有分數、互補科目與共同空堂，
 *     並一律標示 isSample。
 *   - 自己的學習檔案：由本機快取的課表與成績整理，不離開裝置。
 *   - 讀書會：只存在這台裝置，依帳號分開存放。
 *
 * 課程評價已移到 services/campusCourseReviews。
 */

import AsyncStorage from '@react-native-async-storage/async-storage';
import { getAnyCachedCourses, getAnyCachedGrades, getAnyCachedTCCourses } from './puDataCache';
import { getCachedClassmates, getCachedCourseRelations } from './postLoginDataRouter';
import { getScopedStorageKey } from './scopedStorage';
import { isTestAccount } from './testSeedData';
import type { PostLoginEngineBootstrap } from './postLoginBootstrapStore';
import type { PUCourse } from './puDirectScraper';

// ─── Types ───────────────────────────────────────────────

export type StudyProfile = {
  /** 配對用的識別碼。課程名冊給的是 TronClass 成員編號，不是 App 帳號。 */
  userId: string;
  /**
   * 這位同學的 App 帳號 uid。只有資料來源能確認帳號時才填；
   * 課程名冊與示範資料都沒有，因此無法私訊。
   */
  accountUid?: string;
  /** 沒有真實名冊時補上的示範資料，不是實際同學。 */
  isSample?: boolean;
  displayName: string;
  department: string;
  courses: string[]; // course names
  strengths: string[]; // subjects they're good at
  weaknesses: string[]; // subjects they need help with
  availableSlots: TimeSlot[]; // free time slots
  studyStyle: StudyStyle;
  isPublic: boolean; // opted into matching
  lastActive: number;
};

export type StudyStyle = {
  preferGroup: boolean; // prefers group study
  preferQuiet: boolean; // prefers quiet environments
  preferOnline: boolean; // open to online study
  preferTeaching: boolean; // likes teaching others
  preferLearning: boolean; // wants to learn from others
};

export type TimeSlot = {
  dayOfWeek: number; // 1-7 (Mon-Sun)
  startHour: number; // 0-23
  endHour: number;
};

export type BuddyMatch = {
  userId: string;
  /** 可開啟私訊的 App 帳號 uid；資料來源無法確認帳號時為 null。 */
  accountUid: string | null;
  /** 這筆配對是示範資料，不是實際同學。 */
  isSample: boolean;
  displayName: string;
  /** 只有示範配對有系所；名冊不提供，名冊同學是空字串。 */
  department: string;
  /**
   * 0-100。只有示範配對計分；名冊同學除了同修哪些課以外沒有任何資料，
   * 不替對方推估，所以是 null。
   */
  matchScore: number | null;
  matchReasons: MatchReason[];
  reasons: string[];
  /** 名冊同學：對方確實出現在名冊裡的課程（可能為空：只知道是同班，不知道是哪一門）。 */
  sharedCourses: string[];
  complementarySubjects: ComplementaryPair[];
  complementaryPairs: ComplementaryPair[];
  commonFreeSlots: TimeSlot[];
  commonTimeSlots: { day: string; time: string }[];
  /** 與 matchScore 相同，只有示範配對才有。 */
  compatibility: 'excellent' | 'good' | 'fair' | null;
};

export type MatchReason = {
  type: 'shared_course' | 'complementary' | 'schedule' | 'style' | 'department';
  description: string;
  weight: number;
};

export type ComplementaryPair = {
  subject: string;
  yourLevel: 'strong' | 'average' | 'weak';
  theirLevel: 'strong' | 'average' | 'weak';
  benefit: string;
};

export type StudyGroup = {
  id: string;
  name: string;
  courseName: string;
  courseCode: string;
  members: StudyGroupMember[];
  maxMembers: number;
  meetingSchedule: TimeSlot[];
  location: string;
  style: 'collaborative' | 'tutorial' | 'discussion' | 'practice';
  createdAt: number;
  isActive: boolean;
};

export type StudyGroupMember = {
  userId: string;
  displayName: string;
  role: 'organizer' | 'member';
  joinedAt: number;
};

const DAY_LABELS = ['', '週一', '週二', '週三', '週四', '週五', '週六', '週日'];

function formatTimeSlot(slot: TimeSlot): { day: string; time: string } {
  return {
    day: DAY_LABELS[slot.dayOfWeek] ?? `週${slot.dayOfWeek}`,
    time: `${String(slot.startHour).padStart(2, '0')}:00-${String(slot.endHour).padStart(2, '0')}:00`,
  };
}

// ─── Storage Keys ───────────────────────────────────────

/** 讀書會依帳號分開存放（scopedStorage），登出時會和其他本機資料一起清除。 */
const GROUPS_FEATURE = 'study_buddy_groups_v1';

/**
 * 舊版的存放位置：整台裝置共用一份，換帳號會看到前一個人建立的讀書會。
 * 只在搬移時讀取；登出時由 scopedStorage 的清單一併清除。
 */
const LEGACY_GROUPS_KEY = '@study_buddy:groups';

function groupsKey(ownerUid: string): string {
  // 沒有帳號就沒有存放位置：空白的帳號會被換成所有人共用的位置，不能拿來存。
  if (!ownerUid.trim()) throw new Error('study groups need a signed-in account');
  return getScopedStorageKey(GROUPS_FEATURE, { uid: ownerUid, schoolId: null });
}

/**
 * 讀取時可能順便搬移舊資料，建立時要先讀再寫。一次只做一件，
 * 後寫的才不會用舊內容蓋掉先寫的。
 */
let groupQueue: Promise<unknown> = Promise.resolve();

function inGroupQueue<T>(task: () => Promise<T>): Promise<T> {
  const run = groupQueue.then(task);
  groupQueue = run.catch(() => undefined);
  return run;
}

// ─── Similarity Algorithms ──────────────────────────────

/** Jaccard Similarity: |A ∩ B| / |A ∪ B| */
function jaccardSimilarity(setA: Set<string>, setB: Set<string>): number {
  if (setA.size === 0 && setB.size === 0) return 0;
  let intersection = 0;
  for (const item of setA) {
    if (setB.has(item)) intersection++;
  }
  const union = setA.size + setB.size - intersection;
  return union > 0 ? intersection / union : 0;
}

/** Schedule overlap: find common free time slots */
function findCommonSlots(slotsA: TimeSlot[], slotsB: TimeSlot[]): TimeSlot[] {
  const common: TimeSlot[] = [];
  for (const a of slotsA) {
    for (const b of slotsB) {
      if (a.dayOfWeek !== b.dayOfWeek) continue;
      const start = Math.max(a.startHour, b.startHour);
      const end = Math.min(a.endHour, b.endHour);
      if (end - start >= 1) {
        common.push({ dayOfWeek: a.dayOfWeek, startHour: start, endHour: end });
      }
    }
  }
  return common;
}

/** Style compatibility score */
function styleCompatibility(a: StudyStyle, b: StudyStyle): number {
  let score = 0;
  let total = 0;

  // Teaching + Learning is a great match
  if (a.preferTeaching && b.preferLearning) {
    score += 2;
    total += 2;
  } else if (a.preferLearning && b.preferTeaching) {
    score += 2;
    total += 2;
  } else {
    total += 2;
  }

  // Same environment preference
  if (a.preferQuiet === b.preferQuiet) {
    score += 1;
    total += 1;
  } else {
    total += 1;
  }

  // Both open to group study
  if (a.preferGroup && b.preferGroup) {
    score += 1;
    total += 1;
  } else {
    total += 1;
  }

  // Online compatibility
  if (a.preferOnline === b.preferOnline) {
    score += 0.5;
    total += 0.5;
  } else {
    total += 0.5;
  }

  return total > 0 ? score / total : 0.5;
}

// ─── Profile Management ────────────────────────────────

/**
 * 從已有資料自動建立學習檔案
 */
export async function buildMyStudyProfile(
  userId = 'guest',
  displayName = '同學',
  department = '未設定系所',
): Promise<StudyProfile> {
  const [coursesResult, gradeResult] = await Promise.all([
    getAnyCachedCourses(),
    getAnyCachedGrades(),
  ]);

  const courses = coursesResult?.courses.map((c) => c.name) ?? [];

  // Determine strengths/weaknesses from grades
  const strengths: string[] = [];
  const weaknesses: string[] = [];

  if (gradeResult) {
    const categoryScores = new Map<string, number[]>();
    for (const grade of gradeResult.grades) {
      const score = typeof grade.score === 'number' ? grade.score : parseFloat(String(grade.score));
      if (isNaN(score)) continue;
      const category = categorizeCourseSimple(grade.courseName);
      const existing = categoryScores.get(category) ?? [];
      existing.push(score);
      categoryScores.set(category, existing);
    }

    for (const [cat, scores] of categoryScores) {
      const avg = scores.reduce((a, b) => a + b, 0) / scores.length;
      if (avg >= 80 && scores.length >= 2) strengths.push(cat);
      else if (avg < 65 && scores.length >= 2) weaknesses.push(cat);
    }
  }

  // Calculate free time slots from course schedule
  const availableSlots = calculateFreeSlots(coursesResult?.courses ?? []);

  const profile: StudyProfile = {
    userId,
    displayName,
    department,
    courses,
    strengths,
    weaknesses,
    availableSlots,
    studyStyle: {
      preferGroup: true,
      preferQuiet: true,
      preferOnline: false,
      preferTeaching: strengths.length > weaknesses.length,
      preferLearning: weaknesses.length > 0,
    },
    isPublic: true,
    lastActive: Date.now(),
  };

  // 檔案每次都由快取重新整理，不另外存一份：舊版存在裝置上的那份沒有人讀，
  // 換帳號後還會留著前一個人的姓名與課表。
  return profile;
}

function categorizeCourseSimple(name: string): string {
  if (/數學|統計|微積分/.test(name)) return '數理';
  if (/程式|資料|演算法|系統|網路/.test(name)) return '資訊';
  if (/英文|英語|語言/.test(name)) return '語言';
  if (/管理|經濟|行銷/.test(name)) return '商管';
  if (/通識|人文|藝術/.test(name)) return '通識';
  return '其他';
}

function calculateFreeSlots(courses: PUCourse[]): TimeSlot[] {
  const slots: TimeSlot[] = [];
  const busySlots = new Map<number, Set<number>>(); // day → set of busy hours

  for (const course of courses) {
    if (course.dayOfWeek === null) continue;
    const existing = busySlots.get(course.dayOfWeek) ?? new Set();
    for (const period of course.periods) {
      // Map period to approximate hour (period 1 = 8am, period 2 = 9am, etc.)
      const hour = period <= 4 ? period + 7 : period + 8;
      existing.add(hour);
    }
    busySlots.set(course.dayOfWeek, existing);
  }

  // Find 2+ hour free blocks on weekdays
  for (let day = 1; day <= 5; day++) {
    const busy = busySlots.get(day) ?? new Set();
    let freeStart: number | null = null;

    for (let hour = 8; hour <= 21; hour++) {
      if (!busy.has(hour)) {
        if (freeStart === null) freeStart = hour;
      } else {
        if (freeStart !== null && hour - freeStart >= 2) {
          slots.push({ dayOfWeek: day, startHour: freeStart, endHour: hour });
        }
        freeStart = null;
      }
    }
    if (freeStart !== null && 21 - freeStart >= 2) {
      slots.push({ dayOfWeek: day, startHour: freeStart, endHour: 21 });
    }
  }

  return slots;
}

// ─── Matching Algorithm ─────────────────────────────────

/**
 * 計算兩個學生的配對分數
 * 使用多因子加權評分
 */
function computeMatchScore(me: StudyProfile, other: StudyProfile): BuddyMatch {
  // 1. Course overlap (weight: 35%)
  const myCourses = new Set(me.courses);
  const otherCourses = new Set(other.courses);
  const courseSimilarity = jaccardSimilarity(myCourses, otherCourses);
  const sharedCourses = me.courses.filter((c) => otherCourses.has(c));

  // 2. Complementary strengths (weight: 25%)
  const complementaryPairs: ComplementaryPair[] = [];
  for (const weakness of me.weaknesses) {
    if (other.strengths.includes(weakness)) {
      complementaryPairs.push({
        subject: weakness,
        yourLevel: 'weak',
        theirLevel: 'strong',
        benefit: `${other.displayName} 擅長${weakness}，可以幫助你`,
      });
    }
  }
  for (const strength of me.strengths) {
    if (other.weaknesses.includes(strength)) {
      complementaryPairs.push({
        subject: strength,
        yourLevel: 'strong',
        theirLevel: 'weak',
        benefit: `你擅長${strength}，可以互相教學`,
      });
    }
  }
  const complementaryScore = Math.min(complementaryPairs.length / 3, 1);

  // 3. Schedule compatibility (weight: 20%)
  const commonSlots = findCommonSlots(me.availableSlots, other.availableSlots);
  const scheduleScore = Math.min(commonSlots.length / 3, 1);

  // 4. Study style compatibility (weight: 10%)
  const styleScore = styleCompatibility(me.studyStyle, other.studyStyle);

  // 5. Same department bonus (weight: 10%)
  const deptBonus = me.department === other.department ? 1 : 0;

  // Weighted sum
  const rawScore =
    courseSimilarity * 35 +
    complementaryScore * 25 +
    scheduleScore * 20 +
    styleScore * 10 +
    deptBonus * 10;

  const matchScore = Math.round(Math.min(rawScore, 100));

  // Match reasons
  const matchReasons: MatchReason[] = [];
  if (sharedCourses.length > 0) {
    matchReasons.push({
      type: 'shared_course',
      description: `共同修習 ${sharedCourses.length} 門課`,
      weight: courseSimilarity,
    });
  }
  if (complementaryPairs.length > 0) {
    matchReasons.push({
      type: 'complementary',
      description: `${complementaryPairs.length} 個互補科目`,
      weight: complementaryScore,
    });
  }
  if (commonSlots.length > 0) {
    matchReasons.push({
      type: 'schedule',
      description: `${commonSlots.length} 個共同空檔時段`,
      weight: scheduleScore,
    });
  }
  if (deptBonus > 0) {
    matchReasons.push({
      type: 'department',
      description: '同系所',
      weight: 1,
    });
  }

  let compatibility: BuddyMatch['compatibility'];
  if (matchScore >= 70) compatibility = 'excellent';
  else if (matchScore >= 40) compatibility = 'good';
  else compatibility = 'fair';

  return {
    userId: other.userId,
    accountUid: other.accountUid ?? null,
    isSample: other.isSample === true,
    displayName: other.displayName,
    department: other.department,
    matchScore,
    matchReasons,
    reasons: matchReasons.map((reason) => reason.description),
    sharedCourses,
    complementarySubjects: complementaryPairs,
    complementaryPairs,
    commonFreeSlots: commonSlots,
    commonTimeSlots: commonSlots.map(formatTimeSlot),
    compatibility,
  };
}

// ─── Mock Data for Demo ─────────────────────────────────

function generateMockProfiles(myProfile: StudyProfile): StudyProfile[] {
  const departments = ['資管系', '資工系', '會計系', '企管系', '應數系', '外文系'];
  const coursePool = [
    '程式設計',
    '資料結構',
    '演算法',
    '資料庫管理',
    '軟體工程',
    '統計學',
    '微積分',
    '線性代數',
    '英文',
    '日文',
    '管理學',
    '經濟學',
    '會計學',
    '通識-藝術欣賞',
    '體育',
    '作業系統',
    '網路概論',
    '人工智慧',
    '機器學習',
    '資訊安全',
  ];

  const names = [
    '小明',
    '小華',
    '阿德',
    '小美',
    '阿文',
    '小琳',
    '志豪',
    '雅婷',
    '建宏',
    '怡君',
    '家豪',
    '佳蓉',
  ];

  const profiles: StudyProfile[] = [];

  for (let i = 0; i < 12; i++) {
    // Make some profiles share courses with the user
    const sharedCount = Math.floor(Math.random() * 4);
    const userCourses = myProfile.courses.slice(0, sharedCount);
    const randomCourses = coursePool
      .filter((c) => !userCourses.includes(c))
      .sort(() => Math.random() - 0.5)
      .slice(0, 4 + Math.floor(Math.random() * 3));
    const courses = [...userCourses, ...randomCourses];

    const strengths = courses
      .slice(0, 2)
      .map((c) => categorizeCourseSimple(c))
      .filter((v, idx, arr) => arr.indexOf(v) === idx);
    const weaknesses = courses
      .slice(-2)
      .map((c) => categorizeCourseSimple(c))
      .filter((v, idx, arr) => arr.indexOf(v) === idx)
      .filter((w) => !strengths.includes(w));

    profiles.push({
      userId: `mock_${i}`,
      isSample: true,
      displayName: names[i] || `同學${i + 1}`,
      department: departments[i % departments.length],
      courses,
      strengths,
      weaknesses,
      availableSlots: [
        { dayOfWeek: 1 + (i % 5), startHour: 10 + (i % 4), endHour: 12 + (i % 4) },
        { dayOfWeek: 3 + (i % 3), startHour: 14 + (i % 3), endHour: 17 },
      ],
      studyStyle: {
        preferGroup: i % 2 === 0,
        preferQuiet: i % 3 !== 0,
        preferOnline: i % 4 === 0,
        preferTeaching: strengths.length > 0,
        preferLearning: weaknesses.length > 0,
      },
      isPublic: true,
      lastActive: Date.now() - Math.random() * 7 * 24 * 60 * 60 * 1000,
    });
  }

  return profiles;
}

// ─── Main Entry Points ──────────────────────────────────

export type StudyBuddyMatchOptions = {
  /**
   * 課程名冊不足時補上示範配對。只給示範帳號與示範模式使用；
   * 正式帳號不補，沒有名冊就回傳空清單，讀不到名冊就回報失敗。
   */
  includeSamples?: boolean;
};

/** 示範配對至少要這個分數才列出；名冊同學不計分，不受這個門檻影響。 */
const SAMPLE_MIN_SCORE = 15;

export type StudyBuddyRoster = {
  matches: BuddyMatch[];
  /**
   * 有課程的名冊沒有讀到（超過一次讀取的門數，或那一門讀取失敗）。
   * 這時名單可能少人，同修門數也可能比實際少，畫面不能寫成確定的數字。
   */
  partial: boolean;
};

/** 讀不到名冊是因為目前沒有玩課雲連線；重試沒有用，要重新連接。 */
export const ROSTER_NEEDS_CONNECTION = 'study-buddy/roster-needs-connection';

export function isRosterConnectionError(error: unknown): boolean {
  return (error as { code?: unknown } | null)?.code === ROSTER_NEEDS_CONNECTION;
}

/**
 * 取得學伴清單：先列課程名冊裡同修課程的同學（同修越多門越前面），
 * 示範帳號與示範模式在名冊不足三位時再補上示範配對。
 */
export async function getStudyBuddyRoster(
  userId = 'guest',
  displayName = '同學',
  department = '未設定系所',
  options: StudyBuddyMatchOptions = {},
): Promise<StudyBuddyRoster> {
  const includeSamples = options.includeSamples === true;

  let classmates: RosterClassmate[] = [];
  let partial = false;
  try {
    ({ classmates, partial } = await readRosterClassmates());
  } catch (e) {
    // 讀不到名冊不等於沒有同學：沒有示範資料可補時，交給畫面顯示失敗並重試。
    if (!includeSamples) throw e;
    console.log('[StudyBuddy] Roster unavailable, using samples:', e);
  }

  const ownIds = await readOwnRosterIds(userId);
  // 測試帳號的名冊是內建的種子資料，不是實際同學；種子同學的編號不一定看得出來，所以看的是登入的帳號。
  const seedRoster = isTestAccount(userId);
  const rosterMatches = classmates
    .filter((classmate) => !ownIds.has(classmate.id))
    .map((classmate) => toRosterMatch(classmate, seedRoster))
    .sort(compareRosterMatches);

  if (!includeSamples || rosterMatches.length >= 3) return { matches: rosterMatches, partial };

  const myProfile = await buildMyStudyProfile(userId, displayName, department);
  const sampleMatches = generateMockProfiles(myProfile)
    .map((profile) => computeMatchScore(myProfile, profile))
    .filter((match) => (match.matchScore ?? 0) > SAMPLE_MIN_SCORE)
    .sort((a, b) => (b.matchScore ?? 0) - (a.matchScore ?? 0));
  return { matches: [...rosterMatches, ...sampleMatches], partial };
}

/** 只要清單、不需要知道名冊完不完整時使用。 */
export async function getStudyBuddyMatches(
  userId = 'guest',
  displayName = '同學',
  department = '未設定系所',
  options: StudyBuddyMatchOptions = {},
): Promise<BuddyMatch[]> {
  return (await getStudyBuddyRoster(userId, displayName, department, options)).matches;
}

// ─── Course rosters ─────────────────────────────────────

/** 沒有預載的名冊時，逐門課讀取名冊的課程數上限。 */
const MAX_ROSTER_COURSES = 6;

/** 課程名冊裡的一位同學。名冊只給編號、姓名，以及對方出現在哪些課的名冊。 */
type RosterClassmate = { id: string; name: string; courses: string[] };

function addRosterEntry(
  roster: Map<string, RosterClassmate>,
  id: unknown,
  name: unknown,
  courseName: string | null,
): void {
  const key = String(id ?? '').trim();
  if (!key) return;
  const entry = roster.get(key) ?? { id: key, name: '', courses: [] };
  const label = typeof name === 'string' ? name.trim() : '';
  if (!entry.name && label) entry.name = label;
  const course = courseName?.trim();
  if (course && !entry.courses.includes(course)) entry.courses.push(course);
  roster.set(key, entry);
}

/**
 * 從課程名冊找出同修課程的同學，並記下對方確實出現在哪些課的名冊。
 * 課程清單讀不到、或每一門課的名冊都讀不到時往外拋（讀不到不等於沒有同學）；
 * 只有部分課程的名冊讀不到時，略過那幾門，並回報名單不完整。
 */
async function readRosterClassmates(): Promise<{ classmates: RosterClassmate[]; partial: boolean }> {
  const roster = new Map<string, RosterClassmate>();
  let skipped = false;

  // 優先使用登入後預載的名冊。
  try {
    for (const relation of (await getCachedCourseRelations()) ?? []) {
      // 自己是老師或助教的課，名冊裡的是學生，不是同學。
      if (relation.userRole !== 'student') continue;
      // 名冊上至少有自己；一個學生都沒有，代表這門課的名冊沒有預載到。
      if (!relation.students?.some((member) => member.role === 'student')) skipped = true;
      for (const member of relation.students ?? []) {
        if (member.role === 'student') {
          addRosterEntry(roster, member.id, member.name, relation.courseName);
        }
      }
    }
    // 只有同學名單、沒有逐門課的名冊時，仍是同班同學，但不知道是哪一門課。
    for (const mate of (await getCachedClassmates()) ?? []) {
      addRosterEntry(roster, mate.id, mate.name, null);
    }
  } catch {
    /* 預載的名冊讀不到，改為逐門課讀取 */
  }
  if (roster.size > 0) return { classmates: [...roster.values()], partial: skipped };

  // 延遲 require（同 postLoginEngineBootstrapSync）：走到名冊讀取才載入點名引擎。
  // 不用動態 import()：它在 Jest 會直接丟錯，這段路徑就永遠是「名冊讀取失敗」而測不到。
  const { readCourseStudents, ROSTER_SESSION_REQUIRED } =
    require('./smartAttendanceEngine') as typeof import('./smartAttendanceEngine');
  // 自己是老師或助教的課，名冊裡的是學生，不是同學。一次最多讀 6 門課的名冊。
  const allStudentCourses = ((await getAnyCachedTCCourses()) ?? []).filter(
    (course) => course.role === 'student',
  );
  const studentCourses = allStudentCourses.slice(0, MAX_ROSTER_COURSES);
  if (studentCourses.length === 0) return { classmates: [], partial: false };

  let unreadable = 0;
  let disconnected = 0;
  for (const course of studentCourses) {
    try {
      for (const student of await readCourseStudents(course.id)) {
        addRosterEntry(roster, student.id, student.name, course.name);
      }
    } catch (e) {
      unreadable += 1;
      if ((e as { code?: unknown } | null)?.code === ROSTER_SESSION_REQUIRED) disconnected += 1;
    }
  }
  if (unreadable === studentCourses.length) {
    // 每一門都是因為沒有玩課雲連線而讀不到：重試沒有用，交給畫面請使用者重新連接。
    throw Object.assign(new Error('course rosters unavailable'), {
      code: disconnected === unreadable ? ROSTER_NEEDS_CONNECTION : 'study-buddy/roster-unavailable',
    });
  }
  return {
    classmates: [...roster.values()],
    partial: unreadable > 0 || allStudentCourses.length > studentCourses.length,
  };
}

const SELF_ROSTER_ID_FEATURE = 'study_buddy_roster_self_v1';

/** 記在裝置上、帳號自己的位置；登出時和其他帳號資料一起清除。 */
function selfRosterIdKey(userId: string): string | null {
  const uid = userId.trim();
  return uid && uid !== 'guest'
    ? getScopedStorageKey(SELF_ROSTER_ID_FEATURE, { uid, schoolId: null })
    : null;
}

/** 目前玩課雲連線記錄的成員編號；沒有連線或還不知道時是 null。 */
async function readSessionRosterId(): Promise<string | null> {
  try {
    const { getTCSessionUserId } = require('./tronClassClient') as typeof import('./tronClassClient');
    const tcUserId = await getTCSessionUserId();
    return tcUserId == null ? null : String(tcUserId);
  } catch {
    return null;
  }
}

/**
 * 自己在名冊裡的編號。名冊用的是玩課雲成員編號（測試帳號則是帳號本身），
 * 和 App 帳號不同；不比對的話，自己會出現在自己的學伴清單裡。
 * 玩課雲連線中斷後就問不到編號，但預載的名冊還在，所以知道的時候記在裝置上，
 * 問不到時用上次記下的。兩邊都沒有時不排除任何人，名冊照常顯示。
 */
async function readOwnRosterIds(userId: string): Promise<Set<string>> {
  const ids = new Set<string>([userId]);
  const key = selfRosterIdKey(userId);
  const current = await readSessionRosterId();
  if (current) {
    ids.add(current);
    if (key) AsyncStorage.setItem(key, current).catch(() => undefined);
    return ids;
  }
  if (key) {
    try {
      const remembered = await AsyncStorage.getItem(key);
      if (remembered) ids.add(remembered);
    } catch {
      /* 不知道自己的名冊編號 */
    }
  }
  return ids;
}

/** 名冊上沒有姓名的同學，卡片上顯示的稱呼。 */
export const UNNAMED_CLASSMATE = '未提供姓名';

/** 名冊同學的配對：只有姓名與同修課程，其餘欄位一律留空，不替對方推估。 */
function toRosterMatch(classmate: RosterClassmate, seedRoster: boolean): BuddyMatch {
  return {
    userId: classmate.id,
    accountUid: null,
    // 測試帳號的名冊是種子資料，不是實際同學。
    isSample: seedRoster || isTestAccount(classmate.id),
    displayName: classmate.name || UNNAMED_CLASSMATE,
    department: '',
    matchScore: null,
    matchReasons: [],
    reasons: [],
    sharedCourses: classmate.courses,
    complementarySubjects: [],
    complementaryPairs: [],
    commonFreeSlots: [],
    commonTimeSlots: [],
    compatibility: null,
  };
}

/** 同修越多門越前面；一樣多時依姓名、編號排，順序每次相同。 */
function compareRosterMatches(a: BuddyMatch, b: BuddyMatch): number {
  return (
    b.sharedCourses.length - a.sharedCourses.length ||
    a.displayName.localeCompare(b.displayName, 'zh-Hant') ||
    a.userId.localeCompare(b.userId)
  );
}

/**
 * 舊版會依課表產生範例讀書會（id 為 sg_real_N），建立讀書會時也一併存進裝置。
 * 那些不是任何人建立的讀書會，讀取時略過。
 */
const LEGACY_SAMPLE_GROUP_ID = /^sg_real_/;

function isDeviceStudyGroup(value: unknown): value is StudyGroup {
  const group = value as Partial<StudyGroup> | null;
  return (
    !!group &&
    typeof group.id === 'string' &&
    Array.isArray(group.members) &&
    !LEGACY_SAMPLE_GROUP_ID.test(group.id)
  );
}

function parseStoredGroups(raw: string | null): StudyGroup[] {
  if (!raw) return [];
  let stored: unknown;
  try {
    stored = JSON.parse(raw);
  } catch {
    return [];
  }
  return Array.isArray(stored) ? stored.filter(isDeviceStudyGroup) : [];
}

function isOrganizedBy(group: StudyGroup, uid: string): boolean {
  return group.members.some((member) => member?.role === 'organizer' && member.userId === uid);
}

/** 新建立的排前面；讀取和剛建立時的順序一致。 */
function newestFirst(groups: StudyGroup[]): StudyGroup[] {
  return [...groups].sort((a, b) => (Number(b.createdAt) || 0) - (Number(a.createdAt) || 0));
}

/**
 * 把舊版共用位置裡、由這個帳號建立的讀書會搬到帳號自己的位置。
 * 其他人建立的留在原處，不會顯示給這個帳號。舊位置讀不到時往外拋；
 * 搬移寫入失敗時資料仍在舊位置，這次照樣列出，下次再搬。
 */
async function adoptLegacyGroups(ownerUid: string, own: StudyGroup[]): Promise<StudyGroup[]> {
  const legacy = parseStoredGroups(await AsyncStorage.getItem(LEGACY_GROUPS_KEY));
  const ownIds = new Set(own.map((group) => group.id));
  const mine = legacy.filter((group) => isOrganizedBy(group, ownerUid) && !ownIds.has(group.id));
  if (mine.length === 0) return own;

  const merged = [...own, ...mine];
  try {
    // 先寫進帳號自己的位置，確定存好了才從舊位置移除。
    await AsyncStorage.setItem(groupsKey(ownerUid), JSON.stringify(merged));
    const rest = legacy.filter((group) => !isOrganizedBy(group, ownerUid));
    if (rest.length > 0) await AsyncStorage.setItem(LEGACY_GROUPS_KEY, JSON.stringify(rest));
    else await AsyncStorage.removeItem(LEGACY_GROUPS_KEY);
  } catch (e) {
    console.warn('[StudyBuddy] Legacy study group migration failed:', e);
  }
  return merged;
}

/** 帳號自己的位置裡也只認這個帳號建立的，位置裡混進別人的資料時不會顯示出來。 */
async function readOwnGroups(ownerUid: string): Promise<StudyGroup[]> {
  const own = parseStoredGroups(await AsyncStorage.getItem(groupsKey(ownerUid))).filter((group) =>
    isOrganizedBy(group, ownerUid),
  );
  return adoptLegacyGroups(ownerUid, own);
}

/**
 * 取得這個帳號在這台裝置建立的讀書會，新的在前。讀書會只存在本機，沒有同步到其他裝置，
 * 也不會顯示給同一台裝置上的其他帳號；沒有登入就沒有讀書會。
 * 讀不到儲存空間時往外拋，呼叫端才能顯示失敗並重試，也不會用新資料蓋掉舊的。
 */
export async function getStudyGroups(ownerUid: string | null | undefined): Promise<StudyGroup[]> {
  const owner = ownerUid?.trim();
  if (!owner) return [];
  return newestFirst(await inGroupQueue(() => readOwnGroups(owner)));
}

/** 同一毫秒內連續建立時編號也不重複。 */
let lastGroupStamp = 0;

function nextGroupId(): string {
  lastGroupStamp = Math.max(Date.now(), lastGroupStamp + 1);
  return `sg_${lastGroupStamp}`;
}

/**
 * 建立讀書會，存在建立者帳號自己的位置。沒有帳號時不建立。
 */
export async function createStudyGroup(
  courseName: string,
  courseCode: string,
  name: string,
  userId: string,
  displayName: string,
  schedule: TimeSlot[],
  location: string,
  style: StudyGroup['style'],
): Promise<StudyGroup> {
  const key = groupsKey(userId);
  const group: StudyGroup = {
    id: nextGroupId(),
    name,
    courseName,
    courseCode,
    members: [{ userId, displayName, role: 'organizer', joinedAt: Date.now() }],
    maxMembers: 6,
    meetingSchedule: schedule,
    location,
    style,
    createdAt: Date.now(),
    isActive: true,
  };

  await inGroupQueue(async () => {
    const groups = await readOwnGroups(userId);
    await AsyncStorage.setItem(key, JSON.stringify([...groups, group]));
  });
  return group;
}

/**
 * 刪除這個帳號在這台裝置建立的讀書會。清單裡本來就沒有（例如已經刪過）也算完成。
 * 讀不到或寫不進儲存空間時往外拋，呼叫端才能說明沒有刪除成功。
 */
export async function deleteStudyGroup(ownerUid: string, groupId: string): Promise<void> {
  const key = groupsKey(ownerUid);
  await inGroupQueue(async () => {
    const groups = await readOwnGroups(ownerUid);
    // 先前搬移沒有完成時，舊位置還留著同一筆；先移除，免得下次讀取又被搬回來。
    const legacy = parseStoredGroups(await AsyncStorage.getItem(LEGACY_GROUPS_KEY));
    const legacyRest = legacy.filter(
      (group) => !(group.id === groupId && isOrganizedBy(group, ownerUid)),
    );
    if (legacyRest.length !== legacy.length) {
      if (legacyRest.length > 0) {
        await AsyncStorage.setItem(LEGACY_GROUPS_KEY, JSON.stringify(legacyRest));
      } else {
        await AsyncStorage.removeItem(LEGACY_GROUPS_KEY);
      }
    }
    const rest = groups.filter((group) => group.id !== groupId);
    if (rest.length === groups.length) return;
    if (rest.length > 0) await AsyncStorage.setItem(key, JSON.stringify(rest));
    else await AsyncStorage.removeItem(key);
  });
}

/**
 * 登入後的啟動流程會呼叫每個引擎的這個函式。這時玩課雲連線還在，
 * 把自己在名冊裡的編號記在裝置上（帳號自己的位置，登出時清除），
 * 之後連線中斷也能把自己從預載的名冊裡排除。記憶體裡不保留任何登入資訊。
 */
export function initFromPostLoginContext(ctx: PostLoginEngineBootstrap): void {
  const key = selfRosterIdKey(ctx?.uid ?? '');
  if (!key) return;
  void readSessionRosterId()
    .then((id) => (id ? AsyncStorage.setItem(key, id) : undefined))
    .catch(() => undefined);
}
