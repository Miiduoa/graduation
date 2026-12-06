'use client';

/**
 * 校園社群 — 學伴（Web）
 *
 * 與 mobile/StudyBuddyPanel 對齊：
 *  - 課程評價（Firestore-backed）：列表、聚合、有幫助 toggle、撰寫評價
 *  - 讀書會：因 web 端沒有 TronClass 課表來源、無法自動配對學伴，因此提供
 *    「跨平台讀書會列表」並讓使用者透過 Modal 建立；資料寫到
 *    schools/{sid}/studyGroups（與 mobile 端 studyBuddyEngine 對齊 schema）。
 *  - 配對 (buddy match)：web 端不做，導向到 mobile 設定課表後再啟用。
 */

import { isReadAccessDeniedError } from '@campus/shared/src/signedInSocialReads';
import { useCallback, useId, useMemo, useRef, useState } from 'react';
import { Modal } from '@/components/ui/Modal';
import { Button } from '@/components/ui/Button';
import { Input, Select, Textarea } from '@/components/ui/Input';
import {
  COMMUNITY_FORM_PENDING_COPY,
  preventCommunityFormEnter,
  useCommunityCompletionFocus,
  useCommunityFormSession,
} from './useCommunityFormSession';
import { Glyph } from './Glyph';
import styles from '../community.module.css';
import formStyles from './CommunityForm.module.css';
import modalStyles from '@/components/ui/Modal.module.css';
import { CommunityLoadError, useCommunityLoad } from './useCommunityLoad';
import { useAuth } from '@/components/AuthGuard';
import { useNotice } from '@/components/ui/Toast';
import {
  submitCourseReview,
  listCourseReviews,
  aggregateReviews,
  toggleReviewHelpful,
  type CourseReviewDoc,
  type CourseReviewAggregate,
} from '@/lib/community/firestore';
import {
  addDoc,
  arrayUnion,
  collection,
  doc,
  getDocs,
  limit,
  orderBy,
  query,
  serverTimestamp,
  updateDoc,
  type Firestore,
} from 'firebase/firestore';
import { getDb } from '@/lib/firebase';

type SubTab = 'review' | 'group';

const DAY_LABELS = ['', '週一', '週二', '週三', '週四', '週五', '週六', '週日'];

type WebStudyGroup = {
  id: string;
  name: string;
  courseName: string;
  courseCode: string;
  location: string;
  style: 'collaborative' | 'tutorial' | 'discussion' | 'practice';
  dayOfWeek: number;
  startHour: number;
  endHour: number;
  maxMembers: number;
  members: string[];
  organizerUid: string;
  organizerName?: string;
  createdAt?: unknown;
};

const STYLE_LABEL: Record<WebStudyGroup['style'], string> = {
  collaborative: '協作式',
  tutorial: '教學式',
  discussion: '討論式',
  practice: '練習式',
};

export function StudyBuddyTab(props: { schoolId: string }) {
  const { schoolId } = props;
  const { user } = useAuth();
  const [subTab, setSubTab] = useState<SubTab>('review');

  return (
    <div>
      <div role="tablist" className={styles.subTabs}>
        {(['review', 'group'] as SubTab[]).map((k) => {
          const on = subTab === k;
          return (
            <button
              key={k}
              role="tab"
              aria-selected={on}
              type="button"
              onClick={() => setSubTab(k)}
              className={styles.subTab}
            >
              {k === 'review' ? '課程評價' : '讀書會'}
            </button>
          );
        })}
      </div>

      {subTab === 'review' ? (
        <CourseReviewSection
          key={JSON.stringify([schoolId, user?.uid])}
          schoolId={schoolId}
          myUid={user?.uid ?? null}
        />
      ) : (
        <StudyGroupSection
          key={JSON.stringify([schoolId, user?.uid])}
          schoolId={schoolId}
          myUid={user?.uid ?? null}
          myName={user?.displayName ?? null}
        />
      )}

      <p className={styles.footNote}>找找修過同一門課的同學心得，或建立讀書會一起準備。</p>
    </div>
  );
}

// ─── Course Reviews ─────────────────────────────────────

