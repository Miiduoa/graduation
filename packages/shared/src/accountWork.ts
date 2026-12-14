/**
 * 帳號工作身分：網頁與 App 共用的「這個帳號還可以進入哪些工作」。
 * ---------------------------------------------------------------
 * 只接受伺服器回傳的證據（課程成員、門市指派、進駐申請、平台 session 的管理資格），
 * 不接受自選身分、職稱、示範帳號前綴或學號。結果只決定「入口要不要出現、排在哪裡」，
 * 每個目的地仍由原 API 授權；查詢失敗是「未知」，不是「沒有工作」。
 *
 * 一般修課與個人課務是每個 nuni 帳號的日常工作，不列在這裡；沒有兼任工作的帳號
 * 不顯示空的工作選單。
 */
import { createNuniClasses, type NuniTransport } from './nuni';
import {
  merchantApplicationStateLabel,
  merchantWorkspaceStateLabel,
  parseMerchantOverview,
  parseMerchantWorkspaces,
  type MerchantApplicationState,
  type NuniMerchantWorkspace,
  type NuniMerchantWorkspaceListRow,
} from './nuniMerchant';
import { merchantOverviewNextStep } from './merchantJourney';
import {
  assistantTaskProfileForWorkContext,
  assistantWorkContextForTaskProfile,
  type AssistantWorkContext,
} from './assistantRoleWorkflows';
import { getAssistantRoleProfile, type AssistantRoleProfileId } from './assistantRoleProfiles';

/** 兩端一致的帳號用語。畫面上的名稱都從這裡取，不另寫一份。 */
export const ACCOUNT_TERMS = {
  /** 網頁與 App 共用的平台帳號。 */
  platformAccount: 'nuni 帳號',
  platformAccountHint: '網頁與 App 共用同一個 nuni 帳號。',
  platformAccountSignIn: '登入或建立帳號',
  /** 另外連接學校系統，只影響校方資料，不會建立或切換 nuni 帳號。 */
  schoolConnection: '學校連線',
  schoolConnectionHint: '校方課表、成績與 TronClass 需另外連接學校，不影響 nuni 帳號。',
  /** 依實際資格產生的兼任工作。 */
  workSection: '我的工作',
  /** 每個帳號都有的日常課務。 */
  dailyWork: '課程與作業',
  /** 查詢失敗是「未知」，必須保留重試。 */
  workLookupFailed: '暫時查不到你的老師或店家身分',
  workLookupFailedHint: '不影響一般功能，請稍後再試一次',
  workLookupRetry: '再試一次',
  /** 還沒有工作身分時，取得入口的說明。 */
  workAccessGuide: '其他身分與工作入口',
} as const;

/** 平台管理入口在每個畫面都用同一個名稱。 */
export const PLATFORM_ADMIN_LABEL = '平台管理';

export type AccountWorkLookup<T> =
  | { status: 'ok'; items: T }
  | { status: 'error' }
  | { status: 'pending' };

export type TeachingCourseRole = 'owner-teacher' | 'co-teacher' | 'moderator';

export type AccountTeachingCourse = {
  courseId: string;
  title: string;
  role: TeachingCourseRole;
};

export type AccountMerchantLocation = {
  tenantId: string;
  locationId: string;
  locationName: string;
  merchantName: string;
  campusName: string;
  statusLabel: string;
  open: boolean;
};

export type AccountMerchantApplication = {
  /** 每筆申請自己的識別碼；同品牌、同狀態的兩筆申請也不會混在一起。 */
  applicationId: string;
  tenantId: string;
  brandName: string;
  locationName: string;
  /** 核准後的門市；回應沒有提供時保持未知，不用 tenant 猜。 */
  locationId?: string;
  state: MerchantApplicationState;
  stateLabel: string;
};

export type AccountMerchantNextStep = ReturnType<typeof merchantOverviewNextStep>;

/** 伺服器證據；每一項各自成功或失敗。 */
export type AccountWorkEvidence = {
  teaching: AccountWorkLookup<AccountTeachingCourse[]>;
  stores: AccountWorkLookup<AccountMerchantLocation[]>;
  applications: AccountWorkLookup<AccountMerchantApplication[]>;
  /** 只在門市與申請兩份清單都成功時提供。 */
  merchantNextStep?: AccountMerchantNextStep;
};

