/**
 * 校園社群 — 學伴
 *
 * 三個分頁的資料來源各自不同，畫面照實呈現，不假裝有後端：
 *  - 同修同學：課程名冊上的同學（services/studyBuddyEngine）。名冊只給姓名與同修的課，
 *    卡片就只列這兩項；配對分數只出現在示範資料上，並在卡片上標示「示範資料」。
 *  - 讀書會：只存在這台裝置、登入帳號自己的位置，其他同學看不到，
 *    所以沒有成員人數，也沒有「申請加入」。
 *  - 課程評價：讀寫 Firestore（services/campusCourseReviews）。讀取中、讀取失敗、
 *    還不能使用、沒有評價、篩選後沒有結果各自分開呈現。
 */
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  View,
  Text,
  ScrollView,
  StyleSheet,
  RefreshControl,
  ActivityIndicator,
  Modal,
  TextInput,
  Platform,
  Switch,
  Pressable,
  KeyboardAvoidingView,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { isPermissionDeniedError } from '@campus/shared/src/signedInSocialReads';
import { theme } from '../../ui/theme';
import { useThemeStyleSheet } from '../../ui/useThemeStyleSheet';
import { TAB_BAR_CONTENT_BOTTOM_PADDING } from '../../ui/navigationTheme';
import {
  getStudyBuddyRoster,
  getStudyGroups,
  buildMyStudyProfile,
  createStudyGroup,
  deleteStudyGroup,
  isRosterConnectionError,
  type BuddyMatch,
  type StudyGroup,
  type StudyProfile,
  type TimeSlot,
} from '../../services/studyBuddyEngine';
import { earnXP } from '../../services/gamificationEngine';
import {
  submitCourseReview,
  listCourseReviews,
  aggregateReviews,
  toggleReviewHelpful,
  type CourseReviewDoc,
  type CourseReviewAggregate,
} from '../../services/campusCourseReviews';
import { useAuth } from '../../state/auth';
import { useSchool } from '../../state/school';
import { isFirebaseMockMode } from '../../firebase';
import { isDemoUid } from '../../services/demoSession';
import { isTronClassDataFetchEnabled } from '../../services/tronClassDataEnabled';
import { ErrorState } from '../../ui/components';
import { BuddyContactButton } from './BuddyContactButton';

type TabType = 'buddy' | 'group' | 'review';

/** 課程評價的讀取狀態；「這個帳號還不能使用」和一般的讀取失敗分開說明。 */
type ReviewStatus = 'idle' | 'loading' | 'ready' | 'failed' | 'denied';

/** 同學名單讀不到的原因：一般的讀取失敗可以重試；玩課雲沒有連線時重試沒有用。 */
type RosterIssue = 'failed' | 'disconnected';

/** 寫好的評價目前的送出狀況，視窗關著的時候由分頁上的提示說明。 */
type ReviewSendStatus = 'idle' | 'sending' | 'failed';

type GroupDraft = {
  name: string;
  courseName: string;
  courseCode: string;
  location: string;
  style: StudyGroup['style'];
  dayOfWeek: number;
  startHour: number;
  endHour: number;
};

type IconName = keyof typeof Ionicons.glyphMap;

const DAY_LABELS = ['', '週一', '週二', '週三', '週四', '週五', '週六', '週日'];

/** 名冊可能有上百位同學，一次先列這麼多位。 */
const MATCH_PAGE_SIZE = 20;
/** 一次讀取的課程評價則數。 */
const REVIEW_LIMIT = 60;
/** 送出評價等了這麼久還沒有結果，就說明還在送出；不說成功，也不說失敗。 */
const REVIEW_SLOW_NOTICE_MS = 20_000;
/** 服務端只收前幾個標籤。 */
const MAX_REVIEW_TAGS = 6;
/** 做過成績分類但歸不進任何一類的課，不當成強科列出來。 */
const UNSORTED_SUBJECT = '其他';

const GROUP_SAVE_FAILED = '儲存失敗，讀書會還沒有建立。內容還在，請再試一次。';

const COMPAT_LABEL: Record<NonNullable<BuddyMatch['compatibility']>, string> = {
  excellent: '極相配',
  good: '相配',
  fair: '尚可',
};

function formatTimeSlot(slot: TimeSlot): string {
  return `${DAY_LABELS[slot.dayOfWeek] ?? `週${slot.dayOfWeek}`} ${String(slot.startHour).padStart(2, '0')}:00-${String(slot.endHour).padStart(2, '0')}:00`;
}

/** 標籤用逗號或頓號分開；標籤裡可以有空格（例如「期末有 project」）。 */
function parseTags(raw: string): string[] {
  return raw
    .split(/[,，、]+/)
    .map((tag) => tag.trim())
    .filter(Boolean);
}

function courseNameKey(review: CourseReviewDoc): string {
  return (review.courseName ?? '').trim().toLowerCase();
}

/** 課程代碼沒填時，表單會把課程名稱存進代碼欄；那不算真的代碼。 */
function realCourseCode(review: CourseReviewDoc): string {
  const code = (review.courseCode ?? '').trim().toLowerCase();
  return code && code !== courseNameKey(review) ? code : '';
}

/**
 * 這些評價講的是幾門課；同一門課的評價才放在一起算平均。
 * 代碼相同算同一門。沒填代碼的，併進同名而且只有一個代碼的那一門。
 * 同名卻有兩個以上不同的代碼時，分不出沒填代碼的是哪一門，就各自算：
 * 寧可不合併，也不把不同的課算在一起。
 */
function countCourses(reviews: CourseReviewDoc[]): number {
  const codesByName = new Map<string, Set<string>>();
  for (const review of reviews) {
    const name = courseNameKey(review);
    const codes = codesByName.get(name) ?? new Set<string>();
    const code = realCourseCode(review);
    if (code) codes.add(code);
    codesByName.set(name, codes);
  }
  const courses = new Set<string>();
  for (const review of reviews) {
    const name = courseNameKey(review);
    const code = realCourseCode(review);
    const sameName = codesByName.get(name);
    if (code) courses.add(`code:${code}`);
    else if (sameName?.size === 1) courses.add(`code:${[...sameName][0]}`);
    else courses.add(`name:${name}`);
  }
  return courses.size;
}

function withoutId(ids: ReadonlySet<string>, id: string): ReadonlySet<string> {
  if (!ids.has(id)) return ids;
  const next = new Set(ids);
  next.delete(id);
  return next;
}

/** 把「有幫助」的結果記到畫面上的那一則評價。 */
function withHelpful(review: CourseReviewDoc, uid: string, helped: boolean): CourseReviewDoc {
  const by = Array.isArray(review.helpfulBy) ? review.helpfulBy : [];
  if (by.includes(uid) === helped) return review;
  return {
    ...review,
    helpfulBy: helped ? [...by, uid] : by.filter((id) => id !== uid),
    helpful: Math.max(0, (review.helpful ?? 0) + (helped ? 1 : -1)),
  };
}

/**
 * 清單上方的說明：名冊同學有幾位、怎麼排，以及哪些是示範資料。
 * 有課程的名冊沒讀到時，人數和同修門數都可能偏少，不寫成確定的數字。
 */
function matchListNote(matches: BuddyMatch[], partial: boolean): string | null {
  if (matches.length === 0) return null;
  const classmates = matches.filter((match) => !match.isSample).length;
  if (classmates === 0) return '以下是示範資料，不是實際同學。';
  const note = partial
    ? `目前讀到課程名冊上的同學 ${classmates} 位，同修越多門課的排越前面。有些課程的名冊沒有讀到，名單和同修門數可能不完整。`
    : `課程名冊上的同學共 ${classmates} 位，同修越多門課的排越前面。`;
  return classmates < matches.length ? `${note}其餘是示範資料。` : note;
}

// ============================================================================
// BUDDY MATCH CARD
// ============================================================================

