// ===== 基礎公告與活動 =====

export type Announcement = {
  startsAt?: string;
  endsAt?: string;
  id: string;
  title: string;
  body: string;
  publishedAt: string;
  source?: string;
  category?: AnnouncementCategory;
  attachments?: Attachment[];
  pinned?: boolean;
  expiresAt?: string;
  schoolId?: string;
  summary?: string;
  originalUrl?: string;
  sourceId?: string;
  origin?: string;
  office?: string;
  visible?: boolean;
  studentFeed?: boolean;
  audience?: string;
};

export type AnnouncementCategory = 'general' | 'academic' | 'event' | 'emergency' | 'system';

export type ClubEvent = {
  appRegistrationConfigured?: boolean;
  id: string;
  title: string;
  description: string;
  startsAt: string;
  endsAt?: string;
  location?: string;
  capacity?: number;
  registeredCount?: number;
  category?: EventCategory;
  organizer?: string;
  imageUrl?: string;
  registrationDeadline?: string;
  fee?: number;
  tags?: string[];
  schoolId?: string;
};

export type EventCategory =
  | 'academic'
  | 'sports'
  | 'arts'
  | 'social'
  | 'career'
  | 'workshop'
  | 'competition';

// ===== 地點與餐廳 =====

export type Poi = {
  id: string;
  name: string;
  description?: string;
  category: PoiCategory;
  lat: number;
  lng: number;
  floor?: number;
  building?: string;
  openingHours?: OpeningHours;
  imageUrl?: string;
  facilities?: string[];
  accessible?: boolean;
  crowdLevel?: 'low' | 'medium' | 'high';
  schoolId?: string;
};

export type PoiCategory =
  | 'building'
  | 'food'
  | 'library'
  | 'cafeteria'
  | 'parking'
  | 'sports'
  | 'lab'
  | 'office'
  | 'dormitory'
  | 'medical'
  | 'convenience'
  | 'other';

export type CrowdLevel = 'low' | 'medium' | 'high' | 'very_high';

export type PoiReview = {
  id: string;
  uid: string;
  schoolId?: string;
  displayName?: string | null;
  avatarUrl?: string | null;
  rating: number;
  comment: string;
  tags?: string[];
  createdAt?: string;
  updatedAt?: string;
  helpful: number;
  helpfulBy?: string[];
};

export type PoiCrowdReport = {
  id: string;
  uid: string;
  schoolId?: string;
  level: CrowdLevel;
  createdAt?: string;
};

export type PoiReportType = 'closed' | 'wrong_info' | 'accessibility' | 'safety' | 'other';

export type PoiReport = {
  id: string;
  uid: string;
  schoolId?: string;
  email?: string | null;
  type: PoiReportType;
  description: string;
  createdAt?: string;
  status: 'pending' | 'resolved' | 'rejected';
};

export type OpeningHours = {
  monday?: DayHours;
  tuesday?: DayHours;
  wednesday?: DayHours;
  thursday?: DayHours;
  friday?: DayHours;
  saturday?: DayHours;
  sunday?: DayHours;
};

export type DayHours = {
  open: string;
  close: string;
  closed?: boolean;
};

export type CafeteriaPilotStatus = 'inactive' | 'pilot' | 'live';

export type CafeteriaOperatorRole = 'owner' | 'manager' | 'staff';

export type MerchantAssignmentStatus = 'active' | 'inactive';

export type Cafeteria = {
  id: string;
  schoolId?: string;
  name: string;
  description?: string;
  merchantId?: string;
  brandKey?: string;
  location?: string;
  openingHours?: string;
  seatingCapacity?: number;
  currentOccupancy?: number;
  pilotStatus?: CafeteriaPilotStatus;
  orderingEnabled?: boolean;
  activeOperatorCount?: number;
  rating?: number | string;
  reviewCount?: number;
  sourceLabel?: string;
  sourceUrl?: string;
  verifiedAt?: string;
  createdAt?: string;
  updatedAt?: string;
};

export type MerchantAssignment = {
  schoolId: string;
  schoolName?: string | null;
  cafeteriaId: string;
  cafeteriaName: string;
  merchantId: string;
  brandKey?: string | null;
  operatorRole: CafeteriaOperatorRole;
  status: MerchantAssignmentStatus;
  orderingEnabled: boolean;
  pilotStatus: CafeteriaPilotStatus;
  displayName?: string | null;
  email?: string | null;
  lastActiveAt?: string | null;
};

export type MenuItem = {
  id: string;
  name: string;
  cafeteria: string;
  cafeteriaId?: string;
  availableOn: string;
  price?: number;
  category?: MenuCategory;
  description?: string;
  imageUrl?: string;
  image?: string;
  calories?: number;
  allergens?: string[];
  vegetarian?: boolean;
  vegan?: boolean;
  rating?: number;
  ratingCount?: number;
  soldOut?: boolean;
  customizable?: boolean;
  popular?: boolean;
  waitTime?: number;
  sourceLabel?: string;
  sourceUrl?: string;
  verifiedAt?: string;
  schoolId?: string;
  orderingEnabled?: boolean;
  pilotStatus?: CafeteriaPilotStatus;
};

export type MenuCategory = 'main' | 'side' | 'soup' | 'dessert' | 'beverage' | 'set';

// ===== 使用者與認證 =====

