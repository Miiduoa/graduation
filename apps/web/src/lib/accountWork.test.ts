import { describe, expect, it, vi } from 'vitest';
import {
  ACCOUNT_TERMS,
  ACCOUNT_WORK_ACCESS_GUIDE,
  PLATFORM_ADMIN_LABEL,
  accountWorkAccessGuideFor,
  STUDENT_ONLY_ASSISTANT_WORK_CONTEXTS,
  assistantTaskProfileWithin,
  assistantWorkContextOptions,
  assistantWorkContextWithin,
  availableAssistantWorkContexts,
  withSchoolWorkAssistantContext,
  schoolWorkLinks,
  loadAccountWorkEvidence,
  openMerchantApplications,
  resolveAccountWork,
  type AccountMerchantApplication,
  type AccountWorkEvidence,
} from '@campus/shared/src/accountWork';

const ok = <T>(items: T) => ({ status: 'ok' as const, items });
const none: AccountWorkEvidence = {
  teaching: ok([]),
  stores: ok([]),
  applications: ok([]),
};
const store = {
  tenantId: 'tenant-1',
  locationId: 'loc-1',
  locationName: '主館',
  merchantName: '阿英餐廳',
  campusName: '靜宜',
  statusLabel: '營業中',
  open: true,
};
let applicationSequence = 0;
const app = (
  brandName: string,
  state: AccountMerchantApplication['state'],
  stateLabel: string,
  extra: Partial<AccountMerchantApplication> = {},
): AccountMerchantApplication => ({
  applicationId: `fma-${++applicationSequence}`,
  tenantId: 'tenant-1',
  brandName,
  locationName: `${brandName}門市`,
  state,
  stateLabel,
  ...extra,
});

describe('resolveAccountWork', () => {
  it('shows no extra work for a confirmed student-only account', () => {
    expect(resolveAccountWork({ evidence: none, isPlatformOperator: false })).toEqual({
      roles: [],
      failed: false,
      pending: false,
    });
  });

  it('orders teaching, merchant and platform work regardless of evidence order', () => {
    const overview = resolveAccountWork({
      isPlatformOperator: true,
      evidence: {
        teaching: ok([
          { courseId: 'cw_1', title: '資料庫', role: 'owner-teacher' as const },
          { courseId: 'cw_2', title: '程式設計', role: 'co-teacher' as const },
        ]),
        stores: ok([store]),
        applications: ok([app('新店', 'needs-information', '需要補件')]),
        merchantNextStep: { title: '1 筆申請需要補件', description: '…', section: 'applications' },
      },
    });
    expect(overview.roles.map((role) => role.id)).toEqual(['teaching', 'merchant', 'platform']);
    expect(overview.roles[0]).toMatchObject({
      summary: '2 門授課課程',
      assistantContext: 'teacher',
    });
    expect(overview.roles[1]).toMatchObject({
      summary: '1 間已授權門市 · 1 筆進駐申請',
      actionLabel: '開啟店家工作區',
      nextStep: '1 筆申請需要補件',
      assistantContext: 'merchant',
    });
    expect(overview.roles[2]).toMatchObject({ label: '平台管理', assistantContext: 'operator' });
  });

  it('names the single teaching course and sends applicants to their application', () => {
    const overview = resolveAccountWork({
      isPlatformOperator: false,
      evidence: {
        teaching: ok([{ courseId: 'cw_1', title: '資料庫', role: 'co-teacher' as const }]),
        stores: ok([]),
        applications: ok([app('新店', 'submitted', '已送出')]),
      },
    });
    expect(overview.roles[0].summary).toBe('資料庫');
    expect(overview.roles[1]).toMatchObject({
      summary: '1 筆進駐申請',
      actionLabel: '查看申請進度',
    });
    expect(overview.roles[1].nextStep).toBeUndefined();
  });

  it('does not turn closed applications into permanent merchant work', () => {
    const overview = resolveAccountWork({
      isPlatformOperator: false,
      evidence: {
        ...none,
        applications: ok([
          app('舊店', 'rejected', '未通過'),
          app('另一店', 'withdrawn', '已撤回'),
        ]),
      },
    });
    expect(overview.roles).toEqual([]);
    expect(accountWorkAccessGuideFor(overview).map((entry) => entry.id)).toContain('merchant');
  });

  it('shares one open-application filter across web and app surfaces', () => {
    const closed = app('舊店', 'rejected', '未通過');
    const approvedListed = app('阿英餐廳', 'approved', '已核准', { locationId: 'loc-1' });
    const pending = app('新店', 'submitted', '已送出');
    expect(openMerchantApplications([closed, approvedListed, pending], [store])).toEqual([
      pending,
    ]);
  });

  it('counts an approved application once its own location is listed, matched by tenant and location', () => {
    const overview = resolveAccountWork({
      isPlatformOperator: false,
      evidence: {
        ...none,
        stores: ok([store]),
        applications: ok([app('阿英餐廳', 'approved', '已核准', { locationId: 'loc-1' })]),
      },
    });
    expect(overview.roles[0].summary).toBe('1 間已授權門市');
  });

  it('never pairs an approved application with another location of the same tenant', () => {
    const overview = resolveAccountWork({
      isPlatformOperator: false,
      evidence: {
        ...none,
        stores: ok([store]),
        applications: ok([
          // 同一 tenant 的另一個地點，門市還沒出現。
          app('二館', 'approved', '已核准', { locationId: 'loc-2' }),
          // 回應沒有 locationId：不用 tenant 猜，照樣列為申請。
          app('三館', 'approved', '已核准'),
          // 不同 tenant 的同一個 locationId 也不是同一間。
          app('外校', 'approved', '已核准', { tenantId: 'tenant-2', locationId: 'loc-1' }),
        ]),
      },
    });
    expect(overview.roles[0].summary).toBe('1 間已授權門市 · 3 筆進駐申請');
  });

  it('keeps a failed lookup as unknown instead of an empty work list', () => {
    const overview = resolveAccountWork({
      isPlatformOperator: false,
      evidence: { ...none, stores: { status: 'error' } },
    });
    expect(overview).toEqual({ roles: [], failed: true, pending: false });
  });

  it('treats missing or partial evidence as pending, but still shows confirmed work', () => {
    expect(resolveAccountWork({ evidence: null, isPlatformOperator: false })).toEqual({
      roles: [],
      failed: false,
      pending: true,
    });
    const partial = resolveAccountWork({
      isPlatformOperator: true,
      evidence: { ...none, stores: { status: 'pending' } },
    });
    expect(partial.pending).toBe(true);
    expect(partial.roles.map((role) => role.id)).toEqual(['platform']);
  });

  it('only offers assistant work contexts the account actually has', () => {
    expect(availableAssistantWorkContexts({ roles: [] })).toEqual(['student']);
    const overview = resolveAccountWork({
      isPlatformOperator: false,
      evidence: { ...none, stores: ok([store]) },
    });
    expect(availableAssistantWorkContexts(overview)).toEqual(['student', 'merchant']);
  });
});