const BuddyMatchCard: React.FC<{
  match: BuddyMatch;
  /** 有課程的名冊沒讀到：同修門數可能比實際少，寫成「至少」。 */
  partial: boolean;
}> = ({ match, partial }) => {
  const s = useThemeStyleSheet(createStyles);
  // 只有示範配對有分數；名冊同學只知道姓名與同修的課，不替對方推估其他事。
  const score = match.matchScore;
  // 分數不是狀態，不用成功或警示的顏色區分高低。
  const matchColor = score === null ? null : theme.colors.accent;
  const shared = match.sharedCourses ?? [];
  const subtitle =
    score !== null
      ? match.department
      : shared.length > 0
        ? `${partial ? '至少' : ''}同修 ${shared.length} 門課`
        : '同班同學，名冊沒有註明是哪一門課';

  // The card itself opens nothing, so it is not pressable; its one action is the button below.
  return (
    <View
      style={[
        s.matchCard,
        { backgroundColor: theme.colors.surface, borderColor: theme.colors.border },
      ]}
    >
      <View>
        {/* 示範配對不是實際同學：在卡片最上方用文字標示，不只靠按鈕下方的說明。 */}
        {match.isSample ? (
          <View style={s.sampleTag}>
            <Text style={s.sampleTagTxt}>示範資料</Text>
          </View>
        ) : null}
        <View style={s.matchHeader}>
          {matchColor ? (
            <View
              accessible
              accessibilityLabel={`示範配對分數 ${score}`}
              style={[s.scoreCircle, { borderColor: matchColor }]}
            >
              <View style={[s.scoreInner, { backgroundColor: `${matchColor}22` }]}>
                <Text style={[s.scoreTxt, { color: matchColor }]}>{score}</Text>
              </View>
            </View>
          ) : (
            <View style={s.rosterBadge}>
              <Ionicons name="person-outline" size={22} color={theme.colors.textSecondary} />
            </View>
          )}
          <View style={{ flex: 1 }}>
            <Text style={s.matchName}>{match.displayName}</Text>
            {subtitle ? <Text style={s.matchDept}>{subtitle}</Text> : null}
          </View>
          {matchColor && match.compatibility ? (
            <View style={[s.compatBadge, { backgroundColor: `${matchColor}22` }]}>
              <Text style={[s.compatBadgeTxt, { color: matchColor }]}>
                {COMPAT_LABEL[match.compatibility]}
              </Text>
            </View>
          ) : null}
        </View>

        {shared.length ? (
          <View style={s.tagWrap}>
            {shared.slice(0, 4).map((c) => (
              <View key={c} style={[s.tagPill, { backgroundColor: `${theme.colors.accent}22` }]}>
                <Text style={[s.tagPillTxt, { color: theme.colors.accent }]}>{c}</Text>
              </View>
            ))}
            {shared.length > 4 ? <Text style={s.muted}>另有 {shared.length - 4} 門</Text> : null}
          </View>
        ) : null}

        {match.complementaryPairs?.length ? (
          <View style={{ marginTop: theme.space.sm }}>
            <Text style={s.softLabel}>互補科目</Text>
            <View style={{ gap: 4 }}>
              {match.complementaryPairs.slice(0, 2).map((pair, i) => (
                <View key={i} style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                  <Ionicons name="git-merge-outline" size={12} color={theme.colors.success} />
                  <Text style={{ color: theme.colors.text, fontSize: 12 }}>{pair.subject}</Text>
                </View>
              ))}
            </View>
          </View>
        ) : null}

        {match.reasons?.length ? (
          <View style={{ marginTop: theme.space.sm, gap: 4 }}>
            {match.reasons.slice(0, 2).map((r, i) => (
              <View key={i} style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                <Ionicons name="star-outline" size={12} color={theme.colors.accent} />
                <Text style={{ fontSize: 12, color: theme.colors.text }}>{r}</Text>
              </View>
            ))}
          </View>
        ) : null}
      </View>
      <BuddyContactButton match={match} />
    </View>
  );
};

// ============================================================================
// STUDY GROUP CARD
// ============================================================================

const STYLE_LABEL: Record<StudyGroup['style'], string> = {
  collaborative: '協作式',
  tutorial: '教學式',
  discussion: '討論式',
  practice: '練習式',
};

/**
 * 讀書會只存在建立者的裝置上，沒有其他成員，
 * 所以卡片只列建立時填的內容，不顯示人數或名額。
 */
const StudyGroupCard: React.FC<{
  group: StudyGroup;
  /** 刪除這個讀書會。刪掉了回傳 true；沒刪成回傳 false，卡片留著並說明。 */
  onDelete: (group: StudyGroup) => Promise<boolean>;
}> = ({ group, onDelete }) => {
  const s = useThemeStyleSheet(createStyles);
  const location = group.location?.trim();
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);

  const remove = async () => {
    if (busy) return;
    setBusy(true);
    setFailed(false);
    // 刪掉之後這張卡片就不在清單裡了，不用再更新它。
    if (await onDelete(group)) return;
    setBusy(false);
    setFailed(true);
  };

  return (
    <View
      style={[
        s.groupCard,
        { backgroundColor: theme.colors.surface, borderColor: theme.colors.border },
      ]}
    >
      <View style={s.groupHeader}>
        <View style={{ flex: 1 }}>
          <Text style={s.groupName}>{group.name}</Text>
          <Text style={s.groupCourse}>{group.courseName}</Text>
        </View>
        <View style={s.styleBadge}>
          <Text style={s.styleBadgeTxt}>{STYLE_LABEL[group.style]}</Text>
        </View>
      </View>

      {group.meetingSchedule?.length ? (
        <View style={s.groupLine}>
          <Ionicons name="calendar-outline" size={14} color={theme.colors.textSecondary} />
          <Text style={s.scheduleTxt}>{group.meetingSchedule.map(formatTimeSlot).join('、')}</Text>
        </View>
      ) : null}
      {location ? (
        <View style={s.groupLine}>
          <Ionicons name="location-outline" size={14} color={theme.colors.textSecondary} />
          <Text style={s.scheduleTxt}>{location}</Text>
        </View>
      ) : null}

      {confirming ? (
        <View style={s.confirmBox}>
          <Text accessibilityLiveRegion="polite" style={s.confirmTxt}>
            要刪除「{group.name}」嗎？只會從這台裝置移除。
          </Text>
          {failed ? (
            <Text accessibilityRole="alert" accessibilityLiveRegion="assertive" style={s.formError}>
              沒有刪除成功，請再試一次。
            </Text>
          ) : null}
          <View style={s.confirmActions}>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="取消，不刪除"
              disabled={busy}
              onPress={() => {
                setConfirming(false);
                setFailed(false);
              }}
              style={({ pressed }) => [s.secondaryBtn, s.confirmBtn, pressed && s.pressed]}
            >
              <Text style={s.secondaryBtnTxt}>取消</Text>
            </Pressable>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={`確定刪除讀書會 ${group.name}`}
              accessibilityState={{ disabled: busy, busy }}
              disabled={busy}
              onPress={remove}
              style={({ pressed }) => [s.secondaryBtn, s.confirmBtn, busy && { opacity: 0.65 }, pressed && s.pressed]}
            >
              {busy ? (
                <ActivityIndicator accessibilityLabel="刪除中" color={theme.colors.danger} />
              ) : (
                <Text style={[s.secondaryBtnTxt, { color: theme.colors.danger }]}>刪除</Text>
              )}
            </Pressable>
          </View>
        </View>
      ) : (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`刪除讀書會 ${group.name}`}
          onPress={() => setConfirming(true)}
          style={({ pressed }) => [s.textBtn, pressed && s.pressed]}
        >
          <Text style={s.textBtnTxt}>刪除</Text>
        </Pressable>
      )}
    </View>
  );
};

// ============================================================================
// MAIN PANEL
// ============================================================================