export type User = {
  id: string;
  email: string;
  displayName?: string;
  photoUrl?: string;
  avatarUrl?: string | null;
  studentId?: string;
  department?: string;
  year?: number;
  role: UserRole;
  schoolId: string;
  createdAt: string;
  updatedAt?: string;
  settings?: UserSettings;
  pushToken?: string;
  lastActiveAt?: string;
  phone?: string | null;
  bio?: string | null;
  joinedAt?: string;
  balance?: number;
  isPublicProfile?: boolean;
};

export type UserRole =
  | 'student'
  | 'teacher'
  | 'professor'
  | 'ta'
  | 'club_officer'
  | 'department_head'
  | 'principal'
  | 'admin'
  | 'staff'
  | 'alumni'
  | 'department'
  | 'school'
  | 'vendor'
  | 'guest';

/**
 * RoleGroup 控制：分頁可見、權限基礎集、Today cockpit 派發。
 *
 * 注意：`ta` / `club_officer` / `alumni` / `guest` 故意不歸入更大的群組，
 * 因為它們的 dashboard 與資料邊界與其他群組不同（TA 看待批改的協助課；社團
 * 幹部看自家社團；校友只看公開內容；訪客只看 marketing view）。
 */
export type RoleGroup =
  | 'student'
  | 'teacher'
  | 'ta'
  | 'club_officer'
  | 'staff'
  | 'department_head'
  | 'admin'
  | 'alumni'
  | 'guest';

export type RoleMode = 'guest' | RoleGroup;

export type UserSettings = {
  language?: string;
  theme?: 'light' | 'dark' | 'system';
  notifications?: NotificationPreferences | boolean;
  emailNotifications?: boolean;
  accessibility?: AccessibilitySettings;
};

export type NotificationPreferences = {
  announcements?: boolean;
  events?: boolean;
  grades?: boolean;
  assignments?: boolean;
  messages?: boolean;
  quietHoursStart?: string;
  quietHoursEnd?: string;
};

export type AccessibilitySettings = {
  fontSize?: 'small' | 'medium' | 'large' | 'xlarge';
  highContrast?: boolean;
  reduceMotion?: boolean;
  screenReader?: boolean;
};

// ===== 課程與學業 =====

export type Course = {
  id: string;
  code: string;
  name: string;
  instructor: string;
  teacher?: string;
  credits: number;
  semester: string;
  category?: string;
  department?: string;
  description?: string;
  schedule: CourseSchedule[];
  dayOfWeek?: number;
  startTime?: string;
  endTime?: string;
  startPeriod?: number;
  endPeriod?: number;
  location?: string;
  color?: string;
  capacity?: number;
  enrolled?: number;
  prerequisites?: string[];
  syllabus?: string;
  schoolId?: string;
};

export type CourseSchedule = {
  dayOfWeek: number;
  startTime: string;
  endTime: string;
  location: string;
  day?: number;
  startPeriod?: number;
  endPeriod?: number;
};

export type Enrollment = {
  id: string;
  userId: string;
  courseId: string;
  semester: string;
  schoolId?: string;
  status: 'enrolled' | 'dropped' | 'completed' | 'waitlisted';
  grade?: string;
  gradePoints?: number;
  createdAt: string;
  enrolledAt?: string;
};

/**
 * 成績列來源語意（僅校務 adapter 邊界可掛 school-official*；UI 不自行補造）。
 * - school-official：校務 adapter 本次已驗證 session 的學校讀取
 * - school-official-offline：同 adapter 可證明 owner 的離線後備（若有）；不可用於無 owner 全域快取
 * - firebase-course：Firestore 課程成績（需真實 publishedAt；文件內偽造的 school-official* 會在讀取邊界被覆蓋）
 */
export type GradeSourceKind =
  | 'school-official'
  | 'school-official-offline'
  | 'firebase-course';

export type Grade = {
  id: string;
  userId: string;
  courseId: string;
  courseName: string;
  courseCode?: string;
  credits: number;
  semester: string;
  schoolId?: string;
  letterGrade?: string;
  gradePoints?: number;
  grade?: number;
  gradePoint?: number;
  /**
   * 績點分母尺度（例如靜宜本機換算為 4.3）。缺省表示來源未宣告尺度，UI 不得臆測。
   */
  gradePointScale?: number;
  /**
   * 績點出處：local-reference＝依校方公開對照表本機換算；source-provided＝來源列直接提供。
   */
  gradePointProvenance?: 'local-reference' | 'source-provided';
  score?: number;
  midtermScore?: number;
  finalScore?: number;
  rank?: number;
  classSize?: number;
  publishedAt?: string;
  instructor?: string;
  /** 修別：必修/選修/通識/體育… (from E校園 成績頁) */
  courseType?: string;
  /** 修課班級 */
  courseClass?: string;
  /** 英文課程名 */
  courseNameEn?: string;
  /**
   * 來源邊界標註。僅校務 adapter 可掛 school-official*；
   * Firestore 讀取邊界會標成 firebase-course（文件欄位不可冒充校務權威）。
   * 缺省／非校務收據列需 schoolId + publishedAt，否則拒絕。
   */
  gradeSource?: GradeSourceKind;
};

export type Assignment = {
  id: string;
  groupId: string;
  courseId?: string;
  title: string;
  description: string;
  dueAt: string;
  points?: number;
  type: AssignmentType;
  attachments?: Attachment[];
  submissionCount?: number;
  createdBy: string;
  createdAt: string;
  updatedAt?: string;
};

