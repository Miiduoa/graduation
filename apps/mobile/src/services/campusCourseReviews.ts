/**
 * 校園社群 — 課程評價（Firestore-backed）
 *
 * 取代 studyBuddyEngine.ts 內舊版的 AsyncStorage 寫法 —— 那種設計只在本機
 * 留下個人評價，無法被同學看到，不是「社群評價」。
 *
 * Schema:
 *   schools/{schoolId}/courseReviews/{autoId}
 *     - courseCode: string
 *     - courseName: string
 *     - rating: 1..5
 *     - difficulty | workload | usefulness: 1..5，沒有評分時為 0
 *     - comment: string
 *     - sentiment: 'positive' | 'neutral' | 'negative'
 *     - sentimentScore: -1..1
 *     - tags: string[]
 *     - anonymous: boolean
 *     - authorUid: string | null（匿名時為 null）
 *     - authorName: string | null（具名時送出當下的名稱；匿名時為 null）
 *     - aliasSnapshot: string | null（匿名時顯示的稱呼）
 *     - createdAt: Timestamp
 *     - helpful: number
 *     - helpfulBy: string[]
 */
import {
  addDoc,
  arrayRemove,
  arrayUnion,
  collection,
  doc,
  getDocsFromServer,
  increment,
  limit,
  orderBy,
  query,
  runTransaction,
  serverTimestamp,
  where,
  type Firestore,
  type QueryConstraint,
  type Timestamp,
} from 'firebase/firestore';
import { readStoryQuery } from '@campus/shared/src/signedInSocialReads';
import { getDb } from '../firebase';

export type CourseReviewSentiment = 'positive' | 'neutral' | 'negative';

export type CourseReviewDoc = {
  id: string;
  courseCode: string;
  courseName: string;
  rating: number;
  difficulty: number;
  workload: number;
  usefulness: number;
  comment: string;
  sentiment: CourseReviewSentiment;
  sentimentScore: number;
  tags: string[];
  authorUid?: string | null;
  /** 具名評價送出當下的名稱。畫面只顯示這個，不顯示帳號 uid。 */
  authorName?: string | null;
  anonymous: boolean;
  aliasSnapshot?: string | null;
  helpful?: number;
  helpfulBy?: string[];
  createdAt?: Timestamp | Date | unknown;
};

function reviewsCol(db: Firestore, schoolId: string) {
  return collection(db, 'schools', schoolId, 'courseReviews');
}

/** 簡化的情緒分類（中文常見正負詞） */
export function analyzeReviewSentiment(comment: string): {
  sentiment: CourseReviewSentiment;
  score: number;
} {
  const text = comment.toLowerCase();
  const positives = ['推', '讚', '不錯', '好', '收穫', '實用', '清楚', '有趣', '硬要說推', 'good'];
  const negatives = ['雷', '爛', '糟', '無聊', '不推', '混', '太難', '當掉', '無料', 'bad'];
  let score = 0;
  for (const k of positives) if (text.includes(k)) score += 1;
  for (const k of negatives) if (text.includes(k)) score -= 1;
  if (score > 0) return { sentiment: 'positive', score: Math.min(1, score / 3) };
  if (score < 0) return { sentiment: 'negative', score: Math.max(-1, score / 3) };
  return { sentiment: 'neutral', score: 0 };
}

export async function submitCourseReview(input: {
  schoolId: string;
  courseCode: string;
  courseName: string;
  rating: number;
  difficulty: number;
  workload: number;
  usefulness: number;
  comment: string;
  tags?: string[];
  anonymous?: boolean;
  authorUid?: string | null;
  authorName?: string | null;
  aliasSnapshot?: string;
}): Promise<string> {
  const db = getDb();
  const ref = reviewsCol(db, input.schoolId);
  const { sentiment, score } = analyzeReviewSentiment(input.comment);
  // 沒有指定時視為匿名；作者欄位一律跟著這個結果走，不會出現標示匿名卻留下帳號的評價。
  const anonymous = input.anonymous ?? true;
  const docRef = await addDoc(ref, {
    courseCode: input.courseCode,
    courseName: input.courseName,
    rating: clamp(input.rating, 0, 5),
    difficulty: clamp(input.difficulty, 0, 5),
    workload: clamp(input.workload, 0, 5),
    usefulness: clamp(input.usefulness, 0, 5),
    comment: input.comment.trim(),
    sentiment,
    sentimentScore: score,
    tags: dedupe((input.tags ?? []).map((t) => t.trim()).filter(Boolean)).slice(0, 6),
    anonymous,
    authorUid: anonymous ? null : (input.authorUid ?? null),
    authorName: anonymous ? null : input.authorName?.trim() || null,
    aliasSnapshot: anonymous ? (input.aliasSnapshot ?? '匿名同學') : null,
    helpful: 0,
    helpfulBy: [],
    createdAt: serverTimestamp(),
  });
  return docRef.id;
}

/**
 * 讀取課程評價，新的在前。一律向伺服器讀取：離線時本機快取是空的，
 * 讀快取會把「讀不到」變成「沒有評價」。讀不到（離線、沒有權限）時往外拋。
 */