export function CourseReviewSection(props: {
  schoolId: string;
  myUid: string | null;
}) {
  const { schoolId, myUid } = props;
  const notice = useNotice();
  const [reviews, setReviews] = useState<CourseReviewDoc[]>([]);
  const [filter, setFilter] = useState('');
  const helpfulPending = useRef(new Set<string>());
  const [helpfulBusy, setHelpfulBusy] = useState(new Set<string>());
  const filterRef = useRef<HTMLInputElement>(null);
  const [formOpen, setFormOpen] = useState(false);
  const writeReviewRef = useRef<HTMLButtonElement>(null);
  const firstReviewRef = useRef<HTMLButtonElement>(null);
  const restoreReviewFocus = useCommunityCompletionFocus(writeReviewRef);

  const load = useCallback(async (isCurrent: () => boolean) => {
    if (!schoolId) {
      setReviews([]);
      return;
    }
    const rows = await listCourseReviews(schoolId, { lim: 80 });
    if (!isCurrent()) return;
    const firstReview = firstReviewRef.current;
    // The empty-state opener unmounts once reviews exist. Dialog cleanup may
    // have already consumed the completion request while that button still had
    // focus, so re-arm before the replacement render.
    if (rows.length > 0 && firstReview) {
      restoreReviewFocus();
      if (firstReview.ownerDocument.activeElement === firstReview) {
        writeReviewRef.current?.focus({ preventScroll: true });
      }
    }
    setReviews(rows);
  }, [restoreReviewFocus, schoolId]);

  const clearDeniedData = useCallback(() => setReviews([]), []);
  const { loading, loaded, error, denied, refresh } = useCommunityLoad(
    load,
    '暫時無法讀取課程評價，請確認連線後重試。',
    clearDeniedData,
  );

  const filtered = useMemo(() => {
    const q = filter.trim().toLowerCase();
    if (!q) return reviews;
    return reviews.filter((r) => `${r.courseName} ${r.courseCode}`.toLowerCase().includes(q));
  }, [reviews, filter]);
  const agg = useMemo(() => aggregateReviews(filtered), [filtered]);

  return (
    <div>
      <div className={styles.toolbar}>
        <input
          ref={filterRef}
          type="search"
          aria-label="篩選課程名稱或代碼"
          className="input"
          placeholder="篩選課程名稱／代碼"
          value={filter}
          onChange={(e) => setFilter(e.target.value)}
        />
        <button
          ref={writeReviewRef}
          type="button"
          className="btn"
          onClick={() => setFormOpen(true)}
        >
          ＋ 寫評價
        </button>
      </div>

      {error && <CommunityLoadError message={error} retry={refresh} />}
      {!denied && agg.totalCount > 0 && <ReviewSummary agg={agg} />}

      {denied ? null : !loaded && loading ? (
        <div className={styles.plainState}>載入中…</div>
      ) : !loaded && error ? null : filtered.length === 0 ? (
        <div className={formStyles.empty}>
          <h3>{filter.trim() ? '找不到符合的課程評價' : '尚無評價'}</h3>
          <p role="status">
            {filter.trim()
              ? `沒有符合「${filter.trim()}」的課程名稱或代碼。試試其他關鍵字。`
              : '分享修課心得，幫助同學準備下一學期。'}
          </p>
          {filter.trim() ? (
            <Button
              type="button"
              variant="ghost"
              onClick={() => {
                setFilter('');
                filterRef.current?.focus();
              }}
            >
              清除搜尋
            </Button>
          ) : (
            <Button
              type="button"
              ref={firstReviewRef}
              onClick={() => setFormOpen(true)}
            >
              寫第一則評價
            </Button>
          )}
        </div>
      ) : (
        <div className={styles.reviewList}>
          {filtered.slice(0, 30).map((r) => (
            <ReviewCard
              key={r.id}
              review={r}
              myUid={myUid}
              helpfulBusy={helpfulBusy.has(r.id)}
              onHelpful={async () => {
                if (!myUid) {
                  notice('請先登入');
                  return;
                }
                if (helpfulPending.current.has(r.id)) return;
                helpfulPending.current.add(r.id);
                setHelpfulBusy(new Set(helpfulPending.current));
                try {
                  const helped = await toggleReviewHelpful(schoolId, r.id, myUid);
                  setReviews((current) => current.map((review) => {
                    if (review.id !== r.id) return review;
                    const helpfulBy = Array.isArray(review.helpfulBy) ? review.helpfulBy : [];
                    if (helpfulBy.includes(myUid) === helped) return review;
                    return {
                      ...review,
                      helpfulBy: helped ? [...helpfulBy, myUid] : helpfulBy.filter((uid) => uid !== myUid),
                      helpful: Math.max(0, (review.helpful ?? helpfulBy.length) + (helped ? 1 : -1)),
                    };
                  }));
                  void refresh();
                } catch {
                  notice('這次未能操作，請稍後再試。', 'error');
                } finally {
                  helpfulPending.current.delete(r.id);
                  setHelpfulBusy(new Set(helpfulPending.current));
                }
              }}
            />
          ))}
        </div>
      )}

      {formOpen && (
        <ReviewModal
          schoolId={schoolId}
          myUid={myUid}
          onClose={() => setFormOpen(false)}
          onSubmitted={(dismissed) => {
            restoreReviewFocus();
            if (!dismissed) setFormOpen(false);
            void refresh();
          }}
        />
      )}
    </div>
  );
}