export function StudyBuddyPanel() {
  const s = useThemeStyleSheet(createStyles);
  const auth = useAuth();
  const { school } = useSchool();
  const uid = auth.user?.uid ?? null;
  const displayName =
    auth.profile?.displayName?.trim() || auth.user?.displayName?.trim() || '同學';
  // 系所只用帳號資料裡真的有的；沒有就不顯示，不填「未設定」之類的字樣。
  const department = auth.profile?.department?.trim() || '';
  const schoolId = school?.id ?? null;
  // 示範帳號與示範模式沒有連接學校的資料。
  const demo = isFirebaseMockMode() || isDemoUid(uid);

  const [activeTab, setActiveTab] = useState<TabType>('buddy');
  const [refreshing, setRefreshing] = useState(false);
  const [loading, setLoading] = useState(true);
  const [profile, setProfile] = useState<StudyProfile | null>(null);
  const [matches, setMatches] = useState<BuddyMatch[]>([]);
  const [matchLimit, setMatchLimit] = useState(MATCH_PAGE_SIZE);
  const [groups, setGroups] = useState<StudyGroup[]>([]);
  const [groupNotice, setGroupNotice] = useState<string | null>(null);
  const [reviews, setReviews] = useState<CourseReviewDoc[]>([]);
  const [reviewStatus, setReviewStatus] = useState<ReviewStatus>('idle');
  const [reviewFilter, setReviewFilter] = useState('');
  const [reviewSend, setReviewSend] = useState<ReviewSendStatus>('idle');
  const [helpfulBusy, setHelpfulBusy] = useState<ReadonlySet<string>>(() => new Set());
  const [helpfulFailed, setHelpfulFailed] = useState<ReadonlySet<string>>(() => new Set());
  const [showReviewModal, setShowReviewModal] = useState(false);
  const [showGroupModal, setShowGroupModal] = useState(false);
  // 讀取失敗和沒有資料要分開呈現；同學名單與讀書會的來源不同，各自讀取、各自記錄。
  const [rosterIssue, setRosterIssue] = useState<RosterIssue | null>(null);
  const [rosterPartial, setRosterPartial] = useState(false);
  const [groupsLoading, setGroupsLoading] = useState(true);
  const [groupsFailed, setGroupsFailed] = useState(false);
  // 這個帳號的資料讀完過一次，下拉重新整理時才保留畫面上的內容；
  // 還沒讀完過（剛開啟、剛換帳號）就顯示讀取中，不把還沒讀到說成沒有，也不顯示上一個帳號的。
  const [rosterLoadedFor, setRosterLoadedFor] = useState<string | null | undefined>(undefined);
  const [groupsLoadedFor, setGroupsLoadedFor] = useState<string | null | undefined>(undefined);
  // 換帳號或重新整理後，較早送出的讀取結果不能蓋掉較新的。
  const uidRef = React.useRef(uid);
  uidRef.current = uid;
  const loadTicket = React.useRef(0);
  const groupTicket = React.useRef(0);
  const reviewTicket = React.useRef(0);
  const reviewStatusRef = React.useRef<ReviewStatus>('idle');
  const helpfulPending = React.useRef(new Set<string>());

  const loadRoster = useCallback(async () => {
    const ticket = ++loadTicket.current;
    setLoading(true);
    const viewer = uid ?? 'guest';
    // 示範配對只給示範帳號與示範模式；正式帳號沒有名冊時照實顯示，不拿示範資料充數。
    const includeSamples = isFirebaseMockMode() || isDemoUid(uid);
    const [p, r] = await Promise.allSettled([
      buildMyStudyProfile(viewer, displayName, department),
      getStudyBuddyRoster(viewer, displayName, department, { includeSamples }),
    ]);
    if (loadTicket.current !== ticket) return;
    setProfile(p.status === 'fulfilled' ? p.value : null);
    setMatches(r.status === 'fulfilled' ? r.value.matches : []);
    setRosterPartial(r.status === 'fulfilled' && r.value.partial);
    setRosterIssue(
      r.status === 'fulfilled' ? null : isRosterConnectionError(r.reason) ? 'disconnected' : 'failed',
    );
    for (const result of [p, r]) {
      if (result.status === 'rejected') console.warn('[StudyBuddy] load failed:', result.reason);
    }
    setLoading(false);
    setRosterLoadedFor(uid);
  }, [uid, displayName, department]);

  /** 讀書會存在裝置上，讀取不必等名冊；也不讓較慢的名冊讀取蓋掉剛建立或剛刪除的結果。 */
  const loadGroups = useCallback(async () => {
    const ticket = ++groupTicket.current;
    setGroupsLoading(true);
    let stored: StudyGroup[] = [];
    let failed = false;
    try {
      stored = await getStudyGroups(uid);
    } catch (e) {
      failed = true;
      console.warn('[StudyBuddy] load failed:', e);
    }
    if (groupTicket.current !== ticket) return;
    setGroups(stored);
    setGroupsFailed(failed);
    setGroupsLoading(false);
    setGroupsLoadedFor(uid);
  }, [uid]);

  const reviewsAvailable = !!uid && !!schoolId && !demo;

  const setReviewState = useCallback((next: ReviewStatus) => {
    reviewStatusRef.current = next;
    setReviewStatus(next);
  }, []);

  /**
   * silent：按了「有幫助」之後的背景更新。refresh：下拉重新整理。
   * 這兩種在畫面上已經有評價時不切回讀取中。背景更新失敗時保留已經讀到的評價；
   * 下拉重新整理失敗、或畫面上本來就沒有評價時，照一般的讀取失敗呈現。
   */
  const loadReviews = useCallback(
    async (mode?: 'silent' | 'refresh') => {
      const ticket = ++reviewTicket.current;
      if (!schoolId || !reviewsAvailable) {
        setReviews([]);
        setReviewState('idle');
        return;
      }
      const keepList = !!mode && reviewStatusRef.current === 'ready';
      if (!keepList) setReviewState('loading');
      try {
        const rows = await listCourseReviews(schoolId, { lim: REVIEW_LIMIT });
        if (reviewTicket.current !== ticket) return;
        setReviews(rows);
        setReviewState('ready');
      } catch (e) {
        if (reviewTicket.current !== ticket) return;
        console.warn('[StudyBuddy] review load failed:', e);
        if (mode === 'silent' && keepList) return;
        // 讀不到不等於沒有評價：清掉舊資料，交給畫面顯示失敗並重試。
        setReviews([]);
        setReviewState(isPermissionDeniedError(e) ? 'denied' : 'failed');
      }
    },
    [schoolId, reviewsAvailable, setReviewState],
  );

  useEffect(() => {
    void loadRoster();
  }, [loadRoster]);

  useEffect(() => {
    void loadGroups();
  }, [loadGroups]);

  useEffect(() => {
    // 換帳號後從第一頁開始列，上一個帳號的提示也不再適用。
    setMatchLimit(MATCH_PAGE_SIZE);
    setGroupNotice(null);
    setReviewSend('idle');
  }, [uid]);

  useEffect(() => {
    if (activeTab === 'review') void loadReviews();
  }, [activeTab, loadReviews]);

  const onRefresh = async () => {
    setRefreshing(true);
    await Promise.all([
      loadRoster(),
      loadGroups(),
      activeTab === 'review' ? loadReviews('refresh') : Promise.resolve(),
    ]);
    setRefreshing(false);
  };

  const handleTabChange = (tab: TabType) => {
    setGroupNotice(null);
    setActiveTab(tab);
  };

  /** 成功回傳 null；失敗回傳要顯示在表單上的原因，表單內容由視窗保留。 */
  const onCreateGroup = async (input: GroupDraft): Promise<string | null> => {
    if (!uid) return '請先登入，再建立讀書會。';
    try {
      const newGroup = await createStudyGroup(
        input.courseName,
        input.courseCode,
        input.name,
        uid,
        displayName,
        [{ dayOfWeek: input.dayOfWeek, startHour: input.startHour, endHour: input.endHour }],
        input.location,
        input.style,
      );
      // 儲存期間換了帳號：這個讀書會屬於前一個帳號，不放進現在這份清單。
      if (uidRef.current !== uid) return null;
      // 建立之前送出、還沒回來的讀取是舊的清單，回來了也不採用。
      groupTicket.current += 1;
      setGroupsLoading(false);
      setGroups((prev) => [newGroup, ...prev]);
      // 讀書會只存在這台裝置，沒有發布給其他同學，不能說「已上架」。
      setGroupNotice(`已建立「${newGroup.name}」。`);
      return null;
    } catch (e) {
      console.warn('[StudyBuddy] create group failed:', e);
      return GROUP_SAVE_FAILED;
    }
  };

  const onDeleteGroup = async (group: StudyGroup): Promise<boolean> => {
    if (!uid) return false;
    try {
      await deleteStudyGroup(uid, group.id);
    } catch (e) {
      console.warn('[StudyBuddy] delete group failed:', e);
      return false;
    }
    // 刪除期間換了帳號：現在這份清單是另一個帳號的，不去動它。
    if (uidRef.current !== uid) return true;
    // 刪除之前送出、還沒回來的讀取還帶著這個讀書會，回來了也不採用。
    groupTicket.current += 1;
    setGroupsLoading(false);
    setGroups((prev) => prev.filter((item) => item.id !== group.id));
    setGroupNotice(`「${group.name}」已從這台裝置刪除。`);
    return true;
  };

  const onHelpful = async (reviewId: string) => {
    if (!schoolId || !uid || !reviewsAvailable) return;
    // 同一則還在處理時不重複送出；其他評價不受影響，可以接著按。
    if (helpfulPending.current.has(reviewId)) return;
    helpfulPending.current.add(reviewId);
    setHelpfulBusy(new Set(helpfulPending.current));
    setHelpfulFailed((failed) => withoutId(failed, reviewId));
    try {
      const helped = await toggleReviewHelpful(schoolId, reviewId, uid);
      // 先把結果記在畫面上：接下來的背景更新就算失敗，也不會看起來像沒按到，再按一次變成取消。
      if (typeof helped === 'boolean' && uidRef.current === uid) {
        setReviews((rows) => rows.map((row) => (row.id === reviewId ? withHelpful(row, uid, helped) : row)));
      }
      await loadReviews('silent');
    } catch (e) {
      console.warn('[StudyBuddy] helpful toggle failed:', e);
      // 每一則各自記錄：另一則之後也失敗時，這一則的說明不會被蓋掉。
      setHelpfulFailed((failed) => new Set(failed).add(reviewId));
    } finally {
      helpfulPending.current.delete(reviewId);
      setHelpfulBusy(new Set(helpfulPending.current));
    }
  };

  const filterQuery = reviewFilter.trim();
  const filteredReviews = useMemo(() => {
    const q = filterQuery.toLowerCase();
    if (!q) return reviews;
    return reviews.filter((r) => `${r.courseName} ${r.courseCode}`.toLowerCase().includes(q));
  }, [reviews, filterQuery]);

  const reviewAgg = useMemo(() => aggregateReviews(filteredReviews), [filteredReviews]);
  const strengths = (profile?.strengths ?? []).filter((tag) => tag !== UNSORTED_SUBJECT);

  const shownMatches = matches.slice(0, matchLimit);
  const hiddenMatches = matches.length - shownMatches.length;
  const nextMatches = Math.min(MATCH_PAGE_SIZE, hiddenMatches);
  const listNote = matchListNote(matches, rosterPartial);
  // 這個帳號還沒讀完過就是讀取中（換帳號後的第一個畫面也算）；讀完過之後，只有下拉重新整理時保留內容。
  const rosterBusy = rosterLoadedFor !== uid || (loading && !refreshing);
  const groupsBusy = groupsLoadedFor !== uid || (groupsLoading && !refreshing);

  // 課程評價需要登入、確認學校，而且不是示範模式；缺哪一項就說哪一項。
  const reviewGate: { icon: IconName; title: string; desc: string } | null = demo
    ? {
        icon: 'flask-outline',
        title: '示範模式沒有連接課程評價',
        desc: '示範模式下看不到其他同學的評價，也不能送出評價。',
      }
    : !uid
      ? {
          icon: 'log-in-outline',
          title: '登入後才能查看課程評價',
          desc: '課程評價只提供給已登入的同校成員。',
        }
      : !schoolId
        ? {
            icon: 'school-outline',
            title: '尚未確認所屬學校',
            desc: '確認所屬學校後，才能查看和撰寫課程評價。',
          }
        : null;

  return (
    <View style={s.container}>
      <ScrollView
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} />}
        contentContainerStyle={{ paddingBottom: TAB_BAR_CONTENT_BOTTOM_PADDING + theme.space.lg }}
      >
        {profile && rosterLoadedFor === uid ? (
          <View
            style={[
              s.profileCard,
              { backgroundColor: theme.colors.surface, borderColor: theme.colors.border },
            ]}
          >
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
              <View style={s.profileBadge}>
                <Ionicons name="person-circle-outline" size={28} color={theme.colors.accent} />
              </View>
              <View style={{ flex: 1 }}>
                <Text style={s.profileName}>{profile.displayName}</Text>
                {department ? <Text style={s.profileMeta}>{department}</Text> : null}
              </View>
            </View>

            {strengths.length ? (
              <View style={{ marginTop: theme.space.sm }}>
                <Text style={s.softLabel}>依成績整理的強科</Text>
                <View style={[s.tagWrap, { marginTop: 4 }]}>
                  {strengths.map((tag, idx) => (
                    <View
                      key={idx}
                      style={[s.tagPill, { backgroundColor: `${theme.colors.success}22` }]}
                    >
                      <Text style={[s.tagPillTxt, { color: theme.colors.success }]}>{tag}</Text>
                    </View>
                  ))}
                </View>
              </View>
            ) : null}
          </View>
        ) : null}

        {/* Tab switcher */}
        <View style={s.tabSwitcher} accessibilityRole="tablist">
          {(['buddy', 'group', 'review'] as TabType[]).map((t) => {
            const on = activeTab === t;
            return (
              <Pressable
                key={t}
                accessibilityRole="tab"
                accessibilityState={{ selected: on }}
                style={({ pressed }) => [s.tab, on && { borderBottomColor: theme.colors.accent }, pressed && s.pressed]}
                onPress={() => handleTabChange(t)}
              >
                <Text style={[s.tabTxt, on && { color: theme.colors.accent }]}>{t === 'buddy' ? '同修同學' : t === 'group' ? '讀書會' : '課程評價'}</Text>
              </Pressable>
            );
          })}
        </View>

        {/* 課程評價有自己的讀取狀態，不必等名冊和讀書會；下拉重新整理時保留已經讀到的內容。 */}
        {activeTab === 'review' ? (
          <View style={s.tabBody}>
            {/* 視窗關著的時候，還在送出或沒送出的評價在這裡說明，不讓結果消失在關掉的視窗裡。 */}
            {reviewSend !== 'idle' && !showReviewModal ? (
              <Text accessibilityLiveRegion="polite" style={s.notice}>
                {reviewSend === 'sending'
                  ? '有一則評價還在送出。'
                  : '上一則評價沒有送出。寫好的內容還在「寫課程評價」裡，可以再送一次。'}
              </Text>
            ) : null}
            {reviewGate ? (
              <EmptyHint icon={reviewGate.icon} title={reviewGate.title} desc={reviewGate.desc} />
            ) : reviewStatus === 'denied' ? (
              // 再試一次也不會有不同的結果，所以不放重試按鈕，也不畫成錯誤。
              <EmptyHint
                icon="lock-closed-outline"
                title="這個帳號還不能使用課程評價"
                desc="可能是這所學校還沒有開放課程評價，或這個帳號沒有權限。開放之後，下拉重新整理就能看到。"
              />
            ) : reviewStatus === 'failed' ? (
              <ErrorState
                title="課程評價讀取失敗"
                subtitle="暫時無法取得課程評價，還不知道有沒有評價。"
                hint="請稍後再試一次。"
                actionText="再試一次"
                onAction={() => void loadReviews()}
              />
            ) : reviewStatus !== 'ready' ? (
              <ActivityIndicator
                accessibilityLabel="正在讀取課程評價"
                style={{ marginTop: 16 }}
                color={theme.colors.accent}
              />
            ) : (
              <>
                {reviews.length > 0 ? (
                  <View style={s.searchBox}>
                    <Ionicons name="search" size={14} color={theme.colors.muted} />
                    <TextInput
                      value={reviewFilter}
                      onChangeText={setReviewFilter}
                      accessibilityLabel="篩選課程名稱或代碼"
                      placeholder="篩選課程名稱／代碼"
                      placeholderTextColor={theme.colors.muted}
                      style={s.searchInput}
                    />
                  </View>
                ) : null}

                {reviews.length === 0 ? (
                  <EmptyHint
                    icon="chatbox-ellipses-outline"
                    title="還沒有課程評價"
                    desc="點下方的「寫課程評價」，為你修過的課寫第一則。"
                  />
                ) : filteredReviews.length === 0 ? (
                  <>
                    <EmptyHint
                      icon="search-outline"
                      title="找不到符合的評價"
                      desc={`目前讀到的 ${reviews.length} 則評價裡，沒有課程名稱或代碼包含「${filterQuery}」的。`}
                    />
                    <Pressable
                      accessibilityRole="button"
                      style={({ pressed }) => [s.secondaryBtn, pressed && s.pressed]}
                      onPress={() => setReviewFilter('')}
                    >
                      <Text style={s.secondaryBtnTxt}>清除篩選</Text>
                    </Pressable>
                  </>
                ) : (
                  <>
                    <ReviewSummary reviews={filteredReviews} agg={reviewAgg} />
                    {filteredReviews.map((r) => (
                      <ReviewCard
                        key={r.id}
                        review={r}
                        myUid={uid}
                        busy={helpfulBusy.has(r.id)}
                        failed={helpfulFailed.has(r.id)}
                        onHelpful={() => onHelpful(r.id)}
                      />
                    ))}
                    {reviews.length >= REVIEW_LIMIT ? (
                      <Text style={s.tabNote}>只讀取最近 {REVIEW_LIMIT} 則評價。</Text>
                    ) : null}
                  </>
                )}

                <Pressable
                  accessibilityRole="button"
                  style={({ pressed }) => [s.primaryBtn, { marginTop: theme.space.md }, pressed && s.pressed]}
                  onPress={() => setShowReviewModal(true)}
                >
                  <Ionicons name="create-outline" size={18} color={theme.colors.onAccent} />
                  <Text style={s.primaryBtnTxt}>寫課程評價</Text>
                </Pressable>
              </>
            )}
          </View>
        ) : (activeTab === 'buddy' ? rosterBusy : groupsBusy) ? (
          <ActivityIndicator accessibilityLabel="讀取中" style={{ marginTop: 24 }} color={theme.colors.accent} />
        ) : activeTab === 'buddy' ? (
          <View style={s.tabBody}>
            {rosterIssue === 'failed' ? (
              <ErrorState
                title="同學名單讀取失敗"
                subtitle="暫時無法取得同學名單，還不知道有沒有同修課程的同學。"
                hint="請稍後再試一次。"
                actionText="再試一次"
                onAction={loadRoster}
              />
            ) : rosterIssue === 'disconnected' && isTronClassDataFetchEnabled() ? (
              // 再試一次也讀不到，所以不放重試按鈕；也不說成沒有同學。
              <EmptyHint
                icon="cloud-offline-outline"
                title="玩課雲目前沒有連線"
                desc="讀不到課程名冊，還不知道有沒有同修課程的同學。重新連接玩課雲後，再下拉重新整理。"
              />
            ) : matches.length > 0 ? (
              <>
                {listNote ? <Text style={s.tabNote}>{listNote}</Text> : null}
                {shownMatches.map((m) => (
                  <BuddyMatchCard
                    key={`${m.isSample ? 'sample' : 'roster'}:${m.userId}`}
                    match={m}
                    partial={rosterPartial}
                  />
                ))}
                {hiddenMatches > 0 ? (
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={`再顯示 ${nextMatches} 位，還有 ${hiddenMatches} 位沒有列出`}
                    style={({ pressed }) => [s.secondaryBtn, pressed && s.pressed]}
                    onPress={() => setMatchLimit((limit) => limit + MATCH_PAGE_SIZE)}
                  >
                    <Text style={s.secondaryBtnTxt}>再顯示 {nextMatches} 位（還有 {hiddenMatches} 位）</Text>
                  </Pressable>
                ) : null}
              </>
            ) : isTronClassDataFetchEnabled() ? (
              <EmptyHint
                icon="person-outline"
                title="目前沒有同修課程的同學"
                desc="名單來自玩課雲的課程名冊。連接玩課雲並讀取課程後，再下拉重新整理。"
              />
            ) : (
              <EmptyHint
                icon="lock-closed-outline"
                title="同學名單尚未開放"
                desc="名單來自玩課雲的課程名冊，此版本尚未開啟玩課雲課程連線。"
              />
            )}
          </View>
        ) : (
          <View style={s.tabBody}>
            {!uid ? (
              <EmptyHint
                icon="log-in-outline"
                title="登入後才能建立讀書會"
                desc="讀書會依登入帳號保存。"
              />
            ) : (
              <>
                <Text style={s.tabNote}>
                  讀書會目前只{/* ui-copy-allow: privacy disclosure */}儲存在這台裝置、你的帳號底下，其他同學還看不到，也無法報名。登出後會從這台裝置清除。
                </Text>
                {groupsFailed ? (
                  <ErrorState
                    title="讀書會讀取失敗"
                    subtitle="暫時無法讀取這台裝置上的讀書會。"
                    hint="請再試一次。"
                    actionText="再試一次"
                    onAction={loadGroups}
                  />
                ) : (
                  <>
                    {groupNotice ? (
                      <Text accessibilityLiveRegion="polite" style={s.notice}>
                        {groupNotice}
                      </Text>
                    ) : null}
                    {groups.length === 0 ? (
                      <EmptyHint icon="people-outline" title="暫無讀書會" desc="點下方的「建立讀書會」建立第一場。" />
                    ) : (
                      groups.map((g) => <StudyGroupCard key={g.id} group={g} onDelete={onDeleteGroup} />)
                    )}
                    <Pressable
                      accessibilityRole="button"
                      style={({ pressed }) => [s.primaryBtn, { marginTop: theme.space.md }, pressed && s.pressed]}
                      onPress={() => {
                        setGroupNotice(null);
                        setShowGroupModal(true);
                      }}
                    >
                      <Ionicons name="add-circle-outline" size={18} color={theme.colors.onAccent} />
                      <Text style={s.primaryBtnTxt}>建立讀書會</Text>
                    </Pressable>
                  </>
                )}
              </>
            )}
          </View>
        )}
      </ScrollView>

      {/* 換帳號時重新建立兩個視窗，上一個帳號沒送出的內容不會留給下一個人。 */}
      <ReviewModal
        key={`review:${uid ?? ''}`}
        visible={showReviewModal}
        onDismiss={() => setShowReviewModal(false)}
        onStatus={setReviewSend}
        onSubmitted={() => {
          setShowReviewModal(false);
          void loadReviews();
        }}
      />
      <CreateGroupModal
        key={`group:${uid ?? ''}`}
        visible={showGroupModal}
        onDismiss={() => setShowGroupModal(false)}
        onCreate={onCreateGroup}
      />
    </View>
  );
}