export const TEACHING_ROLE_LABEL = {
  'owner-teacher': '負責老師',
  'co-teacher': '協同教師',
  moderator: '教學協作',
} as const satisfies Record<TeachingCourseRole, string>;

export function merchantLocationOpen(
  workspace: Pick<
    NuniMerchantWorkspace,
    'activated' | 'merchantStatus' | 'locationStatus' | 'publicAccess'
  >,
): boolean {
  return (
    workspace.activated &&
    workspace.merchantStatus === 'active' &&
    workspace.locationStatus === 'open' &&
    workspace.publicAccess
  );
}

/** 清單列可能沒有開店完成狀態（網頁代理會原樣保留缺漏）；缺漏是「待確認」，不是讀取失敗。 */
function readinessKnown(workspace: NuniMerchantWorkspaceListRow): NuniMerchantWorkspace | null {
  return typeof workspace.activated === 'boolean'
    ? {
        ...workspace,
        activated: workspace.activated,
        missingRequirements: workspace.missingRequirements ?? [],
      }
    : null;
}

function locationRef(workspace: NuniMerchantWorkspaceListRow): AccountMerchantLocation {
  const known = readinessKnown(workspace);
  return {
    tenantId: workspace.tenantId,
    locationId: workspace.locationId,
    locationName: workspace.locationName,
    merchantName: workspace.merchantName,
    campusName: workspace.campusName,
    statusLabel: known ? merchantWorkspaceStateLabel(known) : '營運狀態待確認',
    open: known ? merchantLocationOpen(known) : false,
  };
}

/**
 * 仍在進行中的申請才算店家工作；未通過或已撤回的申請只是紀錄，
 * 不讓帳號永久出現「店家」工作。取得方式仍列在「其他身分與工作入口」。
 */
const OPEN_APPLICATION_STATES: ReadonlySet<MerchantApplicationState> = new Set([
  'submitted',
  'under-review',
  'needs-information',
  'approved',
]);

/**
 * 仍算店家工作的申請：進行中，且不是已核准並已列在門市清單上的同一間。
 * 網頁與 App 共用同一份篩選，避免已結案申請在一端消失、另一端永久顯示。
 */
export function openMerchantApplications(
  applications: readonly AccountMerchantApplication[],
  stores: readonly AccountMerchantLocation[],
): AccountMerchantApplication[] {
  const listed = new Set(stores.map((store) => `${store.tenantId}:${store.locationId}`));
  return applications.filter(
    (item) =>
      OPEN_APPLICATION_STATES.has(item.state) &&
      !(
        item.state === 'approved' &&
        item.locationId !== undefined &&
        listed.has(`${item.tenantId}:${item.locationId}`)
      ),
  );
}

async function settle<T>(load: () => Promise<T>): Promise<AccountWorkLookup<T>> {
  try {
    return { status: 'ok', items: await load() };
  } catch {
    return { status: 'error' };
  }
}

/**
 * 讀取目前 nuni 帳號的授課課程、已授權門市與進駐申請。
 * 呼叫端提供已綁定目前 session 的 transport；任何一項失敗只影響該項。
 */