export type AssignmentType = 'homework' | 'quiz' | 'exam' | 'project' | 'presentation' | 'report';

export type Submission = {
  /** Local reminder maintenance warning; never persisted with the submission. */
  reminderWarning?: string;
  id: string;
  assignmentId: string;
  userId: string;
  uid?: string;
  groupId?: string;
  content?: string;
  attachments?: Attachment[];
  submittedAt: string;
  grade?: number;
  feedback?: string;
  gradedAt?: string;
  gradedBy?: string;
  gradePublished?: boolean;
  gradeScore?: number;
  gradeFeedback?: string;
  gradePublishedAt?: string;
  gradeRevisionCount?: number;
  status: 'submitted' | 'graded' | 'late' | 'missing';
};

export type CourseSpace = {
  id: string;
  groupId: string;
  courseId?: string;
  name: string;
  description?: string;
  role?: string;
  unreadCount: number;
  assignmentCount: number;
  dueSoonCount: number;
  quizCount: number;
  moduleCount: number;
  activeSessionId: string | null;
  latestDueAt: Date | null;
  memberCount?: number;
  activeLearnerCount?: number;
  completedAssignmentCount?: number;
  completionRate?: number;
  socialProofUpdatedAt?: Date | null;
  schoolId?: string;
};

export type AmbientCueSurface =
  | 'today'
  | 'inbox'
  | 'courseHub'
  | 'teachingHub'
  | 'achievements'
  | 'campus'
  | 'department'
  | 'admin'
  | 'staff';

export type AmbientCueRole =
  | 'guest'
  | 'student'
  | 'teacher'
  | 'staff'
  | 'department'
  | 'department_head'
  | 'admin';

export type AmbientCueSignalType =
  | 'course_completion'
  | 'attendance_momentum'
  | 'teaching_review'
  | 'leaderboard_momentum'
  | 'campus_popularity'
  | 'approval_backlog'
  | 'admin_activity';

export type AmbientCueTarget = {
  tab?: string;
  screen?: string;
  params?: Record<string, unknown>;
};

export type AmbientCue = {
  id: string;
  surface: AmbientCueSurface;
  role: AmbientCueRole;
  signalType: AmbientCueSignalType;
  headline: string;
  body: string;
  ctaLabel: string;
  target?: AmbientCueTarget;
  metric?: string;
  distinctUserCount: number;
  updatedAt: Date | null;
  dismissKey: string;
};

// ===== Campus Agent OS =====

export type AgentActionKind =
  | 'navigate'
  | 'schedule_reminder'
  | 'create_reminder_draft'
  | 'split_assignment'
  | 'start_navigation'
  | 'draft_message'
  | 'queue_action'
  | 'reserve_draft'
  | 'submit_draft'
  | 'check_in'
  | 'open_url';

export type CampusActorRole =
  | 'student'
  | 'teacher'
  | 'staff'
  | 'department'
  | 'department_head'
  | 'admin'
  | 'school'
  | 'vendor';

export type ActionPrecondition =
  | 'signed_in'
  | 'is_self'
  | 'school_member'
  | 'group_member'
  | 'group_manager'
  | 'teaching_staff'
  | 'service_staff'
  | 'admin';

export type ActionEffect =
  | 'navigate_only'
  | 'create_draft'
  | 'schedule_local_reminder'
  | 'write_user_queue'
  | 'write_group_data'
  | 'write_school_data';

export type RoleActionPolicy = {
  role: CampusActorRole;
  allowedActions: Array<AgentActionKind | string>;
  preconditions: ActionPrecondition[];
  effects: ActionEffect[];
};

export type AcademicAuthoritySource = 'tronclass' | 'e_campus' | 'firebase_projection';

export type AcademicSourceSnapshot = {
  id: string;
  userId: string;
  schoolId: string;
  sources: CampusRoleDataSource[];
  sourceAuthority: AcademicAuthoritySource[];
  courses?: Course[];
  grades?: Grade[];
  attendance?: AttendanceSummary[];
  inboxTasks?: InboxTask[];
  generatedAt: Date | null;
  expiresAt?: Date | null;
};

export type AuthorizedAcademicContext = {
  userId: string;
  schoolId: string;
  roleGroup: Exclude<CampusActorRole, 'department' | 'school'>;
  snapshot: AcademicSourceSnapshot;
  canReadOwnAcademicProjection: boolean;
  managedCourseIds: string[];
  serviceDomains: string[];
};

export type ActionQueueStatus = 'draft' | 'pending_confirmation' | 'confirmed' | 'dismissed';

export type ActionQueuePermissionScope =
  | 'public'
  | 'school_public'
  | 'user_private'
  | 'academic_private';

export type ActionQueueItem = {
  id: string;
  userId: string;
  schoolId?: string;
  label: string;
  action: AgentActionKind | string;
  params?: Record<string, unknown>;
  requiresConfirmation: true;
  sensitivity?: 'low' | 'medium' | 'high' | 'sensitive';
  evidenceRefs?: EvidenceRef[];
  status: ActionQueueStatus;
  actorRole: CampusActorRole;
  permissionScope: ActionQueuePermissionScope;
  createdAt?: Date | null;
  updatedAt?: Date | null;
  confirmedAt?: Date | null;
};