// ─── Sub components ──────────────────────────────────────

const EmptyHint: React.FC<{ icon: IconName; title: string; desc: string }> = ({ icon, title, desc }) => (
  <View style={{ alignItems: 'center', paddingVertical: 32, gap: 8 }}>
    <Ionicons name={icon} size={36} color={theme.colors.textSecondary} />
    <Text style={{ fontSize: 14, fontWeight: '700', color: theme.colors.text }}>{title}</Text>
    <Text style={{ fontSize: 12, lineHeight: 18, color: theme.colors.textSecondary, textAlign: 'center' }}>{desc}</Text>
  </View>
);

/** 表單上的錯誤訊息：留在視窗裡、靠近送出按鈕，填好的內容不受影響。 */
const FormError: React.FC<{ message: string | null }> = ({ message }) => {
  const s = useThemeStyleSheet(createStyles);
  if (!message) return null;
  return (
    <Text accessibilityRole="alert" accessibilityLiveRegion="assertive" style={s.formError}>
      {message}
    </Text>
  );
};

/** 沒有人評分的項目平均是 0，顯示「未評」而不是 0.0。 */
function formatAverage(value: number): string {
  return value > 0 ? value.toFixed(1) : '未評';
}

/**
 * 只有同一門課的評價才算平均；不同課混在一起的平均沒有意義，只說有幾則。
 * 「正面／負面」是程式用關鍵字猜的，不是作者說的，所以不顯示。
 */