function ReviewSummary({ agg }: { agg: CourseReviewAggregate }) {
  const sentTotal = Math.max(
    1,
    agg.sentiment.positive + agg.sentiment.neutral + agg.sentiment.negative,
  );
  const pct = (n: number) => Math.round((n / sentTotal) * 100);
  return (
    <div className={styles.summary}>
      <div className={styles.summaryTop}>
        <p className={styles.summaryScore}>
          <strong>{agg.avgRating.toFixed(1)}</strong>
          <span>/ 5 · {agg.totalCount} 則</span>
        </p>
        <dl className={styles.summaryStats}>
          <div>
            <dt>難度</dt>
            <dd>{agg.avgDifficulty.toFixed(1)}</dd>
          </div>
          <div>
            <dt>工作量</dt>
            <dd>{agg.avgWorkload.toFixed(1)}</dd>
          </div>
          <div>
            <dt>實用</dt>
            <dd>{agg.avgUsefulness.toFixed(1)}</dd>
          </div>
        </dl>
      </div>
      <div className={styles.sentimentBar} aria-hidden="true">
        <span data-tone="positive" style={{ flex: agg.sentiment.positive || 0 }} />
        <span data-tone="neutral" style={{ flex: agg.sentiment.neutral || 0 }} />
        <span data-tone="negative" style={{ flex: agg.sentiment.negative || 0 }} />
      </div>
      <p className={styles.sentimentLegend}>
        <span data-tone="positive">正面 {pct(agg.sentiment.positive)}%</span>
        <span data-tone="neutral">中立 {pct(agg.sentiment.neutral)}%</span>
        <span data-tone="negative">負面 {pct(agg.sentiment.negative)}%</span>
      </p>
      {agg.topTags.length > 0 && (
        <div className={styles.postTags}>
          {agg.topTags.map((t) => (
            <span key={t.tag} className={styles.postTag}>
              {t.tag} · {t.count}
            </span>
          ))}
        </div>
      )}
    </div>
  );
}

function ReviewCard({
  review,
  myUid,
  helpfulBusy,
  onHelpful,
}: {
  review: CourseReviewDoc;
  myUid: string | null;
  helpfulBusy: boolean;
  onHelpful: () => void | Promise<void>;
}) {
  const helpedByMe = !!(
    myUid &&
    Array.isArray(review.helpfulBy) &&
    review.helpfulBy.includes(myUid)
  );
  const stars = Math.round(review.rating);

  return (
    <article className={styles.review}>
      <div className={styles.reviewHead}>
        <div className={styles.reviewCourse}>
          <span>{review.courseName}</span>
          <span className={styles.reviewCode}>{review.courseCode}</span>
        </div>
        <span className={styles.reviewSentiment} data-tone={review.sentiment}>
          {review.sentiment === 'positive'
            ? '正面'
            : review.sentiment === 'negative'
              ? '負面'
              : '中立'}
        </span>
      </div>
      <div className={styles.reviewRating}>
        <span className={styles.reviewStars} role="img" aria-label={`評分 ${stars} / 5`}>
          {'★'.repeat(stars)}
          {'☆'.repeat(5 - stars)}
        </span>
        <span>
          {review.anonymous
            ? (review.aliasSnapshot ?? '匿名同學')
            : (review.authorUid?.slice(0, 8) ?? '成員')}
        </span>
      </div>
      <p className={styles.reviewBody}>{review.comment}</p>
      {review.tags?.length ? (
        <div className={styles.postTags}>
          {review.tags.map((t) => (
            <span key={t} className={styles.postTag}>
              {t}
            </span>
          ))}
        </div>
      ) : null}
      <button
        type="button"
        disabled={helpfulBusy}
        aria-pressed={helpedByMe}
        onClick={() => void onHelpful()}
        className={styles.postMetricButton}
        data-tone="brand"
      >
        <Glyph name="thumb" filled={helpedByMe} />
        有幫助 · {review.helpful ?? 0}
      </button>
    </article>
  );
}

