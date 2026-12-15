import { expect, it } from 'vitest';
import {
  parseAdminHash,
  serializeAdminHash,
  defaultAdminLocation,
  isAdminWorkbenchHash,
  tryParseAdminHash,
  resolveAdminLocation,
  navGroups,
  sectionMeta,
  sectionGroupLabel,
  visibleNavGroups,
} from './adminNav';
import type { OpsCapability } from '@/lib/opsCapabilities';

it('round-trips section, selection and loaded-scope filters in the hash', () => {
  const location = {
    ...defaultAdminLocation(),
    section: 'schools' as const,
    schoolId: 'school-one',
    schoolQuery: '第一',
    schoolLifecycle: 'provisioned' as const,
  };
  expect(serializeAdminHash(location)).toBe(
    '#schools/school-one?q=%E7%AC%AC%E4%B8%80&lifecycle=provisioned',
  );
  expect(parseAdminHash('#schools/school-one?q=第一&lifecycle=provisioned')).toMatchObject({
    section: 'schools',
    schoolId: 'school-one',
    schoolQuery: '第一',
    schoolLifecycle: 'provisioned',
  });
});

it.each(['school', 'tenantId'])(
  'preserves the school in a legacy operations link using %s',
  (key) => {
    // People used to be a separate tab; they now live on the school's own page.
    expect(resolveAdminLocation('/admin/ops', `?tab=people&${key}=school-one`, '')).toMatchObject({
      section: 'schools',
      schoolId: 'school-one',
      reviewId: null,
    });
  },
);

it('migrates old operation tabs and the separate review route into one workspace', () => {
  expect(resolveAdminLocation('/admin/ops', '?tab=merchants', '#schools').section).toBe(
    'merchants',
  );
  expect(resolveAdminLocation('/admin/ops', '', '#affiliation').section).toBe('affiliation');
  expect(resolveAdminLocation('/admin/school-review', '', '').section).toBe('school-review');
  expect(
    resolveAdminLocation('/admin/ops', '?tab=unknown&school=../../another', '').schoolId,
  ).toBeNull();
});

it.each(['#affiliation#affiliation', 'affiliation#affiliation'])(
  'preserves the requested legacy task in the stacked fragment %s',
  (hash) => {
    expect(resolveAdminLocation('/admin/ops', '', hash).section).toBe('affiliation');
    expect(resolveAdminLocation('/admin/ops', '?tab=unknown', hash).section).toBe('affiliation');
  },
);

it('keeps a valid legacy query tab and selected school ahead of a stacked fragment', () => {
  expect(
    resolveAdminLocation(
      '/admin/ops',
      '?tab=people&tenantId=school-one',
      '#affiliation#affiliation',
    ),
  ).toMatchObject({ section: 'schools', schoolId: 'school-one', reviewId: null });
  expect(resolveAdminLocation('/admin/ops', '?tab=merchants', '#people#people').section).toBe(
    'merchants',
  );
});

it.each(['school-review', 'merchants', 'affiliation', 'lost-found', 'clubs', 'events'] as const)(
  'round-trips a selected %s review without confusing it with a school',
  (section) => {
    const location = {
      ...defaultAdminLocation(),
      section,
      reviewId: 'application:school-one:case-one',
    };
    expect(parseAdminHash(serializeAdminHash(location))).toEqual(location);
  },
);

it('opens the requested section without throwing on a malformed encoded bookmark', () => {
  expect(parseAdminHash('#merchants/%E0%A4%A')).toMatchObject({
    section: 'merchants',
    reviewId: null,
  });
});

it('ignores ordinary content anchors used by skip links', () => {
  expect(isAdminWorkbenchHash('#page-content')).toBe(false);
  expect(tryParseAdminHash('#page-content')).toBeNull();
  expect(isAdminWorkbenchHash('#schools/school-one')).toBe(true);
  expect(tryParseAdminHash('#schools/school-one')).toMatchObject({
    section: 'schools',
    schoolId: 'school-one',
  });
});

it.each(['people', 'announcements'])(
  'opens the school page for a saved link to the retired %s section',
  (retired) => {
    expect(isAdminWorkbenchHash(`#${retired}`)).toBe(true);
    expect(parseAdminHash(`#${retired}/pu`)).toMatchObject({ section: 'schools', schoolId: 'pu' });
    expect(parseAdminHash(`#${retired}`)).toMatchObject({ section: 'schools', schoolId: null });
    expect(serializeAdminHash(parseAdminHash(`#${retired}/pu`))).toBe('#schools/pu');
  },
);