export type EvidenceRef = {
  type:
    | 'assignment'
    | 'course'
    | 'announcement'
    | 'event'
    | 'poi'
    | 'menu'
    | 'grade'
    | 'attendance'
    | 'pulse'
    | 'risk'
    | 'web'
    | 'system';
  id: string;
  label?: string;
  source?: string;
};

export type AssistantActionProposal = {
  label: string;
  action: AgentActionKind | string;
  params?: Record<string, unknown>;
  requiresConfirmation?: boolean;
  sensitivity?: 'low' | 'medium' | 'high' | 'sensitive';
  permissionScope?: ActionQueuePermissionScope;
  evidenceRefs?: EvidenceRef[];
  status?: 'proposed' | 'draft' | 'pending_confirmation' | 'confirmed' | 'dismissed';
};

/** AI 回覆附帶的可點選選單（優先於純文字編號列表） */
export type AssistantChoiceOption = {
  id: string;
  label: string;
  /** 點選後當成使用者訊息送出；未設則用 label */
  sendAsUser?: string;
  subtitle?: string;
};

export type AssistantChoiceMenu = {
  title?: string;
  prompt?: string;
  options: AssistantChoiceOption[];
  /** 產生此選單的工具名稱。用於：當使用者下一輪只回「第 N 個 / 對 / 好」時，agent
   *  能直接路由回同一個工具補上 args，而不用猜意圖。 */
  producedByTool?: string;
};

export type NextBestAction = {
  id: string;
  title: string;
  description: string;
  priority: number;
  urgency: InboxUrgency;
  reason: string;
  consequence?: string;
  nextStep: string;
  actionLabel: string;
  /**
   * 若由收件匣衍生，保留完整 InboxTask，讓 Today／儀表板與訊息工作台共用
   * inboxActions.navigateFromInboxTask（HomeworkSubmit、QuizCenter、簽到等）。
   */
  inboxTask?: InboxTask;
  actionTarget?: {
    tab?: string;
    screen?: string;
    params?: Record<string, unknown>;
  };
  evidenceRefs: EvidenceRef[];
  requiresConfirmation: boolean;
  source: 'inbox' | 'ai' | 'risk' | 'pulse' | 'system';
  dueAt?: Date | null;
  createdAt?: Date | null;
};

export type CampusContextNode = {
  id: string;
  type: EvidenceRef['type'] | 'user' | 'time' | 'location';
  label: string;
  metadata?: Record<string, unknown>;
};

export type CampusContextEdge = {
  from: string;
  to: string;
  relation:
    | 'scheduled_at'
    | 'located_at'
    | 'requires'
    | 'affects'
    | 'recommended_for'
    | 'evidenced_by'
    | 'owned_by';
  weight?: number;
};

export type CampusContextGraph = {
  id: string;
  schoolId: string;
  userId?: string;
  nodes: CampusContextNode[];
  edges: CampusContextEdge[];
  updatedAt?: Date | null;
};

export type LearningSignal = {
  id: string;
  userId: string;
  schoolId?: string;
  type:
    | 'late_assignment'
    | 'missing_submission'
    | 'low_grade'
    | 'attendance_drop'
    | 'workload_spike'
    | 'positive_momentum';
  severity: number;
  title: string;
  description: string;
  courseId?: string;
  groupId?: string;
  evidenceRefs: EvidenceRef[];
  createdAt?: Date | null;
};

export type AgentRiskLevel = 'safe' | 'watch' | 'warning' | 'critical';

export type StudentRiskSnapshot = {
  id: string;
  userId: string;
  schoolId?: string;
  level: AgentRiskLevel;
  score: number;
  summary: string;
  signals: LearningSignal[];
  recommendedActions: NextBestAction[];
  generatedAt?: Date | null;
};

export type PulseAggregate = {
  id: string;
  schoolId: string;
  locationId: string;
  locationName: string;
  category: 'library' | 'dining' | 'parking' | 'gym' | 'study' | 'classroom' | 'service' | 'other';
  currentLevel: 1 | 2 | 3 | 4 | 5;
  confidence: number;
  sampleSize: number;
  reportCount24h: number;
  trend: 'rising' | 'falling' | 'stable';
  bestTimeToVisit?: string;
  updatedAt?: Date | null;
};

export type CampusRoleDataState = 'real' | 'authorized' | 'missing' | 'blocked';

export type CampusRoleActionStatus =
  | 'live'
  | 'ready'
  | 'needs_data'
  | 'needs_confirmation'
  | 'blocked';

export type CampusRoleDataSource = {
  key: string;
  label: string;
  state: CampusRoleDataState;
  detail: string;
  evidenceRefs?: EvidenceRef[];
};

export type CampusRoleActionNode = {
  id: string;
  role: CampusActorRole;
  label: string;
  title: string;
  description: string;
  status: CampusRoleActionStatus;
  sourceState: CampusRoleDataState;
  count?: number;
  countLabel?: string;
  active: boolean;
  actionLabel: string;
  actionTarget?: {
    tab?: string;
    screen?: string;
    params?: Record<string, unknown>;
  };
  evidenceRefs: EvidenceRef[];
};

export type CampusRoleActionEdge = {
  id: string;
  from: CampusActorRole;
  to: CampusActorRole;
  trigger: string;
  result: string;
  status: CampusRoleActionStatus;
  dataContract: string;
  confirmationPolicy: 'none' | 'user_confirm' | 'operator_confirm' | 'admin_confirm';
  evidenceRefs: EvidenceRef[];
};