export function ReviewModal(props: {
  open?: boolean;
  schoolId: string;
  myUid: string | null;
  onClose: () => void;
  onSubmitted: (dismissed: boolean) => void;
}) {
  const [courseName, setCourseName] = useState('');
  const [courseCode, setCourseCode] = useState('');
  const [rating, setRating] = useState(0);
  const [difficulty, setDifficulty] = useState(0);
  const [workload, setWorkload] = useState(0);
  const [usefulness, setUsefulness] = useState(0);
  const [comment, setComment] = useState('');
  const [tagsRaw, setTagsRaw] = useState('');
  const [anonymous, setAnonymous] = useState(true);
  const [validated, setValidated] = useState(false);
  const courseRef = useRef<HTMLInputElement>(null);
  const ratingRef = useRef<HTMLInputElement>(null);
  const formId = useId();
  const session = useCommunityFormSession(props.onClose);

  function submit() {
    if (session.busy) return;
    if (!props.myUid) {
      session.setError('請先登入後再送出評價。');
      return;
    }
    setValidated(true);
    if (!courseName.trim()) {
      courseRef.current?.focus();
      return;
    }
    if (rating < 1) {
      ratingRef.current?.focus();
      return;
    }
    void session.submit(
      () =>
        submitCourseReview({
          schoolId: props.schoolId,
          courseCode: courseCode.trim() || courseName.trim(),
          courseName: courseName.trim(),
          rating,
          difficulty,
          workload,
          usefulness,
          comment: comment.trim(),
          tags: tagsRaw
            .split(/[,，、\s]+/)
            .map((tag) => tag.trim())
            .filter(Boolean),
          anonymous,
          authorUid: anonymous ? null : props.myUid,
          aliasSnapshot: anonymous ? '匿名同學' : undefined,
        }),
      props.onSubmitted,
      '暫時無法確認送出結果，內容已保留。請先查看列表是否已出現，再決定是否重試。',
    );
  }

  return (
    <Modal
      isOpen={props.open ?? true}
      onClose={session.requestClose}
      title="寫課程評價"
      size="lg"
      description="分享修課經驗。課程名稱與整體評分為必填，其餘可略過。"
      initialFocusRef={courseRef}
      footer={
        <>
          <Button
            type="button"
            variant="ghost"
            onClick={session.requestClose}
          >
            取消
          </Button>
          <Button
            type="submit"
            form={formId}
            variant="primary"
            loading={session.busy}
            onKeyDown={preventCommunityFormEnter}
          >
            {session.busy ? '送出中…' : '送出評價'}
          </Button>
        </>
      }
    >
      <form
        id={formId}
        noValidate
        onKeyDown={preventCommunityFormEnter}
        onSubmit={(event) => {
          event.preventDefault();
          submit();
        }}
      >
        <fieldset className={formStyles.fields} disabled={session.busy}>
          <Input
            ref={courseRef}
            label="課程名稱"
            required
            value={courseName}
            placeholder="例：程式設計（一）"
            onChange={(event) => setCourseName(event.target.value)}
            error={validated && !courseName.trim() ? '請填寫課程名稱。' : undefined}
          />
          <Input
            label="課程代碼（選填）"
            value={courseCode}
            placeholder="例：CSIE1001"
            onChange={(event) => setCourseCode(event.target.value)}
          />
          <StarRow
            label="整體評分"
            rating={rating}
            onChange={setRating}
            required
            firstRef={ratingRef}
            error={validated && rating < 1 ? '請選擇整體評分。' : undefined}
          />
          <StarRow label="難度" rating={difficulty} onChange={setDifficulty} />
          <StarRow label="工作量" rating={workload} onChange={setWorkload} />
          <StarRow label="實用性" rating={usefulness} onChange={setUsefulness} />
          <Textarea
            label="評論（選填）"
            value={comment}
            rows={4}
            placeholder="分享課程內容、上課方式與準備建議。"
            onChange={(event) => setComment(event.target.value)}
          />
          <Input
            label="標籤（選填）"
            value={tagsRaw}
            hint="以逗號分隔，最多 6 個。"
            placeholder="例：必修、實作課程"
            onChange={(event) => setTagsRaw(event.target.value)}
          />
          <label className={formStyles.checkbox}>
            <input
              type="checkbox"
              checked={anonymous}
              onChange={(event) => setAnonymous(event.target.checked)}
            />
            匿名評價
          </label>
        </fieldset>
        {session.busy && (
          <p role="status" className={modalStyles.notice}>
            {session.slow ? COMMUNITY_FORM_PENDING_COPY : '正在送出評價，請稍候。'}
          </p>
        )}
        {session.error && (
          <p role="alert" className={modalStyles.error}>
            {session.error}
          </p>
        )}
      </form>
    </Modal>
  );
}