const ReviewSummary: React.FC<{ reviews: CourseReviewDoc[]; agg: CourseReviewAggregate }> = ({ reviews, agg }) => {
  const s = useThemeStyleSheet(createStyles);
  const total = agg.totalCount;
  if (total === 0) return null;
  const courseCount = countCourses(reviews);
  if (courseCount > 1) {
    return (
      <View style={s.summaryCard}>
        <Text style={s.summaryCount}>{total} 則評價，來自 {courseCount} 門課</Text>
        <Text style={s.hintMuted}>輸入課程名稱或代碼，可以看單一課程的平均。</Text>
      </View>
    );
  }
  // 難度、工作量、實用可以不填；有人沒填時，這三項的平均不是全部評價的平均，要說清楚。
  const someUnrated = reviews.some(
    (review) => !(review.difficulty > 0) || !(review.workload > 0) || !(review.usefulness > 0),
  );
  return (
    <View style={s.summaryCard}>
      <Text style={s.softLabel}>{reviews[0]?.courseName}</Text>
      <View style={{ flexDirection: 'row', alignItems: 'baseline', flexWrap: 'wrap', gap: 8 }}>
        <Text style={s.avgScore}>{formatAverage(agg.avgRating)}</Text>
        <Text style={s.softLabel}>/ 5 · 以下 {total} 則評價的平均</Text>
      </View>
      <View style={{ flexDirection: 'row', gap: 8, marginTop: 6 }}>
        <StatPill label="難度" value={formatAverage(agg.avgDifficulty)} />
        <StatPill label="工作量" value={formatAverage(agg.avgWorkload)} />
        <StatPill label="實用" value={formatAverage(agg.avgUsefulness)} />
      </View>
      {someUnrated ? (
        <Text style={[s.hintMuted, { marginTop: 6 }]}>難度、工作量、實用只計入有填這一項的評價。</Text>
      ) : null}
      {agg.topTags.length > 0 ? (
        <View style={[s.tagWrap, { marginTop: 8 }]}>
          {agg.topTags.map((t) => (
            <View key={t.tag} style={[s.tagPill, { backgroundColor: `${theme.colors.accent}22` }]}>
              <Text style={[s.tagPillTxt, { color: theme.colors.accent }]}>
                {t.tag} · {t.count}
              </Text>
            </View>
          ))}
        </View>
      ) : null}
    </View>
  );
};

const StatPill: React.FC<{ label: string; value: string }> = ({ label, value }) => {
  const s = useThemeStyleSheet(createStyles);
  return (
    <View style={s.statPill}>
      <Text style={s.statPillLabel}>{label}</Text>
      <Text style={s.statPillValue}>{value}</Text>
    </View>
  );
};

/** 評價上顯示的作者：匿名用送出時的稱呼，具名用送出時的名稱；不顯示帳號。 */
function reviewAuthor(review: CourseReviewDoc): string {
  if (review.anonymous) return review.aliasSnapshot?.trim() || '匿名同學';
  return review.authorName?.trim() || '同校同學';
}

const ReviewCard: React.FC<{
  review: CourseReviewDoc;
  myUid: string | null;
  busy: boolean;
  failed: boolean;
  onHelpful: () => void | Promise<void>;
}> = ({ review, myUid, busy, failed, onHelpful }) => {
  const s = useThemeStyleSheet(createStyles);
  const helpedByMe = !!(myUid && Array.isArray(review.helpfulBy) && review.helpfulBy.includes(myUid));
  const helpfulCount = review.helpful ?? 0;
  const stars = Math.round(review.rating);
  return (
    <View style={s.reviewItem}>
      <View>
        <Text style={s.reviewCourse}>{review.courseName}</Text>
        {review.courseCode && review.courseCode !== review.courseName ? (
          <Text style={s.reviewCourseCode}>{review.courseCode}</Text>
        ) : null}
      </View>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, marginTop: 6 }}>
        <View accessible accessibilityLabel={`整體評分 ${stars} 顆星`} style={{ flexDirection: 'row', gap: 6 }}>
          {[1, 2, 3, 4, 5].map((n) => (
            <Ionicons key={n} name={n <= stars ? 'star' : 'star-outline'} size={14} color={theme.colors.warning} />
          ))}
        </View>
        <Text style={{ color: theme.colors.textSecondary, fontSize: 12, marginLeft: 4 }}>{reviewAuthor(review)}</Text>
      </View>
      {review.comment ? <Text style={s.reviewComment}>{review.comment}</Text> : null}
      {review.tags?.length ? (
        <View style={s.tagWrap}>
          {review.tags.map((t) => (
            <View key={t} style={[s.tagPill, { backgroundColor: `${theme.colors.accent}1A` }]}>
              <Text style={[s.tagPillTxt, { color: theme.colors.accent }]}>{t}</Text>
            </View>
          ))}
        </View>
      ) : null}
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`有幫助，目前 ${helpfulCount} 人${helpedByMe ? '，你已標記' : ''}`}
        accessibilityState={{ selected: helpedByMe, disabled: busy, busy }}
        disabled={busy}
        onPress={() => void onHelpful()}
        style={({ pressed }) => [
          s.helpfulBtn,
          helpedByMe && { backgroundColor: theme.colors.accent, borderColor: theme.colors.accent },
          pressed && s.pressed,
        ]}
      >
        <Ionicons
          name={helpedByMe ? 'thumbs-up' : 'thumbs-up-outline'}
          size={14}
          color={helpedByMe ? theme.colors.onAccent : theme.colors.textSecondary}
        />
        <Text style={[s.helpfulTxt, helpedByMe && { color: theme.colors.onAccent }]}>
          有幫助 · {helpfulCount}
        </Text>
      </Pressable>
      {failed ? (
        <Text accessibilityRole="alert" accessibilityLiveRegion="polite" style={s.formError}>
          暫時無法更新「有幫助」，請稍後再試一次。
        </Text>
      ) : null}
    </View>
  );
};

// ─── ReviewModal ─────────────────────────────────────────