it.each(['data-sources', 'campus-announcements', 'course-verifications'] as const)(
  'round-trips a selected school on %s',
  (section) => {
    const location = {
      ...defaultAdminLocation(),
      section,
      schoolId: 'school-one',
    };
    expect(parseAdminHash(serializeAdminHash(location))).toEqual(location);
  },
);

it('round-trips the add-a-school form and drops it once a school is selected', () => {
  const creating = { ...defaultAdminLocation(), section: 'schools' as const, schoolsCreate: true };
  expect(serializeAdminHash(creating)).toBe('#schools?create=1');
  expect(parseAdminHash('#schools?create=1')).toEqual(creating);
  expect(serializeAdminHash({ ...creating, schoolId: 'school-one' })).toBe('#schools/school-one');
  expect(parseAdminHash('#schools/school-one?create=1').schoolsCreate).toBe(false);
  expect(parseAdminHash('#boards?create=1').schoolsCreate).toBe(false);
});

it('lists every section exactly once in the sidebar groups', () => {
  const listed = navGroups.flatMap((group) => group.sections);
  expect([...listed].sort()).toEqual(Object.keys(sectionMeta).sort());
  expect(new Set(listed).size).toBe(listed.length);
  expect(sectionGroupLabel('school-review')).toBe('資格審核');
  expect(sectionGroupLabel('merchants')).toBe('資格審核');
  expect(sectionGroupLabel('schools')).toBe('學校與成員');
  expect(sectionGroupLabel('boards')).toBe('內容與檢舉');
  expect(sectionGroupLabel('lost-found')).toBe('內容與檢舉');
  expect(sectionGroupLabel('data-sources')).toBe('學校與成員');
  expect(sectionGroupLabel('campus-announcements')).toBe('學校與成員');
  expect(sectionGroupLabel('course-verifications')).toBe('學校與成員');
  expect(navGroups.map((group) => group.label)).toEqual([
    '營運總覽',
    '資格審核',
    '學校與成員',
    '內容與檢舉',
    '帳號與權限',
    '稽核紀錄',
  ]);
  // Sections carry no description paragraphs.
  for (const meta of Object.values(sectionMeta)) expect('description' in meta).toBe(false);
});

it('hides store-staff from the sidebar while the food counter is off', () => {
  expect(visibleNavGroups(true).flatMap((group) => group.sections)).toContain('store-staff');
  expect(visibleNavGroups(false).flatMap((group) => group.sections)).not.toContain('store-staff');
  expect(visibleNavGroups(false).flatMap((group) => group.sections)).toEqual(
    expect.arrayContaining([
      'lost-found',
      'clubs',
      'events',
      'data-sources',
      'campus-announcements',
      'course-verifications',
    ]),
  );
});

it('shows accounts and platform admins only once the API says it can do them', () => {
  const sections = (capabilities?: Set<OpsCapability>) =>
    visibleNavGroups(true, capabilities).flatMap((group) => group.sections);
  expect(sections()).not.toContain('accounts');
  expect(sections()).not.toContain('operators');
  expect(visibleNavGroups(true).map((group) => group.label)).not.toContain('帳號與權限');
  expect(sections(new Set(['account-lookup']))).toContain('accounts');
  expect(sections(new Set(['account-lookup']))).not.toContain('operators');
  expect(sections(new Set(['account-suspension']))).not.toContain('accounts');
  expect(sections(new Set(['platform-operators']))).toEqual(expect.arrayContaining(['operators']));
  expect(sections(new Set(['platform-operators']))).not.toContain('accounts');
  expect(sectionGroupLabel('accounts')).toBe('帳號與權限');
  expect(sectionMeta.accounts.heading).toBe('帳號');
  expect(sectionMeta.operators.heading).toBe('平台管理員');
});

it('keeps account and platform admin bookmarks free of the looked-up address', () => {
  expect(parseAdminHash('#accounts').section).toBe('accounts');
  expect(parseAdminHash('#operators').section).toBe('operators');
  expect(serializeAdminHash(parseAdminHash('#accounts?email=someone%40school.example'))).toBe(
    '#accounts',
  );
  expect(serializeAdminHash(parseAdminHash('#operators'))).toBe('#operators');
});

it('round-trips the audit school scope separately from free-text search', () => {
  const location = {
    ...defaultAdminLocation(),
    section: 'audit' as const,
    auditTenantId: 'school-one',
    auditSchoolName: '第一學校',
    auditQuery: '聯絡資訊',
  };
  expect(parseAdminHash(serializeAdminHash(location))).toEqual(location);
  expect(parseAdminHash('#audit?tenantId=school-one')).toMatchObject({
    auditTenantId: 'school-one',
    auditSchoolName: '',
    auditQuery: '',
  });
});