function StarRow({
  label,
  rating,
  onChange,
  required = false,
  error,
  firstRef,
}: {
  label: string;
  rating: number;
  onChange: (rating: number) => void;
  required?: boolean;
  error?: string;
  firstRef?: React.RefObject<HTMLInputElement | null>;
}) {
  const id = useId();
  return (
    <fieldset
      className={formStyles.rating}
      role="radiogroup"
      aria-labelledby={`${id}-label`}
      aria-describedby={error ? `${id}-error` : `${id}-hint`}
      aria-required={required || undefined}
      aria-invalid={!!error || undefined}
    >
      <legend id={`${id}-label`}>
        {label}
        {required ? '（必填）' : '（選填）'}
      </legend>
      <div className={formStyles.stars}>
        {[1, 2, 3, 4, 5].map((value) => (
          <label key={value} className={formStyles.star}>
            <input
              ref={value === 1 ? firstRef : undefined}
              type="radio"
              name={id}
              value={value}
              checked={rating === value}
              required={required}
              aria-label={`${value} 顆星`}
              aria-describedby={error ? `${id}-error` : `${id}-hint`}
              onChange={() => onChange(value)}
            />
            <span aria-hidden="true">{value <= rating ? '★' : '☆'}</span>
          </label>
        ))}
      </div>
      <p id={`${id}-hint`} className={formStyles.hint}>
        {rating ? `已選 ${rating}／5` : '尚未評分'}
      </p>
      {error && (
        <p id={`${id}-error`} role="alert" className={formStyles.error}>
          {error}
        </p>
      )}
    </fieldset>
  );
}

// ─── Study Groups ───────────────────────────────────────