export async function loadAccountWorkEvidence(
  transport: NuniTransport,
  accountId: string,
  { readTeaching = true }: { readTeaching?: boolean } = {},
): Promise<AccountWorkEvidence> {
  const classes = createNuniClasses(transport, accountId);
  const [teaching, applications, workspaces] = await Promise.all([
    readTeaching
      ? settle(async () =>
          (await classes.list())
            .filter(
              (course) =>
                course.state === 'active' &&
                (course.memberRole === 'owner-teacher' ||
                  course.memberRole === 'co-teacher' ||
                  course.memberRole === 'moderator'),
            )
            .map(
              (course): AccountTeachingCourse => ({
                courseId: course.id,
                title: course.title,
                role:
                course.memberRole === 'owner-teacher'
                  ? 'owner-teacher'
                  : course.memberRole === 'moderator'
                    ? 'moderator'
                    : 'co-teacher',
              }),
            ),
        )
      : Promise.resolve<AccountWorkLookup<AccountTeachingCourse[]>>({ status: 'ok', items: [] }),
    settle(
      async () =>
        parseMerchantOverview({
          programs: [],
          applications: ((await transport('merchant-applications')) as { applications?: unknown })
            .applications,
        }).applications,
    ),
    settle(async () =>
      parseMerchantWorkspaces(await transport('merchant-workspaces'), {
        preserveMissingReadiness: true,
      }),
    ),
  ]);
  // 下一步需要每間門市的開店完成狀態；有任何一間待確認時不猜測下一步。
  const knownWorkspaces =
    workspaces.status === 'ok' ? workspaces.items.map(readinessKnown) : [];
  const allReadinessKnown = knownWorkspaces.every((item) => item !== null);
  return {
    teaching,
    stores:
      workspaces.status === 'ok'
        ? { status: 'ok', items: workspaces.items.map(locationRef) }
        : workspaces,
    applications:
      applications.status === 'ok'
        ? {
            status: 'ok',
            items: applications.items.map((item) => ({
              applicationId: item.applicationId,
              tenantId: item.tenantId,
              brandName: item.brandName,
              locationName: item.locationName,
              ...(item.locationId ? { locationId: item.locationId } : {}),
              state: item.state,
              stateLabel: merchantApplicationStateLabel(item.state),
            })),
          }
        : applications,
    ...(applications.status === 'ok' && workspaces.status === 'ok' && allReadinessKnown
      ? {
          merchantNextStep: merchantOverviewNextStep({
            applications: applications.items,
            workspaces: knownWorkspaces.filter((item) => item !== null),
          }),
        }
      : {}),
  };
}

export type AccountWorkRoleId = 'teaching' | 'merchant' | 'school' | 'platform';

export type SchoolWorkLink = {
  id: 'appeals' | 'announcements';
  label: string;
  detail: string;
};

/**
 * 本校成員可進入的校方工作，條件與伺服器授權相同：
 * - 課務申訴：本校管理員，或已被指派授課（courseTeachers）的本校成員。
 *   membership 的 editor／member 本身不代表有申訴要處理。
 * - 校園公告：本校管理員或公告編輯。
 * 輸入必須是伺服器確認的資料，不是瀏覽選校、職稱或自填資料；目的頁仍會重新核對。
 */
export function schoolWorkLinks(
  schoolRole: string | null | undefined,
  { appealsAssigned = false }: { appealsAssigned?: boolean } = {},
): SchoolWorkLink[] {
  const links: SchoolWorkLink[] = [];
  if (schoolRole === 'admin' || (Boolean(schoolRole) && appealsAssigned)) {
    links.push({ id: 'appeals', label: '課務申訴審核', detail: '看學生送來的課程申訴' });
  }
  if (schoolRole === 'admin' || schoolRole === 'editor') {
    links.push({ id: 'announcements', label: '校園公告管理', detail: '建立或編輯本校公告' });
  }
  return links;
}

export type AccountWorkRole = {
  id: AccountWorkRoleId;
  /** 簡短名稱：授課、店家、平台管理。 */
  label: string;
  /** 依實際資料產生的一句摘要。 */
  summary: string;
  /** 主要動作的文字；目的地由各端對應。 */
  actionLabel: string;
  /** 若有更急的下一步（例如補件），放在這裡。 */
  nextStep?: string;
  /** 對應助理的工作情境；只影響用語，不授權。 */
  assistantContext: AssistantWorkContext;
};

export type AccountWorkOverview = {
  /** 已確認的兼任工作，依固定順序：授課 → 店家 → 校方工作 → 平台管理。 */
  roles: AccountWorkRole[];
  /** 有任一查詢失敗；畫面要保留重試，不能顯示成「沒有工作」。 */
  failed: boolean;
  /** 仍有查詢未完成。 */
  pending: boolean;
};