const ReviewModal: React.FC<{
  visible: boolean;
  onDismiss: () => void;
  onSubmitted: () => void;
  /** 送出中、沒送出、沒有待處理的評價：視窗關著時由分頁上的提示說明。 */
  onStatus: (status: ReviewSendStatus) => void;
}> = ({ visible, onDismiss, onSubmitted, onStatus }) => {
  const s = useThemeStyleSheet(createStyles);
  const auth = useAuth();
  const { school } = useSchool();
  const [courseName, setCourseName] = useState('');
  const [courseCode, setCourseCode] = useState('');
  const [rating, setRating] = useState(0);
  const [difficulty, setDifficulty] = useState(0);
  const [workload, setWorkload] = useState(0);
  const [usefulness, setUsefulness] = useState(0);
  const [comment, setComment] = useState('');
  const [tagsRaw, setTagsRaw] = useState('');
  const [anonymous, setAnonymous] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [slow, setSlow] = useState(false);
  const [attempted, setAttempted] = useState(false);
  // 換帳號時這個視窗會整個換掉；還在路上的送出回來時，沒有畫面要更新。
  const mounted = React.useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  // 具名評價顯示的名稱；帳號沒有名稱時只能匿名，不拿帳號代碼當名字。
  const authorName = auth.profile?.displayName?.trim() || auth.user?.displayName?.trim() || '';
  const signed = !anonymous && !!authorName;
  const tags = parseTags(tagsRaw);
  // 必填的還沒填好時的提示。按過送出才顯示，之後跟著填寫的內容更新，填好就消失。
  const invalid = !courseName.trim()
    ? '請填寫課程名稱。'
    : rating < 1
      ? '請先給整體評分，至少 1 顆星。'
      : null;

  // 關閉視窗不清空內容：不小心滑掉或按到返回時，寫到一半的評價還在。送出成功才清空。
  // 視窗關著的時候才回來的失敗訊息會留到下次開啟。
  useEffect(() => {
    if (!visible) {
      setError(null);
      setAttempted(false);
    }
  }, [visible]);

  const clearForm = () => {
    setCourseName('');
    setCourseCode('');
    setRating(0);
    setDifficulty(0);
    setWorkload(0);
    setUsefulness(0);
    setComment('');
    setTagsRaw('');
    setAnonymous(true);
  };

  const submit = async () => {
    if (busy) return;
    const sid = school?.id;
    const uid = auth.user?.uid;
    if (!sid || !uid || isFirebaseMockMode() || isDemoUid(uid)) {
      setError('請先登入並確認所屬學校，才能送出評價。');
      return;
    }
    setAttempted(true);
    if (invalid) {
      setError(null);
      return;
    }
    setBusy(true);
    setSlow(false);
    setError(null);
    onStatus('sending');
    // 等很久還沒有結果時，這一次送出仍在進行：不開放再送一次（會變成兩則一樣的評價），
    // 只說明還在送出。結果回來時照常處理，視窗關著也一樣。
    const slowTimer = setTimeout(() => {
      if (mounted.current) setSlow(true);
    }, REVIEW_SLOW_NOTICE_MS);
    try {
      await submitCourseReview({
        schoolId: sid,
        courseCode: courseCode.trim() || courseName.trim(),
        courseName: courseName.trim(),
        rating,
        difficulty,
        workload,
        usefulness,
        comment: comment.trim(),
        tags,
        anonymous: !signed,
        authorUid: signed ? uid : null,
        authorName: signed ? authorName : undefined,
        aliasSnapshot: signed ? undefined : '匿名同學',
      });
    } catch (e) {
      clearTimeout(slowTimer);
      console.warn('[StudyBuddy] review submit failed:', e);
      if (!mounted.current) return;
      setBusy(false);
      setSlow(false);
      // 說明原因，填好的內容保留，可以直接再送一次。
      setError(
        isPermissionDeniedError(e)
          ? '評價還沒有送出：這個帳號沒有送出課程評價的權限，或這所學校還沒有開放這項功能。內容已保留。'
          : '評價還沒有送出，內容已保留。請檢查網路後再試一次。',
      );
      onStatus('failed');
      return;
    }
    clearTimeout(slowTimer);
    if (!mounted.current) return;
    try {
      await earnXP('write_review');
    } catch {
      /* 經驗值是附帶的；評價已經送出，不因此回報失敗 */
    }
    if (!mounted.current) return;
    setBusy(false);
    setSlow(false);
    setAttempted(false);
    clearForm();
    onStatus('idle');
    onSubmitted();
  };

  return (
    <Modal visible={visible} animationType="slide" presentationStyle="formSheet" onRequestClose={onDismiss}>
      <KeyboardAvoidingView style={{ flex: 1, backgroundColor: theme.colors.bg }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <ScrollView contentContainerStyle={{ padding: 18 }} keyboardShouldPersistTaps="handled">
          <View style={s.modalHeader}>
            <Text style={s.modalTitle}>寫課程評價</Text>
            <CloseButton onPress={onDismiss} />
          </View>

          <Text style={s.fieldLabel}>課程名稱</Text>
          <TextInput
            value={courseName}
            onChangeText={setCourseName}
            accessibilityLabel="課程名稱"
            placeholder="例：程式設計（一）"
            placeholderTextColor={theme.colors.muted}
            style={s.input}
          />

          <Text style={s.fieldLabel}>課程代碼（可不填）</Text>
          <TextInput
            value={courseCode}
            onChangeText={setCourseCode}
            accessibilityLabel="課程代碼，可不填"
            placeholder="例：CSIE1001"
            placeholderTextColor={theme.colors.muted}
            style={s.input}
          />

          <Text style={s.fieldLabel}>整體評分</Text>
          <StarRow label="整體評分" rating={rating} onChange={setRating} size={28} />

          <Text style={s.fieldLabel}>難度（可不填）</Text>
          <StarRow label="難度" rating={difficulty} onChange={setDifficulty} size={20} optional />

          <Text style={s.fieldLabel}>工作量（可不填）</Text>
          <StarRow label="工作量" rating={workload} onChange={setWorkload} size={20} optional />

          <Text style={s.fieldLabel}>實用性（可不填）</Text>
          <StarRow label="實用性" rating={usefulness} onChange={setUsefulness} size={20} optional />

          <Text style={s.fieldLabel}>評論</Text>
          <TextInput
            value={comment}
            onChangeText={setComment}
            accessibilityLabel="評論"
            placeholder="分享給學弟妹這門課的真實感受⋯"
            placeholderTextColor={theme.colors.muted}
            multiline
            style={[s.input, { minHeight: 110, textAlignVertical: 'top' }]}
          />

          <Text style={s.fieldLabel}>標籤（逗號分隔，最多 6 個）</Text>
          <TextInput
            value={tagsRaw}
            onChangeText={setTagsRaw}
            accessibilityLabel="標籤，用逗號分隔，最多 6 個"
            placeholder="例：必修, 老師很罩, 期末有 project"
            placeholderTextColor={theme.colors.muted}
            style={s.input}
          />
          {tags.length > MAX_REVIEW_TAGS ? (
            <Text accessibilityLiveRegion="polite" style={s.hintMuted}>
              最多 {MAX_REVIEW_TAGS} 個標籤，後面的不會送出。
            </Text>
          ) : null}

          <View style={s.switchRow}>
            <View style={{ flex: 1 }}>
              <Text style={s.fieldLabel}>匿名評價</Text>
              <Text style={s.hintMuted}>
                {!authorName
                  ? '設定顯示名稱後才能具名評價；目前會以匿名送出。'
                  : signed
                    ? `這則評價會顯示你的名稱「${authorName}」。`
                    : `關閉後，這則評價會顯示你的名稱「${authorName}」。`}
              </Text>
            </View>
            <Switch
              accessibilityLabel="匿名評價"
              value={!signed}
              disabled={!authorName}
              onValueChange={setAnonymous}
            />
          </View>

          <FormError message={(attempted ? invalid : null) ?? error} />
          {busy && slow ? (
            <Text accessibilityLiveRegion="polite" style={[s.notice, { marginTop: theme.space.sm }]}>
              還在送出，還沒有結果；網路不穩時會比較久。可以先關閉視窗：送出後會出現在清單裡，沒送出的話內容會保留。
            </Text>
          ) : null}
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="送出評價"
            accessibilityState={{ disabled: busy, busy }}
            style={({ pressed }) => [s.primaryBtn, s.submitBtn, busy && { opacity: 0.65 }, pressed && s.pressed]}
            disabled={busy}
            onPress={submit}
          >
            {busy ? (
              <ActivityIndicator color={theme.colors.onAccent} />
            ) : (
              <Text style={s.primaryBtnTxt}>送出評價</Text>
            )}
          </Pressable>
        </ScrollView>
      </KeyboardAvoidingView>
    </Modal>
  );
};

// ─── CreateGroupModal ────────────────────────────────────

const GROUP_STYLES: StudyGroup['style'][] = ['collaborative', 'tutorial', 'discussion', 'practice'];

const CreateGroupModal: React.FC<{
  visible: boolean;
  onDismiss: () => void;
  /** 儲存讀書會。成功回傳 null；失敗回傳要顯示的原因，視窗不關、內容保留。 */
  onCreate: (input: GroupDraft) => Promise<string | null>;
}> = ({ visible, onDismiss, onCreate }) => {
  const s = useThemeStyleSheet(createStyles);
  const [name, setName] = useState('');
  const [courseName, setCourseName] = useState('');
  const [courseCode, setCourseCode] = useState('');
  const [location, setLocation] = useState('');
  const [style, setStyle] = useState<StudyGroup['style']>('collaborative');
  const [day, setDay] = useState(3);
  const [startHour, setStartHour] = useState(14);
  const [endHour, setEndHour] = useState(16);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [attempted, setAttempted] = useState(false);
  // 必填的還沒填好時的提示。按過建立才顯示，之後跟著填寫的內容更新，填好就消失。
  const invalid =
    !name.trim() || !courseName.trim()
      ? '請填寫讀書會名稱與課程名稱。'
      : endHour <= startHour
        ? '結束時間要晚於開始時間。'
        : null;

  // 關閉視窗不清空內容：不小心滑掉或按到返回時，填到一半的還在。建立成功才清空。
  useEffect(() => {
    if (!visible) {
      setError(null);
      setAttempted(false);
    }
  }, [visible]);

  const clearForm = () => {
    setName('');
    setCourseName('');
    setCourseCode('');
    setLocation('');
    setStyle('collaborative');
    setDay(3);
    setStartHour(14);
    setEndHour(16);
  };

  const submit = async () => {
    if (busy) return;
    setAttempted(true);
    if (invalid) {
      setError(null);
      return;
    }
    setBusy(true);
    setError(null);
    let failure: string | null;
    try {
      failure = await onCreate({
        name: name.trim(),
        courseName: courseName.trim(),
        courseCode: courseCode.trim(),
        location: location.trim(),
        style,
        dayOfWeek: day,
        startHour,
        endHour,
      });
    } catch (e) {
      console.warn('[StudyBuddy] create group failed:', e);
      failure = GROUP_SAVE_FAILED;
    }
    setBusy(false);
    // 失敗時填好的內容不清掉，並說明原因；成功才清空並關閉。
    if (failure) {
      setError(failure);
      return;
    }
    setAttempted(false);
    clearForm();
    onDismiss();
  };

  return (
    <Modal visible={visible} animationType="slide" presentationStyle="formSheet" onRequestClose={onDismiss}>
      <KeyboardAvoidingView style={{ flex: 1, backgroundColor: theme.colors.bg }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <ScrollView contentContainerStyle={{ padding: 18 }} keyboardShouldPersistTaps="handled">
          <View style={s.modalHeader}>
            <Text style={s.modalTitle}>建立讀書會</Text>
            <CloseButton onPress={onDismiss} />
          </View>

          <Text style={s.fieldLabel}>讀書會名稱</Text>
          <TextInput value={name} onChangeText={setName} accessibilityLabel="讀書會名稱" placeholder="例：演算法戰隊" placeholderTextColor={theme.colors.muted} style={s.input} />

          <Text style={s.fieldLabel}>課程名稱</Text>
          <TextInput value={courseName} onChangeText={setCourseName} accessibilityLabel="課程名稱" placeholder="例：演算法" placeholderTextColor={theme.colors.muted} style={s.input} />

          <Text style={s.fieldLabel}>課程代碼（可不填）</Text>
          <TextInput value={courseCode} onChangeText={setCourseCode} accessibilityLabel="課程代碼，可不填" placeholder="例：CSIE2001" placeholderTextColor={theme.colors.muted} style={s.input} />

          <Text style={s.fieldLabel}>地點（可不填）</Text>
          <TextInput value={location} onChangeText={setLocation} accessibilityLabel="地點，可不填" placeholder="例：圖書館討論室" placeholderTextColor={theme.colors.muted} style={s.input} />

          <Text style={s.fieldLabel}>風格</Text>
          <View accessibilityRole="radiogroup" accessibilityLabel="風格" style={s.chipRow}>
            {GROUP_STYLES.map((k) => {
              const on = style === k;
              return (
                <Pressable
                  key={k}
                  accessibilityRole="radio"
                  accessibilityState={{ checked: on }}
                  onPress={() => setStyle(k)}
                  style={({ pressed }) => [s.typeChip, on && { backgroundColor: theme.colors.accent, borderColor: theme.colors.accent }, pressed && s.pressed]}
                >
                  <Text style={[s.typeChipTxt, on && { color: theme.colors.onAccent }]}>{STYLE_LABEL[k]}</Text>
                </Pressable>
              );
            })}
          </View>

          <Text style={s.fieldLabel}>每週見面時間</Text>
          <View accessibilityRole="radiogroup" accessibilityLabel="每週見面的星期" style={s.chipRow}>
            {[1, 2, 3, 4, 5, 6, 7].map((d) => {
              const on = day === d;
              return (
                <Pressable
                  key={d}
                  accessibilityRole="radio"
                  accessibilityState={{ checked: on }}
                  onPress={() => setDay(d)}
                  style={({ pressed }) => [s.typeChip, on && { backgroundColor: theme.colors.accent, borderColor: theme.colors.accent }, pressed && s.pressed]}
                >
                  <Text style={[s.typeChipTxt, on && { color: theme.colors.onAccent }]}>{DAY_LABELS[d]}</Text>
                </Pressable>
              );
            })}
          </View>

          <View style={{ flexDirection: 'row', gap: 12, marginTop: 8 }}>
            <View style={{ flex: 1 }}>
              <Text style={s.fieldLabel}>開始</Text>
              <HourPicker label="開始時間" hour={startHour} onChange={setStartHour} />
            </View>
            <View style={{ flex: 1 }}>
              <Text style={s.fieldLabel}>結束</Text>
              <HourPicker label="結束時間" hour={endHour} onChange={setEndHour} />
            </View>
          </View>

          <FormError message={(attempted ? invalid : null) ?? error} />
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="建立讀書會"
            accessibilityState={{ disabled: busy, busy }}
            style={({ pressed }) => [s.primaryBtn, s.submitBtn, busy && { opacity: 0.65 }, pressed && s.pressed]}
            disabled={busy}
            onPress={submit}
          >
            {busy ? <ActivityIndicator color={theme.colors.onAccent} /> : <Text style={s.primaryBtnTxt}>建立讀書會</Text>}
          </Pressable>
        </ScrollView>
      </KeyboardAvoidingView>
    </Modal>
  );
};

const CloseButton: React.FC<{ onPress: () => void }> = ({ onPress }) => {
  const s = useThemeStyleSheet(createStyles);
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel="關閉"
      onPress={onPress}
      style={({ pressed }) => [s.iconBtn, pressed && s.pressed]}
    >
      <Ionicons name="close" size={22} color={theme.colors.textSecondary} />
    </Pressable>
  );
};

const MIN_HOUR = 7;
const MAX_HOUR = 22;

const HourPicker: React.FC<{ label: string; hour: number; onChange: (h: number) => void }> = ({ label, hour, onChange }) => {
  const s = useThemeStyleSheet(createStyles);
  const atMin = hour <= MIN_HOUR;
  const atMax = hour >= MAX_HOUR;
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`${label}提早一小時`}
        accessibilityState={{ disabled: atMin }}
        disabled={atMin}
        onPress={() => onChange(Math.max(MIN_HOUR, hour - 1))}
        style={({ pressed }) => [s.hourBtn, atMin && { opacity: 0.4 }, pressed && s.pressed]}
      >
        <Ionicons name="remove" size={16} color={theme.colors.text} />
      </Pressable>
      <Text
        accessibilityLabel={`${label} ${String(hour).padStart(2, '0')}:00`}
        accessibilityLiveRegion="polite"
        style={{ flex: 1, textAlign: 'center', color: theme.colors.text, fontWeight: '700', fontSize: 18 }}
      >
        {String(hour).padStart(2, '0')}:00
      </Text>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`${label}延後一小時`}
        accessibilityState={{ disabled: atMax }}
        disabled={atMax}
        onPress={() => onChange(Math.min(MAX_HOUR, hour + 1))}
        style={({ pressed }) => [s.hourBtn, atMax && { opacity: 0.4 }, pressed && s.pressed]}
      >
        <Ionicons name="add" size={16} color={theme.colors.text} />
      </Pressable>
    </View>
  );
};