export type CampusRoleActionGraph = {
  id: string;
  userId?: string;
  schoolId?: string;
  activeRoles: CampusActorRole[];
  nodes: CampusRoleActionNode[];
  edges: CampusRoleActionEdge[];
  dataSources: CampusRoleDataSource[];
  generatedAt: Date;
};

export type CourseMaterial = {
  id: string;
  moduleId: string;
  groupId: string;
  type: 'link' | 'file' | 'video' | 'document' | 'external';
  label: string;
  description?: string;
  url?: string | null;
  createdAt?: Date | null;
};

export type CourseModule = {
  id: string;
  groupId: string;
  groupName: string;
  title?: string;
  description?: string;
  week?: number;
  order?: number;
  estimatedMinutes?: number;
  resourceCount?: number;
  published?: boolean;
  resourceUrl?: string | null;
  resourceLabel?: string | null;
  materials?: CourseMaterial[];
};

export type Question = {
  id: string;
  prompt: string;
  type: 'single_choice' | 'multiple_choice' | 'short_answer' | 'essay' | 'true_false';
  required?: boolean;
  options?: Array<{
    id: string;
    label: string;
    value: string;
  }>;
  explanation?: string;
  points?: number;
};

export type QuestionBank = {
  id: string;
  groupId: string;
  title: string;
  description?: string;
  questionCount: number;
  updatedAt?: Date | null;
};

export type Quiz = {
  id: string;
  assignmentId: string;
  groupId: string;
  groupName: string;
  title: string;
  description?: string;
  dueAt?: Date | null;
  type: 'quiz' | 'exam';
  gradesPublished?: boolean;
  questionCount?: number;
  durationMinutes?: number;
  points?: number;
  weight?: number;
  source: 'quiz' | 'assignment';
  questionBankId?: string | null;
  questions?: Question[];
};

export type AttendanceSession = {
  id: string;
  groupId: string;
  groupName: string;
  active: boolean;
  attendeeCount?: number;
  totalSessions?: number;
  presentCount?: number;
  absentCount?: number;
  lateCount?: number;
  leaveCount?: number;
  attendanceRate?: number;
  startedAt: Date | null;
  endedAt: Date | null;
  source: 'attendance' | 'live';
  attendanceMode?: string | null;
  sourceSystem?: 'workspace' | 'tronclass';
};

export type AttendanceRecord = {
  id: string;
  sessionId: string;
  groupId: string;
  userId: string;
  status: 'present' | 'late' | 'absent' | 'excused';
  source?: 'qr' | 'tap' | 'manual';
  checkedInAt?: Date | null;
};

export type AttendanceSummary = {
  groupId: string;
  totalSessions: number;
  activeSessions: number;
  totalAttendees: number;
  latestSession: AttendanceSession | null;
};

export type InboxTask = {
  id: string;
  kind: 'live' | 'assignment' | 'quiz' | 'group' | 'assistant_queue';
  groupId: string;
  groupName: string;
  title: string;
  subtitle: string;
  sessionId?: string;
  assignmentId?: string;
  priority: number;
  dueAt?: Date | null;
  /** Only true when the course source explicitly permits submissions after its deadline. */
  lateSubmissionAllowed?: boolean;
  unreadCount?: number;
  preferredIntent?: InboxIntent;
  actionLabel?: string;
  reason?: string;
  consequence?: string;
  nextStep?: string;
  /** AI agent run（例如待確認建議） */
  sourceRunId?: string;
  actionQueueId?: string;
  queueAction?: string;
};

export type InboxIntent = 'submit' | 'join' | 'review' | 'read' | 'reply' | 'navigate' | 'verify';

export type InboxUrgency = 'critical' | 'high' | 'medium' | 'low';

export type FreshnessState = 'live' | 'new' | 'today' | 'stale';

export type InboxItem = InboxTask & {
  intent: InboxIntent;
  urgency: InboxUrgency;
  freshness: FreshnessState;
  actionLabel: string;
  actionTarget?: {
    tab?: string;
    screen?: string;
    params?: Record<string, unknown>;
  };
  reason?: string;
  consequence?: string;
  nextStep?: string;
};

export type TodayCardPriority = 'critical' | 'high' | 'medium' | 'low' | 'complete';

export type TodayCardContext = 'next_action' | 'course' | 'deadline' | 'campus' | 'support';

export type TodayCard = {
  id: string;
  title: string;
  description: string;
  priority: TodayCardPriority;
  context: TodayCardContext;
  confidence: FreshnessState;
  badge?: string;
  meta?: string;
  actionLabel?: string;
  actionTarget?: {
    tab?: string;
    screen?: string;
    params?: Record<string, unknown>;
  };
};

export type CampusServiceCategory = 'mobility' | 'daily_life' | 'operations' | 'support';

export type CampusService = {
  id: string;
  title: string;
  description: string;
  category: CampusServiceCategory;
  icon: string;
  tint: string;
  contextTags: string[];
  badge?: string;
  actionLabel: string;
  actionTarget?: {
    tab?: string;
    screen?: string;
    params?: Record<string, unknown>;
  };
};

export type CourseGradebookAssignment = {
  id: string;
  title: string;
  weight: number;
  dueAt: Date | null;
  gradesPublished: boolean;
  averageScore: number | null;
};