export async function listCourseReviews(
  schoolId: string,
  opts?: { courseCode?: string; courseName?: string; lim?: number },
): Promise<CourseReviewDoc[]> {
  const db = getDb();
  const max = opts?.lim ?? 80;
  const toRows = (snap: { docs: { id: string; data: () => unknown }[] }) =>
    snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<CourseReviewDoc, 'id'>) }));
  const filters: QueryConstraint[] = [];
  if (opts?.courseCode) filters.push(where('courseCode', '==', opts.courseCode));
  if (opts?.courseName && !opts.courseCode) filters.push(where('courseName', '==', opts.courseName));
  // 只有缺索引時才改成不排序的讀取；其他錯誤不當成缺索引處理。
  return readStoryQuery(async (ordered) => {
    if (!ordered) {
      // 課程條件仍交給伺服器篩選（單一欄位的等於條件不需要複合索引），拿回來再依時間排。
      // 不能改成整所學校隨便讀幾則再篩：那樣有評價的課會被說成沒有評價。
      const snap = await getDocsFromServer(query(reviewsCol(db, schoolId), ...filters, limit(max)));
      return toRows(snap).sort((a, b) => createdAtMillis(b.createdAt) - createdAtMillis(a.createdAt));
    }
    return toRows(
      await getDocsFromServer(
        query(reviewsCol(db, schoolId), ...filters, orderBy('createdAt', 'desc'), limit(max)),
      ),
    );
  });
}

export type CourseReviewAggregate = {
  totalCount: number;
  /** 各項平均只計入有評分（大於 0）的評價；沒有任何一則評分時為 0。 */
  avgRating: number;
  avgDifficulty: number;
  avgWorkload: number;
  avgUsefulness: number;
  sentiment: { positive: number; neutral: number; negative: number };
  topTags: { tag: string; count: number }[];
};

export function aggregateReviews(rows: CourseReviewDoc[]): CourseReviewAggregate {
  if (rows.length === 0) {
    return {
      totalCount: 0,
      avgRating: 0,
      avgDifficulty: 0,
      avgWorkload: 0,
      avgUsefulness: 0,
      sentiment: { positive: 0, neutral: 0, negative: 0 },
      topTags: [],
    };
  }
  const sum = rows.reduce(
    (acc, r) => {
      acc.sentiment[r.sentiment] = (acc.sentiment[r.sentiment] ?? 0) + 1;
      for (const t of r.tags ?? []) acc.tagCounts.set(t, (acc.tagCounts.get(t) ?? 0) + 1);
      return acc;
    },
    {
      sentiment: { positive: 0, neutral: 0, negative: 0 } as Record<CourseReviewSentiment, number>,
      tagCounts: new Map<string, number>(),
    },
  );
  return {
    totalCount: rows.length,
    avgRating: averageOfRated(rows.map((r) => r.rating)),
    avgDifficulty: averageOfRated(rows.map((r) => r.difficulty)),
    avgWorkload: averageOfRated(rows.map((r) => r.workload)),
    avgUsefulness: averageOfRated(rows.map((r) => r.usefulness)),
    sentiment: sum.sentiment,
    topTags: [...sum.tagCounts.entries()]
      .map(([tag, count]) => ({ tag, count }))
      .sort((a, b) => b.count - a.count)
      .slice(0, 6),
  };
}

/** 標記或取消「有幫助」。回傳做完之後這個帳號有沒有標記（true：已標記）。 */
export async function toggleReviewHelpful(
  schoolId: string,
  reviewId: string,
  uid: string,
): Promise<boolean> {
  const db = getDb();
  const ref = doc(db, 'schools', schoolId, 'courseReviews', reviewId);
  return runTransaction(db, async (tx) => {
    const snap = await tx.get(ref);
    if (!snap.exists()) throw new Error('評價不存在');
    const data = snap.data() as Record<string, unknown>;
    const arr = Array.isArray(data.helpfulBy) ? (data.helpfulBy as string[]) : [];
    if (arr.includes(uid)) {
      tx.update(ref, { helpfulBy: arrayRemove(uid), helpful: increment(-1) });
      return false;
    }
    tx.update(ref, { helpfulBy: arrayUnion(uid), helpful: increment(1) });
    return true;
  });
}

function createdAtMillis(value: unknown): number {
  if (value instanceof Date) return value.getTime();
  const stamp = value as { toMillis?: () => number } | null;
  return typeof stamp?.toMillis === 'function' ? stamp.toMillis() : 0;
}
function clamp(n: number, lo: number, hi: number): number {
  if (!Number.isFinite(n)) return 0;
  return Math.max(lo, Math.min(hi, n));
}
/** 難度、工作量、實用性可以不填（存成 0）；沒填的不當成 0 分拉低平均。 */
function averageOfRated(values: number[]): number {
  const rated = values.filter((value) => Number.isFinite(value) && value > 0);
  if (rated.length === 0) return 0;
  return round1(rated.reduce((total, value) => total + value, 0) / rated.length);
}
function round1(n: number): number {
  return Math.round(n * 10) / 10;
}
function dedupe<T>(arr: T[]): T[] {
  return [...new Set(arr)];
}