export function StudyGroupSection(props: {
  schoolId: string;
  myUid: string | null;
  myName: string | null;
}) {
  const { schoolId, myUid, myName } = props;
  const notice = useNotice();
  const [groups, setGroups] = useState<WebStudyGroup[]>([]);
  const [formOpen, setFormOpen] = useState(false);
  const joinPending = useRef(new Set<string>());
  const [joinBusy, setJoinBusy] = useState(new Set<string>());
  const createGroupRef = useRef<HTMLButtonElement>(null);
  const restoreGroupFocus = useCommunityCompletionFocus(createGroupRef);

  const load = useCallback(async (isCurrent: () => boolean) => {
    if (!schoolId) {
      setGroups([]);
      return;
    }
    const groupsCollection = collection(getDb(), 'schools', schoolId, 'studyGroups');
    let snap;
    try {
      snap = await getDocs(query(groupsCollection, orderBy('createdAt', 'desc'), limit(60)));
    } catch (error) {
      if (!isCurrent() || isReadAccessDeniedError(error)) throw error;
      snap = await getDocs(query(groupsCollection, limit(60)));
    }
    if (isCurrent()) {
      setGroups(snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<WebStudyGroup, 'id'>) })));
    }
  }, [schoolId]);

  const clearDeniedData = useCallback(() => setGroups([]), []);
  const { loading, loaded, error, denied, refresh } = useCommunityLoad(
    load,
    '暫時無法讀取讀書會，請確認連線後重試。',
    clearDeniedData,
  );

  const onJoin = async (g: WebStudyGroup) => {
    if (joinPending.current.has(g.id)) return;
    if (!myUid) {
      notice('請先登入');
      return;
    }
    if (g.members.includes(myUid)) {
      notice('你已是成員');
      return;
    }
    if (g.members.length >= g.maxMembers) {
      notice('讀書會已滿員');
      return;
    }
    joinPending.current.add(g.id);
    setJoinBusy(new Set(joinPending.current));
    try {
      const db: Firestore = getDb();
      await updateDoc(doc(db, 'schools', schoolId, 'studyGroups', g.id), {
        members: arrayUnion(myUid),
        updatedAt: serverTimestamp(),
      });
      setGroups((current) => current.map((group) =>
        group.id === g.id && !group.members.includes(myUid)
          ? { ...group, members: [...group.members, myUid] }
          : group,
      ));
      void refresh();
    } catch {
      notice('這次未能加入，請稍後再試。', 'error');
    } finally {
      joinPending.current.delete(g.id);
      setJoinBusy(new Set(joinPending.current));
    }
  };

  return (
    <div>
      <div className={styles.toolbar}>
        <p className={styles.toolbarNote}>找同學一起準備課程，約好每週讀書的時間與地點。</p>
        <button
          ref={createGroupRef}
          type="button"
          className="btn"
          onClick={() => setFormOpen(true)}
        >
          ＋ 建立讀書會
        </button>
      </div>

      {error && <CommunityLoadError message={error} retry={refresh} />}
      {denied ? null : !loaded && loading ? (
        <div className={styles.plainState}>載入中…</div>
      ) : !loaded && error ? null : groups.length === 0 ? (
        <div className={styles.emptyState}>
          <strong>暫無讀書會</strong>
          <p>建立第一場讀書會，等同學報名。</p>
        </div>
      ) : (
        <ul className={`${styles.rows} ${styles.groupRows}`}>
          {groups.map((g) => {
            const isMember = !!(myUid && g.members.includes(myUid));
            const isFull = g.members.length >= g.maxMembers;
            return (
              <li key={g.id} className={styles.row}>
                <div className={styles.rowText}>
                  <div className={styles.rowTitle}>{g.name}</div>
                  <div className={styles.rowMeta}>
                    {g.courseName} · {g.courseCode} · {STYLE_LABEL[g.style]}
                  </div>
                  <div className={styles.rowMeta}>
                    {DAY_LABELS[g.dayOfWeek]} {String(g.startHour).padStart(2, '0')}:00–
                    {String(g.endHour).padStart(2, '0')}:00 · {g.location} · {g.members.length} /{' '}
                    {g.maxMembers} 人
                  </div>
                </div>
                <button
                  type="button"
                  className="btn"
                  disabled={joinBusy.has(g.id) || isMember || isFull}
                  onClick={() => onJoin(g)}
                >
                  {isMember ? '已加入' : isFull ? '已滿員' : '申請加入'}
                </button>
              </li>
            );
          })}
        </ul>
      )}

      {formOpen && (
        <CreateGroupModal
          schoolId={schoolId}
          myUid={myUid}
          myName={myName}
          onClose={() => setFormOpen(false)}
          onCreated={(dismissed) => {
            restoreGroupFocus();
            if (!dismissed) setFormOpen(false);
            void refresh();
          }}
        />
      )}
    </div>
  );
}