export type CourseGradebookEntry = {
  assignmentId: string;
  title: string;
  weight: number;
  dueAt: Date | null;
  grade: number | null;
  isLate: boolean;
  feedback?: string | null;
  submittedAt: Date | null;
};

export type CourseGradebookRow = {
  uid: string;
  displayName: string;
  email?: string | null;
  studentId?: string | null;
  department?: string | null;
  finalScore: number | null;
  passingScore: number;
  result: string;
  published: boolean;
  publishedAt: Date | null;
  gradedAssignments: number;
  totalAssignments: number;
  assignmentBreakdown: CourseGradebookEntry[];
};

export type CourseGradebookData = {
  groupName: string;
  finalScoresPublished: boolean;
  finalScoresPublishedAt: Date | null;
  assignments: CourseGradebookAssignment[];
  rows: CourseGradebookRow[];
};

// ===== 群組與社群 =====

export type Group = {
  id: string;
  name: string;
  description?: string;
  type: GroupType;
  courseId?: string;
  coverImage?: string;
  memberCount: number;
  createdBy?: string;
  ownerId?: string;
  createdAt: string;
  isPrivate?: boolean;
  isPublic?: boolean;
  joinCode?: string;
  schoolId?: string;
  createdByEmail?: string;
};

export type GroupType = 'course' | 'club' | 'study' | 'project' | 'social';

export type GroupMember = {
  id: string;
  groupId: string;
  userId: string;
  uid?: string;
  role: 'owner' | 'admin' | 'member';
  joinedAt: string;
  user?: User;
  displayName?: string;
  email?: string;
  avatarUrl?: string | null;
  status?: string;
};

export type GroupPost = {
  id: string;
  groupId: string;
  authorId: string;
  author?: User;
  content: string;
  attachments?: Attachment[];
  isPinned?: boolean;
  isAnnouncement?: boolean;
  likeCount?: number;
  commentCount?: number;
  createdAt: string;
  updatedAt?: string;
};

export type Comment = {
  id: string;
  postId: string;
  groupId?: string;
  authorId: string;
  author?: User;
  content: string;
  parentId?: string;
  likeCount?: number;
  createdAt: string;
  updatedAt?: string;
};

// ===== 訊息與聊天 =====

export type Conversation = {
  id: string;
  memberIds: string[];
  peerId?: string;
  peerName?: string;
  participantUsers?: User[];
  schoolId?: string | null;
  lastMessage?: Message | null;
  lastMessageAt?: string | null;
  unreadCount?: number;
  createdAt?: string;
  updatedAt?: string;
};

export type MessageType =
  | 'text'
  | 'image'
  | 'file'
  | 'location'
  | 'system'
  | 'video'
  | 'audio'
  | 'sticker'
  | 'gif'
  | 'poll'
  | 'reply';

export type Message = {
  id: string;
  conversationId: string;
  senderId: string;
  sender?: User;
  content: string;
  type: MessageType;
  attachments?: Attachment[];
  readBy?: string[];
  createdAt: string;
  /** 擴充：訊息鍵入反應 emoji -> uid[] */
  reactions?: Record<string, string[]>;
  replyTo?: { messageId: string; preview: string; senderId?: string };
  recalledAt?: string | null;
  mediaUrl?: string;
  /** 推播 / 顯示用提及 */
  mentions?: string[];
};

export type LostFoundItem = {
  id: string;
  type: 'lost' | 'found';
  title: string;
  description: string;
  category: LostFoundCategory;
  location: string;
  date: string;
  imageUrls?: string[];
  imageUrl?: string;
  contactInfo?: string;
  status: 'open' | 'resolved' | 'expired' | 'claimed' | 'returned' | 'active';
  reporterId: string;
  reporter?: User;
  createdAt: string;
  resolvedAt?: string;
  schoolId?: string;
  claimedBy?: string;
  claimedAt?: string;
};

export type LostFoundCategory =
  | 'electronics'
  | 'documents'
  | 'clothing'
  | 'accessories'
  | 'cards'
  | 'books'
  | 'keys'
  | 'wallet'
  | 'other';

// ===== 圖書館 =====

export type LibraryBook = {
  id: string;
  isbn?: string;
  title: string;
  author: string;
  publisher?: string;
  publishYear?: number;
  publishedYear?: number;
  category?: string;
  location: string;
  available: number;
  total: number;
  copies?: number;
  coverUrl?: string;
  description?: string;
  schoolId?: string;
};

export type LibraryLoan = {
  id: string;
  userId: string;
  bookId: string;
  schoolId?: string;
  book?: LibraryBook;
  borrowedAt: string;
  dueAt?: string;
  dueDate?: string;
  returnedAt?: string;
  renewCount: number;
  status: 'borrowed' | 'returned' | 'overdue';
};

export type LibrarySeat = {
  id: string;
  zone: string;
  seatNumber: string;
  name?: string;
  floor?: string;
  hasOutlet: boolean;
  isQuietZone: boolean;
  status: 'available' | 'occupied' | 'reserved';
  reservedBy?: string;
  reservedUntil?: string;
  schoolId?: string;
};

export type SeatReservation = {
  id: string;
  userId: string;
  seatId: string;
  schoolId?: string;
  seat?: LibrarySeat;
  date: string;
  startTime: string;
  endTime: string;
  status: 'active' | 'completed' | 'cancelled' | 'noshow';
  createdAt?: string;
};

