// @vitest-environment node
import { expect, it } from 'vitest';
import { createMemoryGroupStore } from './memoryGroupStore';
import { writeSchoolLoginProfile } from './schoolLoginProfile';

const uid = 'pu-410000001';
const profile = { email: '410000001@pu.edu.tw', displayName: '同學', role: 'student' };

it('preserves an existing department when an authenticated source does not supply it', async () => {
  const store = createMemoryGroupStore([
    [`users/${uid}`, { schoolId: 'pu', department: '資訊管理學系' }],
    [`schools/pu/members/${uid}`, { status: 'active', role: 'member', department: '資訊管理學系' }],
  ]);
  await writeSchoolLoginProfile({ db: store.db, uid, schoolId: 'pu', profile });
  expect(store.docs.get(`users/${uid}`)).toMatchObject({ department: '資訊管理學系', role: 'student' });
  expect(store.docs.get(`schools/pu/members/${uid}`)?.department).toBe('資訊管理學系');
});

it.each(['資訊工程學系', ''])('applies an explicitly supplied department, including a deliberate clear: %j', async department => {
  const store = createMemoryGroupStore([[`users/${uid}`, { schoolId: 'pu', department: '資訊管理學系' }]]);
  await writeSchoolLoginProfile({ db: store.db, uid, schoolId: 'pu', profile: { ...profile, department } });
  expect(store.docs.get(`users/${uid}`)?.department).toBe(department);
});

it('keeps the empty department default for a newly created school profile', async () => {
  const store = createMemoryGroupStore();
  await writeSchoolLoginProfile({ db: store.db, uid, schoolId: 'pu', profile });
  expect(store.docs.get(`users/${uid}`)?.department).toBe('');
});