/**
 * 把伺服器證據整理成有序的工作清單。純函式，網頁與 App 共用。
 * `isPlatformOperator` 只能來自目前已驗證的平台 session。
 */
export function resolveAccountWork({
  evidence,
  isPlatformOperator,
  schoolRole = null,
  appealsAssigned = false,
}: {
  evidence: AccountWorkEvidence | null;
  isPlatformOperator: boolean;
  /** 目前選定學校、已確認的本校成員角色；沒有學校連線時為 null。 */
  schoolRole?: string | null;
  /** 伺服器確認此帳號在本校有授課指派（courseTeachers）。 */
  appealsAssigned?: boolean;
}): AccountWorkOverview {
  const roles: AccountWorkRole[] = [];
  const parts = evidence ? [evidence.teaching, evidence.stores, evidence.applications] : [];
  const failed = parts.some((part) => part.status === 'error');
  const pending = !evidence || parts.some((part) => part.status === 'pending');

  const teaching = evidence?.teaching.status === 'ok' ? evidence.teaching.items : [];
  if (teaching.length) {
    roles.push({
      id: 'teaching',
      label: '授課',
      summary: teaching.length === 1 ? teaching[0].title : `${teaching.length} 門授課課程`,
      actionLabel: '開啟授課課程',
      assistantContext: 'teacher',
    });
  }

  const stores = evidence?.stores.status === 'ok' ? evidence.stores.items : [];
  const applications =
    evidence?.applications.status === 'ok'
      ? openMerchantApplications(evidence.applications.items, stores)
      : [];
  if (stores.length || applications.length) {
    const summary = [
      stores.length ? `${stores.length} 間已授權門市` : '',
      applications.length ? `${applications.length} 筆進駐申請` : '',
    ]
      .filter(Boolean)
      .join(' · ');
    roles.push({
      id: 'merchant',
      label: '店家',
      summary,
      actionLabel: stores.length ? '開啟店家工作區' : '查看申請進度',
      ...(evidence?.merchantNextStep ? { nextStep: evidence.merchantNextStep.title } : {}),
      assistantContext: 'merchant',
    });
  }

  const school = schoolWorkLinks(schoolRole, { appealsAssigned });
  if (school.length) {
    roles.push({
      id: 'school',
      label: '校方工作',
      summary: school.map((link) => link.label).join('、'),
      actionLabel: `開啟${school[0].label}`,
      assistantContext: 'staff',
    });
  }

  if (isPlatformOperator) {
    roles.push({
      id: 'platform',
      label: PLATFORM_ADMIN_LABEL,
      summary: '審核學校、店家資格與檢舉',
      actionLabel: `開啟${PLATFORM_ADMIN_LABEL}`,
      assistantContext: 'operator',
    });
  }

  return { roles, failed, pending };
}

/**
 * 助理工作情境只提供帳號實際擁有的選項；學生與個人永遠可用，而且排第一個。
 * `roles` 只含已確認的工作，所以查詢中或失敗的證據不會產生情境。
 * 這只篩選選單，不授予任何權限。
 */
export function availableAssistantWorkContexts(
  overview: Pick<AccountWorkOverview, 'roles'>,
): AssistantWorkContext[] {
  return [
    ...new Set<AssistantWorkContext>([
      'student',
      ...overview.roles.map((role) => role.assistantContext),
    ]),
  ];
}

export type AssistantWorkContextOptions = {
  /** 可以選的情境；學生與個人永遠是第一個。 */
  contexts: readonly AssistantWorkContext[];
  /**
   * 證據都已確認（沒有查詢中或失敗）。只有這時才把已選、但不在清單上的情境改回預設；
   * 查詢中或失敗時一樣只提供有證據的情境，但先保留原本的選擇，等證據確認後再決定。
   */
  settled: boolean;
};

/** 尚未取得任何證據時的選項：只有學生與個人。 */
export const STUDENT_ONLY_ASSISTANT_WORK_CONTEXTS: AssistantWorkContextOptions = Object.freeze({
  contexts: Object.freeze(['student'] as AssistantWorkContext[]),
  settled: false,
});