// ===== 公車與交通 =====

export type BusRoute = {
  id: string;
  name: string;
  description?: string;
  stops: BusStop[];
  schedule: BusScheduleItem[] | { weekday: string[]; weekend: string[] };
  isActive?: boolean;
  color?: string;
  frequency?: string;
  operatingHours?: string | { weekday: string[]; weekend: string[] } | BusScheduleItem[];
  schoolId?: string;
};

export type BusStop = {
  id: string;
  name: string;
  lat: number;
  lng: number;
  order?: number;
};

export type BusScheduleItem = {
  stopId: string;
  departureTime: string;
  isWeekdayOnly?: boolean;
  isWeekendOnly?: boolean;
};

export type BusArrival = {
  id: string;
  routeId: string;
  stopId: string;
  estimatedArrival?: string;
  estimatedMinutes?: number;
  busId?: string;
  vehicleId?: string;
  isDelayed?: boolean;
  delayMinutes?: number;
};

// ===== 通知 =====

export type Notification = {
  id: string;
  userId: string;
  type: NotificationType;
  title: string;
  body: string;
  data?: Record<string, unknown>;
  read: boolean;
  createdAt: string;
  expiresAt?: string;
};

export type NotificationType =
  | 'announcement'
  | 'event'
  | 'grade'
  | 'assignment'
  | 'message'
  | 'reminder'
  | 'system';

// ===== 行事曆 =====

export type CalendarEvent = {
  id: string;
  userId: string;
  schoolId?: string;
  title: string;
  description?: string;
  startAt?: string;
  endAt?: string;
  startDate?: string;
  endDate?: string;
  allDay?: boolean;
  location?: string;
  color?: string;
  type?: CalendarEventType;
  sourceId?: string;
  sourceType?: 'course' | 'event' | 'assignment' | 'custom';
  reminder?: number;
  recurrence?: RecurrenceRule;
};

export type CalendarEventType = 'class' | 'assignment' | 'exam' | 'event' | 'personal' | 'holiday';

export type RecurrenceRule = {
  frequency: 'daily' | 'weekly' | 'monthly' | 'yearly';
  interval?: number;
  endDate?: string;
  count?: number;
  byDays?: number[];
};

// ===== 支付 =====

export type PaymentMethod = {
  id: string;
  userId: string;
  type: 'credit_card' | 'debit_card' | 'campus_card' | 'mobile_pay';
  last4?: string;
  brand?: string;
  expiryMonth?: number;
  expiryYear?: number;
  isDefault: boolean;
  createdAt: string;
};

export type Transaction = {
  id: string;
  userId: string;
  schoolId?: string;
  amount: number;
  currency: string;
  type: 'payment' | 'refund' | 'topup' | 'expense';
  status: 'pending' | 'completed' | 'failed' | 'cancelled';
  description: string;
  merchantId?: string;
  merchantName?: string;
  paymentMethodId?: string;
  createdAt: string;
  completedAt?: string;
};

export type Order = {
  id: string;
  userId: string;
  schoolId?: string;
  items: OrderItem[];
  subtotal?: number;
  tax?: number;
  total?: number;
  totalAmount?: number;
  status: OrderStatus;
  paymentStatus: 'pending' | 'paid' | 'refunded' | 'unpaid';
  /** demo/UI metadata：線上付款或到店付款 */
  paymentMethod?: 'online' | 'onsite';
  /** demo/UI metadata：付款方式顯示文字 */
  paymentLabel?: string;
  merchantId?: string;
  merchantName?: string;
  cafeteria?: string;
  cafeteriaId?: string;
  /** demo/UI metadata：實際下單者姓名，避免餐廳端固定顯示「學生」 */
  customerName?: string;
  /** demo/UI metadata：實際下單角色，例如 teacher / guest / vendor */
  customerRole?: string;
  queueNumber?: string;
  estimatedTime?: number;
  totalPrice?: number;
  pickupTime?: string;
  note?: string;
  /** 訂單建立管道，例如 AI 助理代下單為 ai_agent */
  source?: string;
  createdAt: string;
  updatedAt?: string;
};

export type OrderItem = {
  menuItemId: string;
  name: string;
  quantity: number;
  price: number;
  options?: string[];
  note?: string;
};

export type OrderStatus =
  | 'pending'
  | 'confirmed'
  | 'preparing'
  | 'ready'
  | 'completed'
  | 'cancelled';

// ===== 成就系統 =====

export type Achievement = {
  id: string;
  name: string;
  description: string;
  icon: string;
  category: AchievementCategory;
  points: number;
  requirement: number;
  secret?: boolean;
};

export type AchievementCategory =
  | 'academic'
  | 'social'
  | 'exploration'
  | 'contribution'
  | 'special';

export type UserAchievement = {
  id: string;
  userId?: string;
  schoolId?: string;
  achievementId?: string;
  achievement?: Achievement;
  progress: number;
  completed?: boolean;
  unlockedAt?: string;
  name?: string;
  description?: string;
  icon?: string;
  points?: number;
  category?: AchievementCategory | 'general';
  maxProgress?: number;
};

// ===== 共用類型 =====

export type Attachment = {
  id: string;
  name: string;
  url: string;
  type: 'image' | 'document' | 'video' | 'audio' | 'other';
  size?: number;
  mimeType?: string;
};

