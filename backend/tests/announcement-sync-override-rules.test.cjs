const { before, beforeEach, after, test } = require('node:test');
const {
  assertFails,
  assertSucceeds,
  initializeTestEnvironment,
} = require('@firebase/rules-unit-testing');
const fs = require('node:fs');
const path = require('node:path');

// 公告同步保留管理員修改：adminOverrides 與 announcement-tombstones 只由伺服器（callable、同步排程）寫入。
// 用戶端（包含本校管理員）不能直接寫，避免繞過 callable 竄改公告或擋掉同步。
let environment;

before(async () => {
  environment = await initializeTestEnvironment({
    projectId: 'demo-announcement-sync-overrides',
    firestore: {
      rules: fs.readFileSync(path.resolve(__dirname, '../firestore/firestore.rules'), 'utf8'),
    },
  });
});

beforeEach(async () => {
  await environment.clearFirestore();
  await environment.withSecurityRulesDisabled(async (context) => {
    const db = context.firestore();
    await db.doc('users/admin').set({ status: 'active', schoolId: 'pu' });
    await db.doc('schools/pu/members/admin').set({ status: 'active', role: 'admin' });
    await db.doc('schools/pu/members/student').set({ status: 'active', role: 'student' });
    await db.doc('schools/pu/announcements/pub_1').set({
      origin: 'public_scrape',
      title: '選課公告',
      pinned: true,
      adminOverrides: ['title'],
    });
    await db.doc('schools/pu/announcement-tombstones/pub_2').set({
      announcementId: 'pub_2',
      deletedBy: 'admin',
    });
  });
});

after(async () => {
  await environment?.cleanup();
});

test('school admins cannot write override markers on announcements directly', async () => {
  const admin = environment.authenticatedContext('admin').firestore();
  await assertSucceeds(admin.doc('schools/pu/announcements/pub_1').get());
  await assertFails(admin.doc('schools/pu/announcements/pub_1').update({ adminOverrides: [] }));
  await assertFails(admin.doc('schools/pu/announcements/pub_1').update({ pinned: false }));
});

test('nobody reads or writes announcement tombstones from a client', async () => {
  const contexts = [
    environment.unauthenticatedContext().firestore(),
    environment.authenticatedContext('student').firestore(),
    environment.authenticatedContext('admin').firestore(),
  ];
  for (const db of contexts) {
    await assertFails(db.doc('schools/pu/announcement-tombstones/pub_2').get());
    await assertFails(db.collection('schools/pu/announcement-tombstones').get());
    await assertFails(db.doc('schools/pu/announcement-tombstones/pub_3').set({ deletedBy: 'x' }));
    await assertFails(db.doc('schools/pu/announcement-tombstones/pub_2').delete());
  }
});