describe('withSchoolWorkAssistantContext', () => {
  it('adds the school work context only for confirmed school admins and editors', () => {
    const base = { contexts: ['student', 'teacher', 'operator'] as const, settled: true };
    expect(withSchoolWorkAssistantContext(base, 'admin')).toEqual({
      contexts: ['student', 'teacher', 'staff', 'operator'],
      settled: true,
    });
    expect(withSchoolWorkAssistantContext(base, 'editor').contexts).toContain('staff');
    for (const role of ['member', 'teacher', null, undefined]) {
      expect(withSchoolWorkAssistantContext(base, role)).toBe(base);
    }
  });

  it('gives appeals-assigned teachers the staff context, matching the work entry', () => {
    const base = { contexts: ['student', 'teacher'] as const, settled: true };
    expect(
      withSchoolWorkAssistantContext(base, 'member', { appealsAssigned: true }).contexts,
    ).toEqual(['student', 'teacher', 'staff']);
    expect(withSchoolWorkAssistantContext(base, 'member')).toBe(base);
  });

  it('keeps the lookup state and does not duplicate an existing school context', () => {
    const pending = { contexts: ['student'] as const, settled: false };
    expect(withSchoolWorkAssistantContext(pending, 'admin')).toEqual({
      contexts: ['student', 'staff'],
      settled: false,
    });
    const already = { contexts: ['student', 'staff'] as const, settled: true };
    expect(withSchoolWorkAssistantContext(already, 'admin')).toBe(already);
  });
});