export function CreateGroupModal(props: {
  open?: boolean;
  schoolId: string;
  myUid: string | null;
  myName: string | null;
  onClose: () => void;
  onCreated: (dismissed: boolean) => void;
}) {
  const [name, setName] = useState('');
  const [courseName, setCourseName] = useState('');
  const [courseCode, setCourseCode] = useState('');
  const [location, setLocation] = useState('圖書館 B1 討論室');
  const [style, setStyle] = useState<WebStudyGroup['style']>('collaborative');
  const [day, setDay] = useState(3);
  const [startHour, setStartHour] = useState(14);
  const [endHour, setEndHour] = useState(16);
  const [validated, setValidated] = useState(false);
  const nameRef = useRef<HTMLInputElement>(null);
  const courseRef = useRef<HTMLInputElement>(null);
  const endRef = useRef<HTMLSelectElement>(null);
  const formId = useId();
  const session = useCommunityFormSession(props.onClose);
  const hours = Array.from({ length: 16 }, (_, index) => {
    const hour = index + 7;
    return { value: String(hour), label: `${String(hour).padStart(2, '0')}:00` };
  });

  function submit() {
    if (session.busy) return;
    if (!props.myUid) {
      session.setError('請先登入後再建立讀書會。');
      return;
    }
    setValidated(true);
    if (!name.trim()) {
      nameRef.current?.focus();
      return;
    }
    if (!courseName.trim()) {
      courseRef.current?.focus();
      return;
    }
    if (endHour <= startHour) {
      endRef.current?.focus();
      return;
    }
    void session.submit(
      () =>
        addDoc(collection(getDb(), 'schools', props.schoolId, 'studyGroups'), {
          name: name.trim(),
          courseName: courseName.trim(),
          courseCode: courseCode.trim() || courseName.trim(),
          location: location.trim() || '待定',
          style,
          dayOfWeek: day,
          startHour,
          endHour,
          maxMembers: 6,
          members: [props.myUid],
          organizerUid: props.myUid,
          organizerName: props.myName ?? '組長',
          createdAt: serverTimestamp(),
        }),
      props.onCreated,
      '暫時無法確認建立結果，內容已保留。請先查看列表是否已出現，再決定是否重試。',
    );
  }

  return (
    <Modal
      isOpen={props.open ?? true}
      onClose={session.requestClose}
      title="建立讀書會"
      size="lg"
      description="先決定課程與時間，最多 6 位同學一起參加。"
      initialFocusRef={nameRef}
      footer={
        <>
          <Button
            type="button"
            variant="ghost"
            onClick={session.requestClose}
          >
            取消
          </Button>
          <Button
            type="submit"
            form={formId}
            variant="primary"
            loading={session.busy}
            onKeyDown={preventCommunityFormEnter}
          >
            {session.busy ? '建立中…' : '建立讀書會'}
          </Button>
        </>
      }
    >
      <form
        id={formId}
        noValidate
        onKeyDown={preventCommunityFormEnter}
        onSubmit={(event) => {
          event.preventDefault();
          submit();
        }}
      >
        <fieldset className={formStyles.fields} disabled={session.busy}>
          <Input
            ref={nameRef}
            label="讀書會名稱"
            required
            value={name}
            placeholder="例：演算法讀書會"
            onChange={(event) => setName(event.target.value)}
            error={validated && !name.trim() ? '請填寫讀書會名稱。' : undefined}
          />
          <Input
            ref={courseRef}
            label="課程名稱"
            required
            value={courseName}
            placeholder="例：演算法"
            onChange={(event) => setCourseName(event.target.value)}
            error={validated && !courseName.trim() ? '請填寫課程名稱。' : undefined}
          />
          <Input
            label="課程代碼（選填）"
            value={courseCode}
            placeholder="例：CSIE2001"
            onChange={(event) => setCourseCode(event.target.value)}
          />
          <Input
            label="地點"
            value={location}
            onChange={(event) => setLocation(event.target.value)}
          />
          <Select
            label="讀書方式"
            value={style}
            options={Object.entries(STYLE_LABEL).map(([value, label]) => ({ value, label }))}
            onChange={(event) => setStyle(event.target.value as WebStudyGroup['style'])}
          />
          <Select
            label="每週見面日"
            value={day}
            options={DAY_LABELS.slice(1).map((label, index) => ({
              value: String(index + 1),
              label,
            }))}
            onChange={(event) => setDay(Number(event.target.value))}
          />
          <div className={formStyles.columns}>
            <Select
              label="開始時間"
              value={startHour}
              options={hours}
              onChange={(event) => setStartHour(Number(event.target.value))}
            />
            <Select
              ref={endRef}
              label="結束時間"
              value={endHour}
              options={hours}
              onChange={(event) => setEndHour(Number(event.target.value))}
              error={validated && endHour <= startHour ? '結束時間要晚於開始時間。' : undefined}
            />
          </div>
        </fieldset>
        {session.busy && (
          <p role="status" className={modalStyles.notice}>
            {session.slow ? COMMUNITY_FORM_PENDING_COPY : '正在建立讀書會，請稍候。'}
          </p>
        )}
        {session.error && (
          <p role="alert" className={modalStyles.error}>
            {session.error}
          </p>
        )}
      </form>
    </Modal>
  );
}