export type PaginatedResult<T> = {
  data: T[];
  total: number;
  page: number;
  pageSize: number;
  hasMore: boolean;
  nextCursor?: string;
};

export type QueryOptions = {
  page?: number;
  pageSize?: number;
  limit?: number;
  cursor?: string;
  sortBy?: string;
  sortOrder?: 'asc' | 'desc';
  orderBy?: string;
  orderDirection?: 'asc' | 'desc';
  search?: string;
  filters?: QueryFilter[];
};

export type QueryFilter = {
  field: string;
  operator: '==' | '!=' | '<' | '<=' | '>' | '>=' | 'in' | 'array-contains';
  value: unknown;
};

export type ApiResponse<T> = {
  success: boolean;
  data?: T;
  error?: {
    code: string;
    message: string;
  };
};

export type School = {
  id: string;
  code: string;
  name: string;
  shortName?: string;
  logoUrl?: string;
  primaryColor?: string;
  domain?: string;
  ssoProvider?: 'oidc' | 'cas' | 'saml';
  ssoConfig?: Record<string, unknown>;
  features?: SchoolFeature[];
  createdAt: string;
};

export type SchoolFeature = 'sso' | 'library' | 'bus' | 'cafeteria' | 'payment' | 'ar_navigation';

// ===== 宿舍服務 =====

export type DormitoryInfo = {
  id: string;
  building: string;
  room: string;
  floor: number;
  roommates?: string[];
  startDate: string;
  endDate: string;
  userId: string;
  schoolId?: string;
};

export type RepairRequest = {
  id: string;
  type: RepairType;
  title: string;
  description: string;
  status: RepairStatus;
  createdAt: string;
  updatedAt?: string;
  completedAt?: string;
  room: string;
  userId: string;
  assignedTo?: string;
  priority?: 'low' | 'normal' | 'high' | 'urgent';
  images?: string[];
  feedback?: string;
  rating?: number;
  schoolId?: string;
};

export type RepairType = 'electrical' | 'plumbing' | 'furniture' | 'ac' | 'internet' | 'other';

export type RepairStatus = 'pending' | 'assigned' | 'inProgress' | 'completed' | 'cancelled';

export type DormPackage = {
  id: string;
  trackingNumber: string;
  carrier: string;
  arrivedAt: string;
  status: 'pending' | 'picked' | 'returned';
  location: string;
  userId: string;
  pickedAt?: string;
  description?: string;
  schoolId?: string;
};

export type WashingMachine = {
  id: string;
  number: number;
  floor: string;
  building: string;
  status: 'available' | 'inUse' | 'maintenance' | 'reserved';
  type: 'washer' | 'dryer';
  remainingTime?: number;
  reservedBy?: string;
  reservedUntil?: string;
  price: number;
  schoolId?: string;
};

export type WashingReservation = {
  id: string;
  machineId: string;
  machine?: WashingMachine;
  userId: string;
  startTime: string;
  endTime?: string;
  status: 'reserved' | 'inUse' | 'completed' | 'cancelled' | 'noshow';
  createdAt: string;
};

export type DormAnnouncement = {
  id: string;
  title: string;
  content: string;
  type: 'notice' | 'warning' | 'emergency' | 'maintenance';
  building?: string;
  publishedAt: string;
  expiresAt?: string;
  schoolId?: string;
};

// ===== 列印服務 =====

export type Printer = {
  id: string;
  name: string;
  location: string;
  building: string;
  floor: string;
  status: 'online' | 'offline' | 'busy' | 'error' | 'outOfPaper' | 'outOfToner';
  capabilities: PrinterCapability[];
  queueLength: number;
  pricePerPage: {
    bw: number;
    color: number;
  };
  schoolId?: string;
};

export type PrinterCapability = 'color' | 'duplex' | 'a3' | 'a4' | 'scan' | 'copy';

export type PrintJob = {
  id: string;
  userId: string;
  schoolId?: string;
  printerId: string;
  printer?: Printer;
  fileName: string;
  fileUrl?: string;
  pages: number;
  copies: number;
  color: boolean;
  duplex: boolean;
  status: 'pending' | 'printing' | 'completed' | 'failed' | 'cancelled';
  cost: number;
  createdAt: string;
  completedAt?: string;
  errorMessage?: string;
};

// ===== 健康服務 =====

export type HealthAppointment = {
  id: string;
  userId: string;
  department: HealthDepartment;
  doctorId?: string;
  doctorName?: string;
  date: string;
  timeSlot: string;
  status: 'scheduled' | 'completed' | 'cancelled' | 'noshow';
  reason?: string;
  notes?: string;
  createdAt: string;
  schoolId?: string;
};

export type HealthDepartment = 'general' | 'dental' | 'mental' | 'physical' | 'vaccination';

export type HealthRecord = {
  id: string;
  userId: string;
  type: 'appointment' | 'vaccination' | 'checkup' | 'prescription';
  title?: string;
  date: string;
  department: HealthDepartment;
  doctorName?: string;
  diagnosis?: string;
  prescription?: string;
  notes?: string;
  attachments?: Attachment[];
  schoolId?: string;
};

export type HealthTimeSlot = {
  id: string;
  department: HealthDepartment;
  doctorId?: string;
  doctorName?: string;
  date: string;
  time: string;
  available: boolean;
  capacity: number;
  booked: number;
};