describe('assistant work context options', () => {
  const teaching = ok([{ courseId: 'cw_1', title: '資料庫', role: 'owner-teacher' as const }]);

  it('offers every confirmed work in the fixed order, with student first', () => {
    const overview = resolveAccountWork({
      isPlatformOperator: true,
      schoolRole: 'editor',
      evidence: { ...none, teaching, stores: ok([store]) },
    });
    expect(assistantWorkContextOptions(overview)).toEqual({
      contexts: ['student', 'teacher', 'merchant', 'staff', 'operator'],
      settled: true,
    });
    // 社團幹部沒有伺服器證據來源，因此永遠不會出現在選單。
    expect(assistantWorkContextOptions(overview).contexts).not.toContain('club');
  });

  it('never offers unconfirmed work while evidence is pending or failed', () => {
    expect(assistantWorkContextOptions(resolveAccountWork({ evidence: null, isPlatformOperator: false })))
      .toEqual({ contexts: ['student'], settled: false });
    const failed = resolveAccountWork({
      isPlatformOperator: false,
      evidence: { teaching, stores: { status: 'error' }, applications: { status: 'error' } },
    });
    expect(assistantWorkContextOptions(failed)).toEqual({ contexts: ['student', 'teacher'], settled: false });
    // 平台管理資格來自目前的平台 session，不必等其他證據。
    expect(assistantWorkContextOptions(resolveAccountWork({ evidence: null, isPlatformOperator: true })))
      .toEqual({ contexts: ['student', 'operator'], settled: false });
    expect(STUDENT_ONLY_ASSISTANT_WORK_CONTEXTS).toEqual({ contexts: ['student'], settled: false });
  });

  it('falls back to student and personal for a context the account does not have', () => {
    const contexts = ['student', 'teacher'] as const;
    expect(assistantWorkContextWithin('teacher', contexts)).toBe('teacher');
    for (const requested of ['merchant', 'club', 'staff', 'operator', 'admin', '', null, undefined, 1]) {
      expect(assistantWorkContextWithin(requested, contexts)).toBe('student');
    }
    expect(assistantWorkContextWithin('student', [])).toBe('student');
  });

  it('maps task profiles through the same contexts and ignores non-profile values', () => {
    expect(assistantTaskProfileWithin('school', ['student', 'staff'])).toBe('school');
    expect(assistantTaskProfileWithin('platform', ['student', 'operator'])).toBe('platform');
    expect(assistantTaskProfileWithin('teacher', ['student', 'teacher'])).toBe('teacher');
    expect(assistantTaskProfileWithin('platform', ['student', 'teacher'])).toBe('student');
    expect(assistantTaskProfileWithin('club', ['student', 'teacher'])).toBe('student');
    // 情境 ID 不是任務情境 ID，不能借道取得 school／platform。
    expect(assistantTaskProfileWithin('staff', ['student', 'staff'])).toBe('student');
    expect(assistantTaskProfileWithin('operator', ['student', 'operator'])).toBe('student');
    expect(assistantTaskProfileWithin(undefined, ['student', 'teacher'])).toBe('student');
  });
});

describe('school work', () => {
  it('derives school work only from a confirmed school membership role', () => {
    expect(schoolWorkLinks(null)).toEqual([]);
    expect(schoolWorkLinks('student')).toEqual([]);
    expect(schoolWorkLinks('vendor')).toEqual([]);
    // 與伺服器相同：課務申訴＝本校管理員或有授課指派；公告＝管理員或編輯。
    expect(schoolWorkLinks('teacher')).toEqual([]);
    expect(schoolWorkLinks('member', { appealsAssigned: true }).map((link) => link.id)).toEqual([
      'appeals',
    ]);
    expect(schoolWorkLinks(null, { appealsAssigned: true })).toEqual([]);
    expect(schoolWorkLinks('editor').map((link) => link.id)).toEqual(['announcements']);
    expect(
      schoolWorkLinks('editor', { appealsAssigned: true }).map((link) => link.id),
    ).toEqual(['appeals', 'announcements']);
    expect(schoolWorkLinks('admin').map((link) => link.id)).toEqual(['appeals', 'announcements']);
  });

  it('places school work between merchant and platform work', () => {
    const overview = resolveAccountWork({
      evidence: { ...none, stores: ok([store]) },
      isPlatformOperator: true,
      schoolRole: 'admin',
    });
    expect(overview.roles.map((role) => role.id)).toEqual(['merchant', 'school', 'platform']);
    expect(overview.roles[1]).toMatchObject({
      label: '校方工作',
      summary: '課務申訴審核、校園公告管理',
      assistantContext: 'staff',
    });
    expect(overview.roles[2]).toMatchObject({
      label: PLATFORM_ADMIN_LABEL,
      actionLabel: '開啟平台管理',
    });
  });

  it('hides access guidance for work the account already has', () => {
    const overview = resolveAccountWork({
      evidence: { ...none, stores: ok([store]) },
      isPlatformOperator: true,
    });
    expect(accountWorkAccessGuideFor(overview).map((entry) => entry.id)).toEqual([
      'teaching',
      'school',
    ]);
    expect(accountWorkAccessGuideFor({ roles: [] })).toHaveLength(4);
  });
});

