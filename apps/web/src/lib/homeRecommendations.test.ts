import { describe, expect, it } from 'vitest';
import {
  gradeNumber,
  rankHomeRecommendations,
  type HomeRecommendationInput,
} from '@campus/shared/src/homeRecommendations';
import type { PuOfficialCreditAudit } from '@campus/shared/src/puOfficialCreditAudit';

const NOW = new Date('2026-12-15T02:00:00.000Z'); // 10:00 Asia/Taipei
const at = (hours: number) => new Date(NOW.getTime() + hours * 3_600_000).toISOString();

function audit(overrides: Partial<PuOfficialCreditAudit> = {}): PuOfficialCreditAudit {
  return {
    kind: 'pu-official-credit-audit',
    version: 1,
    source: 'pu_mypu_grade_review',
    officialAudit: true,
    studentId: '411234567',
    cohortYear: '112',
    fetchedAt: '2026-12-14T00:00:00.000Z',
    partial: false,
    summaryAvailability: 'available',
    earnedCreditsSubtotal: 100,
    requiredGraduationCredits: 128,
    categories: [],
    requiredCourses: {
      availability: 'available',
      title: '必修',
      rows: [
        { grade: '二', semester: '上', name: '資料結構', termAttribute: '', credits: 3, status: 'missing', statusText: '未修' },
        { grade: '一', semester: '上', name: '微積分', termAttribute: '', credits: 3, status: 'passed', statusText: '通過' },
      ],
    },
    generalEducation: [],
    graduationConditions: {
      availability: 'available',
      title: '畢業條件',
      rows: [
        { number: '1', name: '英文能力', description: '', status: 'missing', statusText: '未通過', reviewUnit: '', tables: [] },
      ],
    },
    minorDoubleMajor: { availability: 'empty', title: '', text: '', tables: [] },
    programs: { availability: 'empty', title: '', text: '', tables: [] },
    ...overrides,
  };
}

function input(overrides: Partial<HomeRecommendationInput> = {}): HomeRecommendationInput {
  return {
    now: NOW,
    signedIn: true,
    roles: {
      isPlatformOperator: false,
      schoolRole: null,
      campusRole: null,
      teachingCourseCount: 0,
      studyingCourseCount: 3,
      appealsAssigned: false,
    },
    school: { linked: true, schoolId: 'pu' },
    affiliation: null,
    nextClass: null,
    todos: [],
    todosStatus: 'ready',
    creditAudit: null,
    creditAuditStatus: 'unavailable',
    ...overrides,
  };
}

const ids = (value: HomeRecommendationInput) => rankHomeRecommendations(value).map((card) => card.id);