/** optional：這一項可以不評，再按一次已選的星數就取消。 */
const StarRow: React.FC<{
  label: string;
  rating: number;
  onChange: (r: number) => void;
  size?: number;
  optional?: boolean;
}> = ({ label, rating, onChange, size = 24, optional = false }) => {
  const s = useThemeStyleSheet(createStyles);
  return (
    <View accessibilityRole="radiogroup" accessibilityLabel={label} style={{ flexDirection: 'row' }}>
      {[1, 2, 3, 4, 5].map((n) => {
        const on = n === rating;
        return (
          <Pressable
            key={n}
            accessibilityRole="radio"
            accessibilityLabel={`${label} ${n} 顆星`}
            accessibilityState={{ checked: on }}
            accessibilityHint={optional && on ? '再按一次取消評分' : undefined}
            onPress={() => onChange(optional && on ? 0 : n)}
            style={({ pressed }) => [s.starBtn, pressed && s.pressed]}
          >
            <Ionicons name={n <= rating ? 'star' : 'star-outline'} size={size} color={theme.colors.warning} />
          </Pressable>
        );
      })}
    </View>
  );
};

// ─── Styles ──────────────────────────────────────────────

const createStyles = () => StyleSheet.create({
  container: { flex: 1, backgroundColor: theme.colors.bg },
  // A pressed button dims a little; nothing moves.
  pressed: { opacity: 0.72 },

  profileCard: {
    marginHorizontal: theme.space.lg,
    marginTop: theme.space.md,
    marginBottom: theme.space.md,
    padding: theme.space.md,
    borderRadius: theme.radius.lg,
    borderWidth: StyleSheet.hairlineWidth,
  },
  profileBadge: {
    width: 44,
    height: 44,
    borderRadius: 22,
    backgroundColor: theme.colors.surface,
    alignItems: 'center',
    justifyContent: 'center',
  },
  profileName: { fontSize: 15, fontWeight: '700', color: theme.colors.text },
  profileMeta: { fontSize: 12, color: theme.colors.textSecondary, marginTop: 2 },

  tabSwitcher: {
    flexDirection: 'row',
    marginHorizontal: theme.space.lg,
    borderBottomWidth: 1,
    borderBottomColor: theme.colors.border,
    marginTop: theme.space.sm,
  },
  tab: {
    flex: 1,
    minHeight: 44,
    paddingVertical: theme.space.md,
    alignItems: 'center',
    justifyContent: 'center',
    borderBottomWidth: 3,
    borderBottomColor: 'transparent',
  },
  tabTxt: { fontSize: 14, fontWeight: '600', color: theme.colors.textSecondary },
  tabBody: { paddingHorizontal: theme.space.lg, paddingTop: theme.space.md, gap: theme.space.md },
  tabNote: { fontSize: 12, lineHeight: 18, color: theme.colors.textSecondary },
  notice: {
    fontSize: 13,
    lineHeight: 19,
    color: theme.colors.text,
    padding: theme.space.md,
    borderRadius: theme.radius.md,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: theme.colors.border,
    backgroundColor: theme.colors.surface,
  },

  matchCard: {
    padding: theme.space.md,
    borderRadius: theme.radius.lg,
    borderWidth: 1,
  },
  sampleTag: {
    alignSelf: 'flex-start',
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 999,
    borderWidth: 1,
    borderColor: theme.colors.border,
    backgroundColor: theme.colors.bg,
    marginBottom: 10,
  },
  sampleTagTxt: { fontSize: 11, fontWeight: '700', color: theme.colors.textSecondary },
  matchHeader: { flexDirection: 'row', alignItems: 'center', gap: 10, marginBottom: 10 },
  scoreCircle: { width: 56, height: 56, borderRadius: 28, borderWidth: 2, padding: 3, alignItems: 'center', justifyContent: 'center' },
  scoreInner: { width: 44, height: 44, borderRadius: 22, alignItems: 'center', justifyContent: 'center' },
  scoreTxt: { fontSize: 16, fontWeight: '700' },
  rosterBadge: {
    width: 44,
    height: 44,
    borderRadius: 22,
    borderWidth: 1,
    borderColor: theme.colors.border,
    backgroundColor: theme.colors.bg,
    alignItems: 'center',
    justifyContent: 'center',
  },
  matchName: { fontSize: 15, fontWeight: '700', color: theme.colors.text },
  matchDept: { fontSize: 12, color: theme.colors.textSecondary, marginTop: 2 },
  compatBadge: { paddingHorizontal: 8, paddingVertical: 3, borderRadius: 999 },
  compatBadgeTxt: { fontSize: 11, fontWeight: '700' },

  tagWrap: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  tagPill: { paddingHorizontal: 8, paddingVertical: 3, borderRadius: 999 },
  tagPillTxt: { fontSize: 11, fontWeight: '700' },
  softLabel: { fontSize: 11, color: theme.colors.textSecondary, fontWeight: '700' },
  muted: { fontSize: 11, color: theme.colors.muted, alignSelf: 'center' },

  groupCard: { padding: theme.space.md, borderRadius: theme.radius.lg, borderWidth: 1 },
  groupHeader: { flexDirection: 'row', alignItems: 'flex-start' },
  groupName: { fontSize: 15, fontWeight: '700', color: theme.colors.text },
  groupCourse: { fontSize: 12, color: theme.colors.textSecondary, marginTop: 2 },
  // 風格不是狀態，用中性的標籤，不用成功或警示的顏色。
  styleBadge: {
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 999,
    borderWidth: 1,
    borderColor: theme.colors.border,
    backgroundColor: theme.colors.bg,
  },
  styleBadgeTxt: { fontSize: 11, fontWeight: '700', color: theme.colors.textSecondary },
  textBtn: { alignSelf: 'flex-end', minHeight: 44, minWidth: 44, paddingHorizontal: theme.space.sm, alignItems: 'center', justifyContent: 'center', marginTop: 4 },
  textBtnTxt: { fontSize: 13, fontWeight: '700', color: theme.colors.textSecondary },
  confirmBox: { marginTop: theme.space.sm, paddingTop: theme.space.sm, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: theme.colors.border },
  confirmTxt: { fontSize: 13, lineHeight: 19, color: theme.colors.text },
  confirmActions: { flexDirection: 'row', gap: theme.space.sm, marginTop: theme.space.sm },
  confirmBtn: { flex: 1 },
  groupLine: { flexDirection: 'row', alignItems: 'center', gap: 6, marginTop: 8 },
  scheduleTxt: { flex: 1, fontSize: 12, color: theme.colors.textSecondary },

  primaryBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    minHeight: 44,
    paddingVertical: 12,
    borderRadius: theme.radius.md,
    backgroundColor: theme.colors.accent,
  },
  primaryBtnTxt: { color: theme.colors.onAccent, fontWeight: '700', fontSize: 14 },
  submitBtn: { marginTop: theme.space.lg },
  secondaryBtn: {
    alignItems: 'center',
    justifyContent: 'center',
    minHeight: 44,
    paddingHorizontal: theme.space.md,
    paddingVertical: 10,
    borderRadius: theme.radius.md,
    borderWidth: 1,
    borderColor: theme.colors.border,
    backgroundColor: theme.colors.surface,
  },
  secondaryBtnTxt: { color: theme.colors.text, fontWeight: '700', fontSize: 14 },

  searchBox: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 10,
    backgroundColor: theme.colors.surface,
    borderRadius: theme.radius.sm,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: theme.colors.border,
  },
  // 輸入框本身撐滿 44pt 高，點在框內任何高度都能開始輸入。
  searchInput: { flex: 1, minHeight: 44, color: theme.colors.text, fontSize: 13, paddingVertical: 0 },

  summaryCard: {
    padding: theme.space.md,
    borderRadius: theme.radius.lg,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: theme.colors.border,
    backgroundColor: theme.colors.surface,
  },
  avgScore: { fontSize: 32, fontWeight: '700', color: theme.colors.accent },
  summaryCount: { fontSize: 15, fontWeight: '700', color: theme.colors.text },
  statPill: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: theme.colors.bg,
    borderRadius: theme.radius.sm,
    paddingHorizontal: 8,
    paddingVertical: 6,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: theme.colors.border,
  },
  statPillLabel: { fontSize: 11, color: theme.colors.textSecondary, fontWeight: '700' },
  statPillValue: { fontSize: 13, color: theme.colors.text, fontWeight: '700' },

  reviewItem: {
    padding: theme.space.md,
    borderRadius: theme.radius.md,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: theme.colors.border,
    backgroundColor: theme.colors.surface,
    gap: 6,
  },
  reviewCourse: { fontSize: 14, fontWeight: '700', color: theme.colors.text },
  reviewCourseCode: { fontSize: 11, color: theme.colors.textSecondary },
  reviewComment: { fontSize: 13, color: theme.colors.text, lineHeight: 19, marginTop: 4 },

  helpfulBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    alignSelf: 'flex-start',
    minHeight: 44,
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 999,
    backgroundColor: theme.colors.bg,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: theme.colors.border,
  },
  helpfulTxt: { fontSize: 11, color: theme.colors.textSecondary, fontWeight: '700' },

  modalHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 14 },
  modalTitle: { fontSize: 18, fontWeight: '700', color: theme.colors.text },
  iconBtn: { width: 44, height: 44, borderRadius: 22, alignItems: 'center', justifyContent: 'center' },
  fieldLabel: { fontSize: 13, fontWeight: '700', color: theme.colors.text, marginTop: 12, marginBottom: 6 },
  hintMuted: { fontSize: 11, color: theme.colors.textSecondary, marginTop: 2 },
  formError: { fontSize: 13, lineHeight: 19, color: theme.colors.danger, marginTop: theme.space.sm },
  input: {
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: theme.colors.border,
    backgroundColor: theme.colors.surface,
    borderRadius: theme.radius.sm,
    minHeight: 44,
    paddingHorizontal: 12,
    paddingVertical: 10,
    color: theme.colors.text,
    fontSize: 14,
  },
  switchRow: { flexDirection: 'row', alignItems: 'center', marginTop: theme.space.md },
  chipRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  typeChip: {
    minHeight: 44,
    justifyContent: 'center',
    paddingHorizontal: 14,
    paddingVertical: 6,
    borderRadius: 999,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: theme.colors.border,
    backgroundColor: theme.colors.surface,
  },
  typeChipTxt: { fontSize: 12, color: theme.colors.text, fontWeight: '700' },
  hourBtn: {
    width: 44,
    height: 44,
    borderRadius: 22,
    backgroundColor: theme.colors.surface,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: theme.colors.border,
    alignItems: 'center',
    justifyContent: 'center',
  },
  starBtn: { minWidth: 44, minHeight: 44, alignItems: 'center', justifyContent: 'center' },
});

export default StudyBuddyPanel;
