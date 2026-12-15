import type { PuOfficialCreditAudit } from '@campus/shared/src/puOfficialCreditAudit';
import type { PuOfficialCreditAuditState } from '@/lib/puOfficialCreditAudit';

export const PU_AUDIT_TEST_NOW = Date.parse('2026-12-15T02:00:00.000Z');
export const PU_AUDIT_TEST_REVISION = 'a'.repeat(32);

/** Synthetic school display data; no real student's report or session. */
export function officialAuditFixture(patch: Partial<PuOfficialCreditAudit> = {}): PuOfficialCreditAudit {
  return {
    kind: 'pu-official-credit-audit', version: 1, source: 'pu_mypu_grade_review', officialAudit: true,
    studentId: '410000001', cohortYear: '115', fetchedAt: new Date(PU_AUDIT_TEST_NOW - 3_600_000).toISOString(),
    partial: true, summaryAvailability: 'available', earnedCreditsSubtotal: 100, requiredGraduationCredits: 128,
    categories: [
      { key: 'required', label: '必修', credits: 54 }, { key: 'elective', label: '選修', credits: 26 },
      { key: 'generalNew', label: '新制通識', credits: 20 },
      { key: 'micro', label: '微學分', credits: 2, includedIn: 'generalNew' },
      { key: 'minorDouble', label: '輔雙學分', credits: 0 },
    ],
    requiredCourses: { availability: 'available', title: '必修課程檢核', rows: [
      { grade: '一', semester: '上', name: '基礎資料處理', termAttribute: '必修', credits: 3, status: 'passed', statusText: '已修習' },
      { grade: '四', semester: '上', name: '畢業專題', termAttribute: '必修', credits: 2, status: 'in_progress', statusText: '修習中' },
      { grade: '四', semester: '下', name: '待確認課程', termAttribute: '', credits: null, status: 'unknown', statusText: '' },
    ] },
    generalEducation: [
      { id: 'gradeGenDetail', title: '舊制通識修習紀錄', availability: 'empty', text: '查無資料', tables: [] },
      { id: 'gradeGenNew', title: '115 學年度新制通識向度', availability: 'available', text: '', tables: [
        { caption: '向度學分', columns: ['向度', '已取得學分'], rows: [['人文', '6'], ['科學', '4']] },
        { caption: '課程明細', columns: ['課程', '修習狀態'], rows: [['科技與社會', '已修習']] },
      ] },
      { id: 'gradeGenNow', title: '修習中通識課程', availability: 'available', text: '', tables: [
        { caption: '本學期修習中通識', columns: ['課程', '學分'], rows: [['環境議題', '3']] },
      ] },
    ],
    graduationConditions: { availability: 'available', title: '畢業條件審核', rows: [
      { number: '1', name: '外語能力', description: '校方列示的外語檢核項目',
        status: 'unknown', statusText: '', reviewUnit: '語言中心', tables: [] },
      { number: '2', name: '服務學習', description: '', status: 'passed', statusText: '已通過', reviewUnit: '', tables: [] },
    ] },
    minorDoubleMajor: { title: '輔系與雙主修', availability: 'empty', text: '尚無修習資料', tables: [] },
    programs: { title: '學程', availability: 'unavailable', text: '', tables: [] },
    ...patch,
  };
}

export function officialAuditStateFixture(patch: Partial<PuOfficialCreditAuditState> = {}): PuOfficialCreditAuditState {
  return {
    kind: 'pu-official-credit-audit-state', ownerUid: 'student-a', schoolId: 'pu',
    revision: PU_AUDIT_TEST_REVISION, connected: true,
    expiresAt: new Date(PU_AUDIT_TEST_NOW + 86_400_000).toISOString(), snapshot: officialAuditFixture(), ...patch,
  };
}