describe('rankHomeRecommendations', () => {
  it('offers only a sign-in card when signed out', () => {
    const cards = rankHomeRecommendations(input({
      signedIn: false,
      todos: [{ id: 'a', title: '作業', dueAt: at(5), href: '/a' }],
      creditAudit: audit(),
      creditAuditStatus: 'ready',
    }));
    expect(cards.map((card) => card.kind)).toEqual(['sign-in']);
    expect(cards[0].title).toBe('登入後依你的身分推薦');
  });

  it('offers only the school onboarding card when signed in without a school link or data', () => {
    const cards = rankHomeRecommendations(input({ school: { linked: false, schoolId: null } }));
    expect(cards).toHaveLength(1);
    expect(cards[0].kind).toBe('link-school');
    expect(cards[0].detail).toBe('');
    expect(cards[0].reason).toBe('你的帳號還沒連結學校');
    expect(cards[0].href).toBe('/login?reconnect=school&returnUrl=%2F');
  });

  it('summarizes the week in one urgent card led by the nearest deadline', () => {
    const cards = rankHomeRecommendations(input({
      todos: [
        { id: 'later', title: '報告', dueAt: at(120), href: '/later' },
        { id: 'soon', title: '作業三', dueAt: at(48), href: '/soon', courseName: '資料結構' },
      ],
    }));
    expect(cards.map((card) => card.id)).toEqual(['deadline']);
    expect(cards[0]).toMatchObject({
      kind: 'deadline',
      title: '有 1 份作業 48 小時內要交',
      detail: '最近一份：12/17（四）10:00 截止',
      reason: '最近一份作業後天 10:00 截止',
      href: '/soon',
      actionLabel: '前往繳交',
      priority: 90,
      tone: 'urgent',
    });
    expect(cards[0].detail).not.toContain('資料結構');
  });

  it('is urgent within 72 hours even when nothing is due within 48', () => {
    const [card] = rankHomeRecommendations(input({
      todos: [{ id: 'a', title: '報告', dueAt: at(60), href: '/a' }],
    }));
    expect(card).toMatchObject({ title: '這週有 1 份作業要交', tone: 'urgent', priority: 90 });
  });

  it('counts the week and falls back to the assignment list without a to-do link', () => {
    const [card, ...rest] = rankHomeRecommendations(input({
      todos: [
        { id: 'p', title: '甲', dueAt: at(100), href: '/p' },
        { id: 'q', title: '乙', dueAt: at(80), href: null },
        { id: 'r', title: '丙', dueAt: at(120) },
      ],
    }));
    expect(rest).toEqual([]);
    expect(card).toMatchObject({
      title: '這週有 3 份作業要交',
      detail: '最近一份：12/18（五）18:00 截止',
      reason: '最近一份作業12/18（五）18:00 截止',
      href: '/assignments',
      actionLabel: '查看作業',
      priority: 60,
      tone: 'normal',
    });
  });

  it('never repeats a to-do title or course name in any card', () => {
    const todos = [
      { id: 'x', title: '期末專題報告', courseName: '資料結構', dueAt: at(30), href: '/x' },
      { id: 'y', title: '第三次小考', courseName: '線性代數', dueAt: at(100), href: '/y' },
    ];
    const cards = rankHomeRecommendations(input({ todos }));
    expect(cards.filter((card) => card.kind === 'deadline')).toHaveLength(1);
    expect(cards[0]).toMatchObject({
      title: '有 1 份作業 48 小時內要交',
      detail: '最近一份：12/16（三）16:00 截止',
    });
    for (const card of cards) {
      const text = [card.title, card.detail, card.reason, card.actionLabel].join('\n');
      for (const todo of todos) {
        expect(text).not.toContain(todo.title);
        expect(text).not.toContain(todo.courseName);
      }
    }
  });

  it('summarizes valid deadlines once and ignores null, invalid, past and far dates', () => {
    const cards = rankHomeRecommendations(input({
      todos: [
        { id: 'a', title: 'A', dueAt: at(48), href: '/a' },
        { id: 'b', title: 'B', dueAt: at(24), href: '/b' },
        { id: 'c', title: 'C', dueAt: at(30), href: '/c' },
        { id: 'none', title: 'N', dueAt: null, href: '/n' },
        { id: 'bad', title: 'X', dueAt: 'not-a-date', href: '/x' },
        { id: 'past', title: 'P', dueAt: at(-2), href: '/p' },
        { id: 'far', title: 'F', dueAt: at(24 * 10), href: '/f' },
      ],
    }));
    expect(cards.map((card) => card.id)).toEqual(['deadline']);
    expect(cards[0]).toMatchObject({
      title: '有 3 份作業 48 小時內要交',
      detail: '最近一份：12/16（三）10:00 截止',
      href: '/b',
    });
  });

  it('shows the next class within 12 hours with a Taipei clock time', () => {
    const soon = rankHomeRecommendations(input({
      nextClass: { title: '資料庫', startAt: at(3), endAt: at(5), location: '主顧 301' },
    }));
    expect(soon[0]).toMatchObject({ kind: 'next-class', reason: '你的課表下一堂 13:00 開始' });
    expect(soon[0].detail).toBe('13:00–15:00 · 主顧 301');
    expect(ids(input({ nextClass: { title: '資料庫', startAt: at(13) } }))).toEqual([]);
    expect(rankHomeRecommendations(input({
      nextClass: { title: '資料庫', startAt: at(-1), endAt: at(1) },
    }))[0].reason).toBe('這堂課正在上，11:00 下課');
  });

  it('turns official credit-audit gaps into cards sourced from the school review', () => {
    const cards = rankHomeRecommendations(input({ creditAudit: audit(), creditAuditStatus: 'ready' }));
    const byKind = Object.fromEntries(cards.map((card) => [card.kind, card]));
    expect(byKind['credit-required'].detail).toBe('1 門');
    expect(byKind['credit-total'].title).toBe('還差 28 學分');
    expect(byKind['credit-total'].detail).toBe('100 / 128 學分');
    expect(byKind['graduation-condition'].detail).toBe('1 項');
    expect(byKind['credit-required'].reason).toBe('學校的成績審查顯示還有 1 門必修沒修：資料結構');
    expect(byKind['credit-total'].reason).toBe('學校的成績審查：已修 100，畢業要 128 學分');
    expect(byKind['graduation-condition'].reason).toBe('學校的成績審查有 1 項畢業條件未完成：英文能力');
    // Names reach assistive technology through the reason, never the visible detail.
    expect(byKind['credit-required'].detail).not.toContain('資料結構');
    expect(byKind['graduation-condition'].detail).not.toContain('英文能力');
    for (const card of cards) {
      expect(card.reason).toContain('學校的成績審查');
      expect(card.href).toBe('/credit-planner');
    }
    expect(byKind['credit-required'].priority).toBe(50);
  });

  it('labels partial audits and boosts required courses due for the student grade', () => {
    const cards = rankHomeRecommendations(input({
      creditAudit: audit({ partial: true }),
      creditAuditStatus: 'ready',
      affiliation: { department: '資管系', grade: '大三' },
    }));
    const required = cards.find((card) => card.kind === 'credit-required')!;
    expect(required.priority).toBe(80);
    expect(required.reason).toBe('你這個年級該修的必修還有 1 門沒修：資料結構');
    expect(required.detail).toContain('（部分資料）');
    expect(required.detail).toBe('1 門（部分資料）');
    expect(cards[0].id).toBe('credit-required');
  });

  it('skips credit cards whose fields are null or unavailable', () => {
    expect(ids(input({
      creditAudit: audit({ earnedCreditsSubtotal: null }),
      creditAuditStatus: 'ready',
    }))).not.toContain('credit-total');
    expect(ids(input({
      creditAudit: audit({ summaryAvailability: 'unavailable' }),
      creditAuditStatus: 'ready',
    }))).toEqual([]);
  });

  it('shows teaching work, not student credit cards, for teacher-only accounts', () => {
    const cards = rankHomeRecommendations(input({
      roles: { ...input().roles, teachingCourseCount: 2, studyingCourseCount: 0, teacherHref: '/teacher/course/c1' },
      creditAudit: audit(),
      creditAuditStatus: 'ready',
    }));
    expect(cards.map((card) => card.kind)).toEqual(['teaching']);
    expect(cards[0]).toMatchObject({
      title: '批改與成績',
      detail: '',
      reason: '你在 2 門課是授課老師',
      href: '/teacher/course/c1',
    });
  });

  it('only offers school work that schoolWorkLinks already grants', () => {
    const admin = rankHomeRecommendations(input({
      roles: { ...input().roles, schoolRole: 'admin', schoolWorkHref: '/school-admin' },
    }));
    expect(admin[0]).toMatchObject({
      kind: 'school-work',
      detail: '',
      actionLabel: '開啟課務申訴審核',
      href: '/school-admin',
    });
    expect(ids(input({ roles: { ...input().roles, schoolRole: 'member', schoolWorkHref: '/s' } }))).toEqual([]);
    expect(ids(input({ roles: { ...input().roles, schoolRole: 'admin' } }))).toEqual([]);
  });

  it('shows the operator workbench only with an operator href', () => {
    expect(rankHomeRecommendations(input({
      roles: { ...input().roles, isPlatformOperator: true, operatorHref: '/admin' },
    }))[0]).toMatchObject({ kind: 'operator', href: '/admin', detail: '' });
    expect(ids(input({ roles: { ...input().roles, isPlatformOperator: true } }))).toEqual([]);
  });

  it('adds no cards from failed or loading sources', () => {
    const value = input({
      todos: [{ id: 'a', title: 'A', dueAt: at(5), href: '/a' }],
      creditAudit: audit(),
    });
    expect(ids({ ...value, todosStatus: 'error', creditAuditStatus: 'error' })).toEqual([]);
    expect(ids({ ...value, todosStatus: 'loading', creditAuditStatus: 'loading' })).toEqual([]);
    expect(ids({ ...value, todosStatus: 'ready', creditAuditStatus: 'needs-login' })).toEqual(['deadline']);
  });

  it('caps at five cards in a deterministic order', () => {
    const todos = [
      { id: 'a', title: 'A', dueAt: at(20), href: '/a' },
      { id: 'b', title: 'B', dueAt: at(10), href: '/b' },
      { id: 'c', title: 'C', dueAt: at(40), href: '/c' },
    ];
    const value = input({
      roles: {
        ...input().roles,
        teachingCourseCount: 1,
        isPlatformOperator: true,
        operatorHref: '/admin',
        schoolRole: 'admin',
        schoolWorkHref: '/school-admin',
      },
      affiliation: { department: null, grade: '3' },
      nextClass: { title: '資料庫', startAt: at(1) },
      todos,
      creditAudit: audit(),
      creditAuditStatus: 'ready',
    });
    const first = rankHomeRecommendations(value);
    expect(first).toHaveLength(5);
    expect(first.map((card) => card.id)).toEqual([
      'deadline', 'next-class', 'credit-required', 'operator', 'teaching',
    ]);
    for (let i = 1; i < first.length; i += 1) {
      expect(first[i - 1].priority).toBeGreaterThanOrEqual(first[i].priority);
    }
    expect(rankHomeRecommendations({ ...value, todos: [...todos].reverse() })).toEqual(first);
  });

  it('hands off only deadline, credit and teaching cards, without personal details', () => {
    const todos = [
      { id: 'x', title: '期末專題報告', courseName: '資料結構', dueAt: at(30), href: '/x' },
      { id: 'y', title: '第三次小考', courseName: '線性代數', dueAt: at(100), href: '/y' },
    ];
    const cards = [
      ...rankHomeRecommendations(input({ signedIn: false })),
      ...rankHomeRecommendations(input({ school: { linked: false, schoolId: null } })),
      ...rankHomeRecommendations(input({
        todos,
        nextClass: { title: '資料庫', startAt: at(1), location: '主顧 301' },
      })),
      ...rankHomeRecommendations(input({
        creditAudit: audit(),
        creditAuditStatus: 'ready',
        affiliation: { department: '資管系', grade: '大三' },
      })),
      ...rankHomeRecommendations(input({
        roles: {
          ...input().roles,
          teachingCourseCount: 3,
          studyingCourseCount: 0,
          isPlatformOperator: true,
          operatorHref: '/admin',
          schoolRole: 'admin',
          schoolWorkHref: '/school-admin',
        },
      })),
    ];
    const prompts = Object.fromEntries(cards.map((card) => [card.kind, card.assistantPrompt]));
    expect(prompts).toEqual({
      'sign-in': undefined,
      'link-school': undefined,
      'next-class': undefined,
      deadline: '幫我排這週要交的作業，先做最趕的',
      'credit-required': '依我學校的成績審查，下學期怎麼排課補齊缺的學分？',
      'credit-total': '依我學校的成績審查，下學期怎麼排課補齊缺的學分？',
      'graduation-condition': '依我學校的成績審查，下學期怎麼排課補齊缺的學分？',
      teaching: '整理我授課課程裡還沒批改的作業',
      'school-work': undefined,
      operator: undefined,
    });
    for (const card of cards) {
      expect(card.reason.length).toBeLessThanOrEqual(28);
      expect(card.reason).not.toMatch(/AI/i);
      expect(card.reason).not.toMatch(/\p{Extended_Pictographic}/u);
      if (!card.assistantPrompt) continue;
      for (const banned of [...todos.flatMap((t) => [t.title, t.courseName]), '411234567', '英文能力', '大三']) {
        expect(card.assistantPrompt).not.toContain(banned);
      }
    }
  });

  it('keeps visible details to times, places, counts and amounts', () => {
    const cards = [
      ...rankHomeRecommendations(input({ signedIn: false })),
      ...rankHomeRecommendations(input({ school: { linked: false, schoolId: null } })),
      ...rankHomeRecommendations(input({
        roles: {
          ...input().roles,
          teachingCourseCount: 2,
          studyingCourseCount: 0,
          isPlatformOperator: true,
          operatorHref: '/admin',
          schoolRole: 'admin',
          schoolWorkHref: '/school-admin',
        },
      })),
    ];
    expect(cards.map((card) => card.kind).sort()).toEqual(
      ['link-school', 'operator', 'school-work', 'sign-in', 'teaching'],
    );
    for (const card of cards) {
      expect(card.detail).toBe('');
      expect(card.reason).not.toBe('');
    }
  });

  it('reads common grade spellings', () => {
    expect(gradeNumber('大三')).toBe(3);
    expect(gradeNumber('2')).toBe(2);
    expect(gradeNumber('四年級')).toBe(4);
    expect(gradeNumber('')).toBeNull();
    expect(gradeNumber(null)).toBeNull();
  });
});