describe('loadAccountWorkEvidence', () => {
  const account = 'pa_00000000-0000-4000-8000-000000000001';
  const course = (id: string, memberRole: string, state = 'active') => ({
    id: `cw_00000000-0000-4000-8000-00000000000${id}`,
    title: `課程 ${id}`,
    state,
    memberRole,
  });

  it('reads teaching courses, stores and applications for the current account', async () => {
    const transport = vi.fn(async (path: string) => {
      if (path === 'class-workspaces')
        return {
          workspaces: [
            course('1', 'owner-teacher'),
            course('2', 'student'),
            course('3', 'co-teacher', 'archived'),
            course('4', 'co-teacher'),
          ],
        };
      if (path === 'merchant-applications') return { applications: [] };
      if (path === 'merchant-workspaces') return { workspaces: [] };
      throw new Error(`unexpected ${path}`);
    });
    const evidence = await loadAccountWorkEvidence(transport, account);
    expect(evidence.teaching).toEqual({
      status: 'ok',
      items: [
        { courseId: course('1', '').id, title: '課程 1', role: 'owner-teacher' },
        { courseId: course('4', '').id, title: '課程 4', role: 'co-teacher' },
      ],
    });
    expect(evidence.stores).toEqual({ status: 'ok', items: [] });
    expect(evidence.applications).toEqual({ status: 'ok', items: [] });
    expect(evidence.merchantNextStep).toBeDefined();
  });

  it('treats a store row without readiness as unconfirmed, not as a failed lookup', async () => {
    const transport = vi.fn(async (path: string) => {
      if (path === 'merchant-applications') return { applications: [] };
      if (path === 'merchant-workspaces')
        return {
          workspaces: [
            {
              tenantId: 'tenant-1',
              tenantName: '靜宜',
              merchantName: '阿英餐廳',
              locationId: 'loc-1',
              locationName: '主館',
              campusName: '靜宜',
              merchantStatus: 'active',
              locationStatus: 'open',
              publicAccess: true,
            },
          ],
        };
      return { workspaces: [] };
    });
    const evidence = await loadAccountWorkEvidence(transport, account, { readTeaching: false });
    expect(evidence.stores).toEqual({
      status: 'ok',
      items: [expect.objectContaining({ statusLabel: '營運狀態待確認', open: false })],
    });
    expect(evidence.merchantNextStep).toBeUndefined();
    const overview = resolveAccountWork({ evidence, isPlatformOperator: false });
    expect(overview.failed).toBe(false);
    expect(overview.roles.map((role) => role.id)).toEqual(['merchant']);
  });

  it('keeps each application identity and its approved location for exact matching', async () => {
    const transport = vi.fn(async (path: string) => {
      if (path === 'merchant-applications')
        return {
          applications: [
            {
              tenantId: 'tenant-1',
              applicationId: 'fma-approved',
              brandName: '阿英餐廳',
              locationName: '二館',
              locationId: 'loc-2',
              state: 'approved',
              reviewerNote: '',
              submittedAt: '2026-10-09T00:00:00Z',
            },
            {
              tenantId: 'tenant-1',
              applicationId: 'fma-pending',
              brandName: '阿英餐廳',
              locationName: '三館',
              locationId: null,
              state: 'submitted',
              reviewerNote: '',
              submittedAt: '2026-10-09T00:00:00Z',
            },
          ],
        };
      return { workspaces: [] };
    });
    const evidence = await loadAccountWorkEvidence(transport, account, { readTeaching: false });
    expect(evidence.applications).toEqual({
      status: 'ok',
      items: [
        {
          applicationId: 'fma-approved',
          tenantId: 'tenant-1',
          brandName: '阿英餐廳',
          locationName: '二館',
          locationId: 'loc-2',
          state: 'approved',
          stateLabel: '已核准，請確認營運設定',
        },
        {
          applicationId: 'fma-pending',
          tenantId: 'tenant-1',
          brandName: '阿英餐廳',
          locationName: '三館',
          state: 'submitted',
          stateLabel: '已送出',
        },
      ],
    });
  });

  it('isolates a failing source and omits the merchant next step', async () => {
    const transport = vi.fn(async (path: string) => {
      if (path === 'merchant-workspaces') throw new Error('offline');
      if (path === 'merchant-applications') return { applications: [] };
      return { workspaces: [] };
    });
    const evidence = await loadAccountWorkEvidence(transport, account, { readTeaching: false });
    expect(transport).not.toHaveBeenCalledWith('class-workspaces', undefined, undefined);
    expect(evidence.teaching).toEqual({ status: 'ok', items: [] });
    expect(evidence.stores).toEqual({ status: 'error' });
    expect(evidence.merchantNextStep).toBeUndefined();
  });
});

describe('shared account vocabulary', () => {
  it('names the platform account and the school connection differently', () => {
    expect(ACCOUNT_TERMS.platformAccount).toBe('nuni 帳號');
    expect(ACCOUNT_TERMS.schoolConnection).toBe('學校連線');
    expect(ACCOUNT_TERMS.platformAccount).not.toContain('Campus One');
  });

  it('explains how to obtain each kind of work without self-selection', () => {
    expect(ACCOUNT_WORK_ACCESS_GUIDE.map((entry) => entry.id)).toEqual([
      'teaching',
      'merchant',
      'school',
      'platform',
    ]);
    for (const entry of ACCOUNT_WORK_ACCESS_GUIDE)
      expect(entry.detail).not.toMatch(/選擇身分|自選/);
  });
});