export function assistantWorkContextOptions(
  overview: Pick<AccountWorkOverview, 'roles' | 'pending' | 'failed'>,
): AssistantWorkContextOptions {
  return {
    contexts: availableAssistantWorkContexts(overview),
    settled: !overview.pending && !overview.failed,
  };
}

/**
 * 加入本校 membership 確認的校方工作情境。App 的「我的工作」只查 nuni 帳號的證據，
 * 學校連線上的管理員與公告編輯資格要另外帶入，否則他們在 App 找不到「校務與課務」。
 * 角色沒有校方工作（見 schoolWorkLinks）時原樣回傳；平台管理維持在最後。
 */
export function withSchoolWorkAssistantContext(
  options: AssistantWorkContextOptions,
  schoolRole: string | null | undefined,
  { appealsAssigned = false }: { appealsAssigned?: boolean } = {},
): AssistantWorkContextOptions {
  if (
    !schoolWorkLinks(schoolRole ?? null, { appealsAssigned }).length ||
    options.contexts.includes('staff')
  )
    return options;
  const rest = options.contexts.filter((context) => context !== 'operator');
  const operator = options.contexts.filter((context) => context === 'operator');
  return { contexts: [...rest, 'staff', ...operator], settled: options.settled };
}

/** 選擇或帶入的情境不在清單上時，一律用學生與個人；清單以外的值不採用。 */
export function assistantWorkContextWithin(
  requested: unknown,
  contexts: readonly AssistantWorkContext[],
): AssistantWorkContext {
  return contexts.find((context) => context === requested) ?? 'student';
}

/** 同上，給以任務情境（AssistantRoleProfileId）表示的選擇。 */
export function assistantTaskProfileWithin(
  requested: unknown,
  contexts: readonly AssistantWorkContext[],
): AssistantRoleProfileId {
  const profile = getAssistantRoleProfile(requested);
  const context = profile ? assistantWorkContextForTaskProfile(profile.id) : null;
  return assistantTaskProfileForWorkContext(assistantWorkContextWithin(context, contexts));
}

/**
 * 還沒有對應工作身分的人，如何取得入口。只說明途徑，不代替審核。
 * `webPath` 表示要在網頁完成；其餘在 nuni 帳號內完成。
 */
/**
 * 校方工作（課務申訴、公告、宿舍）由學校連線授權，所以「校方人員登入」連到學校連線，
 * 完成後回首頁「我的工作」。另一個「校方帳號」（/auth/account?method=school）
 * 本身不會開啟這些工作；它的帳號頁只列出學校連線或 nuni 帳號已確認的工作，並提供這兩個入口。
 */
export const SCHOOL_STAFF_SIGN_IN_PATH = '/login?reconnect=school&returnUrl=%2F';

export const ACCOUNT_WORK_ACCESS_GUIDE = [
  {
    id: 'teaching',
    title: '教師課程',
    detail: '用 nuni 帳號建立自己的課程。邀請碼只會加入修課身分；助教與共同授課需由平台協助設定。',
  },
  {
    id: 'merchant',
    title: '店家進駐與門市管理',
    detail: '用 nuni 帳號提出進駐申請；核准後會出現在「我的工作」。',
  },
  {
    id: 'school',
    title: '校方人員登入',
    detail: '使用學校核發的帳號，業務權限由所屬單位指派。',
    webPath: SCHOOL_STAFF_SIGN_IN_PATH,
  },
  {
    id: 'platform',
    title: '平台管理員登入',
    detail: '使用已獲平台授權的管理帳號。',
    webPath: '/admin/login',
  },
] as const;

export type AccountWorkAccessGuideEntry = (typeof ACCOUNT_WORK_ACCESS_GUIDE)[number];

/** 已經擁有的工作不再出現在「如何取得」說明裡。 */
export function accountWorkAccessGuideFor(
  overview: Pick<AccountWorkOverview, 'roles'>,
): AccountWorkAccessGuideEntry[] {
  const owned = new Set<string>(overview.roles.map((role) => role.id));
  return ACCOUNT_WORK_ACCESS_GUIDE.filter((entry) => !owned.has(entry.id));
}
