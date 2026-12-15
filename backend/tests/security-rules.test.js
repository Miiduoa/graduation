const { after, before, beforeEach, describe, test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {
  assertFails,
  assertSucceeds,
  initializeTestEnvironment,
} = require('@firebase/rules-unit-testing');
const { serverTimestamp, deleteField, documentId } = require('firebase/firestore');
const { getBytes } = require('firebase/storage');

const projectId = 'demo-campus-security';
const firestoreRules = fs.readFileSync(
  path.resolve(__dirname, '../firestore/firestore.rules'),
  'utf8',
);
const storageRules = fs.readFileSync(path.resolve(__dirname, '../storage/storage.rules'), 'utf8');
const {
  uniqueStoryStorageFirestoreDocs,
} = require('../functions/campusStoryAccessBinding');

test('campus story storage rules read at most two Firestore documents', () => {
  const docs = uniqueStoryStorageFirestoreDocs(storageRules);
  assert.deepEqual(docs, [
    'campusStories/$(storyId)',
    'schools/$(schoolId)/members/$(request.auth.uid)',
  ]);
  assert.equal(docs.length <= 2, true);
  assert.equal(storageRules.includes('users/$(request.auth.uid)'), true);
  const storyMatch = storageRules.match(
    /match \/schools\/\{schoolId\}\/stories\/\{storyId\}\/\{fileName\} \{([\s\S]*?)\n {4}match \//,
  );
  assert.equal(storyMatch[1].includes('users/$(request.auth.uid)'), false);
  assert.equal(storyMatch[1].includes('hasCanonicalActiveAccount'), false);
});

test('legacy DM authorization stays within the two distinct Firestore document limit', () => {
  const visited = new Set();
  const documents = new Set();
  function inspect(name) {
    if (visited.has(name)) return;
    visited.add(name);
    const body = storageRules.match(new RegExp(`function ${name}\\([^)]*\\) \\{([\\s\\S]*?)\\n    \\}`));
    assert.ok(body, `Missing rules helper: ${name}`);
    for (const match of body[1].matchAll(/firestore\.(?:get|exists)\(([^;\n]+?)\)\.(?:data)|firestore\.(?:get|exists)\(([^;\n]+?)\)\s*(?:&&|;)/g)) {
      documents.add(match[1] || match[2]);
    }
    for (const match of body[1].matchAll(/(?<![.$])\b([A-Za-z_]\w*)\(/g)) {
      if (storageRules.includes(`function ${match[1]}(`)) inspect(match[1]);
    }
  }
  inspect('conversationMember');
  assert.equal(documents.size, 2);
  assert.ok([...documents].some(doc => doc.includes('/users/')));
  assert.ok([...documents].some(doc => doc.includes('/conversations/')));
  assert.ok([...documents].every(doc => !doc.includes('/schools/')));
});

let testEnv;

async function seedFirestore(writeFn) {
  await testEnv.withSecurityRulesDisabled(async (context) => {
    await writeFn(context.firestore());
  });
}

function campusBoundProfile(schoolId) {
  return { status: 'active', schoolId, primarySchoolId: schoolId };
}

function campusBoundMembership(schoolId) {
  return { status: 'active', profileBoundSchoolId: schoolId, profileBoundGeneration: 'gen-login' };
}

async function verifiedSchoolClaims(uid, role = 'student') {
  const ownerKey = `platform:pa_rules-${uid}`;
  const grantId = require('node:crypto').createHash('sha256').update(ownerKey).digest('hex');
  const bindingRevision = 'a'.repeat(32);
  const verifiedAt = new Date(Date.now() - 1000);
  const expiresAt = new Date(Date.now() + 3_600_000);
  const studentId = role === 'student' ? '123456789' : null;
  await seedFirestore(async db => {
    await db.doc(`_tronClassSchoolGrants/${grantId}`).set({
      uid, ownerKey, schoolId: 'pu', sourceUserId: 51, role, studentId,
      bindingRevision, verifiedAt, expiresAt, state: 'active', authorityVersion: '2',
    });
    await db.doc(`_tronClassBindings/${grantId}`).set({
      ownerKey, schoolId: 'pu', userId: 51, revision: bindingRevision, state: 'connected',
    });
  });
  return {
    schoolIdentitySource: 'tronclass', schoolIdentityAuthorityVersion: '2', tronClassOwnerKey: ownerKey, tronClassGrantId: grantId,
    bindingRevision, schoolId: 'pu', role, schoolIdentityExpiresAt: String(expiresAt.getTime()),
    firebase: { sign_in_provider: 'custom' }, ...(studentId ? { campusCardStudentId: studentId } : {}),
  };
}

function uploadString(ref, value, contentType) {
  return ref.putString(value, 'raw', { contentType });
}

before(async () => {
  testEnv = await initializeTestEnvironment({
    projectId,
    firestore: { rules: firestoreRules },
    storage: { rules: storageRules },
  });
});

beforeEach(async () => {
  await testEnv.clearFirestore();
  await testEnv.clearStorage();
});

after(async () => {
  if (testEnv) {
    await testEnv.cleanup();
  }
});

describe('TronClass school identity admission', () => {
  function fixture() {
    const ownerKey = 'platform:pa_12345678-1234-1234-1234-123456789abc';
    const grantId = require('node:crypto').createHash('sha256').update(ownerKey).digest('hex');
    const revision = 'a'.repeat(32);
    const verifiedAt = new Date(Date.now() - 1000);
    const expiresAt = new Date(Date.now() + 3_600_000);
    const claims = {
      schoolIdentitySource: 'tronclass', schoolIdentityAuthorityVersion: '2', tronClassOwnerKey: ownerKey, tronClassGrantId: grantId,
      bindingRevision: revision, schoolId: 'pu', role: 'student', campusCardStudentId: '123456789',
      schoolIdentityExpiresAt: String(expiresAt.getTime()), firebase: { sign_in_provider: 'custom' },
    };
    const grant = { authorityVersion: '2', uid: 'alice', ownerKey, schoolId: 'pu', sourceUserId: 51, role: 'student',
      studentId: '123456789', bindingRevision: revision, verifiedAt, expiresAt, state: 'active' };
    const binding = { ownerKey, schoolId: 'pu', userId: 51, revision, state: 'connected', expiresAt: Date.now() - 1 };
    const mirror = { authorityVersion: '2', ownerKey, bindingRevision: revision, role: 'student', studentId: '123456789', expiresAt };
    return { grantId, claims, grant, binding, mirrors: { [grantId]: mirror } };
  }

  async function seed(f, schoolId = 'pu') {
    await seedFirestore(async (db) => {
      await db.doc(`_tronClassSchoolGrants/${f.grantId}`).set(f.grant);
      await db.doc(`_tronClassBindings/${f.grantId}`).set(f.binding);
      await db.doc('users/alice').set({ ...campusBoundProfile(schoolId), role: 'student', tronClassSchoolGrants: f.mirrors });
      await db.doc(`schools/${schoolId}/members/alice`).set({ ...campusBoundMembership(schoolId), role: 'member', tronClassSchoolGrants: f.mirrors });
    });
  }

  const loginSchoolCases = [
    { schoolId: 'thu', studentId: 's11290017', allowed: true },
    { schoolId: 'ntut', studentId: '112590001', allowed: true },
    { schoolId: 'thu', studentId: 'S11290017', allowed: false },
    { schoolId: 'thu', studentId: 'abc', allowed: false },
    { schoolId: 'pu', studentId: 's11290017', allowed: false },
    { schoolId: 'ntu', studentId: '112590001', allowed: false },
  ];

  async function seedLoginSchool({ schoolId, studentId }) {
    const f = fixture();
    f.claims = { ...f.claims, schoolId, campusCardStudentId: studentId };
    f.grant = { ...f.grant, schoolId, studentId };
    f.binding = { ...f.binding, schoolId };
    f.mirrors[f.grantId] = { ...f.mirrors[f.grantId], studentId };
    await seed(f, schoolId);
    return testEnv.authenticatedContext('alice', f.claims);
  }

  test('each TronClass login school keeps its own student number rule and unlisted schools stay denied', async () => {
    for (const item of loginSchoolCases) {
      await testEnv.clearFirestore();
      const context = await seedLoginSchool(item);
      await (item.allowed ? assertSucceeds : assertFails)(context.firestore().doc('users/alice').get());
    }
  });

  test('Storage applies the same TronClass login school list and student number rule', async () => {
    const file = 'temp/alice/authority.pdf';
    for (const item of loginSchoolCases) {
      await testEnv.clearFirestore();
      await testEnv.clearStorage();
      await testEnv.withSecurityRulesDisabled(async context => context.storage().ref(file).putString('private fixture', 'raw', {
        contentType: 'application/pdf', customMetadata: { ownerUid: 'alice' },
      }));
      const context = await seedLoginSchool(item);
      await (item.allowed ? assertSucceeds : assertFails)(context.storage().ref(file).getMetadata());
    }
  });

  test('verified school identity remains usable after coursework cookie expiry and cannot write its authority', async () => {
    const f = fixture();
    await seed(f);
    const db = testEnv.authenticatedContext('alice', f.claims).firestore();
    await assertSucceeds(db.doc('users/alice').get());
    await assertSucceeds(db.doc('users/alice').update({ displayName: 'Student' }));
    await assertFails(db.doc('users/alice').update({ tronClassSchoolGrants: {} }));
    await assertFails(db.doc('schools/pu/members/alice').update({ status: 'active', tronClassSchoolGrants: {} }));
    for (const collection of ['_tronClassSchoolGrants', '_tronClassSchoolIdentities', '_tronClassSchoolSubjects']) {
      await assertFails(db.doc(`${collection}/${f.grantId}`).get());
      await assertFails(db.doc(`${collection}/${f.grantId}`).set(f.grant));
    }
  });

  test('cookie retention may remove the binding while the active identity grant remains valid', async () => {
    const f = fixture();
    await seed(f);
    await seedFirestore(async (db) => db.doc(`_tronClassBindings/${f.grantId}`).delete());
    const db = testEnv.authenticatedContext('alice', f.claims).firestore();
    await assertSucceeds(db.doc('users/alice').get());
    await seedFirestore(async (adminDb) => adminDb.doc(`_tronClassSchoolGrants/${f.grantId}`).update({ state: 'revoked' }));
    await assertFails(db.doc('users/alice').get());
  });

  test('unlink, closure, source changes and expired grants revoke only derived Firestore tokens', async () => {
    for (const patch of [
      { binding: { state: 'disconnected' } }, { binding: { state: 'closed' } },
      { binding: { revision: 'b'.repeat(32) } }, { binding: { userId: 52 } },
      { grant: { uid: 'another-person' } }, { grant: { role: 'teacher' } },
      { grant: { studentId: '987654321' } }, { grant: { expiresAt: new Date(Date.now() - 1) } },
    ]) {
      const f = fixture();
      f.binding = { ...f.binding, ...patch.binding };
      f.grant = { ...f.grant, ...patch.grant };
      await seed(f);
      await assertFails(testEnv.authenticatedContext('alice', f.claims).firestore().doc('users/alice').get());
      await assertSucceeds(testEnv.authenticatedContext('alice', { role: 'student', schoolId: 'pu' }).firestore().doc('users/alice').get());
    }
  });

  test('partial or expired signed bridge metadata never falls back to an independent login', async () => {
    const f = fixture();
    await seed(f);
    for (const claims of [
      { schoolIdentitySource: 'other' }, { schoolIdentityAuthorityVersion: '2' }, { tronClassOwnerKey: f.claims.tronClassOwnerKey },
      { bindingRevision: f.claims.bindingRevision }, { schoolIdentityExpiresAt: 'invalid' },
      { ...f.claims, schoolIdentityExpiresAt: String(Date.now() - 1) },
      { ...f.claims, tronClassOwnerKey: 123 }, { ...f.claims, bindingRevision: null },
      { ...f.claims, role: [] }, { ...f.claims, campusCardStudentId: 123456789 },
      { ...f.claims, schoolIdentityExpiresAt: Date.now() + 3_600_000 },
    ]) await assertFails(testEnv.authenticatedContext('alice', claims).firestore().doc('users/alice').get());
  });

  test('old signed authority versions remain denied after the canonical grant and mirrors are renewed', async () => {
    const f = fixture();
    await seed(f);
    const file = 'temp/alice/authority.pdf';
    await testEnv.withSecurityRulesDisabled(async context => context.storage().ref(file).putString('private fixture', 'raw', {
      contentType: 'application/pdf', customMetadata: { ownerUid: 'alice' },
    }));
    for (const version of [undefined, null, '1', 2, '3']) {
      const oldClaims = { ...f.claims };
      if (version === undefined) delete oldClaims.schoolIdentityAuthorityVersion;
      else oldClaims.schoolIdentityAuthorityVersion = version;
      const context = testEnv.authenticatedContext('alice', oldClaims);
      await assertFails(context.firestore().doc('users/alice').get());
      await assertFails(context.storage().ref(file).getMetadata());
      await assertFails(uploadString(context.storage().ref(file), 'legacy write', 'application/pdf'));
    }
    const current = testEnv.authenticatedContext('alice', f.claims);
    await assertSucceeds(current.firestore().doc('users/alice').get());
    await assertSucceeds(current.storage().ref(file).getMetadata());
    await assertSucceeds(testEnv.authenticatedContext('alice').firestore().doc('users/alice').get());
    await assertSucceeds(testEnv.authenticatedContext('alice').storage().ref(file).getMetadata());
  });

  test('current signed tokens cannot use older authority grants or profile and membership mirrors', async () => {
    const file = 'temp/alice/authority.pdf';
    await testEnv.withSecurityRulesDisabled(async context => context.storage().ref(file).putString('private fixture', 'raw', {
      contentType: 'application/pdf', customMetadata: { ownerUid: 'alice' },
    }));
    for (const version of [undefined, null, '1', 2]) {
      const f = fixture();
      if (version === undefined) {
        delete f.grant.authorityVersion;
        delete f.mirrors[f.grantId].authorityVersion;
      } else {
        f.grant.authorityVersion = version;
        f.mirrors[f.grantId].authorityVersion = version;
      }
      await seed(f);
      const context = testEnv.authenticatedContext('alice', f.claims);
      await assertFails(context.firestore().doc('users/alice').get());
      await assertFails(context.storage().ref(file).getMetadata());
      await assertFails(uploadString(context.storage().ref(file), 'legacy mirror write', 'application/pdf'));
      await assertSucceeds(testEnv.authenticatedContext('alice').firestore().doc('users/alice').get());
      await assertSucceeds(testEnv.authenticatedContext('alice').storage().ref(file).getMetadata());
    }
  });

  test('derived students can publish and edit group posts and submit coursework within the expression budget', async () => {
    const f = fixture();
    await seed(f);
    await seedFirestore(async db => {
      await db.doc('groups/bridge-course').set({ schoolId: 'pu', type: 'course' });
      await db.doc('groups/bridge-course/members/alice').set({ status: 'active', role: 'student' });
      await db.doc('groups/bridge-course/assignments/work').set({ type: 'assignment', points: 100 });
    });
    const db = testEnv.authenticatedContext('alice', f.claims).firestore();
    const post = db.doc('groups/bridge-course/posts/own-post');
    await assertSucceeds(post.set({ authorId: 'alice', kind: 'post', title: 'Class question', body: 'Question',
      published: true, status: 'published', deleted: false, deletedAt: null, likes: 0, likedBy: [] }));
    await assertSucceeds(post.get());
    await assertSucceeds(post.update({ body: 'Updated question' }));
    await assertSucceeds(post.update({ likes: 1, likedBy: ['alice'] }));
    await assertSucceeds(db.doc('groups/bridge-course/assignments/work/submissions/alice').set({
      userId: 'alice', groupId: 'bridge-course', assignmentId: 'work', content: 'Answer',
      status: 'submitted', submittedAt: serverTimestamp(), updatedAt: serverTimestamp(),
    }));
    await seedFirestore(async adminDb => adminDb.doc(`_tronClassSchoolGrants/${f.grantId}`).update({ state: 'revoked' }));
    await assertFails(post.get());
    await assertFails(post.update({ body: 'Revoked session' }));
    await assertSucceeds(testEnv.authenticatedContext('alice').firestore().doc(post.path).get());
  });

  test('Storage reuses profile/member mirrors for owner, conversation and story files', async () => {
    const f = fixture();
    await seed(f);
    const files = ['temp/alice/private.pdf', 'conversations/bridge/media/one/private.pdf', 'schools/pu/stories/bridge/image'];
    await testEnv.withSecurityRulesDisabled(async (context) => {
      await context.firestore().doc('conversations/bridge').set({ memberIds: ['alice', 'bob'] });
      await context.firestore().doc('campusStories/bridge').set({
        schoolId: 'pu', authorUid: 'alice', kind: 'image', mediaUrl: 'https://example.test/image', expiresAt: Date.now() + 3_600_000,
      });
      for (const file of files) await context.storage().ref(file).putString('private fixture', 'raw', {
        contentType: file.endsWith('image') ? 'image/jpeg' : 'application/pdf', customMetadata: { ownerUid: 'alice' },
      });
    });
    const derived = testEnv.authenticatedContext('alice', f.claims).storage();
    for (const file of files) await assertSucceeds(derived.ref(file).getMetadata());
    await assertSucceeds(uploadString(derived.ref('temp/alice/new.pdf'), 'owned write', 'application/pdf'));
    // The same unlink transaction removes exactly this grant from the two mirrors.
    await seedFirestore(async (db) => {
      await db.doc('users/alice').update({ tronClassSchoolGrants: {} });
      await db.doc('schools/pu/members/alice').update({ tronClassSchoolGrants: {} });
      await db.doc(`_tronClassBindings/${f.grantId}`).set({ state: 'disconnected', revision: 'b'.repeat(32) });
    });
    for (const file of files) {
      await assertFails(derived.ref(file).getMetadata());
      await assertSucceeds(testEnv.authenticatedContext('alice').storage().ref(file).getMetadata());
    }
    await assertFails(uploadString(derived.ref('temp/alice/after-unlink.pdf'), 'revoked write', 'application/pdf'));
  });

  test('Storage school editor paths validate the existing membership mirror without a third document', async () => {
    const f = fixture();
    f.claims.role = 'teacher';
    delete f.claims.campusCardStudentId;
    f.grant.role = 'teacher';
    f.grant.studentId = null;
    f.mirrors[f.grantId].role = 'teacher';
    f.mirrors[f.grantId].studentId = null;
    await seed(f);
    await seedFirestore(async (db) => {
      await db.doc('schools/pu/members/alice').update({ role: 'editor' });
      await db.doc('events/bridge').set({ schoolId: 'pu' });
    });
    const file = testEnv.authenticatedContext('alice', f.claims).storage().ref('events/bridge/cover.jpg');
    await assertSucceeds(uploadString(file, 'valid cover', 'image/jpeg'));
    await seedFirestore(async (db) => db.doc('schools/pu/members/alice').update({ tronClassSchoolGrants: {} }));
    await assertFails(uploadString(file, 'revoked cover', 'image/jpeg'));
    await assertSucceeds(uploadString(testEnv.authenticatedContext('alice').storage().ref('events/bridge/cover.jpg'), 'independent login', 'image/jpeg'));
  });
});

describe('firestore security rules', () => {

  test('health records require the target-school role or patient ownership', async () => {
    const paths = [
      'schools/pu/healthRecords/private-record',
      'schools/pu/healthAppointments/private-appointment',
    ];
    await seedFirestore(async (db) => {
      for (const uid of ['admin', 'healthStaff', 'patient', 'student']) {
        await db.doc('users/' + uid).set(campusBoundProfile('pu'));
        await db.doc('schools/pu/members/' + uid).set({
          status: 'active', role: uid === 'admin' ? 'admin' : 'student',
        });
      }
      await db.doc('schools/pu/serviceRoles/healthStaff').set({
        status: 'active', health: true,
      });
      for (const path of paths) {
        await db.doc(path).set({
          userId: 'patient', notes: 'Synthetic private care details',
        });
      }
    });
    const admin = testEnv.authenticatedContext('admin').firestore();
    const staff = testEnv.authenticatedContext('healthStaff').firestore();
    const patient = testEnv.authenticatedContext('patient').firestore();
    const student = testEnv.authenticatedContext('student').firestore();
    const stranger = testEnv.authenticatedContext('stranger').firestore();
    const check = async (db, allowed) => {
      for (const path of paths) {
        const read = db.doc(path).get({ source: 'server' });
        if (allowed) await assertSucceeds(read);
        else await assertFails(read);
      }
    };
    await check(admin, true);
    await check(staff, true);
    await check(patient, true);
    await check(student, false);
    await check(stranger, false);

    for (const profile of [null, { status: 'active' }]) {
      await seedFirestore(async (db) => {
        for (const uid of ['admin', 'healthStaff']) {
          const ref = db.doc('users/' + uid);
          if (profile === null) await ref.delete();
          else await ref.set(profile);
        }
      });
      await Promise.all([check(admin, true), check(staff, true)]);
    }

    // Retain source-school administrator/service grants and the same auth context.
    await seedFirestore(async (db) => {
      await db.doc('users/admin').set(campusBoundProfile('other'));
      await db.doc('users/healthStaff').set(campusBoundProfile('other'));
    });
    await Promise.all([check(admin, true), check(staff, true)]);
    // Patients must still be able to retrieve their own records after transfer.
    await seedFirestore(db => db.doc('users/patient').set(campusBoundProfile('other')));
    await check(patient, true);

    // Either profile field can differ while the target-school role stays active.
    await seedFirestore(async (db) => {
      await db.doc('users/admin').set({
        status: 'active', schoolId: 'pu', primarySchoolId: 'other',
      });
      await db.doc('users/healthStaff').set({
        status: 'active', schoolId: 'other', primarySchoolId: 'pu',
      });
    });
    await Promise.all([check(admin, true), check(staff, true)]);

    await seedFirestore(async (db) => {
      await db.doc('users/admin').set(campusBoundProfile('pu'));
      await db.doc('users/healthStaff').set(campusBoundProfile('pu'));
      await db.doc('schools/pu/members/admin').update({ status: 'revoked' });
      await db.doc('schools/pu/serviceRoles/healthStaff').update({ status: 'revoked' });
    });
    await Promise.all([check(admin, false), check(staff, false)]);
    await seedFirestore(async (db) => {
      await db.doc('schools/pu/members/admin').update({ status: 'active' });
      await db.doc('schools/pu/serviceRoles/healthStaff').update({ status: 'active' });
    });
    await Promise.all([check(admin, true), check(staff, true)]);
    await seedFirestore(async (db) => {
      await db.doc('users/healthStaff').delete();
      await db.doc('schools/pu/serviceRoles/healthStaff').update({ status: 'revoked' });
    });
    await check(staff, false);
  });

  test('school membership without an explicit active status is not a school member', async () => {
    await seedFirestore(async (db) => {
      await db.doc('users/alice').set(campusBoundProfile('pu'));
      await db.doc('schools/pu/members/alice').set({ role: 'student' });
      await db.doc('schools/pu/directory/alice').set({ displayName: 'Alice' });
    });
    const alice = testEnv.authenticatedContext('alice').firestore();
    await assertFails(alice.doc('schools/pu/directory/alice').get());
    await seedFirestore((db) => db.doc('schools/pu/members/alice').update({ status: 'active' }));
    await assertSucceeds(alice.doc('schools/pu/directory/alice').get());
  });

  test('private knowledge reads follow active school and course roles', async () => {
    const group = 'groups/ai-knowledge-campus-transfer';
    const schoolOnly = 'schools/pu/aiKnowledge/school-only';
    const staffOnly = 'schools/pu/aiKnowledge/staff-only';
    const publicChunk = 'schools/pu/aiKnowledge/public-chunk';
    const groupOnly = group + '/aiKnowledge/private-course-chunk';
    await seedFirestore(async (db) => {
      await db.doc(group).set({ schoolId: 'pu', type: 'course' });
      for (const uid of ['alice', 'editor']) {
        await db.doc('users/' + uid).set(campusBoundProfile('pu'));
        await db.doc('schools/pu/members/' + uid)
          .set({ status: 'active', role: uid === 'editor' ? 'editor' : 'student' });
        await db.doc(group + '/members/' + uid).set({ status: 'active', role: 'member' });
      }
      await db.doc(schoolOnly).set({ visibility: 'school', content: 'Campus-only synthetic fragment' });
      await db.doc(staffOnly).set({ visibility: 'restricted', content: 'Staff-only synthetic fragment' });
      await db.doc(publicChunk).set({ visibility: 'public', content: 'Public synthetic fragment' });
      await db.doc(groupOnly).set({ content: 'Private course synthetic fragment' });
    });
    const alice = testEnv.authenticatedContext('alice').firestore();
    const editor = testEnv.authenticatedContext('editor').firestore();
    const outsider = testEnv.authenticatedContext('outsider').firestore();

    await assertSucceeds(alice.doc(schoolOnly).get({ source: 'server' }));
    await assertSucceeds(alice.doc(groupOnly).get({ source: 'server' }));
    await assertFails(alice.doc(staffOnly).get({ source: 'server' }));
    await assertSucceeds(editor.doc(staffOnly).get({ source: 'server' }));
    await assertSucceeds(outsider.doc(publicChunk).get({ source: 'server' }));
    await assertFails(outsider.doc(schoolOnly).get({ source: 'server' }));
    await assertFails(outsider.doc(groupOnly).get({ source: 'server' }));

    // Membership and SDK auth context remain unchanged across both transfers.
    await seedFirestore((db) => db.doc('users/alice').set(campusBoundProfile('other')));
    for (let replay = 0; replay < 2; replay++) {
      await assertSucceeds(alice.doc(schoolOnly).get({ source: 'server' }));
      await assertSucceeds(alice.doc(groupOnly).get({ source: 'server' }));
    }
    await assertSucceeds(alice.doc(publicChunk).get({ source: 'server' }));
    await seedFirestore((db) => db.doc('users/editor').set(campusBoundProfile('other')));
    await assertSucceeds(editor.doc(staffOnly).get({ source: 'server' }));

    // Split profile bindings leave the active target memberships unchanged.
    await seedFirestore((db) => db.doc('users/alice').set({
      status: 'active', schoolId: 'other', primarySchoolId: 'pu',
    }));
    await assertSucceeds(alice.doc(schoolOnly).get({ source: 'server' }));
    await assertSucceeds(alice.doc(groupOnly).get({ source: 'server' }));

    await seedFirestore(async (db) => {
      await db.doc('users/alice').set(campusBoundProfile('pu'));
      await db.doc('users/editor').set(campusBoundProfile('pu'));
      await db.doc('schools/pu/members/alice').update({ status: 'revoked' });
    });
    await assertFails(alice.doc(schoolOnly).get({ source: 'server' }));
    await assertFails(alice.doc(groupOnly).get({ source: 'server' }));
    await seedFirestore((db) => db.doc('schools/pu/members/alice').update({ status: 'active' }));
    await assertSucceeds(alice.doc(schoolOnly).get({ source: 'server' }));
    await assertSucceeds(alice.doc(groupOnly).get({ source: 'server' }));
    await seedFirestore((db) => db.doc(group + '/members/alice').update({ status: 'revoked' }));
    await assertFails(alice.doc(groupOnly).get({ source: 'server' }));
    await assertSucceeds(alice.doc(schoolOnly).get({ source: 'server' }));
    await seedFirestore((db) => db.doc(group + '/members/alice').update({ status: 'active' }));
    await assertSucceeds(alice.doc(groupOnly).get({ source: 'server' }));
    await seedFirestore((db) => db.doc('users/editor').delete());
    await assertSucceeds(editor.doc(staffOnly).get({ source: 'server' }));
    await seedFirestore((db) => db.doc('users/editor').set(campusBoundProfile('pu')));
    await assertSucceeds(editor.doc(staffOnly).get({ source: 'server' }));
  });


  test('new group creation requires active membership in the target school', async () => {
    await seedFirestore(async (db) => {
      await db.doc('users/alice').set(campusBoundProfile('pu'));
      // Keep both memberships active to model simultaneous enrollment.
      await db.doc('schools/pu/members/alice').set({ status: 'active', role: 'student' });
      await db.doc('schools/other-school/members/alice').set({ status: 'active', role: 'student' });
    });
    const alice = testEnv.authenticatedContext('alice').firestore();
    const createGroup = (id, schoolId = 'pu') =>
      alice.doc('groups/' + id).set({
        schoolId, createdBy: 'alice', name: 'Course',
        type: 'course', verification: { status: 'unverified' },
      });
    await assertSucceeds(createGroup('school-create-valid'));
    await assertSucceeds(createGroup('school-create-wrong-campus', 'other-school'));

    // Both memberships remain active after the login school changes.
    await seedFirestore(db => db.doc('users/alice').set(campusBoundProfile('other-school')));
    await Promise.all([
      assertSucceeds(createGroup('school-create-old-replay-1')),
      assertSucceeds(createGroup('school-create-old-replay-2')),
    ]);
    await assertSucceeds(createGroup('school-create-new-valid', 'other-school'));

    // Split profile bindings still permit creation at either active school.
    await seedFirestore(db => db.doc('users/alice').set({
      status: 'active', schoolId: 'other-school', primarySchoolId: 'pu',
    }));
    await assertSucceeds(createGroup('school-create-conflict-pu'));
    await assertSucceeds(createGroup('school-create-conflict-other', 'other-school'));

    // Active membership still authorizes creation when the profile is missing.
    await seedFirestore(db => db.doc('users/alice').delete());
    await assertSucceeds(createGroup('school-create-profile-missing'));

    await seedFirestore(async (db) => {
      await db.doc('users/alice').set(campusBoundProfile('pu'));
      await db.doc('schools/pu/members/alice').update({ status: 'removed' });
    });
    await assertFails(createGroup('school-create-membership-revoked'));
    await seedFirestore(db => db.doc('schools/pu/members/alice').update({ status: 'active' }));
    await assertSucceeds(createGroup('school-create-restored'));
  });

  test('course materials and quizzes require active school and manager membership', async () => {
    const groupId = 'course-curriculum-replay';
    const root = 'groups/' + groupId;
    const paths = [
      root + '/knowledgeBase/course-handout',
      root + '/modules/week-one',
      root + '/modules/week-one/materials/lecture',
      root + '/quizzes/unit-quiz',
      root + '/milestones/first-milestone',
    ];
    await seedFirestore(async (db) => {
      await db.doc(root).set({ schoolId: 'pu', type: 'course', createdBy: 'teacher' });
      await db.doc('users/teacher').set(campusBoundProfile('pu'));
      await db.doc('users/alice').set(campusBoundProfile('pu'));
      await db.doc('schools/pu/members/teacher').set({ role: 'faculty', status: 'active' });
      await db.doc('schools/pu/members/alice').set({ role: 'student', status: 'active' });
      await db.doc(root + '/members/teacher').set({ role: 'instructor', status: 'active' });
      await db.doc(root + '/members/alice').set({ role: 'member', status: 'active' });
      for (const [i, p] of paths.entries()) {
        await db.doc(p).set({ title: 'Original ' + i, type: 'reference' });
      }
    });
    const teacher = testEnv.authenticatedContext('teacher').firestore();
    const student = testEnv.authenticatedContext('alice').firestore();
    // Normal instructor workflows remain possible; students cannot edit them.
    for (const p of paths) {
      await assertFails(student.doc(p).update({ title: 'Student takeover' }));
      await assertSucceeds(teacher.doc(p).update({ title: 'Current instructor edit' }));
    }

    // The same teaching grants stay active after login at another school.
    await seedFirestore(db => db.doc('users/teacher').set(campusBoundProfile('other-school')));
    for (const [i, p] of paths.entries()) {
      await assertSucceeds(teacher.doc(p).update({ title: 'Stale manager write' }));
      await assertSucceeds(teacher.doc(p + '-replay-' + i).set({ title: 'Replayed new item' }));
    }
    // A split profile binding also leaves both grants intact.
    await seedFirestore(db => db.doc('users/teacher').set({
      status: 'active', schoolId: 'other-school', primarySchoolId: 'pu',
    }));
    for (const p of paths) {
      await assertSucceeds(teacher.doc(p).update({ title: 'Conflicting campus' }));
    }
    await seedFirestore(async db => {
      await db.doc('users/teacher').set(campusBoundProfile('pu'));
      await db.doc('schools/pu/members/teacher').update({ status: 'revoked' });
    });
    for (const p of paths) {
      await assertFails(teacher.doc(p).update({ title: 'School revoked' }));
    }
    await seedFirestore(async db => {
      await db.doc('schools/pu/members/teacher').update({ status: 'active' });
      await db.doc(root + '/members/teacher').update({ status: 'revoked' });
    });
    for (const p of paths) {
      await assertFails(teacher.doc(p).update({ title: 'Course revoked' }));
    }
    await seedFirestore(db => db.doc(root + '/members/teacher').update({ status: 'active' }));
    for (const [i, p] of paths.entries()) {
      await assertSucceeds(teacher.doc(p).update({ title: 'Reauthorized edit ' + i }));
      // KnowledgeBase deletions are intentionally forbidden even for teachers.
      if (p.includes('/knowledgeBase/')) {
        await assertFails(teacher.doc(p).delete());
      } else {
        await assertSucceeds(teacher.doc(p).delete());
      }
      await assertSucceeds(teacher.doc(p + '-restored-' + i).set({ title: 'Reauthorized create' }));
    }
  });

  test('group administration requires an active target-school manager', async () => {
    const groupPath = 'groups/campus-admin-replay';
    const memberPath = groupPath + '/members/alice';
    const managerPath = groupPath + '/members/teacher';
    const legacyPath = 'groupMembers/campus-admin-replay-alice';
    await seedFirestore(async (db) => {
      await db.doc(groupPath).set({
        schoolId: 'pu', type: 'course', createdBy: 'teacher', title: 'Course',
      });
      await db.doc('users/teacher').set(campusBoundProfile('pu'));
      await db.doc('users/alice').set(campusBoundProfile('pu'));
      await db.doc('schools/pu/members/teacher').set({ status: 'active', role: 'faculty' });
      await db.doc('schools/pu/members/alice').set({ status: 'active', role: 'student' });
      await db.doc(managerPath).set({ role: 'instructor', status: 'active' });
      await db.doc(memberPath).set({ role: 'member', status: 'active' });
      await db.doc(legacyPath).set({
        groupId: 'campus-admin-replay', userId: 'alice', role: 'member', status: 'active',
      });
    });
    // Reuse the same authenticated contexts throughout revocation and restoration.
    const teacher = testEnv.authenticatedContext('teacher').firestore();
    const alice = testEnv.authenticatedContext('alice').firestore();
    const group = teacher.doc(groupPath);
    const member = teacher.doc(memberPath);
    const legacy = teacher.doc(legacyPath);
    await assertFails(alice.doc(groupPath).update({ title: 'Student takeover' }));
    await assertFails(alice.doc(memberPath).update({ status: 'removed' }));
    await assertFails(alice.doc(legacyPath).update({ status: 'removed' }));
    await assertSucceeds(group.update({ title: 'Instructor edit' }));
    await assertSucceeds(member.update({ status: 'removed' }));
    await assertSucceeds(legacy.update({ status: 'removed' }));
    await seedFirestore(async (db) => {
      await db.doc(memberPath).update({ status: 'active' });
      await db.doc(legacyPath).update({ status: 'active' });
      await db.doc('users/teacher').set(campusBoundProfile('other-school'));
    });
    for (let attempt = 0; attempt < 2; attempt++) {
      await assertSucceeds(group.update({ title: 'Stale instructor edit' }));
      await assertSucceeds(member.update({ status: 'removed' }));
      await assertSucceeds(legacy.update({ status: 'removed' }));
    }
    // Group administration follows the target memberships.
    await seedFirestore(async (db) => {
      await db.doc('users/teacher').set({
        status: 'active', schoolId: 'other-school', primarySchoolId: 'pu',
      });
    });
    await assertSucceeds(group.update({ title: 'Conflicting campus edit' }));
    await assertSucceeds(member.update({ status: 'removed' }));
    await assertSucceeds(legacy.update({ status: 'removed' }));
    await seedFirestore(async (db) => {
      await db.doc('users/teacher').set(campusBoundProfile('pu'));
      await db.doc('schools/pu/members/teacher').update({ status: 'removed' });
    });
    await assertFails(group.update({ title: 'School revoked' }));
    await assertFails(member.delete());
    await assertFails(legacy.update({ status: 'removed' }));
    await seedFirestore(async (db) => {
      await db.doc('schools/pu/members/teacher').update({ status: 'active' });
      await db.doc(managerPath).update({ status: 'removed' });
    });
    await assertFails(group.update({ title: 'Class revoked' }));
    await assertFails(member.update({ status: 'removed' }));
    await seedFirestore(async (db) => {
      await db.doc(managerPath).update({ status: 'active' });
    });
    await assertSucceeds(group.update({ title: 'Restored manager edit' }));
    await assertSucceeds(legacy.update({ status: 'removed' }));
    await assertSucceeds(member.delete());
    await assertSucceeds(group.delete());
  });

  for (const derived of [false, true]) test(`post authors cannot reopen manager-held publication states or replay a stale edit${derived ? ' (TronClass derived)' : ''}`, async () => {
    const groupId = 'publication-boundary';
    const path = (name) => `groups/${groupId}/posts/${name}`;
    await seedFirestore(async (db) => {
      await db.doc(`groups/${groupId}`).set({ schoolId: 'pu', type: 'course' });
      for (const uid of ['alice', 'bob', 'charlie', 'mallory']) {
        const school = uid === 'mallory' ? 'other' : 'pu';
        await db.doc(`users/${uid}`).set({ status: 'active', schoolId: school });
        await db.doc(`schools/${school}/members/${uid}`).set({ status: 'active', role: 'student' });
      }
      for (const [uid, role] of [['alice', 'student'], ['bob', 'instructor'], ['charlie', 'student']]) {
        await db.doc(`groups/${groupId}/members/${uid}`).set({ status: 'active', role });
      }
      for (const state of ['draft', 'scheduled', 'pending', 'unpublished', 'archived', 'deleted', 'cancelled']) {
        await db.doc(path(state)).set({
          authorId: 'alice', kind: 'post', title: state, body: 'private until published',
          status: state, likes: 0, likedBy: [],
        });
      }
      await db.doc(path('hidden')).set({
        authorId: 'alice', kind: 'post', title: 'Hidden', body: 'not public',
        published: false, likes: 0, likedBy: [],
      });
      await db.doc(path('visible')).set({
        authorId: 'alice', kind: 'post', title: 'Open', body: 'public',
        status: 'published', published: true, deleted: false, deletedAt: null,
        likes: 0, likedBy: [],
      });
    });
    const alice = testEnv.authenticatedContext('alice', derived ? await verifiedSchoolClaims('alice') : {}).firestore();
    const bob = testEnv.authenticatedContext('bob', derived ? await verifiedSchoolClaims('bob', 'teacher') : {}).firestore();
    const charlie = testEnv.authenticatedContext('charlie', derived ? await verifiedSchoolClaims('charlie') : {}).firestore();
    const mallory = testEnv.authenticatedContext('mallory', derived ? await verifiedSchoolClaims('mallory') : {}).firestore();

    // An author cannot turn old scheduled, withdrawn or archived content public.
    for (const state of ['draft', 'scheduled', 'pending', 'unpublished', 'archived', 'deleted', 'cancelled']) {
      await assertFails(alice.doc(path(state)).update({ status: 'published', body: 'replayed write' }));
      await assertFails(alice.doc(path(state)).update({ title: 'unauthorized edit while hidden' }));
    }
    await assertFails(alice.doc(path('hidden')).update({ published: true }));
    await assertFails(alice.doc(path('visible')).update({ published: false }));
    await assertFails(alice.doc(path('visible')).update({ status: 'scheduled' }));
    await assertFails(charlie.doc(path('visible')).update({ body: 'another member edit' }));
    await assertFails(mallory.doc(path('visible')).update({ body: 'another school edit' }));

    // Only current management may explicitly reopen the held post; normal author
    // edits and the ordinary student vote path keep working afterwards.
    await assertSucceeds(bob.doc(path('archived')).update({ status: 'published' }));
    await assertSucceeds(alice.doc(path('archived')).update({ title: 'reopened by manager' }));
    await assertSucceeds(alice.doc(path('visible')).update({ body: 'ordinary edit' }));
    await assertSucceeds(charlie.doc(path('visible')).update({ likedBy: ['charlie'], likes: 1 }));

    // A manager can withdraw an active post between a read and a stale write.
    await assertSucceeds(bob.doc(path('visible')).update({ status: 'archived' }));
    await assertFails(alice.doc(path('visible')).update({ status: 'published', body: 'stale overwrite' }));
    await assertFails(alice.doc(path('visible')).update({ body: 'post withdrawal edit' }));
    await assertSucceeds(bob.doc(path('visible')).update({ status: 'published' }));
    await seedFirestore(async (db) => {
      await db.doc(`groups/${groupId}/members/alice`).update({ status: 'revoked' });
    });
    await assertFails(alice.doc(path('visible')).update({ body: 'revoked token replay' }));
    await seedFirestore(async (db) => {
      await db.doc(`groups/${groupId}/members/alice`).update({ status: 'active' });
    });
    await assertSucceeds(alice.doc(path('visible')).update({ body: 'authorized after restoration' }));
  });

  test('authors cannot hard-delete held group posts or replay deletes after moderation', async () => {
    const groupId = 'moderated-delete-boundary';
    const path = (id) => `groups/${groupId}/posts/${id}`;
    await seedFirestore(async (db) => {
      await db.doc(`groups/${groupId}`).set({ schoolId: 'pu', type: 'course' });
      for (const [uid, school] of [['alice', 'pu'], ['bob', 'pu'], ['charlie', 'pu'], ['mallory', 'other']]) {
        await db.doc(`users/${uid}`).set({ status: 'active', schoolId: school });
        await db.doc(`schools/${school}/members/${uid}`).set({ status: 'active' });
      }
      for (const [uid, role] of [['alice', 'student'], ['bob', 'instructor'], ['charlie', 'student']]) {
        await db.doc(`groups/${groupId}/members/${uid}`).set({ status: 'active', role });
      }
      for (const status of ['draft', 'scheduled', 'pending', 'unpublished', 'archived', 'cancelled', 'canceled', 'deleted']) {
        await db.doc(path(status)).set({ authorId: 'alice', kind: 'post', status, body: 'held by moderator' });
      }
      await db.doc(path('hidden')).set({ authorId: 'alice', kind: 'post', published: false });
      for (const id of ['visible', 'stale', 'revoked']) {
        await db.doc(path(id)).set({
          authorId: 'alice', kind: 'post', status: 'published',
          published: true, deleted: false, deletedAt: null,
        });
      }
    });
    const alice = testEnv.authenticatedContext('alice').firestore();
    const bob = testEnv.authenticatedContext('bob').firestore();
    const charlie = testEnv.authenticatedContext('charlie').firestore();
    const mallory = testEnv.authenticatedContext('mallory').firestore();
    const guest = testEnv.unauthenticatedContext().firestore();

    // GET permission and knowledge of the path must not permit destructive
    // deletion after publication has been held by moderation.
    for (const status of ['draft', 'scheduled', 'pending', 'unpublished', 'archived', 'cancelled', 'canceled', 'deleted', 'hidden']) {
      await assertFails(alice.doc(path(status)).delete());
    }
    await assertFails(charlie.doc(path('visible')).delete());
    await assertFails(mallory.doc(path('visible')).delete());
    await assertFails(guest.doc(path('visible')).delete());
    await assertSucceeds(alice.doc(path('visible')).delete());
    await assertSucceeds(bob.doc(path('archived')).delete());

    // Reusing the same signed-in client after a manager's withdrawal must not
    // turn a stale author delete into a successful destructive operation.
    await seedFirestore(db => db.doc(path('stale')).update({ status: 'archived' }));
    await assertFails(alice.doc(path('stale')).delete());
    await assertSucceeds(bob.doc(path('stale')).update({ status: 'published' }));
    await assertSucceeds(alice.doc(path('stale')).delete());

    // Account suspension, group revocation, and school revocation each take
    // effect for a previously authorized client without an auth-token refresh.
    await seedFirestore(db => db.doc('users/alice').update({ status: 'suspended' }));
    await assertFails(alice.doc(path('revoked')).delete());
    await seedFirestore(async db => {
      await db.doc('users/alice').update({ status: 'active' });
      await db.doc(`groups/${groupId}/members/alice`).update({ status: 'revoked' });
    });
    await assertFails(alice.doc(path('revoked')).delete());
    await seedFirestore(async db => {
      await db.doc(`groups/${groupId}/members/alice`).update({ status: 'active' });
      await db.doc('schools/pu/members/alice').update({ status: 'inactive' });
    });
    await assertFails(alice.doc(path('revoked')).delete());
    await seedFirestore(db => db.doc('schools/pu/members/alice').update({ status: 'active' }));
    await assertSucceeds(alice.doc(path('revoked')).delete());
  });

  test('direct group post writes reject oversized text without breaking legacy metadata updates', async () => {
    const group = 'post-text-resource-boundary';
    const path = (id) => `groups/${group}/posts/${id}`;
    await seedFirestore(async (db) => {
      await db.doc(`groups/${group}`).set({ schoolId: 'pu', type: 'course' });
      for (const [uid, school] of [['alice', 'pu'], ['bob', 'pu'], ['mallory', 'other']]) {
        await db.doc(`users/${uid}`).set({ status: 'active', schoolId: school });
        await db.doc(`schools/${school}/members/${uid}`).set({ status: 'active' });
        await db.doc(`groups/${group}/members/${uid}`).set({ status: 'active', role: 'student' });
      }
      // Older posts can be missing one or both text fields; do not prevent
      // unrelated ordinary edits from continuing to work.
      await db.doc(path('legacy')).set({ authorId: 'alice', kind: 'post' });
    });
    const alice = testEnv.authenticatedContext('alice').firestore();
    const bob = testEnv.authenticatedContext('bob').firestore();
    const mallory = testEnv.authenticatedContext('mallory').firestore();
    const valid = { authorId: 'alice', kind: 'post', title: 'Class notes', body: 'Discussion', likes: 0, likedBy: [] };
    await assertSucceeds(alice.doc(path('normal')).set(valid));
    await assertSucceeds(alice.doc(path('edge')).set({ ...valid, title: 'T'.repeat(120), body: 'B'.repeat(8000) }));
    await assertFails(alice.doc(path('huge-title')).set({ ...valid, title: 'T'.repeat(121) }));
    await assertFails(alice.doc(path('huge-body')).set({ ...valid, body: 'B'.repeat(8001) }));
    await assertFails(alice.doc(path('nontext')).set({ ...valid, title: 123 }));
    await assertFails(alice.doc(path('normal')).update({ title: 'T'.repeat(121) }));
    await assertFails(alice.doc(path('normal')).update({ body: 'B'.repeat(8001) }));
    await assertFails(alice.doc(path('normal')).update({ body: { nested: 'not text' } }));
    await assertFails(bob.doc(path('normal')).update({ body: 'Another user' }));
    await assertFails(mallory.doc(path('normal')).update({ body: 'Cross-school write' }));
    await assertSucceeds(alice.doc(path('legacy')).update({ topic: 'Unrelated legacy field' }));
    await assertSucceeds(alice.doc(path('normal')).update({ title: 'New title', body: 'New content' }));

    // Reusing the same authenticated SDK after revocation must remain denied,
    // even if the submitted text itself is within all limits.
    await seedFirestore((db) => db.doc(`groups/${group}/members/alice`).update({ status: 'revoked' }));
    await assertFails(alice.doc(path('normal')).update({ body: 'Stale session replay' }));
    await seedFirestore(async (db) => {
      await db.doc(`groups/${group}/members/alice`).update({ status: 'active' });
      await db.doc('schools/pu/members/alice').update({ status: 'revoked' });
    });
    await assertFails(alice.doc(path('normal')).update({ body: 'School revoked' }));
    await seedFirestore(async (db) => {
      await db.doc('schools/pu/members/alice').update({ status: 'active' });
      await db.doc('users/alice').update({ status: 'suspended' });
    });
    await assertFails(alice.doc(path('normal')).update({ body: 'Suspended account' }));
    await seedFirestore((db) => db.doc('users/alice').update({ status: 'active' }));
    await assertSucceeds(alice.doc(path('normal')).update({ body: 'Authorized again' }));
  });

  test('legacy root message read receipts cannot impersonate peers or replay stale lists', async () => {
    const conversationId = 'dm_pu_alice_bob';
    const message = 'messages/read-receipt';
    await seedFirestore(async (db) => {
      for (const uid of ['alice', 'bob', 'charlie', 'mallory']) {
        await db.doc('users/' + uid).set({ status: 'active', schoolId: uid === 'mallory' ? 'other' : 'pu' });
      }
      await db.doc('conversations/' + conversationId).set({
        type: 'group', schoolId: 'pu', memberIds: ['alice', 'bob', 'charlie'],
      });
      await db.doc(message).set({
        conversationId, senderId: 'alice', text: 'Hello', readBy: ['alice'],
      });
      await db.doc('messages/after-revocation').set({
        conversationId, senderId: 'alice', text: 'Unread', readBy: ['alice'],
      });
    });
    const alice = testEnv.authenticatedContext('alice').firestore();
    const bob = testEnv.authenticatedContext('bob').firestore();
    const charlie = testEnv.authenticatedContext('charlie').firestore();
    const mallory = testEnv.authenticatedContext('mallory').firestore();
    const guest = testEnv.unauthenticatedContext().firestore();
    const original = { conversationId, senderId: 'alice', text: 'New message' };

    // Legacy clients may omit readBy or initialize exactly the sender.
    await assertSucceeds(alice.doc('messages/normal-no-receipt').set(original));
    await assertSucceeds(alice.doc('messages/normal-self-receipt').set({
      ...original, readBy: ['alice'],
    }));
    await assertFails(alice.doc('messages/forged-create').set({
      ...original, readBy: ['alice', 'bob'],
    }));
    await assertFails(alice.doc('messages/peer-create').set({ ...original, readBy: ['bob'] }));
    await assertFails(alice.doc('messages/invalid-create').set({ ...original, readBy: 'alice' }));
    await assertFails(bob.doc('messages/forged-sender').set(original));

    // Own receipt append and idempotent retry remain valid for a real member.
    await assertSucceeds(bob.doc(message).update({
      readBy: ['alice', 'bob'], updatedAt: serverTimestamp(),
    }));
    await assertSucceeds(bob.doc(message).update({ readBy: ['alice', 'bob'] }));
    await assertFails(bob.doc(message).update({ readBy: ['bob'] }));
    await assertFails(bob.doc(message).update({ readBy: ['alice', 'bob', 'charlie'] }));
    await assertFails(bob.doc(message).update({ readBy: ['alice', 'bob', 'bob'] }));
    await assertFails(alice.doc(message).update({ readBy: ['alice', 'bob', 'charlie'] }));
    await assertFails(mallory.doc(message).update({ readBy: ['alice', 'bob', 'mallory'] }));
    await assertFails(guest.doc(message).get());
    await assertSucceeds(charlie.doc(message).update({ readBy: ['alice', 'bob', 'charlie'] }));
    // A stale client cannot overwrite Charlie's acknowledgement after his write.
    await assertFails(bob.doc(message).update({ readBy: ['alice', 'bob'] }));

    const unread = bob.doc('messages/after-revocation');
    await seedFirestore((db) => db.doc('users/bob').update({ status: 'suspended' }));
    await assertFails(unread.update({ readBy: ['alice', 'bob'] }));
    await seedFirestore((db) => db.doc('users/bob').update({ status: 'active' }));
    await assertSucceeds(unread.update({ readBy: ['alice', 'bob'] }));
    await seedFirestore((db) => db.doc('conversations/' + conversationId).update({
      memberIds: ['alice', 'charlie'],
    }));
    await assertFails(bob.doc(message).get());
    await assertFails(bob.doc('messages/normal-no-receipt').update({ readBy: ['alice', 'bob'] }));
  });

  test('storefront comment author and moderation fields cannot be forged or replayed', async () => {
    const parent = 'schools/pu/cafeterias/cafe-1/posts/post-1';
    const comments = parent + '/comments';
    await seedFirestore(async (db) => {
      await db.doc('users/alice').set({ status: 'active', schoolId: 'pu' });
      await db.doc('users/bob').set({ status: 'active', schoolId: 'pu' });
      await db.doc('users/mallory').set({ status: 'active', schoolId: 'another-campus' });
      await db.doc(parent).set({ text: 'Today\'s menu', authorId: 'merchant' });
    });
    const alice = testEnv.authenticatedContext('alice').firestore();
    const bob = testEnv.authenticatedContext('bob').firestore();
    const mallory = testEnv.authenticatedContext('mallory').firestore();
    const guest = testEnv.unauthenticatedContext().firestore();
    const own = alice.doc(comments + '/alice-comment');
    const normal = { authorId: 'alice', text: 'A good meal' };

    // Existing Web/Mobile create with a server timestamp stays compatible.
    await assertSucceeds(own.set(normal));
    await assertSucceeds(alice.doc(comments + '/timestamped').set({
      ...normal, createdAt: serverTimestamp(),
    }));
    // Public cross-campus storefront comments remain readable by signed-in
    // accounts. This change does not add an unplanned campus restriction.
    await assertSucceeds(mallory.doc(comments + '/alice-comment').get());
    await assertFails(guest.doc(comments + '/alice-comment').get());
    await assertFails(bob.doc(comments + '/impersonation').set(normal));
    await assertFails(alice.doc(comments + '/fake-role').set({ ...normal, isOfficial: true }));
    await assertFails(alice.doc(comments + '/fake-pinned').set({ ...normal, pinnedBy: 'admin' }));
    await assertFails(alice.doc(comments + '/backdated').set({
      ...normal, createdAt: new Date('2020-01-01T00:00:00Z'),
    }));
    await assertFails(alice.doc(comments + '/blank').set({ ...normal, text: '' }));
    await assertFails(alice.doc(comments + '/oversized').set({ ...normal, text: 'x'.repeat(2001) }));
    await assertFails(alice.doc('schools/pu/cafeterias/cafe-1/posts/missing/comments/orphan').set(normal));

    await assertSucceeds(own.update({ text: 'Edited by author', updatedAt: serverTimestamp() }));
    await assertFails(own.update({ authorId: 'bob' }));
    await assertFails(own.update({ createdAt: serverTimestamp() }));
    await assertFails(own.update({ isOfficial: true }));
    await assertFails(own.update({ text: '' }));
    await assertFails(own.update({ text: 'x'.repeat(2001) }));
    await assertFails(bob.doc(own.path).update({ text: 'Peer changed the comment' }));
    await assertFails(bob.doc(own.path).delete());
    await assertSucceeds(mallory.doc(comments + '/cross-campus').set({
      authorId: 'mallory', text: 'Visible public restaurant comment',
    }));

    // The same SDK identity cannot write after account suspension; a
    // previously built request is not an authorization grant.
    await seedFirestore(async (db) => db.doc('users/alice').update({ status: 'suspended' }));
    await assertFails(own.update({ text: 'Stale replay', updatedAt: serverTimestamp() }));
    await assertFails(own.delete());
    await seedFirestore(async (db) => db.doc('users/alice').update({ status: 'active' }));
    await assertSucceeds(own.update({ text: 'Reactivated author', updatedAt: serverTimestamp() }));
    await assertSucceeds(own.delete());
  });

  test('conversation presence and read markers cannot impersonate a peer or overwrite races', async () => {
    const conversation = 'conversations/presence-pu';
    await seedFirestore(async (db) => {
      await db.doc('users/alice').set({ schoolId: 'pu', status: 'active' });
      await db.doc('users/bob').set({ schoolId: 'pu', status: 'active' });
      await db.doc('users/mallory').set({ schoolId: 'ncku', status: 'active' });
      await db.doc('schools/pu/members/alice').set({ status: 'active' });
      await db.doc('schools/pu/members/bob').set({ status: 'active' });
      await db.doc('schools/ncku/members/mallory').set({ status: 'active' });
      await db.doc(conversation).set({
        type: 'dm', schoolId: 'pu', memberIds: ['alice', 'bob'],
        onlineUsers: { bob: 'bob-online' },
        lastReadBy: { bob: 'bob-read' },
        typingUsers: { bob: 'bob-typing' },
        lastMessageText: 'hello',
      });
    });
    const alice = testEnv.authenticatedContext('alice').firestore();
    const bob = testEnv.authenticatedContext('bob').firestore();
    const mallory = testEnv.authenticatedContext('mallory').firestore();
    const thread = alice.doc(conversation);

    // Existing Mobile paths update the participant's map keys atomically.
    await assertSucceeds(thread.update({
      'onlineUsers.alice': 'alice-online', 'lastReadBy.alice': 'alice-read',
    }));
    await assertSucceeds(thread.update({ 'typingUsers.alice': 'alice-typing' }));
    await assertSucceeds(thread.update({ 'typingUsers.alice': deleteField() }));
    await assertSucceeds(thread.update({ lastMessageText: 'normal-message-preview' }));

    for (const [index, typing] of [undefined, new Date(), null].entries()) {
      await seedFirestore(db => db.doc(conversation).update({
        typingUsers: typing === undefined ? { bob: 'bob-typing' } : { alice: typing, bob: 'bob-typing' },
      }));
      const message = alice.doc(`${conversation}/messages/mobile-${index}`);
      const send = () => alice.runTransaction(async tx => {
        const previous = await tx.get(message);
        if (previous.exists) return;
        const stamp = serverTimestamp();
        const data = { conversationId: 'presence-pu', senderId: 'alice', content: '正常訊息',
          type: 'text', readBy: ['alice'], createdAt: stamp };
        tx.set(message, data);
        tx.update(thread, {
          lastMessage: { id: message.id, ...data }, lastMessageText: '正常訊息',
          lastMessageAt: stamp, lastMessageSenderId: 'alice', updatedAt: stamp,
          'typingUsers.alice': null,
        });
      });
      await assertSucceeds(send());
      await assertSucceeds(send());
      assert.equal((await thread.get()).data().typingUsers.bob, 'bob-typing');
      assert.equal((await message.get()).data().content, '正常訊息');
    }

    // A member cannot mark another user as read/online/typing or clear them.
    await assertFails(thread.update({ 'onlineUsers.bob': 'forged' }));
    await assertFails(thread.update({ 'lastReadBy.bob': 'forged' }));
    await assertFails(thread.update({ 'typingUsers.bob': null }));
    await assertFails(thread.update({ onlineUsers: { alice: 'alice-online' } }));
    await assertFails(thread.update({ lastReadBy: { alice: 'alice-read' } }));
    await assertSucceeds(thread.update({
      'onlineUsers.alice': 'other-value', lastMessageText: 'normal combined update',
    }));
    await assertFails(thread.update({
      'typingUsers.bob': null, lastMessageText: 'forged combined update',
    }));
    await assertFails(mallory.doc(conversation).update({ 'typingUsers.mallory': 'fake' }));

    // A second user may publish an independent key without losing the first;
    // retrying an old whole-map snapshot must not erase a newer peer update.
    await assertSucceeds(bob.doc(conversation).update({ 'onlineUsers.bob': 'bob-newer' }));
    await assertFails(thread.update({ onlineUsers: { alice: 'stale' } }));
    await assertSucceeds(thread.update({ 'onlineUsers.alice': 'alice-newer' }));

    // Creation cannot pre-mark a peer even before the first message.
    const newPath = alice.doc('conversations/presence-new');
    const fresh = { type: 'dm', schoolId: 'pu', memberIds: ['alice', 'bob'] };
    await assertFails(newPath.set({ ...fresh, lastReadBy: { bob: 'forged' } }));
    await assertFails(newPath.set({ ...fresh, onlineUsers: { bob: 'forged' } }));
    await assertSucceeds(newPath.set({ ...fresh, lastReadBy: { alice: 'self' } }));

    // Revocation takes effect using the same authenticated context.
    await seedFirestore(db => db.doc(conversation).update({ memberIds: ['bob'] }));
    await assertFails(thread.update({ 'onlineUsers.alice': 'replay' }));
    await seedFirestore(async db => {
      await db.doc(conversation).update({ memberIds: ['alice', 'bob'] });
      await db.doc('users/alice').update({ status: 'suspended' });
    });
    await assertFails(thread.update({ 'lastReadBy.alice': 'replay' }));
    await seedFirestore(db => db.doc('users/alice').update({ status: 'active' }));
    await assertSucceeds(thread.update({ 'lastReadBy.alice': 'restored' }));
  });

  test('global postLikes cannot enumerate identities or cross a campus/group boundary', async () => {
    await seedFirestore(async (db) => {
      for (const uid of ['alice', 'bob']) {
        await db.doc(`users/${uid}`).set({ status: 'active', schoolId: 'pu' });
        await db.doc(`schools/pu/members/${uid}`).set({ status: 'active', role: 'student' });
        await db.doc(`groups/pu-group/members/${uid}`).set({ status: 'active', role: 'member' });
      }
      await db.doc('users/mallory').set({ status: 'active', schoolId: 'ncku' });
      await db.doc('schools/ncku/members/mallory').set({ status: 'active', role: 'student' });
      await db.doc('groups/ncku-group/members/mallory').set({ status: 'active', role: 'member' });
      await db.doc('groups/pu-group').set({ schoolId: 'pu' });
      await db.doc('groups/ncku-group').set({ schoolId: 'ncku' });
      await db.doc('groupPosts/pu-post').set({ groupId: 'pu-group', authorId: 'alice', published: true, status: 'published', deleted: false, deletedAt: null });
      await db.doc('groupPosts/ncku-post').set({ groupId: 'ncku-group', authorId: 'mallory', published: true, status: 'published', deleted: false, deletedAt: null });
      await db.doc('postLikes/pu-like').set({ postId: 'pu-post', userId: 'alice' });
      await db.doc('postLikes/ncku-like').set({ postId: 'ncku-post', userId: 'mallory' });
      // Legacy malformed votes must not authorize a read without a parent.
      await db.doc('postLikes/no-parent').set({ userId: 'alice' });
    });

    const alice = testEnv.authenticatedContext('alice').firestore();
    const bob = testEnv.authenticatedContext('bob').firestore();
    const mallory = testEnv.authenticatedContext('mallory').firestore();
    const guest = testEnv.unauthenticatedContext().firestore();

    await assertSucceeds(alice.doc('postLikes/pu-like').get());
    await assertSucceeds(bob.doc('postLikes/pu-like').get());
    await assertSucceeds(mallory.doc('postLikes/ncku-like').get());
    await assertFails(alice.doc('postLikes/ncku-like').get());
    await assertFails(mallory.doc('postLikes/pu-like').get());
    await assertFails(guest.doc('postLikes/pu-like').get());
    await assertFails(alice.doc('postLikes/no-parent').get());

    // Even a filtered global query can enumerate unrelated groups if new
    // records are added while the query is open. Only exact GET is public.
    await assertFails(alice.collection('postLikes').get());
    await assertFails(alice.collection('postLikes').where('postId', '==', 'pu-post').get());
    await assertFails(mallory.collection('postLikes').get());

    // Existing exact-vote lifecycle stays available to the member; a voter
    // cannot delete someone else's vote or create one in another school.
    await assertSucceeds(bob.doc('postLikes/bob-pu').set({ postId: 'pu-post', userId: 'bob' }));
    await assertSucceeds(bob.doc('postLikes/bob-pu').get());
    await assertSucceeds(alice.doc('postLikes/bob-pu').get());
    await assertFails(bob.doc('postLikes/pu-like').delete());
    await assertFails(alice.doc('postLikes/cross-school').set({ postId: 'ncku-post', userId: 'alice' }));

    // Reuse the same signed-in context after group and school revocation:
    // no cached token or known ID should replay an earlier vote operation.
    await seedFirestore(async (db) => {
      await db.doc('groups/pu-group/members/alice').update({ status: 'removed' });
    });
    await assertFails(alice.doc('postLikes/pu-like').get());
    await assertFails(alice.doc('postLikes/pu-like').delete());
    await seedFirestore(async (db) => {
      await db.doc('groups/pu-group/members/alice').update({ status: 'active' });
      await db.doc('schools/pu/members/alice').update({ status: 'inactive' });
    });
    await assertFails(alice.doc('postLikes/pu-like').get());
    await assertFails(alice.doc('postLikes/pu-like').delete());
    await seedFirestore(async (db) => {
      await db.doc('schools/pu/members/alice').update({ status: 'active' });
    });
    await assertSucceeds(alice.doc('postLikes/pu-like').get());
    await assertSucceeds(alice.doc('postLikes/pu-like').delete());
    await assertSucceeds(bob.doc('postLikes/bob-pu').delete());
  });

  test('legacy root posts and scoped comments preserve member access and enforce revocation', async () => {
    const publicFields = { published: true, status: 'published', deleted: false, deletedAt: null };
    const nullableFields = ['status', 'published', 'deleted'];
    const nullablePosts = nullableFields.map(field => 'root-null-' + field);
    await seedFirestore(async (db) => {
      await db.doc('groups/root-pu').set({ schoolId: 'pu' });
      await db.doc('groups/root-ncku').set({ schoolId: 'ncku' });
      for (const [uid, role] of [['alice', 'owner'], ['bob', 'member'], ['teacher', 'instructor']]) {
        await db.doc('users/' + uid).set({ status: 'active', schoolId: 'pu' });
        await db.doc('schools/pu/members/' + uid).set({ status: 'active' });
        await db.doc('groups/root-pu/members/' + uid).set({ status: 'active', role });
      }
      await db.doc('users/outsider').set({ status: 'active', schoolId: 'ncku' });
      await db.doc('schools/ncku/members/outsider').set({ status: 'active' });
      await db.doc('groups/root-ncku/members/outsider').set({ status: 'active', role: 'member' });
      await db.doc('groupPosts/root-public').set({ groupId: 'root-pu', authorId: 'alice', ...publicFields });
      await db.doc('groupPosts/root-draft').set({ groupId: 'root-pu', authorId: 'alice', published: false, status: 'draft' });
      await db.doc('groupPosts/root-legacy').set({ groupId: 'root-pu', authorId: 'alice' });
      await db.doc('groupPosts/root-active').set({ groupId: 'root-pu', authorId: 'alice', status: 'active' });
      await db.doc('groupPosts/root-deleted').set({ groupId: 'root-pu', authorId: 'alice', ...publicFields, deleted: true });
      await db.doc('groupPosts/root-archived').set({ groupId: 'root-pu', authorId: 'alice', ...publicFields, status: 'archived' });
      await db.doc('groupPosts/root-unpublished').set({ groupId: 'root-pu', authorId: 'alice', ...publicFields, published: false });
      for (const field of nullableFields) {
        await db.doc('groupPosts/root-null-' + field).set({
          groupId: 'root-pu', authorId: 'alice', ...publicFields, [field]: null,
        });
      }
      await db.doc('groupPosts/root-cross').set({ groupId: 'root-ncku', authorId: 'outsider', ...publicFields });
      for (const id of ['root-public', 'root-draft', 'root-legacy', 'root-active', 'root-deleted', 'root-archived', 'root-unpublished', ...nullablePosts]) {
        await db.doc('comments/' + id + '-comment').set({
          postId: id, body: 'Comment', createdAt: new Date('2026-11-01T00:00:00Z'),
        });
      }
      await db.doc('postLikes/root-existing-like').set({ postId: 'root-public', userId: 'bob' });
    });

    const alice = testEnv.authenticatedContext('alice').firestore();
    const bob = testEnv.authenticatedContext('bob').firestore();
    const teacher = testEnv.authenticatedContext('teacher').firestore();
    const outsider = testEnv.authenticatedContext('outsider').firestore();
    const guest = testEnv.unauthenticatedContext().firestore();

    await assertSucceeds(bob.doc('groupPosts/root-public').get());
    await assertSucceeds(bob.doc('comments/root-public-comment').get());
    await assertSucceeds(bob.doc('postLikes/root-existing-like').get());
    await assertSucceeds(alice.doc('postLikes/root-existing-like').get());
    await assertFails(guest.doc('groupPosts/root-public').get());
    await assertFails(outsider.doc('groupPosts/root-public').get());
    await assertFails(bob.doc('groupPosts/root-cross').get());
    await assertFails(bob.collection('groupPosts').get());
    await assertFails(bob.collection('comments').get());
    const commentsFor = (db, id) => db.collection('comments')
      .where('postId', '==', id).orderBy('createdAt', 'asc').get({ source: 'server' });
    for (const id of ['root-public', 'root-legacy', 'root-active', ...nullablePosts]) {
      await assertSucceeds(bob.doc('groupPosts/' + id).get());
      await assertSucceeds(bob.doc('comments/' + id + '-comment').get());
      const comments = await assertSucceeds(commentsFor(bob, id));
      assert.deepEqual(comments.docs.map(doc => doc.id), [id + '-comment']);
      await assertFails(outsider.doc('groupPosts/' + id).get());
      await assertFails(commentsFor(outsider, id));
    }
    for (const id of ['root-draft', 'root-deleted', 'root-archived', 'root-unpublished']) {
      await assertSucceeds(bob.doc('groupPosts/' + id).get());
      await assertSucceeds(bob.doc('comments/' + id + '-comment').get());
      await assertSucceeds(commentsFor(bob, id));
    }
    await assertSucceeds(alice.doc('groupPosts/root-draft').get());
    await assertSucceeds(teacher.doc('groupPosts/root-draft').get());

    // A withdrawn staff role cannot keep privileged draft/comment preview.
    // Reuse the original signed-in clients so cached auth cannot mask revocation.
    await seedFirestore(db => db.doc('groups/root-pu/members/teacher').update({ status: 'revoked' }));
    await assertFails(teacher.doc('groupPosts/root-draft').get());
    await assertFails(teacher.doc('comments/root-draft-comment').get());
    await seedFirestore(db => db.doc('groups/root-pu/members/teacher').update({ status: 'active' }));
    await assertSucceeds(teacher.doc('groupPosts/root-draft').get());

    // The active author retains preview access after changing login schools.
    await seedFirestore(db => db.doc('users/alice').update({ primarySchoolId: 'ncku' }));
    await assertSucceeds(alice.doc('groupPosts/root-draft').get());
    await assertSucceeds(alice.doc('comments/root-draft-comment').get());
    await seedFirestore(db => db.doc('users/alice').update({ primarySchoolId: 'pu' }));
    await assertSucceeds(alice.doc('groupPosts/root-draft').get());

    // Missing profile fields leave live school and group membership in effect.
    await seedFirestore(db => db.doc('users/bob').delete());
    await assertSucceeds(bob.doc('groupPosts/root-public').get());
    await assertSucceeds(bob.doc('postLikes/root-existing-like').get());
    await seedFirestore(db => db.doc('users/bob').set({ status: 'active', schoolId: 'pu' }));
    await assertSucceeds(bob.doc('groupPosts/root-public').get());
    await assertSucceeds(alice.doc('postLikes/root-draft-vote').set({ postId: 'root-draft', userId: 'alice' }));
    await assertSucceeds(teacher.doc('postLikes/root-draft-vote-staff').set({ postId: 'root-draft', userId: 'teacher' }));
    await assertSucceeds(bob.doc('postLikes/root-new-like').set({ postId: 'root-public', userId: 'bob' }));
    await assertSucceeds(bob.doc('postLikes/root-legacy-like').set({ postId: 'root-legacy', userId: 'bob' }));

    for (const postId of nullablePosts) {
      const like = bob.doc('postLikes/' + postId);
      await assertSucceeds(like.set({ postId, userId: 'bob' }));
      await assertSucceeds(like.get());
    }

    // Active school and group memberships permit interaction with visible posts.
    await seedFirestore(db => db.doc('users/bob').update({ primarySchoolId: 'ncku' }));
    await assertSucceeds(bob.doc('groupPosts/root-public').get());
    await assertSucceeds(bob.doc('comments/root-public-comment').get());
    await assertSucceeds(commentsFor(bob, 'root-public'));
    await assertSucceeds(bob.doc('postLikes/root-existing-like').get());
    await assertSucceeds(bob.doc('postLikes/conflicting-school-replay').set({ postId: 'root-public', userId: 'bob' }));
    await seedFirestore(db => db.doc('users/bob').update({ primarySchoolId: 'pu' }));
    await assertSucceeds(bob.doc('groupPosts/root-public').get());

    await seedFirestore(db => db.doc('users/bob').update({ schoolId: 'ncku' }));
    await assertSucceeds(bob.doc('groupPosts/root-public').get());
    await assertSucceeds(bob.doc('postLikes/reverse-school-replay').set({ postId: 'root-public', userId: 'bob' }));
    await seedFirestore(db => db.doc('users/bob').update({ schoolId: 'pu' }));
    await assertSucceeds(bob.doc('groupPosts/root-public').get());

    // Older profiles with just one server-owned school binding remain valid.
    await seedFirestore(db => db.doc('users/bob').set({ status: 'active', primarySchoolId: 'pu' }));
    await assertSucceeds(bob.doc('groupPosts/root-public').get());
    await seedFirestore(db => db.doc('users/bob').set({ status: 'active', schoolId: 'pu', primarySchoolId: 'pu' }));

    await seedFirestore(db => db.doc('groups/root-pu/members/bob').update({ status: 'revoked' }));
    for (const id of ['root-public', 'root-legacy', 'root-active', ...nullablePosts]) {
      await assertFails(bob.doc('groupPosts/' + id).get({ source: 'server' }));
      await assertFails(bob.doc('comments/' + id + '-comment').get({ source: 'server' }));
      await assertFails(commentsFor(bob, id));
    }
    await seedFirestore(db => db.doc('groups/root-pu/members/bob').update({ status: 'active' }));
    await seedFirestore(db => db.doc('schools/pu/members/bob').update({ status: 'inactive' }));
    await assertFails(bob.doc('groupPosts/root-public').get());
    await seedFirestore(db => db.doc('schools/pu/members/bob').update({ status: 'active' }));
    await assertSucceeds(bob.doc('groupPosts/root-public').get());
    await seedFirestore(db => db.doc('groupPosts/root-public').update({ status: 'archived' }));
    await assertSucceeds(bob.doc('groupPosts/root-public').get());
    await assertSucceeds(bob.doc('postLikes/root-existing-like').get());
    await assertSucceeds(bob.doc('postLikes/root-archived-new-like').set({ postId: 'root-public', userId: 'bob' }));
    await assertFails(alice.doc('postLikes/root-new-like').delete());
    await seedFirestore(db => db.doc('groups/root-pu/members/bob').update({ status: 'revoked' }));
    await assertFails(bob.doc('postLikes/root-new-like').delete());
    await seedFirestore(db => db.doc('groups/root-pu/members/bob').update({ status: 'active' }));
    await seedFirestore(db => db.doc('users/bob').set(campusBoundProfile('ncku')));
    await assertSucceeds(bob.doc('postLikes/root-new-like').delete());
  });

  for (const accountState of [
    { accountDeletionInProgress: true },
    ...['deleted', 'disabled', 'suspended', 'inactive'].map((status) => ({ status })),
  ]) {
    test(`deny new reads and writes for closing accounts ${JSON.stringify(accountState)}`, async () => {
      await seedFirestore(async (db) => {
        await db.doc('users/alice').set({ ...accountState, displayName: 'Alice' });
        await db.doc('users/alice/settings/notifications').set({ enabled: true });
        await db.doc('schools/pu/members/alice').set({ status: 'active', role: 'admin' });
        await db.doc('groups/course/members/alice').set({ status: 'active', role: 'owner' });
        await db.doc('groups/course').set({ name: 'Course' });
      });
      const db = testEnv.authenticatedContext('alice', { role: 'admin' }).firestore();
      await assertFails(db.doc('users/alice').get());
      await assertFails(db.doc('users/alice').update({ accountDeletionInProgress: false, status: 'active' }));
      await assertFails(db.doc('users/alice/settings/notifications').set({ enabled: false }));
      await assertFails(db.doc('users/alice/pushTokens/new').set({ token: 'new-token' }));
      await assertFails(db.doc('groups/course').get());
      await assertFails(db.doc('schools/pu/announcements/new').set({ title: 'Cannot publish' }));
    });
  }

  for (const prefix of ['dorm', 'library_due']) {
    test(prefix + ' notification recipients can mark read or delete while the server controls the receipt', async () => {
      const id = prefix + '_' + 'a'.repeat(64);
      const inbox = (uid) => `users/${uid}/notifications/${id}`;
      await seedFirestore(async (db) => {
        for (const uid of ['alice', 'bob']) {
          await db.doc('users/' + uid).set({ status: 'active' });
          await db.doc(inbox(uid)).set({ read: false, data: { deliveryKey: 'receipt-' + uid } });
        }
      });
      const db = testEnv.authenticatedContext('bob').firestore();
      await assertSucceeds(db.doc(inbox('bob')).get());
      await assertFails(db.doc(inbox('alice')).get());
      await assertFails(db.doc(inbox('bob')).update({ 'data.deliveryKey': 'receipt-alice' }));
      await assertSucceeds(db.doc(inbox('bob')).update({ read: true, readAt: serverTimestamp() }));
      await assertSucceeds(db.doc(inbox('bob')).delete());
      await assertFails(db.doc(inbox('bob')).set({ read: true, data: { deliveryKey: 'receipt-alice' } }));
    });
  }

  test('feedback is private and can only be written by the server', async () => {
    await seedFirestore(async (db) => {
      await db
        .collection('feedback')
        .doc('receipt')
        .set({ submittedBy: 'alice', title: 'Private' });
    });
    for (const context of [
      testEnv.authenticatedContext('alice'),
      testEnv.authenticatedContext('bob'),
      testEnv.unauthenticatedContext(),
    ]) {
      const collection = context.firestore().collection('feedback');
      await assertFails(collection.doc('receipt').get());
      await assertFails(collection.get());
      await assertFails(collection.doc('new').set({ submittedBy: 'alice' }));
      await assertFails(collection.doc('receipt').update({ status: 'reviewed' }));
      await assertFails(collection.doc('receipt').delete());
    }
  });

  test("deny reading another user's private profile", async () => {
    await seedFirestore(async (db) => {
      await db.collection('users').doc('alice').set({
        displayName: 'Alice',
        phone: '0900000000',
      });
    });

    const db = testEnv.authenticatedContext('mallory').firestore();
    await assertFails(db.collection('users').doc('alice').get());
  });

  test('deny unauthenticated writes to root announcements', async () => {
    const db = testEnv.unauthenticatedContext().firestore();

    await assertFails(
      db.collection('announcements').doc('announcement-1').set({
        title: 'Security notice',
        schoolId: 'tw-demo-uni',
        createdAt: '2026-03-20T00:00:00.000Z',
      }),
    );
  });

  test('deny client-created school membership documents', async () => {
    const db = testEnv.authenticatedContext('alice').firestore();

    await assertFails(
      db.collection('schools').doc('tw-demo-uni').collection('members').doc('mallory').set({
        role: 'admin',
        status: 'active',
      }),
    );
  });

  test('deny reading another school member document without elevated role', async () => {
    await seedFirestore(async (db) => {
      await db.collection('schools').doc('tw-demo-uni').collection('members').doc('alice').set({
        role: 'member',
        status: 'active',
      });
      await db.collection('schools').doc('tw-demo-uni').collection('members').doc('bob').set({
        role: 'member',
        status: 'active',
      });
    });

    const db = testEnv.authenticatedContext('alice').firestore();
    await assertFails(
      db.collection('schools').doc('tw-demo-uni').collection('members').doc('bob').get(),
    );
  });

  test('deny ordinary members from writing school announcements', async () => {
    await seedFirestore(async (db) => {
      await db.collection('schools').doc('tw-demo-uni').collection('members').doc('alice').set({
        role: 'member',
        status: 'active',
      });
    });

    const db = testEnv.authenticatedContext('alice').firestore();
    await assertFails(
      db
        .collection('schools')
        .doc('tw-demo-uni')
        .collection('announcements')
        .doc('announcement-1')
        .set({
          title: 'Private admin announcement',
          body: 'Only callable functions should write this',
        }),
    );
  });

  test('deny client-created orders', async () => {
    const db = testEnv.authenticatedContext('alice').firestore();

    await assertFails(
      db.collection('orders').doc('order-1').set({
        userId: 'alice',
        amount: 500,
        status: 'paid',
      }),
    );
  });

  test('deny client-created school orders', async () => {
    const db = testEnv.authenticatedContext('alice').firestore();

    await assertFails(
      db.collection('schools').doc('tw-demo-uni').collection('orders').doc('order-1').set({
        userId: 'alice',
        schoolId: 'tw-demo-uni',
        cafeteriaId: 'cafeteria-1',
        status: 'pending',
      }),
    );
  });

  test('storefront post likes only expose self receipts, never other voters or queries', async () => {
    const likes = 'schools/pu/cafeterias/cafe-1/posts/post-1/likes';
    await seedFirestore(async (db) => {
      await db.doc('users/alice').set({ status: 'active', schoolId: 'pu' });
      await db.doc('users/bob').set({ status: 'active', schoolId: 'pu' });
      await db.doc('users/mallory').set({ status: 'active', schoolId: 'other' });
      await db.doc(`${likes}/alice`).set({ createdAt: new Date('2026-11-15T00:00:00Z') });
      await db.doc(`${likes}/mallory`).set({ createdAt: new Date('2026-11-15T00:00:00Z') });
    });
    const alice = testEnv.authenticatedContext('alice').firestore();
    const bob = testEnv.authenticatedContext('bob').firestore();
    const mallory = testEnv.authenticatedContext('mallory').firestore();
    const guest = testEnv.unauthenticatedContext().firestore();

    // Web and Mobile inspect exactly their own vote, even on a public out-of-campus storefront.
    await assertSucceeds(alice.doc(`${likes}/alice`).get());
    await assertSucceeds(mallory.doc(`${likes}/mallory`).get());
    await assertFails(bob.doc(`${likes}/alice`).get());
    await assertFails(mallory.doc(`${likes}/alice`).get());
    await assertFails(alice.doc(`${likes}/mallory`).get());
    await assertFails(guest.doc(`${likes}/alice`).get());

    // Filtering a collection query by UID does not turn it into an exact document GET.
    await assertFails(alice.collection(likes).get());
    await assertFails(alice.collection(likes).where('__name__', '==', 'alice').get());
    await assertFails(mallory.collection(likes).get());
    await assertFails(guest.collection(likes).get());

    // Same-user like/unlike, and stale-session replay after account suspension.
    await assertSucceeds(alice.doc(`${likes}/alice`).delete());
    await assertSucceeds(alice.doc(`${likes}/alice`).set({ createdAt: new Date() }));
    await assertFails(bob.doc(`${likes}/alice`).delete());
    await assertFails(bob.doc(`${likes}/alice`).set({ createdAt: new Date() }));
    await seedFirestore((db) => db.doc('users/alice').update({ status: 'suspended' }));
    await assertFails(alice.doc(`${likes}/alice`).get());
    await assertFails(alice.doc(`${likes}/alice`).delete());
    await seedFirestore((db) => db.doc('users/alice').update({ status: 'active' }));
    await assertSucceeds(alice.doc(`${likes}/alice`).get());
  });

  test('storefront follower receipts cannot expose another user or enumerate customers', async () => {
    const followers = 'schools/pu/cafeterias/cafe-1/followers';
    await seedFirestore(async (db) => {
      await db.doc(`${followers}/alice`).set({ createdAt: new Date('2026-11-14T12:00:00Z') });
      await db.doc(`${followers}/mallory`).set({ createdAt: new Date('2026-11-14T12:00:00Z') });
    });
    const alice = testEnv.authenticatedContext('alice').firestore();
    const bob = testEnv.authenticatedContext('bob').firestore();
    const mallory = testEnv.authenticatedContext('mallory').firestore();
    const guest = testEnv.unauthenticatedContext().firestore();

    // The Web/Mobile storefront toggle reads the exact current user's UID.
    await assertSucceeds(alice.doc(`${followers}/alice`).get());
    await assertSucceeds(mallory.doc(`${followers}/mallory`).get());
    await assertFails(bob.doc(`${followers}/alice`).get());
    await assertFails(mallory.doc(`${followers}/alice`).get());
    await assertFails(alice.doc(`${followers}/mallory`).get());
    await assertFails(guest.doc(`${followers}/alice`).get());
    // Firestore list is forbidden even when a client supplies an ID filter.
    await assertFails(alice.collection(followers).get());
    await assertFails(alice.collection(followers).where('__name__', '==', 'alice').get());
    await assertFails(mallory.collection(followers).get());

    // Following and unfollowing one's own shop receipt remain operational.
    await assertSucceeds(alice.doc(`${followers}/alice`).delete());
    await assertSucceeds(alice.doc(`${followers}/alice`).set({ createdAt: new Date() }));
    await assertFails(bob.doc(`${followers}/alice`).delete());
    await assertFails(bob.doc(`${followers}/alice`).set({ createdAt: new Date() }));
  });

  test('orphaned, disabled or revoked cafeteria operators cannot read orders or edit storefronts', async () => {
    const school = 'schools/tw-demo-uni';
    const cafe = `${school}/cafeterias/cafe-a`;
    const operator = `${cafe}/operators/merchant-1`;
    const order = `${school}/orders/one`;
    await seedFirestore(async (db) => {
      await db.doc(cafe).set({ name: 'Cafeteria', openingHours: '11:00-14:00', orderingEnabled: true, pilotStatus: 'live' });
      await db.doc(operator).set({ status: 'active', role: 'manager' });
      await db.doc(order).set({ userId: 'student', schoolId: 'tw-demo-uni', cafeteriaId: 'cafe-a', status: 'pending' });
    });
    const merchant = testEnv.authenticatedContext('merchant-1').firestore();
    const orderRef = merchant.doc(order);
    const cafeRef = merchant.doc(cafe);
    const menuRef = merchant.doc(`${school}/menus/menu`);
    const menu = { schoolId: 'tw-demo-uni', cafeteriaId: 'cafe-a', name: 'Meal' };
    const denyMerchant = async () => {
      await assertFails(orderRef.get());
      await assertFails(cafeRef.update({ openingHours: '12:00-20:00' }));
      await assertFails(menuRef.set(menu));
    };

    // Previously, a leftover active operator record alone authorized old Firebase ID tokens.
    await denyMerchant();
    await seedFirestore(async (db) => db.doc('users/merchant-1').set({ status: 'active' }));
    await assertSucceeds(orderRef.get());
    await assertSucceeds(cafeRef.update({ openingHours: '11:00-19:00' }));
    await assertSucceeds(menuRef.set(menu));

    for (const status of ['disabled', 'suspended', 'inactive', 'deleted']) {
      await seedFirestore(async (db) => db.doc('users/merchant-1').set({ status }));
      await denyMerchant();
    }
    await seedFirestore(async (db) => {
      await db.doc('users/merchant-1').set({ status: 'active' });
      await db.doc(operator).set({ status: 'revoked', role: 'manager' });
    });
    await denyMerchant();
    await seedFirestore(async (db) => db.doc(operator).set({ status: 'active', role: 'manager' }));
    await assertSucceeds(orderRef.get());
    await seedFirestore(async (db) => db.doc('users/merchant-1').delete());
    await denyMerchant();
  });

  test("allow matching cafeteria operator to read orders but require callable writes", async () => {
    await seedFirestore(async (db) => {
      await db.doc('users/merchant-1').set({ status: 'active' });
      await db
        .collection('schools')
        .doc('tw-demo-uni')
        .collection('cafeterias')
        .doc('cafeteria-1')
        .set({
          name: '第一餐廳',
          orderingEnabled: true,
          pilotStatus: 'live',
        });
      await db
        .collection('schools')
        .doc('tw-demo-uni')
        .collection('cafeterias')
        .doc('cafeteria-1')
        .collection('operators')
        .doc('merchant-1')
        .set({
          status: 'active',
          role: 'manager',
        });
      await db.collection('schools').doc('tw-demo-uni').collection('orders').doc('order-1').set({
        userId: 'alice',
        schoolId: 'tw-demo-uni',
        cafeteriaId: 'cafeteria-1',
        status: 'pending',
      });
    });

    const db = testEnv.authenticatedContext('merchant-1').firestore();
    await assertSucceeds(
      db.collection('schools').doc('tw-demo-uni').collection('orders').doc('order-1').get(),
    );
    await assertFails(
      db.collection('schools').doc('tw-demo-uni').collection('orders').doc('order-1').update({
        status: 'ready',
      }),
    );
  });

  test('allow cafeteria operator to write hours and menus but not ordering flags', async () => {
    await seedFirestore(async (db) => {
      await db.doc('users/merchant-1').set({ status: 'active' });
      await db
        .collection('schools')
        .doc('tw-demo-uni')
        .collection('cafeterias')
        .doc('cafeteria-1')
        .set({
          name: '第一餐廳',
          orderingEnabled: true,
          openingHours: '11:00-14:00',
          pilotStatus: 'live',
        });
      await db
        .collection('schools')
        .doc('tw-demo-uni')
        .collection('cafeterias')
        .doc('cafeteria-1')
        .collection('operators')
        .doc('merchant-1')
        .set({
          status: 'active',
          role: 'manager',
        });
    });

    const db = testEnv.authenticatedContext('merchant-1').firestore();
    await assertSucceeds(
      db
        .collection('schools')
        .doc('tw-demo-uni')
        .collection('cafeterias')
        .doc('cafeteria-1')
        .update({
          openingHours: '11:00-19:00',
          updatedAt: new Date(),
          sourceLabel: 'shop-dock',
        }),
    );
    await assertFails(
      db
        .collection('schools')
        .doc('tw-demo-uni')
        .collection('cafeterias')
        .doc('cafeteria-1')
        .update({
          orderingEnabled: false,
        }),
    );
    await assertSucceeds(
      db.collection('schools').doc('tw-demo-uni').collection('menus').doc('menu-1').set({
        schoolId: 'tw-demo-uni',
        cafeteriaId: 'cafeteria-1',
        name: '滷肉飯',
      }),
    );
    await assertSucceeds(
      db.collection('schools').doc('tw-demo-uni').collection('menus').doc('menu-1').update({
        cafeteriaId: 'cafeteria-1',
        soldOut: true,
      }),
    );
    await assertSucceeds(
      db.collection('schools').doc('tw-demo-uni').collection('menus').doc('menu-1').delete(),
    );
    await assertSucceeds(
      db
        .collection('schools')
        .doc('tw-demo-uni')
        .collection('cafeterias')
        .doc('cafeteria-1')
        .update({
          intro: '紙感小店',
          merchantMode: 'showcase_link',
          orderingUrl: 'https://shop.example/order',
          updatedAt: new Date(),
        }),
    );
    await assertFails(
      db
        .collection('schools')
        .doc('tw-demo-uni')
        .collection('cafeterias')
        .doc('cafeteria-1')
        .update({
          merchantMode: 'native_order',
        }),
    );
    await assertFails(
      db
        .collection('schools')
        .doc('tw-demo-uni')
        .collection('cafeterias')
        .doc('cafeteria-1')
        .update({
          orderingUrl: ' https://shop.example/order',
        }),
    );
    await assertFails(
      db
        .collection('schools')
        .doc('tw-demo-uni')
        .collection('cafeterias')
        .doc('cafeteria-1')
        .update({
          websiteUrl: 'https://shop.example/order ',
        }),
    );
    await assertFails(
      db
        .collection('schools')
        .doc('tw-demo-uni')
        .collection('cafeterias')
        .doc('cafeteria-1')
        .update({
          orderingUrl: 'http://shop.example/order',
        }),
    );
    await assertFails(
      db
        .collection('schools')
        .doc('tw-demo-uni')
        .collection('cafeterias')
        .doc('cafeteria-1')
        .update({
          websiteUrl: 'https://user:pass@shop.example',
        }),
    );
    await assertSucceeds(
      db
        .collection('schools')
        .doc('tw-demo-uni')
        .collection('cafeterias')
        .doc('cafeteria-1')
        .update({
          websiteUrl: 'https://shop.example',
          orderingUrl: '',
        }),
    );
    await assertSucceeds(
      db
        .collection('schools')
        .doc('tw-demo-uni')
        .collection('cafeterias')
        .doc('cafeteria-1')
        .collection('posts')
        .doc('post-1')
        .set({ text: '週四折抵', authorId: 'merchant-1' }),
    );
    const student = testEnv.authenticatedContext('alice').firestore();
    await assertSucceeds(
      student
        .collection('schools')
        .doc('tw-demo-uni')
        .collection('cafeterias')
        .doc('cafeteria-1')
        .collection('followers')
        .doc('alice')
        .set({ createdAt: new Date() }),
    );
    await assertSucceeds(
      student
        .collection('schools')
        .doc('tw-demo-uni')
        .collection('cafeterias')
        .doc('cafeteria-1')
        .collection('posts')
        .doc('post-1')
        .collection('likes')
        .doc('alice')
        .set({ createdAt: new Date() }),
    );
    await assertSucceeds(
      student
        .collection('schools')
        .doc('tw-demo-uni')
        .collection('cafeterias')
        .doc('cafeteria-1')
        .collection('posts')
        .doc('post-1')
        .collection('comments')
        .doc('c1')
        .set({ authorId: 'alice', text: '收到' }),
    );
    await assertFails(
      student
        .collection('schools')
        .doc('tw-demo-uni')
        .collection('announcement-sources')
        .doc('pu-acd')
        .set({ status: 'healthy' }),
    );
    await assertSucceeds(
      student
        .collection('users')
        .doc('alice')
        .collection('schools')
        .doc('tw-demo-uni')
        .collection('externalOrders')
        .doc('click-1')
        .set({
          fulfillment: 'external',
          schoolId: 'tw-demo-uni',
          cafeteriaId: 'cafeteria-1',
          orderingUrl: 'https://shop.example/order',
        }),
    );
    await assertFails(
      student
        .collection('users')
        .doc('alice')
        .collection('schools')
        .doc('tw-demo-uni')
        .collection('externalOrders')
        .doc('click-2')
        .set({
          fulfillment: 'external',
          schoolId: 'tw-demo-uni',
          cafeteriaId: 'cafeteria-1',
          orderingUrl: 'https://shop.example/order',
          paymentStatus: 'paid',
        }),
    );
    const rejectedStorefrontUrls = [
      'javascript:alert(1)',
      'https://a@evil.com',
      `https://shop.example/${'a'.repeat(2048)}`,
      ' https://shop.example/order',
      'https://shop.example/order ',
      'http://shop.example/order',
      'data:text/html,hi',
      'https://shop.example/order\u0000',
    ];
    for (const orderingUrl of rejectedStorefrontUrls) {
      await assertFails(
        db
          .collection('schools')
          .doc('tw-demo-uni')
          .collection('cafeterias')
          .doc('cafeteria-1')
          .update({ orderingUrl }),
      );
      await assertFails(
        db
          .collection('schools')
          .doc('tw-demo-uni')
          .collection('cafeterias')
          .doc('cafeteria-1')
          .update({ websiteUrl: orderingUrl }),
      );
      await assertFails(
        student
          .collection('users')
          .doc('alice')
          .collection('schools')
          .doc('tw-demo-uni')
          .collection('externalOrders')
          .doc(`bad-${Buffer.from(orderingUrl).toString('hex').slice(0, 24)}`)
          .set({
            fulfillment: 'external',
            schoolId: 'tw-demo-uni',
            cafeteriaId: 'cafeteria-1',
            orderingUrl,
          }),
      );
    }
    await assertFails(
      student
        .collection('schools')
        .doc('tw-demo-uni')
        .collection('cafeterias')
        .doc('cafeteria-1')
        .update({
          websiteUrl: 'https://evil.example',
          orderingUrl: 'https://evil.example/order',
        }),
    );
    await assertSucceeds(
      db
        .collection('schools')
        .doc('tw-demo-uni')
        .collection('cafeterias')
        .doc('cafeteria-1')
        .update({
          websiteUrl: 'HTTPS://shop.example',
          orderingUrl: 'HTTPS://shop.example/order',
          updatedAt: new Date(),
        }),
    );
    await assertSucceeds(
      student
        .collection('users')
        .doc('alice')
        .collection('schools')
        .doc('tw-demo-uni')
        .collection('externalOrders')
        .doc('click-https')
        .set({
          fulfillment: 'external',
          schoolId: 'tw-demo-uni',
          cafeteriaId: 'cafeteria-1',
          orderingUrl: 'HTTPS://shop.example/order',
        }),
    );
  });

  test('學生和別家店改不了別人的外連網址', async () => {
    await seedFirestore(async (db) => {
      // Both merchants are real active users; the second is still not this store's operator.
      await db.doc('users/merchant-1').set({ status: 'active' });
      await db.doc('users/merchant-2').set({ status: 'active' });
      await db
        .collection('schools')
        .doc('tw-demo-uni')
        .collection('cafeterias')
        .doc('cafeteria-1')
        .set({
          name: '第一餐廳',
          orderingEnabled: true,
          pilotStatus: 'live',
          websiteUrl: 'https://shop.example',
          orderingUrl: 'https://shop.example/order',
        });
      await db
        .collection('schools')
        .doc('tw-demo-uni')
        .collection('cafeterias')
        .doc('cafeteria-1')
        .collection('operators')
        .doc('merchant-1')
        .set({
          status: 'active',
          role: 'manager',
        });
      await db
        .collection('schools')
        .doc('tw-demo-uni')
        .collection('cafeterias')
        .doc('cafeteria-2')
        .set({
          name: '第二餐廳',
          orderingEnabled: true,
          pilotStatus: 'live',
        });
      await db
        .collection('schools')
        .doc('tw-demo-uni')
        .collection('cafeterias')
        .doc('cafeteria-2')
        .collection('operators')
        .doc('merchant-2')
        .set({
          status: 'active',
          role: 'staff',
        });
    });
    const student = testEnv.authenticatedContext('alice').firestore();
    const otherShop = testEnv.authenticatedContext('merchant-2').firestore();
    const owner = testEnv.authenticatedContext('merchant-1').firestore();
    await assertFails(
      student
        .collection('schools')
        .doc('tw-demo-uni')
        .collection('cafeterias')
        .doc('cafeteria-1')
        .update({
          websiteUrl: 'https://evil.example',
          orderingUrl: 'https://evil.example/order',
        }),
    );
    await assertFails(
      otherShop
        .collection('schools')
        .doc('tw-demo-uni')
        .collection('cafeterias')
        .doc('cafeteria-1')
        .update({
          websiteUrl: 'https://other.example',
          orderingUrl: 'https://other.example/order',
        }),
    );
    await assertSucceeds(
      owner
        .collection('schools')
        .doc('tw-demo-uni')
        .collection('cafeterias')
        .doc('cafeteria-1')
        .update({
          websiteUrl: 'https://shop.example/home',
          orderingUrl: 'https://shop.example/menu',
          updatedAt: new Date(),
        }),
    );
  });

  test("deny other cafeteria reads and require server writes even for administrators", async () => {
    await seedFirestore(async (db) => {
      await db.collection('schools').doc('tw-demo-uni').collection('members').doc('admin-1').set({
        role: 'admin',
        status: 'active',
      });
      await db
        .collection('schools')
        .doc('tw-demo-uni')
        .collection('cafeterias')
        .doc('cafeteria-1')
        .set({
          name: '第一餐廳',
          orderingEnabled: true,
          pilotStatus: 'live',
        });
      await db
        .collection('schools')
        .doc('tw-demo-uni')
        .collection('cafeterias')
        .doc('cafeteria-2')
        .set({
          name: '第二餐廳',
          orderingEnabled: true,
          pilotStatus: 'pilot',
        });
      await db
        .collection('schools')
        .doc('tw-demo-uni')
        .collection('cafeterias')
        .doc('cafeteria-2')
        .collection('operators')
        .doc('merchant-2')
        .set({
          status: 'active',
          role: 'staff',
        });
      await db.collection('schools').doc('tw-demo-uni').collection('orders').doc('order-2').set({
        userId: 'alice',
        schoolId: 'tw-demo-uni',
        cafeteriaId: 'cafeteria-1',
        status: 'pending',
      });
    });

    const operatorDb = testEnv.authenticatedContext('merchant-2').firestore();
    await assertFails(
      operatorDb.collection('schools').doc('tw-demo-uni').collection('orders').doc('order-2').get(),
    );

    const adminDb = testEnv.authenticatedContext('admin-1').firestore();
    await assertSucceeds(adminDb.collection('schools').doc('tw-demo-uni').collection('orders').doc('order-2').get());
    await assertFails(
      adminDb.collection('schools').doc('tw-demo-uni').collection('orders').doc('order-2').update({
        status: 'confirmed',
      }),
    );
  });

  test('本人既有訂單相容性：active、轉學生與缺少新欄位的舊帳號可讀取，停權與刪帳仍拒絕', async () => {
    const mirror = 'users/alice/schools/pu/orders/existing';
    const receipt = { userId: 'alice', schoolId: 'pu', status: 'confirmed', queueNumber: 7, createdAt: new Date() };
    await seedFirestore(async (db) => {
      await db.doc(mirror).set(receipt);
    });
    const db = testEnv.authenticatedContext('alice').firestore();
    for (const profile of [
      { status: 'active', schoolId: 'pu' },
      { status: 'active', schoolId: 'nthu', primarySchoolId: 'nthu' },
      { displayName: '舊帳號' },
    ]) {
      await seedFirestore(async (admin) => { await admin.doc('users/alice').set(profile); });
      const order = await assertSucceeds(db.doc(mirror).get());
      assert.equal(order.data().queueNumber, 7);
      await assertSucceeds(db.collection('users/alice/schools/pu/orders').orderBy('createdAt', 'desc').limit(30).get());
    }
    for (const accountState of [
      { accountDeletionInProgress: true },
      ...['deleted', 'disabled', 'suspended', 'inactive'].map((status) => ({ status })),
    ]) {
      await seedFirestore(async (admin) => { await admin.doc('users/alice').set(accountState); });
      await assertFails(db.doc(mirror).get());
      await assertFails(db.collection('users/alice/schools/pu/orders').orderBy('createdAt', 'desc').limit(30).get());
    }
    await seedFirestore(async (admin) => { await admin.doc('users/alice').set({ status: 'active' }); });
    assert.equal((await assertSucceeds(db.doc(mirror).get())).data().queueNumber, 7);
    await assertFails(testEnv.authenticatedContext('bob').firestore().doc(mirror).get());
  });

  test('prevent owners from forging canonical or mirrored order receipts, including cancellation writes', async () => {
    const canonical = 'schools/tw-demo-uni/orders/receipt';
    const mirror = 'users/alice/schools/tw-demo-uni/orders/receipt';
    const receipt = { userId: 'alice', schoolId: 'tw-demo-uni', cafeteriaId: 'cafe', requestId: 'attempt', total: 100, paymentStatus: 'pending', status: 'pending' };
    await seedFirestore(async (db) => {
      await db.doc(canonical).set(receipt);
      await db.doc(mirror).set(receipt);
    });
    const db = testEnv.authenticatedContext('alice').firestore();
    await assertSucceeds(db.doc(canonical).get());
    await assertSucceeds(db.doc(mirror).get());
    for (const path of [canonical, mirror]) {
      await assertFails(db.doc(path).update({ status: 'cancelled', total: 0, paymentStatus: 'paid' }));
      await assertFails(db.doc(path).update({ status: 'cancelled' }));
      await assertFails(db.doc(path).update({ requestId: 'new-attempt' }));
      await assertFails(db.doc(path).delete());
    }
    await assertFails(db.doc('users/alice/schools/tw-demo-uni/orders/forged').set(receipt));
    await assertFails(db.doc('_orderRequests/forged').set(receipt));
    await assertFails(testEnv.authenticatedContext('bob').firestore().doc(mirror).get());
  });

  test('店家即時監聽：只放行查自己這家店的單，別家、不帶店別、停用的店員、學生都查不到', async () => {
    const school = 'schools/tw-demo-uni';
    await seedFirestore(async (db) => {
      for (const uid of ['staff-a', 'staff-b', 'staff-off']) {
        await db.doc(`users/${uid}`).set({ status: 'active' });
      }
      await db.doc(`${school}/cafeterias/cafe-a`).set({ name: 'A' });
      await db.doc(`${school}/cafeterias/cafe-b`).set({ name: 'B' });
      await db.doc(`${school}/cafeterias/cafe-a/operators/staff-a`).set({ status: 'active', role: 'staff' });
      await db.doc(`${school}/cafeterias/cafe-a/operators/staff-off`).set({ status: 'inactive', role: 'staff' });
      await db.doc(`${school}/cafeterias/cafe-b/operators/staff-b`).set({ status: 'active', role: 'staff' });
      await db.doc(`${school}/orders/a1`).set({ userId: 'alice', cafeteriaId: 'cafe-a', status: 'pending' });
      await db.doc(`${school}/orders/a2`).set({ userId: 'bob', cafeteriaId: 'cafe-a', status: 'preparing' });
      await db.doc(`${school}/orders/b1`).set({ userId: 'alice', cafeteriaId: 'cafe-b', status: 'pending' });
    });
    const open = ['pending', 'confirmed', 'preparing', 'ready'];
    const listen = (uid, cafeteriaId) =>
      testEnv
        .authenticatedContext(uid)
        .firestore()
        .collection(`${school}/orders`)
        .where('cafeteriaId', '==', cafeteriaId)
        .where('status', 'in', open)
        .limit(100)
        .get();

    const mine = await assertSucceeds(listen('staff-a', 'cafe-a'));
    if (mine.docs.map((d) => d.id).sort().join() !== 'a1,a2') {
      throw new Error(`unexpected docs ${mine.docs.map((d) => d.id)}`);
    }
    await assertSucceeds(
      testEnv.authenticatedContext('staff-a').firestore().collection(`${school}/orders`).where('cafeteriaId', '==', 'cafe-a').limit(100).get(),
    );
    await assertFails(listen('staff-a', 'cafe-b'));
    await assertFails(listen('staff-b', 'cafe-a'));
    await assertFails(listen('staff-off', 'cafe-a'));
    await assertFails(listen('alice', 'cafe-a'));
    await assertFails(testEnv.unauthenticatedContext().firestore().collection(`${school}/orders`).where('cafeteriaId', '==', 'cafe-a').get());
    await assertFails(testEnv.authenticatedContext('staff-a').firestore().collection(`${school}/orders`).limit(100).get());
    await assertFails(testEnv.authenticatedContext('staff-a').firestore().doc(`${school}/orders/b1`).get());
  });

  test('學生 B 讀不到學生 A 的單：店家那份、自己的副本、舊的 /orders 都一樣', async () => {
    const school = 'schools/tw-demo-uni';
    const receipt = { userId: 'alice', schoolId: 'tw-demo-uni', cafeteriaId: 'cafe-a', status: 'pending', queueNumber: 7 };
    await seedFirestore(async (db) => {
      await db.doc(`${school}/orders/r1`).set(receipt);
      await db.doc('users/alice/schools/tw-demo-uni/orders/r1').set(receipt);
      await db.doc('orders/r1').set(receipt);
    });
    const alice = testEnv.authenticatedContext('alice').firestore();
    const bob = testEnv.authenticatedContext('bob').firestore();
    await assertSucceeds(alice.collection('users/alice/schools/tw-demo-uni/orders').orderBy('createdAt', 'desc').limit(30).get());
    await assertSucceeds(alice.collection(`${school}/orders`).where('userId', '==', 'alice').get());

    await assertFails(bob.doc(`${school}/orders/r1`).get());
    await assertFails(bob.doc('users/alice/schools/tw-demo-uni/orders/r1').get());
    await assertFails(bob.collection('users/alice/schools/tw-demo-uni/orders').orderBy('createdAt', 'desc').limit(30).get());
    await assertFails(bob.collection(`${school}/orders`).where('userId', '==', 'alice').get());
    await assertFails(bob.collection(`${school}/orders`).get());
    await assertFails(bob.doc('orders/r1').get());
    await assertFails(bob.collection('orders').where('userId', '==', 'alice').get());
    await assertFails(bob.collectionGroup('orders').where('userId', '==', 'alice').get());
  });

  describe('campus post authorship and votes', () => {
    const post = (uid) => testEnv.authenticatedContext(uid).firestore().doc('schools/pu/campusPosts/one');
    const fresh = { schoolId: 'pu', boardId: 'general', title: 'Notes', anonymous: false,
      authorUid: 'alice', createdAt: new Date(), likedBy: [], likes: 0 };
    beforeEach(async () => {
      await seedFirestore(async (admin) => {
        await admin.doc('schools/pu/boards/general').set({ mods: ['mod'] });
        for (const uid of ['alice', 'bob', 'mod']) {
          await admin.doc('schools/pu/members/' + uid).set({ status: 'active', role: 'member' });
        }
      });
    });

    test('creation cannot attribute likes to other students', async () => {
      await assertFails(post('alice').set({ ...fresh, likes: 1, likedBy: ['bob'] }));
      await assertSucceeds(post('alice').set(fresh));
    });

    test('school editors choose the signed-post policy and new publications follow the actual board', async () => {
      await seedFirestore(async (admin) => {
        await admin.doc('schools/pu/members/editor').set({ role: 'editor', status: 'active' });
      });
      const editor = testEnv.authenticatedContext('editor').firestore();
      const board = editor.doc('schools/pu/boards/general');
      const student = testEnv.authenticatedContext('alice').firestore();
      const { authorUid, ...fields } = fresh;
      const anonymous = { ...fields, anonymous: true, aliasSnapshot: '匿名同學' };
      const destination = (id) => student.doc('schools/pu/campusPosts/' + id);

      await assertSucceeds(destination('old-anonymous').set(anonymous));
      await assertFails(student.doc('schools/pu/boards/general').update({ requiresSignedPosts: true }));
      await assertFails(board.update({ requiresSignedPosts: 'yes' }));
      await assertSucceeds(board.update({ requiresSignedPosts: true }));
      await assertSucceeds(destination('old-anonymous').get());
      await assertFails(destination('anon').set(anonymous));
      await assertFails(destination('forged-policy').set({ ...anonymous, requiresSignedPosts: false }));
      await assertFails(destination('wrong-person').set({ ...fresh, authorUid: 'bob' }));
      await assertFails(destination('alias').set({ ...fresh, aliasSnapshot: '匿名同學' }));
      await assertFails(destination('unknown').set({ ...anonymous, boardId: 'missing' }));
      await assertSucceeds(destination('attributed').set(fresh));
      await assertSucceeds(board.update({ requiresSignedPosts: false }));
      await assertSucceeds(destination('optional').set(anonymous));
    });

    test('authors and moderators can edit content without changing public identity', async () => {
      await assertSucceeds(post('alice').set(fresh));
      for (const uid of ['alice', 'mod']) {
        await assertSucceeds(post(uid).update({ title: 'Edited by ' + uid }));
        for (const patch of [{ authorUid: 'bob' }, { schoolId: 'other' }, { anonymous: true }, { aliasSnapshot: 'bob' }]) {
          await assertFails(post(uid).update(patch));
        }
      }
      const reply = (uid) => post(uid).collection('replies').doc('one');
      await assertFails(reply('alice').set({ anonymous: 'false', authorUid: 'alice', content: 'Reply' }));
      await assertFails(reply('alice').set({ anonymous: false, authorUid: 'alice', schoolId: 'other', content: 'Reply' }));
      await assertSucceeds(reply('alice').set({ anonymous: false, authorUid: 'alice', content: 'Reply' }));
      for (const uid of ['alice', 'mod']) {
        await assertSucceeds(reply(uid).update({ content: 'Edited by ' + uid }));
        for (const patch of [{ authorUid: 'bob' }, { schoolId: 'other' }, { anonymous: true }, { aliasSnapshot: 'bob' }]) {
          await assertFails(reply(uid).update(patch));
        }
      }
      const anonymous = post('alice').parent.doc('anonymous');
      const { authorUid, ...unattributed } = fresh;
      await assertSucceeds(anonymous.set({ ...unattributed, anonymous: true, aliasSnapshot: '匿名同學' }));
      const moderated = post('mod').parent.doc('anonymous');
      await assertSucceeds(moderated.update({ title: 'Updated' }));
      await assertFails(moderated.update({ authorUid: 'bob' }));
      await assertSucceeds(moderated.delete());
    });

    test('adding or removing a like cannot swap another voter', async () => {
      await assertSucceeds(post('alice').set(fresh));
      await assertSucceeds(post('mod').update({ likes: 1, likedBy: ['mod'] }));
      await assertFails(post('bob').update({ likes: 2, likedBy: ['alice', 'bob'] }));
      await assertSucceeds(post('bob').update({ likes: 2, likedBy: ['mod', 'bob'] }));
      await assertFails(post('bob').update({ likes: 1, likedBy: ['alice'] }));
      await assertSucceeds(post('bob').update({ likes: 1, likedBy: ['mod'] }));
    });

    test('post owners and moderators cannot bypass vote checks through content edits', async () => {
      await assertSucceeds(post('alice').set(fresh));
      for (const uid of ['alice', 'mod']) {
        await assertFails(post(uid).update({ title: 'Edited', likes: 20, likedBy: ['bob'] }));
        await assertFails(post(uid).update({ likedBy: ['bob'] }));
      }
      await assertSucceeds(post('alice').update({ likes: 1, likedBy: ['alice'] }));
    });
  });

  test('deny group post impersonation on create', async () => {
    await seedFirestore(async (db) => {
      await db.collection('groups').doc('group-1').set({ schoolId: 'tw-demo-uni' });
      await db.collection('groups').doc('group-1').collection('members').doc('alice').set({
        role: 'student',
        status: 'active',
      });
    });

    const db = testEnv.authenticatedContext('alice').firestore();
    await assertFails(
      db.collection('groups').doc('group-1').collection('posts').doc('post-1').set({
        title: 'Impersonated post',
        body: 'This should fail',
        authorId: 'bob',
        kind: 'discussion',
      }),
    );
  });

  describe('group discussion edits', () => {
    const postPath = 'groups/course/posts/first';
    const commentPath = postPath + '/comments/first';
    beforeEach(async () => {
      await seedFirestore(async (db) => {
        await db.doc('groups/course').set({ schoolId: 'pu' });
        for (const [uid, role] of [['alice', 'member'], ['teacher', 'instructor']]) {
          await db.doc('schools/pu/members/' + uid).set({ status: 'active' });
          await db.doc('groups/course/members/' + uid).set({ status: 'active', role });
        }
      });
      const db = testEnv.authenticatedContext('alice').firestore();
      await assertSucceeds(db.doc(postPath).set({
        authorId: 'alice', kind: 'post', title: 'Lecture notes',
        published: true, status: 'published', deleted: false, deletedAt: null,
      }));
      await assertSucceeds(db.doc(commentPath).set({ authorId: 'alice', body: 'Page two' }));
    });


    test('an active course member can confirm a new publication ID and read a locked discussion without replying', async () => {
      const alice = testEnv.authenticatedContext('alice').firestore();
      const outsider = testEnv.authenticatedContext('outsider').firestore();
      const fresh = alice.doc('groups/course/posts/new-intent');
      const snapshot = await assertSucceeds(fresh.get());
      assert.equal(snapshot.exists, false);
      await assertFails(outsider.doc('groups/course/posts/new-intent').get());
      await seedFirestore(db => db.doc(postPath).update({ locked: true }));
      await assertSucceeds(alice.doc(commentPath).get());
      await assertFails(alice.doc(postPath).update({ locked: false }));
      await assertFails(alice.doc(postPath + '/comments/blocked').set({ authorId: 'alice', body: 'after lock' }));
    });

    test('non-manager post GET and LIST exclude withdrawn parents while normal published feeds remain queryable', async () => {
      const bob = testEnv.authenticatedContext('bob').firestore();
      const alice = testEnv.authenticatedContext('alice').firestore();
      const teacher = testEnv.authenticatedContext('teacher').firestore();
      const posts = 'groups/course/posts';
      await seedFirestore(async (admin) => {
        await admin.doc('groups/course/members/bob').set({ status: 'active', role: 'member' });
        await admin.doc('schools/pu/members/bob').set({ status: 'active' });
        await admin.doc(posts + '/visible').set({
          authorId: 'alice', kind: 'post', title: 'Published',
          published: true, status: 'published', deleted: false, deletedAt: null,
          createdAt: new Date('2026-11-16T00:00:00Z'),
        });
        await admin.doc(posts + '/hidden').set({
          authorId: 'alice', kind: 'post', title: 'Moderated',
          published: true, status: 'archived', deleted: false, deletedAt: null,
          createdAt: new Date('2026-11-15T00:00:00Z'),
        });
      });
      // Historical posts without visibility metadata remain readable by members.
      await seedFirestore((admin) => admin.doc(postPath).set({
        authorId: 'alice', kind: 'post', title: 'Legacy lecture notes',
      }));
      const visible = bob.collection(posts)
        .where('published', '==', true)
        .where('status', '==', 'published')
        .where('deleted', '==', false)
        .where('deletedAt', '==', null)
        .orderBy('createdAt', 'desc').limit(50);
      const page = await assertSucceeds(visible.get());
      assert.deepEqual(page.docs.map((entry) => entry.id), ['visible']);
      await assertFails(bob.collection(posts).get());
      await assertFails(bob.collection(posts).where('published', '==', true).get());
      await assertSucceeds(teacher.collection(posts).get());
      await assertSucceeds(bob.doc(posts + '/visible').get({ source: 'server' }));
      // Missing fields retain the historical member read path.
      await assertSucceeds(bob.doc(postPath).get({ source: 'server' }));
      await assertSucceeds(alice.doc(postPath).get({ source: 'server' }));
      await assertSucceeds(teacher.doc(postPath).get({ source: 'server' }));

      for (const changed of [
        { published: false, status: 'published', deleted: false, deletedAt: null },
        ...['draft', 'scheduled', 'pending', 'unpublished', 'archived', 'cancelled', 'canceled', 'deleted']
          .map((status) => ({ published: true, status, deleted: false, deletedAt: null })),
        { published: true, status: 'published', deleted: true, deletedAt: null },
        { published: true, status: 'published', deleted: false, deletedAt: new Date('2026-11-16T01:00:00Z') },
      ]) {
        await seedFirestore((admin) => admin.doc(posts + '/hidden').update(changed));
        await assertFails(bob.doc(posts + '/hidden').get({ source: 'server' }));
        await assertSucceeds(alice.doc(posts + '/hidden').get({ source: 'server' }));
        await assertSucceeds(teacher.doc(posts + '/hidden').get({ source: 'server' }));
        const safePage = await assertSucceeds(visible.get());
        assert.deepEqual(safePage.docs.map((entry) => entry.id), ['visible']);
      }
      // Same SDK client/context cannot reuse cached membership after revocation.
      await seedFirestore((admin) => admin.doc('groups/course/members/bob').update({ status: 'removed' }));
      await assertFails(visible.get());
      await assertFails(bob.doc(posts + '/visible').get({ source: 'server' }));
      await seedFirestore((admin) => admin.doc('groups/course/members/bob').update({ status: 'active' }));
      await seedFirestore((admin) => admin.doc('schools/pu/members/bob').update({ status: 'removed' }));
      await assertFails(visible.get());
      await seedFirestore((admin) => admin.doc('schools/pu/members/bob').update({ status: 'active' }));
      await assertSucceeds(visible.get());
      await seedFirestore((admin) => admin.doc('groups/course').update({ schoolId: 'other' }));
      await assertFails(visible.get());
    });

    test('a member cannot promote their post to an announcement', async () => {
      const post = testEnv.authenticatedContext('alice').firestore().doc(postPath);
      await assertSucceeds(post.update({ title: 'Revised lecture notes' }));
      await assertFails(post.update({ kind: 'announcement' }));
      const teacher = testEnv.authenticatedContext('teacher').firestore().doc(postPath);
      await assertSucceeds(teacher.update({ kind: 'announcement' }));
      await assertFails(post.update({ title: 'Class cancelled' }));
      await assertFails(post.delete());
    });

    test('manager-withdrawn group posts cannot be resurrected by authors through SDK', async () => {
      const author = testEnv.authenticatedContext('alice').firestore().doc(postPath);
      const teacher = testEnv.authenticatedContext('teacher').firestore().doc(postPath);
      const crossSchool = testEnv.authenticatedContext('mallory').firestore().doc(postPath);
      await seedFirestore(async (admin) => {
        await admin.doc('groups/course/members/mallory').set({ status: 'active', role: 'member' });
        await admin.doc('schools/other/members/mallory').set({ status: 'active' });
      });
      // A server/manager can withdraw an existing post. The author must not
      // use a stale SDK session to clear deletion markers or rewrite it.
      for (const withdrawn of [
        { deleted: true, deletedAt: new Date('2026-11-06T12:00:00Z') },
        { status: 'deleted' },
        { status: 'cancelled' },
        { status: 'canceled' },
      ]) {
        await seedFirestore((admin) => admin.doc(postPath).set({
          authorId: 'alice', kind: 'post', title: 'Removed by moderator',
          published: true, deleted: false, deletedAt: null, status: 'published',
          ...withdrawn,
        }));
        await assertFails(author.update({ title: 'Quietly restored' }));
        await assertFails(author.update({
          deleted: false, deletedAt: null, status: 'published', title: 'Replayed restore',
        }));
        await assertFails(crossSchool.update({ title: 'Cross-school restore' }));
        // An active instructor can explicitly review and restore the post.
        await assertSucceeds(teacher.update({
          deleted: false, deletedAt: null, status: 'published', title: 'Teacher restored',
        }));
        await assertSucceeds(author.update({ title: 'Ordinary author edit after restoration' }));
      }
      // Reusing the same authenticated context after a group revocation must fail.
      await seedFirestore((admin) =>
        admin.doc('groups/course/members/alice').update({ status: 'removed' }));
      await assertFails(author.update({ title: 'Revoked author replay' }));
    });

    test('group post client writes cannot impersonate server AI provenance', async () => {
      const postFor = (uid) =>
        testEnv.authenticatedContext(uid).firestore().doc('groups/course/posts/ai-provenance');
      const author = postFor('alice');
      const teacher = postFor('teacher');
      const outsider = postFor('mallory');
      await seedFirestore(async (admin) => {
        await admin.doc('groups/course/members/mallory').set({ status: 'active', role: 'member' });
        await admin.doc('schools/other/members/mallory').set({ status: 'active' });
      });
      const ordinary = { authorId: 'alice', kind: 'question', title: 'Real student question' };
      for (const forged of [
        { ...ordinary, assistantReply: { status: 'done' } },
        { ...ordinary, isAI: true },
        { ...ordinary, isAI: 'true' },
        { ...ordinary, generatedBy: 'server' },
        { ...ordinary, authorName: '助理回覆' },
      ]) {
        await assertFails(author.set(forged));
      }
      await assertSucceeds(author.set({ ...ordinary, authorName: 'Alice', isAI: false }));
      for (const forged of [
        { isAI: true },
        { isAI: 'true' },
        { generatedBy: 'server' },
        { authorName: '助理回覆' },
        { assistantReply: { status: 'done' } },
      ]) {
        await assertFails(author.update(forged));
      }
      await assertFails(teacher.update({ generatedBy: 'server' }));
      await assertFails(teacher.update({ authorName: '助理回覆' }));
      await assertFails(outsider.update({ title: 'Cross-school' }));
      await assertSucceeds(author.update({ title: 'Student edit' }));
      await assertSucceeds(teacher.update({ title: 'Instructor moderation' }));
      // Replaying old grants must not restore access after group revocation.
      await seedFirestore((admin) =>
        admin.doc('groups/course/members/alice').update({ status: 'removed' }));
      await assertFails(author.update({ title: 'After revocation' }));
    });

    test('legacy ordinary authors may delete without visibility fields while managers retain draft deletion', async () => {
      const base = 'groups/course/posts/';
      await seedFirestore(async (admin) => {
        await admin.doc('users/bob').set({ status: 'active' });
        await admin.doc('schools/pu/members/bob').set({ status: 'active' });
        await admin.doc('groups/course/members/bob').set({ status: 'active', role: 'member' });
        await admin.doc(base + 'old').set({ authorId: 'alice', body: '歷史貼文' });
        await admin.doc(base + 'news').set({ authorId: 'teacher', kind: 'announcement' });
        await admin.doc(base + 'held').set({ authorId: 'alice', status: 'draft' });
      });
      const author = testEnv.authenticatedContext('alice').firestore();
      const peer = testEnv.authenticatedContext('bob').firestore();
      const manager = testEnv.authenticatedContext('teacher').firestore();
      await assertFails(peer.doc(base + 'old').delete());
      await assertFails(author.doc(base + 'news').delete());
      await assertFails(peer.doc(base + 'news').delete());
      await assertSucceeds(author.doc(base + 'old').delete());
      await assertFails(author.doc(base + 'held').delete());
      await assertSucceeds(manager.doc(base + 'held').delete());
    });

    test('legacy published authors may delete while publication and voting still require review', async () => {
      const legacy = 'groups/course/posts/legacy-unclassified';
      await seedFirestore(async (admin) => {
        await admin.doc('users/bob').set({ status: 'active', schoolId: 'pu' });
        await admin.doc('schools/pu/members/bob').set({ status: 'active' });
        await admin.doc('groups/course/members/bob').set({ status: 'active', role: 'member' });
        await admin.doc(legacy).set({
          authorId: 'alice', kind: 'post', status: 'published', title: 'Legacy post',
          likedBy: [], likes: 0,
        });
      });
      const author = testEnv.authenticatedContext('alice').firestore().doc(legacy);
      const member = testEnv.authenticatedContext('bob').firestore().doc(legacy);
      const manager = testEnv.authenticatedContext('teacher').firestore().doc(legacy);
      const crossSchool = testEnv.authenticatedContext('mallory').firestore().doc(legacy);
      await assertSucceeds(author.get({ source: 'server' }));
      await assertSucceeds(member.get({ source: 'server' }));
      await assertFails(member.update({ likedBy: ['bob'], likes: 1 }));
      await assertFails(crossSchool.update({ likedBy: ['mallory'], likes: 1 }));
      // Previous default-value equality permitted this unauthorized
      // publication of an unclassified legacy parent post.
      await assertFails(author.update({ published: true, deleted: false, deletedAt: null }));
      await assertFails(member.delete());
      await assertSucceeds(author.delete());
      await seedFirestore(admin => admin.doc(legacy).set({
        authorId: 'alice', kind: 'post', status: 'published', title: 'Legacy post', likedBy: [], likes: 0,
      }));
      await assertSucceeds(author.update({ title: 'Legacy text correction' }));
      // The actual manager may classify/restore the old post deliberately.
      await assertSucceeds(manager.update({
        published: true, status: 'published', deleted: false, deletedAt: null,
      }));
      await assertSucceeds(member.get({ source: 'server' }));
      await assertSucceeds(member.update({ likedBy: ['bob'], likes: 1 }));
      // Reusing a previously authorized SDK after moderation or membership
      // revocation must not permit reaction replay or deletion.
      await seedFirestore((admin) => admin.doc(legacy).update({ status: 'archived' }));
      await assertFails(member.update({ likedBy: [], likes: 0 }));
      await assertFails(author.delete());
      await assertFails(author.update({ status: 'published' }));
      await assertSucceeds(manager.update({ status: 'published' }));
      await seedFirestore((admin) => admin.doc('groups/course/members/bob').update({ status: 'removed' }));
      await assertFails(member.get({ source: 'server' }));
      await assertFails(member.update({ likedBy: [], likes: 0 }));
    });

    test('group post votes cannot forge other members and reject withdrawn or revoked users', async () => {
      const postFor = (uid) => testEnv.authenticatedContext(uid).firestore().doc(postPath);
      await seedFirestore(async (admin) => {
        for (const uid of ['bob', 'charlie']) {
          await admin.doc('groups/course/members/' + uid).set({ status: 'active', role: 'member' });
          await admin.doc('schools/pu/members/' + uid).set({ status: 'active' });
        }
        // An active group receipt from another school cannot grant campus access.
        await admin.doc('groups/course/members/mallory').set({ status: 'active', role: 'member' });
        await admin.doc('schools/other/members/mallory').set({ status: 'active' });
      });
      const author = postFor('alice');
      const teacher = postFor('teacher');
      const member = postFor('bob');
      const peer = postFor('charlie');
      const outsider = postFor('mallory');

      const fresh = (id) => testEnv.authenticatedContext(id).firestore().doc('groups/course/posts/forged');
      await assertFails(fresh('alice').set({
        authorId: 'alice', kind: 'post', title: 'Minted at creation', likedBy: ['bob'], likes: 300,
      }));
      await assertFails(fresh('teacher').set({
        authorId: 'teacher', kind: 'announcement', title: 'Minted by manager',
        likedBy: ['alice'], likes: 1,
      }));
      await assertSucceeds(fresh('alice').set({
        authorId: 'alice', kind: 'post', title: 'Legitimate new post', likedBy: [], likes: 0,
      }));

      // Old rules permitted post authors/managers to set arbitrary likedBy/count
      // while rejecting an ordinary member's legitimate vote.
      await assertFails(author.update({ likedBy: ['charlie'], likes: 500 }));
      await assertFails(teacher.update({ likedBy: ['bob'], likes: 1 }));
      await assertFails(outsider.update({ likedBy: ['mallory'], likes: 1 }));
      await assertSucceeds(member.update({ likedBy: ['bob'], likes: 1 }));
      await assertFails(member.update({ likedBy: ['bob', 'charlie'], likes: 2 }));
      await assertFails(peer.update({ likedBy: ['alice'], likes: 10 }));
      await assertFails(member.update({ title: 'Peer rewrote the post' }));
      await assertFails(member.update({ title: 'Vote hides an edit', likedBy: [], likes: 0 }));
      await assertSucceeds(author.update({ title: 'Author content edit' }));
      await assertSucceeds(teacher.update({ title: 'Moderator content edit' }));
      await assertSucceeds(peer.update({ likedBy: ['bob', 'charlie'], likes: 2 }));
      await assertFails(author.update({ title: 'Vote forged in content edit', likedBy: [], likes: 0 }));
      await assertSucceeds(member.update({ likedBy: ['charlie'], likes: 1 }));

      // No new reactions are accepted after withdrawal, even with a known ID.
      await seedFirestore((admin) => admin.doc(postPath).update({ published: false, status: 'draft' }));
      await assertFails(member.update({ likedBy: ['charlie', 'bob'], likes: 2 }));
      await seedFirestore((admin) => admin.doc(postPath).update({ published: true, status: 'published' }));
      await assertSucceeds(member.update({ likedBy: ['charlie', 'bob'], likes: 2 }));
      await seedFirestore((admin) => admin.doc('groups/course/members/bob').update({ status: 'removed' }));
      await assertFails(member.update({ likedBy: ['charlie'], likes: 1 }));
      await seedFirestore((admin) => admin.doc('groups/course/members/bob').update({ status: 'active' }));
      await seedFirestore((admin) => admin.doc('schools/pu/members/bob').update({ status: 'removed' }));
      await assertFails(member.update({ likedBy: ['charlie'], likes: 1 }));
    });

    test('unpublished, withdrawn and deleted group posts do not expose nested comments', async () => {
      const alice = testEnv.authenticatedContext('alice').firestore();
      const teacher = testEnv.authenticatedContext('teacher').firestore();
      const bob = testEnv.authenticatedContext('bob').firestore();
      const commentCollection = 'groups/course/posts/first/comments';
      await seedFirestore(async (admin) => {
        await admin.doc('groups/course/members/bob').set({ status: 'active', role: 'member' });
        await admin.doc('schools/pu/members/bob').set({ status: 'active' });
      });

      // Existing members retain GET and LIST access to historical comments.
      await seedFirestore((admin) => admin.doc(postPath).set({
        authorId: 'alice', kind: 'post', title: 'Legacy published post',
      }));
      await assertSucceeds(teacher.doc(commentPath).get({ source: 'server' }));
      await assertSucceeds(teacher.collection(commentCollection).get());
      await assertSucceeds(bob.doc(commentPath).get({ source: 'server' }));
      await assertSucceeds(bob.collection(commentCollection).get());
      await assertSucceeds(alice.doc(commentPath).get({ source: 'server' }));
      // Explicit server-reviewed publication restores normal member access.
      await seedFirestore((admin) => admin.doc(postPath).update({
        published: true, status: 'published', deleted: false, deletedAt: null,
      }));
      await assertSucceeds(teacher.doc(commentPath).get({ source: 'server' }));
      await assertSucceeds(teacher.collection(commentCollection).get());
      const peerComment = bob.doc(commentCollection + '/bob-review');
      await assertSucceeds(peerComment.set({ authorId: 'bob', body: 'Before withdrawal' }));
      for (const state of [
        { published: false, status: 'draft' },
        ...['scheduled', 'pending', 'unpublished', 'archived', 'cancelled', 'canceled', 'deleted']
          .map((status) => ({ published: true, status })),
        { published: true, status: 'published', deleted: true },
        { published: true, status: 'published', deleted: false, deletedAt: new Date() },
      ]) {
        await seedFirestore((admin) => admin.doc(postPath).update({
          published: true, status: 'published', deleted: false, deletedAt: null, ...state,
        }));
        await assertFails(teacher.doc(commentPath).get({ source: 'server' }));
        await assertFails(teacher.collection(commentCollection).get());
        await assertFails(bob.doc(commentPath).get({ source: 'server' }));
        await assertFails(bob.doc(commentCollection + '/new').set({ authorId: 'bob', body: 'Must not reply' }));
        // Writes do not inherit read restrictions: enforce withdrawal on each
        // comment mutation, even when the actor knows a document path.
        await assertFails(teacher.doc(commentPath).update({ body: 'Moderator cannot edit withdrawn replies' }));
        await assertFails(teacher.doc(commentPath).delete());
        await assertFails(peerComment.update({ body: 'Peer cannot edit withdrawn replies' }));
        await assertFails(peerComment.delete());
        await assertSucceeds(alice.doc(commentPath).get({ source: 'server' }));
        await assertSucceeds(alice.doc(commentPath).update({ body: 'Author draft preview' }));
      }
      // Re-publication restores ordinary member access; a later withdrawal
      // revokes it again at the Firestore rules boundary.
      await seedFirestore((admin) => admin.doc(postPath).update({
        published: true, status: 'published', deleted: false, deletedAt: null,
      }));
      await assertSucceeds(teacher.doc(commentPath).get({ source: 'server' }));
      await assertSucceeds(bob.doc(commentCollection + '/new').set({ authorId: 'bob', body: 'Published' }));
      await assertSucceeds(teacher.doc(commentPath).update({ body: 'Moderator after publication' }));
      await assertSucceeds(peerComment.update({ body: 'Peer after publication' }));
      await seedFirestore((admin) => admin.doc(postPath).update({ status: 'archived' }));
      await assertFails(bob.doc(commentCollection + '/new').get({ source: 'server' }));
      await assertFails(teacher.doc(commentPath).update({ body: 'Replay after withdrawal' }));
      await assertFails(peerComment.delete());
      await seedFirestore((admin) => admin.doc('schools/pu/members/alice').update({ status: 'removed' }));
      await assertFails(alice.doc(commentPath).get({ source: 'server' }));
      await assertFails(alice.doc(commentPath).update({ body: 'After school revocation' }));
      // Deleting the parent should also fail closed for remaining comments.
      await seedFirestore((admin) => admin.doc(postPath).delete());
      await assertFails(teacher.doc(commentPath).update({ body: 'Orphaned reply' }));
      await assertFails(peerComment.delete());
    });

    test('group comment clients cannot pre-mark answers, forge votes or store oversized bodies', async () => {
      const alice = testEnv.authenticatedContext('alice').firestore();
      const teacher = testEnv.authenticatedContext('teacher').firestore();
      const path = 'groups/course/posts/first/comments/new-comment';
      const comment = alice.doc(path);
      const normal = { authorId: 'alice', body: 'Page three', likedBy: [], likeCount: 0 };

      for (const invalid of [
        { ...normal, body: '' },
        { ...normal, body: 42 },
        { ...normal, body: 'x'.repeat(5001) },
        { ...normal, isAnswer: true },
        { ...normal, likeCount: 10 },
        { ...normal, likedBy: ['teacher'] },
      ]) {
        await assertFails(comment.set(invalid));
      }
      await assertSucceeds(comment.set(normal));
      await assertFails(comment.update({ isAnswer: true }));
      await assertFails(comment.update({ body: 'x'.repeat(5001) }));
      await assertFails(comment.update({ body: 42 }));
      await assertSucceeds(comment.update({ body: 'Edited ordinary reply' }));
      await assertSucceeds(teacher.doc(path).update({ isAnswer: true }));
      await assertSucceeds(comment.update({ body: 'Edited after instructor approval' }));

      // An old signed-in user loses the same editing privileges on revocation.
      await seedFirestore((admin) => admin.doc('groups/course/members/alice').update({ status: 'removed' }));
      await assertFails(comment.update({ body: 'Replay after revocation' }));
    });

    test('comment ownership is independent of parent post ownership, including votes and revocation', async () => {
      const owner = testEnv.authenticatedContext('alice').firestore();
      const commenter = testEnv.authenticatedContext('bob').firestore();
      const peer = testEnv.authenticatedContext('charlie').firestore();
      const outsider = testEnv.authenticatedContext('mallory').firestore();
      const moderator = testEnv.authenticatedContext('teacher').firestore();
      const replyPath = postPath + '/comments/bobs-reply';
      await seedFirestore(async (admin) => {
        for (const uid of ['bob', 'charlie']) {
          await admin.doc('schools/pu/members/' + uid).set({ status: 'active' });
          await admin.doc('groups/course/members/' + uid).set({ status: 'active', role: 'member' });
        }
        // A cross-school account must not inherit access from a forged group membership.
        await admin.doc('schools/other/members/mallory').set({ status: 'active' });
        await admin.doc('groups/course/members/mallory').set({ status: 'active', role: 'member' });
        await admin.doc(replyPath).set({ authorId: 'bob', body: 'Original reply', likedBy: [], likeCount: 0 });
      });

      // Alice owns the post, not Bob's reply: she may not rewrite or delete his words.
      await assertFails(owner.doc(replyPath).update({ body: 'Forged as Bob' }));
      await assertFails(owner.doc(replyPath).delete());
      await assertFails(peer.doc(replyPath).update({ body: 'Peer impersonation' }));
      await assertFails(peer.doc(replyPath).delete());
      await assertFails(outsider.doc(replyPath).update({ body: 'Cross-school edit' }));
      await assertFails(outsider.doc(replyPath).delete());

      await assertSucceeds(commenter.doc(replyPath).update({ body: 'Bob edited his reply' }));
      await assertFails(commenter.doc(commentPath).update({ body: 'Bob rewrote Alice' }));
      // Reacting to another member's comment must not grant permission to edit it.
      await assertSucceeds(commenter.doc(commentPath).update({ likedBy: ['bob'], likeCount: 1 }));
      await assertFails(commenter.doc(commentPath).update({ likedBy: ['bob', 'charlie'], likeCount: 2 }));
      await assertFails(commenter.doc(commentPath).update({ body: 'Disguised as a vote', likedBy: [], likeCount: 0 }));
      await assertSucceeds(commenter.doc(commentPath).update({ likedBy: [], likeCount: 0 }));
      await assertSucceeds(moderator.doc(replyPath).update({ body: 'Instructor moderation' }));

      // A previously authorized client cannot replay changes after membership removal.
      await seedFirestore((admin) => admin.doc('groups/course/members/bob').update({ status: 'removed' }));
      await assertFails(commenter.doc(replyPath).update({ body: 'Replay after removal' }));
      await assertFails(commenter.doc(commentPath).update({ likedBy: ['bob'], likeCount: 1 }));
      await seedFirestore((admin) => admin.doc('groups/course/members/bob').update({ status: 'active' }));
      // Revocation by withdrawing the parent also blocks deletion by the reply owner.
      await seedFirestore((admin) => admin.doc(postPath).update({ status: 'archived' }));
      await assertFails(commenter.doc(replyPath).delete());
      await seedFirestore((admin) => admin.doc(postPath).update({ status: 'published', published: true }));
      await assertSucceeds(commenter.doc(replyPath).delete());
    });

    test('editing cannot transfer authorship', async () => {
      const post = testEnv.authenticatedContext('alice').firestore().doc(postPath);
      await assertFails(post.update({ authorId: 'teacher' }));
      const comment = testEnv.authenticatedContext('teacher').firestore().doc(commentPath);
      await assertSucceeds(comment.update({ body: 'Moderated' }));
      await assertFails(comment.update({ authorId: 'teacher' }));
    });

    for (const membership of ['groups/course/members/alice', 'schools/pu/members/alice']) {
      test('revoking ' + membership + ' ends edits and deletes on existing posts and comments', async () => {
        const db = testEnv.authenticatedContext('alice').firestore();
        await seedFirestore((admin) => admin.doc(membership).update({ status: 'inactive' }));
        for (const target of [postPath, commentPath]) {
          await assertFails(db.doc(target).update({ body: 'Changed after revocation' }));
          await assertFails(db.doc(target).delete());
        }
      });
    }
  });

  test('deny group comment impersonation on create', async () => {
    await seedFirestore(async (db) => {
      await db.collection('groups').doc('group-1').set({ schoolId: 'tw-demo-uni' });
      await db.collection('groups').doc('group-1').collection('members').doc('alice').set({
        role: 'student',
        status: 'active',
      });
      await db
        .collection('groups')
        .doc('group-1')
        .collection('posts')
        .doc('post-1')
        .set({
          title: 'Post',
          body: 'Body',
          authorId: 'alice',
        });
    });

    const db = testEnv.authenticatedContext('alice').firestore();
    await assertFails(
      db
        .collection('groups')
        .doc('group-1')
        .collection('posts')
        .doc('post-1')
        .collection('comments')
        .doc('comment-1')
        .set({
          body: 'Impersonated comment',
          authorId: 'bob',
        }),
    );
  });

  test('classroom questions accept only the current member’s own vote', async () => {
    const { arrayRemove, arrayUnion, increment } = require('firebase/firestore');
    await seedFirestore(async (admin) => {
      await admin.doc('groups/course/liveSessions/current').set({ schemaVersion: 2, active: true });
      await admin.doc('groups/course').set({ schoolId: 'pu' });
      for (const [uid, role] of [['alice', 'member'], ['bob', 'member'], ['teacher', 'instructor']]) {
        await admin.doc('groups/course/members/' + uid).set({ status: 'active', role });
        await admin.doc('schools/pu/members/' + uid).set({ status: 'active' });
      }
    });
    const question = (uid) => testEnv.authenticatedContext(uid).firestore().doc('groups/course/liveSessions/current/questions/one');
    const fresh = { authorId: 'alice', text: 'Page two?', createdAt: new Date(), answered: false, upvotes: 0, upvotedBy: [] };
    await assertFails(question('alice').set({ ...fresh, upvotes: 2, upvotedBy: ['bob', 'teacher'] }));
    await assertFails(question('alice').set({ ...fresh, answered: true }));
    await assertSucceeds(question('alice').set(fresh));
    const bob = question('bob');
    await assertFails(bob.update({ authorId: 'bob' }));
    await assertFails(bob.update({ answered: true }));
    await assertFails(bob.update({ upvotes: 1, upvotedBy: ['teacher'] }));
    await assertSucceeds(bob.update({ upvotes: increment(1), upvotedBy: arrayUnion('bob') }));
    await assertFails(question('alice').update({ upvotes: 2, upvotedBy: ['teacher', 'alice'] }));
    await assertFails(bob.update({ upvotes: 99, upvotedBy: ['bob'] }));
    await assertSucceeds(question('teacher').update({ answered: true }));
    await assertSucceeds(bob.update({ upvotes: increment(-1), upvotedBy: arrayRemove('bob') }));
    for (const state of [{ schemaVersion: 2, active: false }, { active: true }, null]) {
      await seedFirestore(async (admin) => {
        const session = admin.doc('groups/course/liveSessions/current');
        if (state) await session.set(state);
        else await session.delete();
      });
      await assertFails(bob.update({ upvotes: increment(1), upvotedBy: arrayUnion('bob') }));
      await assertFails(bob.parent.doc('new').set({ ...fresh, authorId: 'bob' }));
      const moderate = question('teacher').update({ answered: false });
      if (state?.schemaVersion === 2) await assertSucceeds(moderate);
      else await assertFails(moderate);
    }
  });

  test('deny live question impersonation on create', async () => {
    await seedFirestore(async (db) => {
      await db.collection('groups').doc('group-1').set({ schoolId: 'tw-demo-uni' });
      await db.collection('groups').doc('group-1').collection('members').doc('alice').set({
        role: 'student',
        status: 'active',
      });
      await db
        .collection('groups')
        .doc('group-1')
        .collection('liveSessions')
        .doc('session-1')
        .set({
          active: true,
          teacherId: 'teacher-1',
        });
    });

    const db = testEnv.authenticatedContext('alice').firestore();
    await assertFails(
      db
        .collection('groups')
        .doc('group-1')
        .collection('liveSessions')
        .doc('session-1')
        .collection('questions')
        .doc('question-1')
        .set({
          text: 'Impersonated question',
          authorId: 'bob',
          answered: false,
        }),
    );
  });

  test('deny students from directly writing attendance records', async () => {
    await seedFirestore(async (db) => {
      await db.collection('groups').doc('group-1').set({ schoolId: 'tw-demo-uni' });
      await db.collection('groups').doc('group-1').collection('members').doc('alice').set({
        role: 'student',
        status: 'active',
      });
      await db
        .collection('groups')
        .doc('group-1')
        .collection('attendanceSessions')
        .doc('session-1')
        .set({
          active: true,
          teacherId: 'teacher-1',
        });
    });

    const db = testEnv.authenticatedContext('alice').firestore();
    await assertFails(
      db
        .collection('groups')
        .doc('group-1')
        .collection('attendanceSessions')
        .doc('session-1')
        .collection('attendanceRecords')
        .doc('alice')
        .set({
          uid: 'alice',
          status: 'present',
        }),
    );
  });

  test('only active instructors may read immutable attendance corrections', async () => {
    await seedFirestore(async (db) => {
      const group = db.collection('groups').doc('group-1');
      await group.set({ schoolId: 'tw-demo-uni', type: 'course' });
      await db.collection('schools').doc('tw-demo-uni').collection('members').doc('teacher').set({
        role: 'faculty', status: 'active',
      });
      await db.collection('schools').doc('tw-demo-uni').collection('members').doc('alice').set({
        role: 'student', status: 'active',
      });
            await group.collection('members').doc('teacher').set({
        role: 'instructor', status: 'active',
      });
      await group.collection('members').doc('alice').set({
        role: 'member', status: 'active',
      });
      await group.collection('attendanceSessions').doc('session-1').set({
        active: false, schemaVersion: 2,
      });
      await group
        .collection('attendanceSessions').doc('session-1')
        .collection('attendanceCorrections').doc('change-1').set({
          teacherUid: 'teacher',
          studentUid: 'alice',
          previousStatus: null,
          nextStatus: 'absent',
          reason: '授課教師現場核實缺席',
        });
    });

    const path = 'groups/group-1/attendanceSessions/session-1/attendanceCorrections/change-1';
    const teacher = testEnv.authenticatedContext('teacher').firestore();
    const student = testEnv.authenticatedContext('alice').firestore();
    const outsider = testEnv.authenticatedContext('outsider').firestore();
    await assertSucceeds(teacher.doc(path).get());
    await assertFails(student.doc(path).get());
    await assertFails(outsider.doc(path).get());
    await assertFails(teacher.doc(path).set({ nextStatus: 'present' }, { merge: true }));
    await assertFails(student.doc(path).delete());
  });

  test('deny client-created wallet transactions', async () => {
    const db = testEnv.authenticatedContext('alice').firestore();

    await assertFails(
      db.collection('transactions').doc('txn-1').set({
        userId: 'alice',
        amount: 500,
        type: 'topup',
      }),
    );
  });

  test('deny message reads for users outside the conversation', async () => {
    await seedFirestore(async (db) => {
      await db
        .collection('conversations')
        .doc('conversation-1')
        .set({
          schoolId: 'tw-demo-uni',
          memberIds: ['alice', 'bob'],
        });

      await db.collection('messages').doc('message-1').set({
        conversationId: 'conversation-1',
        senderId: 'alice',
        text: 'private message',
        createdAt: '2026-03-20T00:00:00.000Z',
      });
    });

    const db = testEnv.authenticatedContext('mallory').firestore();
    await assertFails(db.collection('messages').doc('message-1').get());
  });

  test('DM reactions cannot alter other members or survive revoked access', async () => {
    const parent = 'conversations/dm_pu_reaction_boundary';
    const path = parent + '/messages/first';
    const second = parent + '/messages/second';
    const original = {
      senderId: 'alice', type: 'text', content: 'Hello',
      reactions: { '❤️': ['alice'] }, readBy: ['alice'],
    };
    await seedFirestore(async (db) => {
      for (const uid of ['alice', 'bob', 'charlie']) {
        await db.doc('users/' + uid).set({ schoolId: 'pu', status: 'active' });
        await db.doc('schools/pu/members/' + uid).set({ status: 'active' });
      }
      await db.doc('users/mallory').set({ schoolId: 'ncku', status: 'active' });
      await db.doc('schools/ncku/members/mallory').set({ status: 'active' });
      await db.doc(parent).set({
        type: 'group', schoolId: 'pu', memberIds: ['alice', 'bob', 'charlie'],
      });
      await db.doc(path).set(original);
      await db.doc(second).set(original);
      await db.doc(parent + '/messages/legacy').set({
        senderId: 'alice', type: 'text', content: 'Old message',
      });
    });
    const alice = testEnv.authenticatedContext('alice').firestore();
    const bob = testEnv.authenticatedContext('bob').firestore();
    const charlie = testEnv.authenticatedContext('charlie').firestore();
    const mallory = testEnv.authenticatedContext('mallory').firestore();
    const message = bob.doc(path);

    // Preserve the actual on-device shape (emoji keys with UID arrays).
    await assertSucceeds(message.update({
      reactions: { '❤️': ['alice'], '👍': ['bob'] },
      updatedAt: '2026-11-15T00:00:00.000Z',
    }));
    await assertSucceeds(message.update({ reactions: { '❤️': ['alice'], '👍': ['bob'] } }));
    await assertSucceeds(message.update({ reactions: { '❤️': ['alice'], '😆': ['bob'] } }));
    await assertFails(message.update({ reactions: { '😆': ['bob'] } })); // erase Alice
    await assertFails(message.update({ reactions: { '❤️': ['bob'], '😆': ['bob'] } }));
    await assertFails(message.update({ reactions: { '❤️': ['alice'], '😆': ['bob','charlie'] } }));
    await assertFails(message.update({ reactions: { '❤️': ['alice'], '😆': ['bob','bob'] } }));
    await assertFails(message.update({ reactions: { '❤️': ['alice'], '😆': '' } }));
    await assertFails(message.update({ reactions: { '❤️': ['alice'], '😆': [100] } }));
    await assertFails(message.update({ reactions: 'unexpected' }));
    await assertFails(message.update({ reactions: { '❤️': ['alice'], '😆': ['bob'] }, content: 'forged' }));
    await assertFails(mallory.doc(path).update({ reactions: { '❤️': ['alice'], '😆': ['mallory'] } }));
    await assertSucceeds(message.update({ reactions: { '❤️': ['alice'] } }));

    // A stale concurrent snapshot may not silently erase another member's vote.
    await assertSucceeds(message.update({ reactions: { '❤️': ['alice'], '👍': ['bob'] } }));
    await assertFails(charlie.doc(path).update({ reactions: { '❤️': ['alice'], '🎉': ['charlie'] } }));
    await assertSucceeds(charlie.doc(path).update({
      reactions: { '❤️': ['alice'], '👍': ['bob'], '🎉': ['charlie'] },
    }));

    // Creation can neither forge another UID nor pre-seed the sender's reaction.
    await assertFails(alice.doc(parent + '/messages/forged-peer').set({
      senderId: 'alice', content: 'Hello', reactions: { '👍': ['bob'] },
    }));
    await assertFails(alice.doc(parent + '/messages/forged-own').set({
      senderId: 'alice', content: 'Hello', reactions: { '👍': ['alice'] },
    }));
    await assertSucceeds(alice.doc(parent + '/messages/empty').set({
      senderId: 'alice', content: 'Hello', reactions: {},
    }));
    await assertSucceeds(alice.doc(parent + '/messages/absent').set({
      senderId: 'alice', content: 'Hello',
    }));
    await assertSucceeds(bob.doc(parent + '/messages/legacy').update({
      reactions: { '👍': ['bob'] },
    }));
    // Preserve the older UID -> emoji format without making peer fields writable.
    const oldClient = bob.doc(parent + '/messages/legacy-uid-keyed');
    await seedFirestore((db) => db.doc(parent + '/messages/legacy-uid-keyed').set({
      senderId: 'alice', content: 'Old client', reactions: { alice: '❤️' },
    }));
    await assertSucceeds(oldClient.update({ reactions: { alice: '❤️', bob: '👍' } }));
    await assertSucceeds(oldClient.update({ reactions: { alice: '❤️', bob: '😢' } }));
    await assertFails(oldClient.update({ reactions: { bob: '😢' } }));
    await assertFails(oldClient.update({ reactions: { alice: '🔥', bob: '😢' } }));
    await assertFails(oldClient.update({ reactions: { alice: '❤️', bob: '😢', charlie: '🎉' } }));
    await assertFails(oldClient.update({ reactions: { alice: '❤️', bob: 1 } }));
    await assertSucceeds(oldClient.update({ reactions: { alice: '❤️' } }));

    // Same authenticated context is rejected after membership or account revocation.
    await seedFirestore((db) => db.doc(parent).update({ memberIds: ['alice', 'charlie'] }));
    await assertFails(bob.doc(second).update({ reactions: { '❤️': ['alice'], '👍': ['bob'] } }));
    await seedFirestore((db) => db.doc(parent).update({ memberIds: ['alice', 'bob', 'charlie'] }));
    await seedFirestore((db) => db.doc('users/bob').update({ status: 'disabled' }));
    await assertFails(bob.doc(second).update({ reactions: { '❤️': ['alice'], '👍': ['bob'] } }));
    await seedFirestore((db) => db.doc('users/bob').update({ status: 'active' }));
    await assertSucceeds(bob.doc(second).update({ reactions: { '❤️': ['alice'], '👍': ['bob'] } }));
  });

  test('DM read receipts cannot impersonate members or replay revoked access', async () => {
    const path = 'conversations/dm_pu_read_receipts';
    const messagePath = path + '/messages/first';
    const nextPath = path + '/messages/next';
    const original = { senderId: 'alice', content: 'Private', type: 'text', readBy: ['alice'] };
    await seedFirestore(async (db) => {
      for (const uid of ['alice', 'bob', 'charlie']) {
        await db.doc('users/' + uid).set({ schoolId: 'pu', status: 'active' });
        await db.doc('schools/pu/members/' + uid).set({ status: 'active' });
      }
      await db.doc('users/mallory').set({ schoolId: 'ncku', status: 'active' });
      await db.doc('schools/ncku/members/mallory').set({ status: 'active' });
      await db.doc(path).set({ schoolId: 'pu', type: 'group', memberIds: ['alice', 'bob', 'charlie'] });
      await db.doc(messagePath).set(original);
      await db.doc(nextPath).set(original);
    });
    const alice = testEnv.authenticatedContext('alice').firestore();
    const bob = testEnv.authenticatedContext('bob').firestore();
    const charlie = testEnv.authenticatedContext('charlie').firestore();
    const mallory = testEnv.authenticatedContext('mallory').firestore();
    const first = bob.doc(messagePath);
    // Existing clients use arrayUnion(uid); it appends only the current reader.
    await assertSucceeds(first.update({ readBy: ['alice', 'bob'] }));
    await assertSucceeds(first.update({ readBy: ['alice', 'bob'] })); // idempotent retry
    await assertFails(first.update({ readBy: ['bob'] })); // cannot erase sender's read
    await assertFails(first.update({ readBy: ['alice', 'bob', 'mallory'] }));
    await assertFails(first.update({ readBy: ['alice', 'bob', 'bob'] }));
    await assertFails(first.update({ readBy: ['alice', 'bob'], content: 'forged' }));
    await assertFails(alice.doc(messagePath).update({ readBy: ['alice', 'bob', 'charlie'] }));
    await assertFails(mallory.doc(messagePath).update({ readBy: ['alice', 'bob', 'mallory'] }));
    await assertSucceeds(charlie.doc(messagePath).update({ readBy: ['alice', 'bob', 'charlie'] }));
    await assertFails(alice.doc(path + '/messages/forged-create').set({
      senderId: 'alice', content: 'Pretend all read', readBy: ['alice', 'bob'],
    }));
    await assertSucceeds(alice.doc(path + '/messages/normal-create').set({
      senderId: 'alice', content: 'Initial self receipt', readBy: ['alice'],
    }));
    await assertSucceeds(alice.doc(path + '/messages/legacy-create').set({
      senderId: 'alice', content: 'Legacy client without readBy',
    }));
    // Same authenticated context must be denied immediately after membership revocation.
    await seedFirestore(db => db.doc(path).update({ memberIds: ['alice', 'charlie'] }));
    await assertFails(bob.doc(nextPath).update({ readBy: ['alice', 'bob'] }));
    await seedFirestore(db => db.doc(path).update({ memberIds: ['alice', 'bob', 'charlie'] }));
    await seedFirestore(db => db.doc('users/bob').update({ status: 'suspended' }));
    await assertFails(bob.doc(nextPath).update({ readBy: ['alice', 'bob'] }));
    await seedFirestore(db => db.doc('users/bob').update({ status: 'active' }));
    await assertSucceeds(bob.doc(nextPath).update({ readBy: ['alice', 'bob'] }));
  });

  test('only the server can attach story reply provenance to private messages', async () => {
    const path = 'conversations/dm_pu_alice_bob';
    const message = { senderId: 'alice', content: '哈囉', type: 'text' };
    const origin = { storyId: 'story-one', authorUid: 'bob' };
    await seedFirestore(async db => {
      await db.doc('users/alice').set({ schoolId: 'pu' });
      await db.doc('users/bob').set({ schoolId: 'pu' });
      await db.doc('schools/pu/members/alice').set({ status: 'active' });
      await db.doc('schools/pu/members/bob').set({ status: 'active' });
      await db.doc(path).set({ type: 'dm', schoolId: 'pu', memberIds: ['alice', 'bob'] });
      await db.doc(path + '/messages/reply').set({ ...message, storyReplyTo: origin });
    });
    const alice = testEnv.authenticatedContext('alice').firestore();
    const bob = testEnv.authenticatedContext('bob').firestore();
    const other = testEnv.authenticatedContext('other').firestore();
    const plain = alice.doc(path + '/messages/plain');
    await assertSucceeds(plain.set(message));
    await assertFails(plain.update({ storyReplyTo: origin }));
    await assertFails(alice.doc(path + '/messages/forged').set({ ...message, storyReplyTo: origin }));
    const forgedPhoto = { type: 'image', attachmentPath: path + '/photos/draft/sent.png', attachmentGeneration: '1' };
    await assertFails(alice.doc(path + '/messages/fake-photo').set({ ...message, ...forgedPhoto }));
    await assertFails(plain.update(forgedPhoto));
    const photoPath = path + '/messages/published-photo';
    await seedFirestore(db => db.doc(photoPath).set({ ...message, ...forgedPhoto, readBy: ['alice'] }));
    const published = alice.doc(photoPath);
    await assertFails(published.update({ recalledAt: null }));
    await assertSucceeds(published.update({ recalledAt: require('firebase/firestore').serverTimestamp() }));
    await assertFails(published.update({ recalledAt: null }));
    await assertFails(published.update({ recalledAt: deleteField() }));
    await assertSucceeds(bob.doc(photoPath).update({ readBy: ['alice', 'bob'] }));
    await assertSucceeds(bob.doc(path + '/messages/reply').get());
    await assertFails(other.doc(path + '/messages/reply').get());
  });


  test('existing chats still send when the peer profile is missing or unavailable', async () => {
    const path = 'conversations/dm_pu_alice_bob';
    const message = { senderId: 'alice', content: '還在嗎', type: 'text' };
    await seedFirestore(async (db) => {
      await db.doc('users/alice').set({ schoolId: 'pu' });
      await db.doc('users/bob').set({ schoolId: 'pu' });
      await db.doc('schools/pu/members/alice').set({ status: 'active' });
      await db.doc('schools/pu/members/bob').set({ status: 'active' });
      await db.doc(path).set({ type: 'dm', schoolId: 'pu', memberIds: ['alice', 'bob'] });
    });
    const alice = testEnv.authenticatedContext('alice').firestore();
    const rootMessage = { conversationId: 'dm_pu_alice_bob', senderId: 'alice', text: 'hello' };
    await assertSucceeds(alice.doc(path + '/messages/ok').set(message));
    await assertSucceeds(alice.doc('messages/root-ok').set(rootMessage));
    for (const status of ['deleted', 'disabled', 'suspended', 'inactive']) {
      await seedFirestore(async (db) => {
        await db.doc('users/bob').set({ schoolId: 'pu', status });
      });
      await assertSucceeds(alice.doc(path + `/messages/peer-${status}`).set({ ...message, content: status }));
      await assertSucceeds(alice.doc(`messages/root-peer-${status}`).set({ ...rootMessage, text: status }));
      await assertSucceeds(alice.doc(path).update({ lastMessageText: status }));
    }
    await seedFirestore(async (db) => {
      await db.doc('users/bob').set({ schoolId: 'pu', accountDeletionInProgress: true });
    });
    await assertSucceeds(alice.doc(path + '/messages/peer-deleting').set({ ...message, content: 'deleting' }));
    await assertSucceeds(alice.doc('messages/root-peer-deleting').set({ ...rootMessage, text: 'deleting' }));
    await seedFirestore(async (db) => db.doc('users/bob').delete());
    await assertSucceeds(alice.doc(path + '/messages/peer-missing').set({ ...message, content: 'missing' }));
    await assertSucceeds(alice.doc('messages/root-peer-missing').set({ ...rootMessage, text: 'missing' }));
  });

  test('existing DMs and groups still send when block records exist', async () => {
    const dm = 'conversations/dm_pu_alice_bob';
    const pairGroup = 'conversations/pair-group';
    const message = { senderId: 'alice', content: '還在嗎', type: 'text' };
    await seedFirestore(async (db) => {
      await db.doc('users/alice').set({ schoolId: 'pu' });
      await db.doc('users/bob').set({ schoolId: 'pu' });
      await db.doc(dm).set({ type: 'dm', schoolId: 'pu', memberIds: ['alice', 'bob'] });
      await db.doc(pairGroup).set({ type: 'group', schoolId: 'pu', memberIds: ['alice', 'bob'] });
    });
    const alice = testEnv.authenticatedContext('alice').firestore();
    const rootDm = { conversationId: 'dm_pu_alice_bob', senderId: 'alice', text: 'hello' };
    const rootGroup = { conversationId: 'pair-group', senderId: 'alice', text: 'group' };
    await assertSucceeds(alice.doc(dm + '/messages/before').set(message));
    await assertSucceeds(alice.doc(pairGroup + '/messages/before').set(message));
    // The friendBlocks rows are real block records (fields name the pair), in both directions.
    for (const [blockPath, record] of [
      ['users/alice/blockedUsers/bob', {}],
      ['users/bob/blockedUsers/alice', {}],
      ['friendBlocks/alice_bob', { schoolId: 'pu', blockerUid: 'alice', blockedUid: 'bob' }],
      ['friendBlocks/bob_alice', { schoolId: 'pu', blockerUid: 'bob', blockedUid: 'alice' }],
    ]) {
      await seedFirestore(async (db) => db.doc(blockPath).set(record));
      await assertSucceeds(alice.doc(dm + `/messages/open-${blockPath.replace(/\//g, '_')}`).set(message));
      await assertSucceeds(alice.doc(`messages/root-${blockPath.replace(/\//g, '_')}`).set(rootDm));
      await assertSucceeds(alice.doc(dm).update({ lastMessageText: 'still open' }));
      await assertSucceeds(alice.doc(pairGroup + `/messages/group-${blockPath.replace(/\//g, '_')}`).set(message));
      await assertSucceeds(alice.doc(`messages/root-group-${blockPath.replace(/\//g, '_')}`).set(rootGroup));
      await assertSucceeds(alice.doc(pairGroup).update({ lastMessageText: 'group still open' }));
      // Match main: members may change type while schoolId and memberIds stay unchanged.
      await assertSucceeds(alice.doc(dm).update({ type: 'group' }));
    }
  });

  for (const [label, profile, membership] of [
    ['transferred with old active membership', { schoolId: 'other' }, { status: 'active' }],
    ['legacy profile without schoolId', {}, { status: 'active' }],
    ['inactive old school membership', { schoolId: 'other' }, { status: 'inactive' }],
  ]) {
    test(`existing DM members retain reads, sends and edits: ${label}`, async () => {
      const thread = 'conversations/dm_pu_alice_bob';
      const nested = thread + '/messages/history';
      const legacy = 'messages/old-reply';
      await seedFirestore(async (db) => {
        await db.doc('users/alice').set({ schoolId: 'pu' });
        await db.doc('users/bob').set(profile);
        await db.doc('schools/pu/members/bob').set(membership);
        await db.doc(thread).set({ type: 'dm', schoolId: 'pu', memberIds: ['alice', 'bob'] });
        await db.doc(nested).set({
          senderId: 'alice', content: '歷史訊息', readBy: ['alice'],
          storyReplyTo: { storyId: 'old-story', authorUid: 'alice' },
        });
        await db.doc(legacy).set({
          conversationId: 'dm_pu_alice_bob', senderId: 'alice', text: '舊版私訊', readBy: ['alice'],
        });
      });
      const bob = testEnv.authenticatedContext('bob').firestore();
      const alice = testEnv.authenticatedContext('alice').firestore();
      await assertSucceeds(bob.doc(thread).get());
      await assertSucceeds(bob.collection('conversations').where('memberIds', 'array-contains', 'bob').get());
      await assertSucceeds(bob.doc(nested).get());
      await assertSucceeds(bob.doc(nested).update({ readBy: ['alice', 'bob'] }));
      await assertSucceeds(bob.doc(nested).update({ reactions: { bob: '❤️' } }));
      const sent = bob.doc(thread + '/messages/new');
      await assertSucceeds(sent.set({ senderId: 'bob', content: 'hello' }));
      await assertSucceeds(sent.update({ recalledAt: serverTimestamp() }));
      await assertSucceeds(bob.doc(thread).update({ lastReadBy: { bob: 10 } }));
      await assertSucceeds(bob.doc(thread).update({ lastMessageText: 'hello' }));
      await assertSucceeds(bob.doc(legacy).get());
      await assertSucceeds(bob.doc(legacy).update({ readBy: ['alice', 'bob'] }));
      await assertSucceeds(bob.doc('messages/new').set({
        conversationId: 'dm_pu_alice_bob', senderId: 'bob', text: 'hello',
      }));
      // Both directions remain available when the peer has transferred or lacks schoolId.
      await assertSucceeds(alice.doc(thread + '/messages/from-alice').set({ senderId: 'alice', content: 'hello' }));
      await assertSucceeds(alice.doc('messages/from-alice').set({
        conversationId: 'dm_pu_alice_bob', senderId: 'alice', text: 'hello',
      }));
      for (const status of [null, 'deleted', 'disabled', 'suspended', 'inactive']) {
        const uid = status ? 'bob' : 'outsider';
        if (status) await seedFirestore(db => db.doc('users/bob').set({ ...profile, status }));
        const denied = testEnv.authenticatedContext(uid).firestore();
        await assertFails(denied.doc(thread).get());
        await assertFails(denied.doc(nested).get());
        await assertFails(denied.doc(legacy).get());
        await assertFails(denied.doc(nested).update({ readBy: ['alice', 'bob', uid] }));
        await assertFails(denied.doc(thread).update({ lastMessageText: 'denied' }));
        await assertFails(denied.doc(thread + '/messages/denied').set({ senderId: uid, content: 'denied' }));
        await assertFails(denied.doc(legacy).update({ readBy: ['alice', 'bob', uid] }));
        await assertFails(denied.doc('messages/denied').set({
          conversationId: 'dm_pu_alice_bob', senderId: uid, text: 'denied',
        }));
      }
    });
  }

  for (const type of ['dm', 'group']) {
    test(`new ${type} conversations allow active school members regardless of profile schoolId`, async () => {
      const bob = testEnv.authenticatedContext('bob').firestore();
      await seedFirestore(db => db.doc('schools/pu/members/bob').set({ status: 'active' }));
      for (const [label, profile] of [
        ['transferred', { schoolId: 'other' }],
        ['legacy', {}],
        ['current', { schoolId: 'pu' }],
      ]) {
        await seedFirestore(db => db.doc('users/bob').set({ status: 'active', ...profile }));
        await assertSucceeds(bob.doc(`conversations/${type}-${label}`).set({
          type, schoolId: 'pu', memberIds: ['alice', 'bob'],
        }));
      }
    });

    test(`new ${type} conversations deny missing or inactive school membership`, async () => {
      await seedFirestore(db => db.doc('users/bob').set({ status: 'active' }));
      const bob = testEnv.authenticatedContext('bob').firestore();
      const member = 'schools/pu/members/bob';
      for (const status of [null, 'inactive']) {
        if (status) await seedFirestore(db => db.doc(member).set({ status }));
        await assertFails(bob.doc(`conversations/${type}-no-active-membership`).set({
          type, schoolId: 'pu', memberIds: ['alice', 'bob'],
        }));
      }
    });

    test(`deny ${type} conversation creation when schoolId is missing, null or empty`, async () => {
      await seedFirestore(async (db) => {
        await db.doc('users/bob').set({ status: 'active' });
        await db.doc('schools/pu/members/bob').set({ status: 'active' });
      });
      const bob = testEnv.authenticatedContext('bob').firestore();
      for (const school of [{}, { schoolId: null }, { schoolId: '' }]) {
        await assertFails(bob.doc(`conversations/${type}-no-school`).set({
          type, memberIds: ['alice', 'bob'], ...school,
        }));
      }
    });
  }

  describe('blocks and new two-person conversations', () => {
    const blocked = (blockerUid, blockedUid) => ({ schoolId: 'pu', blockerUid, blockedUid });
    const pair = { type: 'dm', schoolId: 'pu', memberIds: ['alice', 'bob'] };

    async function seedStudents(...uids) {
      await seedFirestore(async (db) => {
        for (const uid of uids) {
          await db.doc(`users/${uid}`).set({ schoolId: 'pu', status: 'active' });
          await db.doc(`schools/pu/members/${uid}`).set({ status: 'active' });
        }
      });
    }

    test('a blocked person cannot create a new two-person conversation with the person who blocked them', async () => {
      await seedStudents('alice', 'bob', 'carol');
      await seedFirestore((db) => db.doc('friendBlocks/alice_bob').set(blocked('alice', 'bob')));
      const alice = testEnv.authenticatedContext('alice').firestore();
      const bob = testEnv.authenticatedContext('bob').firestore();
      // Alice blocked Bob: whatever the type or the member order, Bob cannot start one.
      for (const [id, row] of [
        ['dm_pu_alice_bob', pair],
        ['blocked-reversed', { ...pair, memberIds: ['bob', 'alice'] }],
        ['blocked-group', { ...pair, type: 'group' }],
        ['blocked-untyped', { schoolId: 'pu', memberIds: ['alice', 'bob'] }],
      ]) {
        await assertFails(bob.doc('conversations/' + id).set(row));
      }
      // A group that includes a third person is not a one-to-one conversation.
      await assertSucceeds(bob.doc('conversations/three').set({
        type: 'group', schoolId: 'pu', memberIds: ['alice', 'bob', 'carol'],
      }));
      // Carol has not blocked Bob.
      await assertSucceeds(bob.doc('conversations/dm_pu_bob_carol').set({
        ...pair, memberIds: ['bob', 'carol'],
      }));
      // Alice did the blocking. She can still start the conversation, and Bob can then use it.
      await assertSucceeds(alice.doc('conversations/dm_pu_alice_bob').set(pair));
      await assertSucceeds(bob.doc('conversations/dm_pu_alice_bob').get());
      await assertSucceeds(bob.doc('conversations/dm_pu_alice_bob/messages/reply').set({
        senderId: 'bob', content: '收到', type: 'text',
      }));
    });

    test('removing the block lets the blocked person start the conversation', async () => {
      await seedStudents('alice', 'bob');
      await seedFirestore((db) => db.doc('friendBlocks/alice_bob').set(blocked('alice', 'bob')));
      const bob = testEnv.authenticatedContext('bob').firestore();
      await assertFails(bob.doc('conversations/dm_pu_alice_bob').set(pair));
      await seedFirestore((db) => db.doc('friendBlocks/alice_bob').delete());
      await assertSucceeds(bob.doc('conversations/dm_pu_alice_bob').set(pair));
    });

    test('only a record saying that this member blocked the creator stops a new conversation', async () => {
      await seedStudents('alice', 'bob', 'carol');
      const bob = testEnv.authenticatedContext('bob').firestore();
      const records = [
        // The older per-user list is not what the block button writes.
        ['users/alice/blockedUsers/bob', { blockedUid: 'bob' }],
        ['users/bob/blockedUsers/alice', { blockedUid: 'alice' }],
        // Bob blocking Alice, or Carol blocking Bob, does not stop Bob from writing to Alice.
        ['friendBlocks/bob_alice', blocked('bob', 'alice')],
        ['friendBlocks/carol_bob', blocked('carol', 'bob')],
        // A record at Alice's ID whose fields do not say "Alice blocked Bob" is not that block.
        ['friendBlocks/alice_bob', {}],
        ['friendBlocks/alice_bob', blocked('bob', 'alice')],
        ['friendBlocks/alice_bob', blocked('alice', 'carol')],
        ['friendBlocks/alice_bob', blocked('carol', 'bob')],
      ];
      for (const [index, [record, value]] of records.entries()) {
        await seedFirestore((db) => db.doc(record).set(value));
        await assertSucceeds(bob.doc(`conversations/allowed-${index}`).set(pair));
        await seedFirestore((db) => db.doc(record).delete());
      }
    });

    test('a block between two other people that happens to share the record ID does not count', async () => {
      // friendBlocks/a_b_c is where "a blocked b_c" lives, and also where "a_b blocked c" lives.
      await seedStudents('a', 'b_c');
      const creator = testEnv.authenticatedContext('b_c').firestore();
      const row = { type: 'dm', schoolId: 'pu', memberIds: ['a', 'b_c'] };
      await seedFirestore((db) => db.doc('friendBlocks/a_b_c').set(blocked('a', 'b_c')));
      await assertFails(creator.doc('conversations/dm_pu_a_b_c').set(row));
      await seedFirestore((db) => db.doc('friendBlocks/a_b_c').set(blocked('a_b', 'c')));
      await assertSucceeds(creator.doc('conversations/dm_pu_a_b_c').set(row));
    });

    test('a two-person conversation lists exactly two members, so repeating one cannot skip the block check', async () => {
      await seedStudents('alice', 'bob');
      const bob = testEnv.authenticatedContext('bob').firestore();
      for (const [id, memberIds] of [
        ['padded-peer', ['alice', 'bob', 'bob']],
        ['padded-blocker', ['bob', 'alice', 'alice']],
        ['padded-both', ['alice', 'bob', 'alice', 'bob']],
      ]) {
        // Refused with or without a block: this is not a shape any client creates.
        await assertFails(bob.doc('conversations/' + id).set({ ...pair, memberIds }));
        await seedFirestore((db) => db.doc('friendBlocks/alice_bob').set(blocked('alice', 'bob')));
        await assertFails(bob.doc('conversations/' + id).set({ ...pair, memberIds }));
        await seedFirestore((db) => db.doc('friendBlocks/alice_bob').delete());
      }
      // A conversation with only yourself is not a two-person conversation and is unchanged.
      await assertSucceeds(bob.doc('conversations/notes').set({ ...pair, type: 'group', memberIds: ['bob'] }));
    });
  });

  describe('direct conversation shape', () => {
    const dmInbox = (db, uid) => db.collection('conversations')
      .where('type', '==', 'dm')
      .where('schoolId', '==', 'pu')
      .where('memberIds', 'array-contains', uid)
      .orderBy('updatedAt', 'desc')
      .limit(100);

    beforeEach(async () => {
      await seedFirestore(async (db) => {
        for (const uid of ['alice', 'bob', 'mallory']) {
          await db.doc(`users/${uid}`).set({ status: 'active', schoolId: 'pu' });
          await db.doc(`schools/pu/members/${uid}`).set({ status: 'active', role: 'student' });
        }
      });
    });

    test('a conversation typed dm must list exactly two different members', async () => {
      const mallory = testEnv.authenticatedContext('mallory').firestore();
      const row = (memberIds) => ({ type: 'dm', schoolId: 'pu', memberIds, updatedAt: serverTimestamp() });
      for (const [label, memberIds] of [
        ['three', ['alice', 'mallory', 'x']],
        ['three-with-repeat', ['alice', 'mallory', 'mallory']],
        ['alone', ['mallory']],
        ['repeated', ['mallory', 'mallory']],
        ['blank', ['mallory', '']],
        ['number', ['mallory', 7]],
        ['null', ['mallory', null]],
        ['map', { alice: true, mallory: true }],
      ]) {
        await assertFails(mallory.doc(`conversations/shape-${label}`).set(row(memberIds)));
      }
      // Nothing malformed reaches the other member's DM inbox query.
      const alice = testEnv.authenticatedContext('alice').firestore();
      assert.equal((await assertSucceeds(dmInbox(alice, 'alice').get())).size, 0);

      // Two-person DMs stay open at ordinary IDs in either member order.
      await assertSucceeds(mallory.doc('conversations/shape-pair').set(row(['alice', 'mallory'])));
      await assertSucceeds(mallory.doc('conversations/shape-pair-reversed').set(row(['mallory', 'alice'])));
      await assertSucceeds(mallory.collection('conversations').add(row(['alice', 'mallory'])));
      const rows = await assertSucceeds(dmInbox(alice, 'alice').get());
      assert.equal(rows.size, 3);
      for (const entry of rows.docs) {
        assert.deepEqual([...entry.data().memberIds].sort(), ['alice', 'mallory']);
      }
    });

    test('other conversation types keep their existing member rules', async () => {
      const mallory = testEnv.authenticatedContext('mallory').firestore();
      for (const [label, data] of [
        ['group-chat-three', { type: 'group_chat', memberIds: ['alice', 'bob', 'mallory'] }],
        ['group-chat-alone', { type: 'group_chat', memberIds: ['mallory'] }],
        ['group-pair', { type: 'group', memberIds: ['alice', 'mallory'] }],
        ['untyped-three', { memberIds: ['alice', 'bob', 'mallory'] }],
        ['other-case', { type: 'DM', memberIds: ['alice', 'bob', 'mallory'] }],
      ]) {
        await assertSucceeds(mallory.doc(`conversations/${label}`).set({ schoolId: 'pu', ...data }));
      }
    });

    test('the mobile client conversation payload is still accepted', async () => {
      // Mirrors apps/mobile/src/data/firebaseSource.ts createConversation:
      // de-duplicated sorted members, dm only for exactly two, both timestamps.
      const payload = (participants) => {
        const memberIds = [...new Set(participants)].sort();
        return {
          memberIds,
          schoolId: 'pu',
          type: memberIds.length === 2 ? 'dm' : 'group_chat',
          updatedAt: serverTimestamp(),
          createdAt: serverTimestamp(),
        };
      };
      const alice = testEnv.authenticatedContext('alice').firestore();
      // Without an ID the client lets Firestore generate one.
      await assertSucceeds(alice.collection('conversations').add(payload(['alice', 'bob'])));
      await assertSucceeds(alice.collection('conversations').add(payload(['bob', 'alice', 'alice'])));
      await assertSucceeds(alice.collection('conversations').add(payload(['alice', 'bob', 'mallory'])));
      await assertSucceeds(alice.collection('conversations').add(payload(['alice'])));
      // The assistant send path passes the pair's own ID.
      await assertSucceeds(alice.doc('conversations/dm_pu_alice_bob').set(payload(['alice', 'bob'])));
      const stored = (await assertSucceeds(alice.doc('conversations/dm_pu_alice_bob').get())).data();
      assert.equal(stored.type, 'dm');
      assert.deepEqual(stored.memberIds, ['alice', 'bob']);
    });

    test('an ID under the dm_ prefix can only be created as that pair\'s own DM', async () => {
      const alice = testEnv.authenticatedContext('alice').firestore();
      const bob = testEnv.authenticatedContext('bob').firestore();
      const mallory = testEnv.authenticatedContext('mallory').firestore();
      const pair = 'conversations/dm_pu_alice_bob';
      const dm = (memberIds, extra = {}) => ({ type: 'dm', schoolId: 'pu', memberIds, ...extra });

      // Someone outside the pair cannot create the pair's thread in any form.
      for (const data of [
        dm(['mallory', 'x']),
        dm(['alice', 'mallory']),
        dm(['bob', 'mallory']),
        dm(['alice', 'bob', 'mallory']),
        dm(['mallory']),
        { type: 'group_chat', schoolId: 'pu', memberIds: ['mallory'] },
        { type: 'group', schoolId: 'pu', memberIds: ['alice', 'bob', 'mallory'] },
        { schoolId: 'pu', memberIds: ['mallory', 'x'] },
      ]) {
        await assertFails(mallory.doc(pair).set(data));
      }
      await assertFails(alice.doc(pair).get());

      // A member of the pair must use the pair's exact ID, members and school.
      await assertFails(alice.doc('conversations/dm_pu_bob_alice').set(dm(['alice', 'bob'])));
      await assertFails(alice.doc('conversations/dm_pu_alice_bob_').set(dm(['alice', 'bob'])));
      await assertFails(alice.doc('conversations/dm_pu_alice_bob_x').set(dm(['alice', 'bob'])));
      await assertFails(alice.doc('conversations/dm_pu_alice').set(dm(['alice', 'bob'])));
      await assertFails(alice.doc('conversations/dm_other_alice_bob').set(dm(['alice', 'bob'])));
      await assertFails(alice.doc('conversations/dm_').set(dm(['alice', 'bob'])));
      await assertFails(alice.doc('conversations/dm_pu_alice_carol').set(dm(['alice', 'bob'])));
      await assertFails(alice.doc(pair).set({ type: 'group', schoolId: 'pu', memberIds: ['alice', 'bob'] }));
      await assertFails(alice.doc(pair).set({ schoolId: 'pu', memberIds: ['alice', 'bob'] }));
      await assertFails(alice.doc(pair).set(dm(['alice', 'bob', 'mallory'])));
      await assertFails(alice.doc('conversations/dm_pu_alice_alice').set(dm(['alice', 'alice'])));
      await assertFails(alice.doc('conversations/dm_pu_alice_alice').set({
        type: 'group_chat', schoolId: 'pu', memberIds: ['alice'],
      }));
      // An ID that merely resembles the prefix after a line break is reserved too.
      await assertFails(alice.doc('conversations/dm_pu_alice\n_bob').set({
        type: 'group_chat', schoolId: 'pu', memberIds: ['alice', 'bob', 'mallory'],
      }));

      // The pair's own thread is accepted from either member, in either order.
      await assertSucceeds(bob.doc(pair).set(dm(['bob', 'alice'], { lastReadBy: { bob: 'now' } })));
      await assertSucceeds(alice.doc(pair).get());
      await assertSucceeds(alice.doc('conversations/dm_pu_alice_mallory').set(dm(['alice', 'mallory'])));

      // The prefix is exact: these IDs are ordinary and keep ordinary rules.
      for (const id of ['dm-pu-alice-bob', 'DM_pu_alice_bob', 'xdm_pu_alice_bob', 'dm']) {
        await assertSucceeds(mallory.doc(`conversations/${id}`).set({
          type: 'group_chat', schoolId: 'pu', memberIds: ['alice', 'bob', 'mallory'],
        }));
      }
    });

    test('the reserved ID orders members the way the DM handlers do', async () => {
      // backend/functions/dmConversations.js builds the ID with Array#sort.
      const pairs = [
        ['Bob', 'alice'], ['alice', 'alice2'], ['a.b', 'a_b'], ['a-b', 'a.b'], ['Zed', '_under'],
        ['9lives', 'Alice'], ['u10', 'u9'], ['ab', 'a_c'], ['x', 'x_'], ['AbC123', 'aBc123'],
      ];
      await seedFirestore(async (db) => {
        for (const uid of pairs.flat()) {
          await db.doc(`users/${uid}`).set({ status: 'active', schoolId: 'pu' });
          await db.doc(`schools/pu/members/${uid}`).set({ status: 'active', role: 'student' });
        }
      });
      for (const [first, second] of pairs) {
        const [low, high] = [first, second].sort();
        const creator = testEnv.authenticatedContext(first).firestore();
        const peer = testEnv.authenticatedContext(second).firestore();
        const data = { type: 'dm', schoolId: 'pu', memberIds: [second, first] };
        await assertFails(creator.doc(`conversations/dm_pu_${high}_${low}`).set(data));
        await assertSucceeds(creator.doc(`conversations/dm_pu_${low}_${high}`).set(data));
        await assertSucceeds(peer.doc(`conversations/dm_pu_${low}_${high}`).get());
      }
    });

    test('a conversation can be relabelled as a DM only when it is a two-person conversation', async () => {
      await seedFirestore(async (db) => {
        await db.doc('conversations/group-three').set({
          type: 'group_chat', schoolId: 'pu', memberIds: ['alice', 'bob', 'mallory'],
        });
        await db.doc('conversations/untyped-three').set({
          schoolId: 'pu', memberIds: ['alice', 'bob', 'mallory'],
        });
        await db.doc('conversations/group-repeat').set({
          type: 'group', schoolId: 'pu', memberIds: ['mallory', 'mallory'],
        });
        await db.doc('conversations/group-alone').set({
          type: 'group_chat', schoolId: 'pu', memberIds: ['mallory'],
        });
        await db.doc('conversations/group-pair').set({
          type: 'group', schoolId: 'pu', memberIds: ['alice', 'mallory'],
        });
        await db.doc('conversations/untyped-pair').set({
          schoolId: 'pu', memberIds: ['alice', 'mallory'],
        });
      });
      const mallory = testEnv.authenticatedContext('mallory').firestore();
      const alice = testEnv.authenticatedContext('alice').firestore();
      for (const id of ['group-three', 'untyped-three', 'group-repeat', 'group-alone']) {
        const reference = mallory.doc(`conversations/${id}`);
        await assertFails(reference.update({ type: 'dm' }));
        await assertFails(reference.update({ type: 'dm', updatedAt: serverTimestamp() }));
        await assertFails(reference.set({ type: 'dm', updatedAt: serverTimestamp() }, { merge: true }));
        // Everything else a member could already change is unaffected.
        await assertSucceeds(reference.update({ lastMessageText: 'still open', updatedAt: serverTimestamp() }));
        await assertSucceeds(reference.update({ type: 'group' }));
        await assertSucceeds(reference.update({ 'lastReadBy.mallory': serverTimestamp() }));
      }
      assert.equal((await assertSucceeds(dmInbox(alice, 'alice').get())).size, 0);

      // Two-person conversations may still be labelled, as before.
      await assertSucceeds(mallory.doc('conversations/group-pair').update({ type: 'dm' }));
      await assertSucceeds(alice.doc('conversations/untyped-pair').update({ type: 'dm' }));
      await assertSucceeds(alice.doc('conversations/untyped-pair').update({ type: 'group' }));
      await assertSucceeds(alice.doc('conversations/untyped-pair').update({ type: 'dm' }));
    });

    test('rows stored before this rule stay usable and can be relabelled away from dm', async () => {
      await seedFirestore(async (db) => {
        await db.doc('conversations/stored-three').set({
          type: 'dm', schoolId: 'pu', memberIds: ['alice', 'bob', 'mallory'],
        });
      });
      const alice = testEnv.authenticatedContext('alice').firestore();
      const stored = alice.doc('conversations/stored-three');
      await assertSucceeds(stored.update({ lastMessageText: 'unchanged type', updatedAt: serverTimestamp() }));
      await assertSucceeds(stored.update({ 'lastReadBy.alice': serverTimestamp() }));
      await assertFails(stored.delete());
      await assertSucceeds(stored.update({ type: 'group_chat' }));
      assert.equal((await assertSucceeds(dmInbox(alice, 'alice').get())).size, 0);
      await assertFails(stored.update({ type: 'dm' }));
    });
  });

  test('allow conversation members to update nested message readBy only', async () => {
    await seedFirestore(async (db) => {
      await db.doc('users/alice').set({ schoolId: 'tw-demo-uni' });
      await db.doc('users/bob').set({ schoolId: 'tw-demo-uni' });
      await db.collection('schools').doc('tw-demo-uni').collection('members').doc('alice').set({
        role: 'student',
        status: 'active',
      });
      await db.collection('schools').doc('tw-demo-uni').collection('members').doc('bob').set({
        role: 'student',
        status: 'active',
      });
      await db
        .collection('conversations')
        .doc('conversation-2')
        .set({
          schoolId: 'tw-demo-uni',
          memberIds: ['alice', 'bob'],
          createdAt: '2026-03-20T00:00:00.000Z',
          updatedAt: '2026-03-20T00:00:00.000Z',
        });
      await db
        .collection('conversations')
        .doc('conversation-2')
        .collection('messages')
        .doc('message-2')
        .set({
          conversationId: 'conversation-2',
          senderId: 'alice',
          content: 'hello',
          readBy: ['alice'],
          createdAt: '2026-03-20T00:00:00.000Z',
        });
    });

    const db = testEnv.authenticatedContext('bob').firestore();
    await assertSucceeds(
      db
        .collection('conversations')
        .doc('conversation-2')
        .collection('messages')
        .doc('message-2')
        .update({
          readBy: ['alice', 'bob'],
        }),
    );
  });

  test('gradebook preserves UID-path and explicit userId reads', async () => {
    const group = 'groups/gradebook-owner-conflict-1';
    const aliceId = `${group}/gradebook/alice`;
    const bobId = `${group}/gradebook/bob`;
    const opaque = `${group}/gradebook/opaque-row-1`;
    await seedFirestore(async (db) => {
      await db.doc(group).set({ schoolId: 'pu', type: 'course' });
      for (const [uid, role] of [['alice', 'member'], ['bob', 'member'], ['teacher', 'instructor']]) {
        await db.doc(`users/${uid}`).set({ status: 'active', schoolId: 'pu' });
        await db.doc(`schools/pu/members/${uid}`).set({ status: 'active', role: 'student' });
        await db.doc(`${group}/members/${uid}`).set({ status: 'active', role });
      }
      // Contradictory IDs can occur in legacy imports and correction flows.
      await db.doc(bobId).set({ userId: 'alice', finalScore: 89 });
      await db.doc(opaque).set({ userId: 'alice', finalScore: 91 });
    });

    const alice = testEnv.authenticatedContext('alice').firestore();
    const bob = testEnv.authenticatedContext('bob').firestore();
    const teacher = testEnv.authenticatedContext('teacher').firestore();
    const missing = await assertSucceeds(alice.doc(aliceId).get({ source: 'server' }));
    assert.equal(missing.exists, false);
    await assertFails(bob.doc(aliceId).get({ source: 'server' }));
    await seedFirestore(db => db.doc(aliceId).set({ userId: 'alice', finalScore: 89 }));
    const owned = await assertSucceeds(alice.doc(aliceId).get({ source: 'server' }));
    assert.equal(owned.data().userId, 'alice');

    await seedFirestore(db => db.doc(aliceId).set({ userId: 'bob', finalScore: 74 }));
    await assertSucceeds(alice.doc(aliceId).get({ source: 'server' }));
    await assertSucceeds(bob.doc(bobId).get({ source: 'server' }));
    await assertSucceeds(bob.doc(aliceId).get({ source: 'server' }));
    await assertSucceeds(alice.doc(bobId).get({ source: 'server' }));
    await assertSucceeds(alice.doc(opaque).get({ source: 'server' }));
    await assertFails(bob.doc(opaque).get({ source: 'server' }));
    await assertSucceeds(teacher.doc(aliceId).get({ source: 'server' }));

    // Null and missing owner fields retain the legacy UID-path fallback.
    await seedFirestore(db => db.doc(aliceId).set({ userId: null, finalScore: 74 }));
    await assertSucceeds(alice.doc(aliceId).get({ source: 'server' }));
    await assertFails(bob.doc(aliceId).get({ source: 'server' }));
    // Old rows without an explicit owner keep the documented ID fallback.
    await seedFirestore(db => db.doc(aliceId).set({ finalScore: 74 }));
    await assertSucceeds(alice.doc(aliceId).get({ source: 'server' }));
    await assertFails(bob.doc(aliceId).get({ source: 'server' }));
    await seedFirestore(db => db.doc(`${group}/members/alice`).update({ status: 'removed' }));
    await assertSucceeds(alice.doc(aliceId).get({ source: 'server' }));
    await assertSucceeds(alice.doc(opaque).get({ source: 'server' }));
    await seedFirestore(db => db.doc(`${group}/members/alice`).update({ status: 'active' }));
    await assertSucceeds(alice.doc(aliceId).get({ source: 'server' }));
    await assertSucceeds(alice.doc(opaque).get({ source: 'server' }));
  });


  test('private staff reads require active target memberships', async () => {
    const group = 'groups/staff-campus-replay-1';
    const assignment = group + '/assignments/work-1';
    const nested = assignment + '/submissions/bob';
    const legacy = 'submissions/staff-campus-replay-legacy';
    const review = assignment + '/peerReviews/alice';
    const extraReview = assignment + '/peerReviews/extra';
    const revision = nested + '/gradeRevisions/rev-1';

    await seedFirestore(async (db) => {
      await db.doc(group).set({ schoolId: 'pu', type: 'course' });
      await db.doc(assignment).set({ type: 'assignment', published: true });
      for (const [uid, role] of [
        ['teacher', 'instructor'], ['bob', 'member'], ['alice', 'member'], ['carol', 'member'],
      ]) {
        await db.doc('users/' + uid).set(campusBoundProfile('pu'));
        await db.doc('schools/pu/members/' + uid).set({ status: 'active' });
        await db.doc(group + '/members/' + uid).set({ status: 'active', role });
      }
      await db.doc(nested).set({ userId: 'bob', content: 'Private submitted answer' });
      await db.doc(legacy).set({
        groupId: 'staff-campus-replay-1', assignmentId: 'work-1',
        userId: 'bob', content: 'Private legacy answer',
      });
      await db.doc(review).set({
        reviewerId: 'alice', submissionOwnerId: 'bob', submittedAt: null,
        comment: 'Not yet released', teacherNotes: 'Restricted teacher note',
      });
      await db.doc(revision).set({ changedBy: 'teacher', beforeScore: 60, afterScore: 80 });
    });

    const teacherDb = testEnv.authenticatedContext('teacher').firestore();
    const carolDb = testEnv.authenticatedContext('carol').firestore();
    const aliceDb = testEnv.authenticatedContext('alice').firestore();
    const managerReadPaths = [nested, legacy, review, revision];
    async function allowStaffReads() {
      for (const p of managerReadPaths) {
        await assertSucceeds(teacherDb.doc(p).get({ source: 'server' }));
      }
    }
    async function denyStaleStaff() {
      for (const p of managerReadPaths) {
        await assertFails(teacherDb.doc(p).get({ source: 'server' }));
      }
      await assertFails(teacherDb.doc(extraReview).set({
        reviewerId: 'extra', submissionOwnerId: 'bob',
      }));
      await assertFails(teacherDb.doc(extraReview).delete());
    }

    await allowStaffReads();
    await assertSucceeds(teacherDb.doc(extraReview).set({
      reviewerId: 'extra', submissionOwnerId: 'bob',
    }));
    await assertFails(carolDb.doc(nested).get({ source: 'server' }));
    await assertFails(carolDb.doc(legacy).get({ source: 'server' }));
    await assertFails(carolDb.doc(revision).get({ source: 'server' }));
    // The assigned reviewer retains access to their historical receipt.
    await assertSucceeds(aliceDb.doc(review).get({ source: 'server' }));

    // Both target memberships stay active when either profile field changes.
    await seedFirestore((db) => db.doc('users/teacher').update({ primarySchoolId: 'other' }));
    await allowStaffReads();
    await seedFirestore((db) => db.doc('users/teacher').update({ primarySchoolId: 'pu' }));
    await allowStaffReads();

    await seedFirestore((db) => db.doc('users/teacher').update({ schoolId: 'other' }));
    await allowStaffReads();
    await seedFirestore((db) => db.doc('users/teacher').update({ schoolId: 'pu' }));
    await allowStaffReads();

    await seedFirestore((db) => db.doc('schools/pu/members/teacher').update({ status: 'removed' }));
    await denyStaleStaff();
    await seedFirestore((db) => db.doc('schools/pu/members/teacher').update({ status: 'active' }));
    await allowStaffReads();

    await seedFirestore((db) => db.doc(group + '/members/teacher').update({ status: 'removed' }));
    await denyStaleStaff();
    await seedFirestore((db) => db.doc(group + '/members/teacher').update({ status: 'active' }));
    await allowStaffReads();

    await seedFirestore((db) => db.doc('users/teacher').delete());
    await allowStaffReads();
    await seedFirestore((db) => db.doc('users/teacher').set(campusBoundProfile('pu')));
    await allowStaffReads();
    await assertSucceeds(teacherDb.doc(extraReview).delete());
  });

  test('course assignment metadata writes revoke when target membership or account access is revoked', async () => {
    const group = 'groups/assignment-campus-transfer-1';
    const base = group + '/assignments/';
    const draft = base + 'draft';
    const published = base + 'published';
    const fresh = base + 'new-assignment';
    const unexpected = base + 'unexpected';
    const restored = base + 'restored';

    await seedFirestore(async (db) => {
      await db.doc(group).set({ schoolId: 'pu', type: 'course' });
      await db.doc('users/teacher').set(campusBoundProfile('pu'));
      await db.doc('users/bob').set(campusBoundProfile('pu'));
      for (const uid of ['teacher', 'bob']) {
        await db.doc('schools/pu/members/' + uid).set({ status: 'active' });
        await db.doc(group + '/members/' + uid).set({
          status: 'active', role: uid === 'teacher' ? 'instructor' : 'member',
        });
      }
      await db.doc(draft).set({ type: 'resource', title: 'Instructor draft' });
      await db.doc(published).set({
        type: 'assignment', title: 'Published task', description: 'Work',
        createdBy: 'teacher', published: true, status: 'published',
        allowLateSubmission: false, dueAt: null, points: 100,
      });
    });
    const teacher = testEnv.authenticatedContext('teacher').firestore();
    const bob = testEnv.authenticatedContext('bob').firestore();
    const revised = (title) => ({
      title, lastEditedBy: 'teacher', updatedAt: serverTimestamp(),
    });
    const cannotWrite = async () => {
      await assertFails(teacher.doc(unexpected).set({ type: 'assignment', title: 'Unexpected' }));
      await assertFails(teacher.doc(draft).update({ title: 'Unauthorized edit' }));
      await assertFails(teacher.doc(draft).delete());
      await assertFails(teacher.doc(published).update(revised('Unauthorized published edit')));
    };

    await assertSucceeds(teacher.doc(fresh).set({ type: 'assignment', title: 'Legitimate task' }));
    await assertSucceeds(teacher.doc(draft).update({ title: 'Legitimate edit' }));
    await assertSucceeds(teacher.doc(published).update(revised('Legitimate published edit')));
    await assertFails(bob.doc(fresh).set({ type: 'assignment', title: 'Student escalation' }));

    await seedFirestore(db => db.doc('users/teacher').set(campusBoundProfile('other')));
    await assertSucceeds(teacher.doc(draft).update({ title: 'Cross-school edit' }));
    await assertSucceeds(teacher.doc(published).update(revised('Cross-school published edit')));

    await seedFirestore(db => db.doc(group + '/members/teacher').update({ status: 'removed' }));
    await cannotWrite();
    await seedFirestore(db => db.doc(group + '/members/teacher').update({ status: 'active' }));
    await seedFirestore(db => db.doc('schools/pu/members/teacher').update({ status: 'removed' }));
    await cannotWrite();
    await seedFirestore(db => db.doc('schools/pu/members/teacher').update({ status: 'active' }));
    await seedFirestore(db => db.doc('users/teacher').update({ status: 'suspended' }));
    await cannotWrite();
    await seedFirestore(db => db.doc('users/teacher').set(campusBoundProfile('pu')));

    await assertSucceeds(teacher.doc(restored).set({ type: 'assignment', title: 'Restored task' }));
    await assertSucceeds(teacher.doc(published).update(revised('Restored published edit')));
    await assertSucceeds(teacher.doc(draft).delete());
  });

  test('teacherNotes preserve receipt access for authorized reviewers and recipients', async () => {
    const group = 'groups/staff-only-peer-review-1';
    const receipt = group + '/assignments/work-1/peerReviews/alice';
    await seedFirestore(async (db) => {
      await db.doc(group).set({ schoolId: 'pu', type: 'course' });
      for (const [uid, role] of [
        ['teacher', 'instructor'], ['alice', 'member'],
        ['bob', 'member'], ['carol', 'member'],
      ]) {
        await db.doc('users/' + uid).set(campusBoundProfile('pu'));
        await db.doc('schools/pu/members/' + uid).set({ status: 'active' });
        await db.doc(group + '/members/' + uid).set({ status: 'active', role });
      }
      await db.doc(receipt).set({
        reviewerId: 'alice', submissionOwnerId: 'bob',
        submittedAt: new Date('2026-11-01T00:00:00Z'),
        comment: 'Constructive feedback', teacherNotes: 'Confidential staff assessment',
      });
    });
    const teacher = testEnv.authenticatedContext('teacher').firestore().doc(receipt);
    const reviewer = testEnv.authenticatedContext('alice').firestore().doc(receipt);
    const owner = testEnv.authenticatedContext('bob').firestore().doc(receipt);
    const unrelated = testEnv.authenticatedContext('carol').firestore().doc(receipt);

    for (const teacherNotes of ['Legacy staff note', '', null, {}, deleteField()]) {
      await seedFirestore(db => db.doc(receipt).update({ teacherNotes }));
      await assertSucceeds(teacher.get({ source: 'server' }));
      const review = await assertSucceeds(reviewer.get({ source: 'server' }));
      const feedback = await assertSucceeds(owner.get({ source: 'server' }));
      assert.equal(review.data().comment, 'Constructive feedback');
      assert.equal(feedback.data().comment, 'Constructive feedback');
      await assertFails(unrelated.get({ source: 'server' }));
    }

    await seedFirestore(async (db) => {
      await db.doc(receipt).update({ submittedAt: null });
      await db.doc(group + '/members/alice').update({ status: 'removed' });
    });
    await assertSucceeds(reviewer.get({ source: 'server' }));
    await assertFails(owner.get({ source: 'server' }));
    await seedFirestore(db => db.doc('users/teacher').update({ primarySchoolId: 'other' }));
    await assertSucceeds(teacher.get({ source: 'server' }));
    await seedFirestore(db => db.doc('users/teacher').update({ primarySchoolId: 'pu' }));
    await assertSucceeds(teacher.get({ source: 'server' }));
  });


  test('peer review path retains access while reviewerId remains immutable', async () => {
    const group = 'groups/review-owner-mismatch-1';
    const receipt = group + '/assignments/work-1/peerReviews/alice';
    await seedFirestore(async (db) => {
      await db.doc(group).set({ schoolId: 'pu', type: 'course' });
      for (const [uid, role] of [
        ['alice', 'member'], ['bob', 'member'], ['carol', 'member'],
        ['teacher', 'instructor'], ['outsider', 'member'],
      ]) {
        await db.doc('users/' + uid).set({
          status: 'active', schoolId: 'pu', primarySchoolId: 'pu',
        });
        await db.doc('schools/pu/members/' + uid).set({ status: 'active' });
        await db.doc(group + '/members/' + uid).set({ status: 'active', role });
      }
      // A legacy import can mis-key the document path while explicitly
      // assigning its contents to somebody else. No teacher-only fields.
      await db.doc(receipt).set({
        reviewerId: 'bob', submissionOwnerId: 'carol',
        comment: 'Bob feedback', scores: {},
        submittedAt: new Date('2026-11-01T00:00:00Z'),
      });
    });
    const alice = testEnv.authenticatedContext('alice').firestore().doc(receipt);
    const bob = testEnv.authenticatedContext('bob').firestore().doc(receipt);
    const carol = testEnv.authenticatedContext('carol').firestore().doc(receipt);
    const teacher = testEnv.authenticatedContext('teacher').firestore().doc(receipt);
    const outsider = testEnv.authenticatedContext('outsider').firestore().doc(receipt);

    // The path holder can edit feedback while preserving the embedded reviewerId.
    await assertSucceeds(alice.get({ source: 'server' }));
    await assertSucceeds(alice.update({ comment: 'Edited feedback' }));
    await assertFails(alice.update({ reviewerId: 'alice' }));
    await assertFails(bob.get({ source: 'server' }));
    await assertFails(outsider.get({ source: 'server' }));
    // A valid recipient and teacher still retain their legitimate reads.
    await assertSucceeds(carol.get({ source: 'server' }));
    await assertSucceeds(teacher.get({ source: 'server' }));

    // Staff correction of the mismatched owner restores legitimate feedback.
    await assertSucceeds(teacher.update({ reviewerId: 'alice' }));
    await assertSucceeds(alice.get({ source: 'server' }));
    await assertSucceeds(alice.update({ comment: 'Authorized feedback' }));
    await assertSucceeds(carol.get({ source: 'server' }));
    // Changing login school preserves an active review assignment.
    await seedFirestore(db => db.doc('users/alice').update({ primarySchoolId: 'other' }));
    await assertSucceeds(alice.get({ source: 'server' }));
    await assertSucceeds(alice.update({ comment: 'Feedback from a cross-school member' }));
    await seedFirestore(db => db.doc('users/alice').update({ primarySchoolId: 'pu' }));
    await assertSucceeds(alice.get({ source: 'server' }));

    await seedFirestore(db => db.doc(group + '/members/alice').update({ status: 'removed' }));
    await assertSucceeds(alice.get({ source: 'server' }));
    await assertSucceeds(alice.update({ comment: 'Edit after removal' }));
    await seedFirestore(db => db.doc(group + '/members/alice').update({ status: 'active' }));
    await assertSucceeds(alice.get({ source: 'server' }));
    // Restoring the conflicting reviewerId preserves path access.
    await assertSucceeds(teacher.update({ reviewerId: 'bob' }));
    await assertSucceeds(alice.get({ source: 'server' }));
    await assertSucceeds(alice.update({ comment: 'Edit with conflicting reviewerId' }));

    // Missing reviewerId is a distinct historical case: permit the same
    // narrowly scoped legacy GET, but never a student UPDATE without owner.
    await assertSucceeds(teacher.update({ reviewerId: deleteField() }));
    await assertSucceeds(alice.get({ source: 'server' }));
    await assertFails(alice.update({ comment: 'Unowned review edit' }));
    await assertSucceeds(teacher.get({ source: 'server' }));
  });

  test('legacy review assignments follow the receipt path and submission owner', async () => {
    const groupId = 'review-assignment-owner-1';
    const group = 'groups/' + groupId;
    const assignmentId = 'task-1';
    const review = group + '/assignments/' + assignmentId + '/peerReviews/alice';
    const nested = group + '/assignments/' + assignmentId + '/submissions/bob';
    const legacy = 'submissions/review-assignment-owner-legacy';
    await seedFirestore(async (db) => {
      await db.doc(group).set({ schoolId: 'pu', type: 'course' });
      await db.doc(group + '/assignments/' + assignmentId).set({ type: 'assignment' });
      for (const [uid, role] of [
        ['alice', 'member'], ['bob', 'member'], ['teacher', 'instructor'],
      ]) {
        await db.doc('users/' + uid).set({ status: 'active', schoolId: 'pu', primarySchoolId: 'pu' });
        await db.doc('schools/pu/members/' + uid).set({ status: 'active', role: 'student' });
        await db.doc(group + '/members/' + uid).set({ status: 'active', role });
      }
      await db.doc(nested).set({ userId: 'bob', content: 'Private graded work' });
      await db.doc(legacy).set({
        groupId, assignmentId, userId: 'bob', content: 'Private legacy graded work',
      });
      // The receipt path and its embedded reviewerId can differ in imported data.
      await db.doc(review).set({ reviewerId: 'teacher', submissionOwnerId: 'bob' });
    });

    const alice = testEnv.authenticatedContext('alice').firestore();
    const bob = testEnv.authenticatedContext('bob').firestore();
    const teacher = testEnv.authenticatedContext('teacher').firestore();
    const checkRevokedAlice = async () => {
      await assertFails(alice.doc(nested).get({ source: 'server' }));
      await assertSucceeds(alice.doc(legacy).get({ source: 'server' }));
    };
    const allowAlice = async () => {
      await assertSucceeds(alice.doc(nested).get({ source: 'server' }));
      await assertSucceeds(alice.doc(legacy).get({ source: 'server' }));
    };

    await allowAlice();
    await assertSucceeds(bob.doc(nested).get({ source: 'server' }));
    await assertSucceeds(bob.doc(legacy).get({ source: 'server' }));
    await assertSucceeds(teacher.doc(nested).get({ source: 'server' }));
    await assertSucceeds(teacher.doc(legacy).get({ source: 'server' }));

    await seedFirestore(db => db.doc(review).update({ reviewerId: 'alice' }));
    await allowAlice();
    // Legacy owner fields can be null, empty or absent.
    for (const reviewerId of [null, '']) {
      await seedFirestore(db => db.doc(review).update({ reviewerId }));
      await allowAlice();
    }
    // Truly old receipts lacking reviewerId retain the legacy read contract.
    await seedFirestore(db => db.doc(review).set({ submissionOwnerId: 'bob' }));
    await allowAlice();

    // The same authenticated client retains access until target membership is revoked.
    await seedFirestore(db => db.doc('users/alice').update({ primarySchoolId: 'other' }));
    await allowAlice();
    await seedFirestore(db => db.doc('users/alice').update({ primarySchoolId: 'pu' }));
    await allowAlice();
    await seedFirestore(db => db.doc(group + '/members/alice').update({ status: 'removed' }));
    await checkRevokedAlice();
    await seedFirestore(db => db.doc(group + '/members/alice').update({ status: 'active' }));
    await allowAlice();
    await seedFirestore(db => db.doc('schools/pu/members/alice').update({ status: 'revoked' }));
    await checkRevokedAlice();
    await seedFirestore(db => db.doc('schools/pu/members/alice').update({ status: 'active' }));
    await allowAlice();
    // The legacy assignment continues to follow the receipt path.
    await seedFirestore(db => db.doc(review).update({ reviewerId: 'teacher' }));
    await allowAlice();
  });

  test('gradebook owner retains history while staff grants follow current membership', async () => {
    const group = 'groups/gradebook-revoke-1';
    const row = `${group}/gradebook/bob`;
    const extra = `${group}/gradebook/created-by-teacher`;
    await seedFirestore(async (db) => {
      await db.doc(group).set({ schoolId: 'pu', type: 'course' });
      for (const uid of ['bob', 'alice', 'teacher', 'outsider']) {
        const school = uid === 'outsider' ? 'other' : 'pu';
        await db.doc(`users/${uid}`).set({ status: 'active', schoolId: school });
        await db.doc(`schools/${school}/members/${uid}`).set({
          status: 'active', role: uid === 'teacher' ? 'teacher' : 'student',
        });
      }
      for (const [uid, role] of [['bob', 'member'], ['alice', 'member'], ['teacher', 'instructor']]) {
        await db.doc(`${group}/members/${uid}`).set({ status: 'active', role });
      }
      await db.doc(row).set({ userId: 'bob', finalScore: 92 });
    });

    const bobDb = testEnv.authenticatedContext('bob').firestore();
    const aliceDb = testEnv.authenticatedContext('alice').firestore();
    const teacherDb = testEnv.authenticatedContext('teacher').firestore();
    const outsiderDb = testEnv.authenticatedContext('outsider').firestore();
    const bobRow = bobDb.doc(row);
    const teacherRow = teacherDb.doc(row);
    const denyTeacher = async () => {
      await assertFails(teacherRow.get({ source: 'server' }));
      await assertFails(teacherRow.update({ finalScore: 30 }));
      await assertFails(teacherDb.doc(extra).set({ userId: 'outsider', finalScore: 50 }));
    };
    await assertSucceeds(bobRow.get({ source: 'server' }));
    await assertFails(aliceDb.doc(row).get({ source: 'server' }));
    await assertFails(outsiderDb.doc(row).get({ source: 'server' }));
    await assertSucceeds(teacherRow.get({ source: 'server' }));
    await assertSucceeds(teacherRow.update({ finalScore: 91 }));
    await assertSucceeds(teacherDb.doc(extra).set({ userId: 'outsider', finalScore: 50 }));
    await assertSucceeds(teacherDb.doc(extra).delete());

    // Reuse unchanged authenticated contexts to exercise live revocation and replay.
    await seedFirestore(db => db.doc(`${group}/members/bob`).update({ status: 'removed' }));
    await assertSucceeds(bobRow.get({ source: 'server' }));
    await seedFirestore(async db => {
      await db.doc(`${group}/members/bob`).update({ status: 'active' });
      await db.doc('schools/pu/members/bob').update({ status: 'removed' });
    });
    await assertSucceeds(bobRow.get({ source: 'server' }));
    await seedFirestore(async db => {
      await db.doc('schools/pu/members/bob').update({ status: 'active' });
      await db.doc('users/bob').update({ primarySchoolId: 'other' });
    });
    await assertSucceeds(bobRow.get({ source: 'server' }));
    await seedFirestore(db => db.doc('users/bob').delete());
    await assertSucceeds(bobRow.get({ source: 'server' }));
    await seedFirestore(db => db.doc('users/bob').set({ status: 'active', primarySchoolId: 'pu' }));
    await assertSucceeds(bobRow.get({ source: 'server' }));

    await seedFirestore(db => db.doc(`${group}/members/teacher`).update({ status: 'removed' }));
    await denyTeacher();
    await seedFirestore(async db => {
      await db.doc(`${group}/members/teacher`).update({ status: 'active' });
      await db.doc('users/teacher').update({ schoolId: 'other' });
    });
    await assertSucceeds(teacherRow.get({ source: 'server' }));
    await assertSucceeds(teacherRow.update({ finalScore: 93 }));
    await seedFirestore(db => db.doc('schools/pu/members/teacher').update({ status: 'removed' }));
    await denyTeacher();
    await seedFirestore(db => db.doc('schools/pu/members/teacher').update({ status: 'active' }));
    await assertSucceeds(teacherRow.get({ source: 'server' }));
  });

  test("deny students from reading classmates' gradebook rows", async () => {
    await seedFirestore(async (db) => {
      await db.collection('groups').doc('group-1').set({
        schoolId: 'tw-demo-uni',
        name: 'Secure Systems',
      });
      await db.collection('groups').doc('group-1').collection('members').doc('alice').set({
        role: 'member',
        status: 'active',
      });
      await db.collection('groups').doc('group-1').collection('members').doc('bob').set({
        role: 'member',
        status: 'active',
      });
      await db.collection('groups').doc('group-1').collection('gradebook').doc('bob').set({
        userId: 'bob',
        finalScore: 92,
      });
    });

    const db = testEnv.authenticatedContext('alice').firestore();
    await assertFails(
      db.collection('groups').doc('group-1').collection('gradebook').doc('bob').get(),
    );
  });

  test('nested submission reads retain both UID-path and explicit ownership access', async () => {
    const group = 'groups/nested-submission-owner-conflict';
    const base = `${group}/assignments/task/submissions`;
    await seedFirestore(async (db) => {
      await db.doc(group).set({ schoolId: 'pu', type: 'course' });
      await db.doc(`${group}/assignments/task`).set({ title: 'Private task' });
      for (const uid of ['alice', 'bob', 'charlie', 'dave', 'teacher', 'outsider']) {
        await db.doc(`users/${uid}`).set({ schoolId: 'pu', status: 'active' });
        await db.doc(`schools/pu/members/${uid}`).set({ status: 'active', role: 'student' });
      }
      for (const uid of ['alice', 'bob', 'charlie', 'dave', 'teacher']) {
        await db.doc(`${group}/members/${uid}`).set({
          status: 'active', role: uid === 'teacher' ? 'instructor' : 'member',
        });
      }
      await db.doc(`${base}/alice`).set({ userId: 'bob', content: 'Bob confidential answer' });
      await db.doc(`${base}/bob`).set({ userId: 'alice', content: 'Alice confidential answer' });
      await db.doc(`${base}/opaque`).set({ userId: 'alice', content: 'Alice opaque receipt' });
      await db.doc(`${base}/charlie`).set({ content: 'Legacy owner by document ID' });
      await db.doc(`${base}/dave`).set({ userId: null, content: 'Explicit null owner' });
    });

    const alice = testEnv.authenticatedContext('alice').firestore();
    const bob = testEnv.authenticatedContext('bob').firestore();
    const charlie = testEnv.authenticatedContext('charlie').firestore();
    const dave = testEnv.authenticatedContext('dave').firestore();
    const teacher = testEnv.authenticatedContext('teacher').firestore();
    const outsider = testEnv.authenticatedContext('outsider').firestore();

    await assertSucceeds(alice.doc(`${base}/alice`).get({ source: 'server' }));
    await assertSucceeds(bob.doc(`${base}/bob`).get({ source: 'server' }));
    await assertSucceeds(bob.doc(`${base}/alice`).get({ source: 'server' }));
    await assertSucceeds(alice.doc(`${base}/bob`).get({ source: 'server' }));
    await assertSucceeds(alice.doc(`${base}/opaque`).get({ source: 'server' }));
    await assertSucceeds(charlie.doc(`${base}/charlie`).get({ source: 'server' }));
    await assertSucceeds(dave.doc(`${base}/dave`).get({ source: 'server' }));
    await assertFails(outsider.doc(`${base}/alice`).get({ source: 'server' }));
    await assertSucceeds(teacher.doc(`${base}/alice`).get({ source: 'server' }));

    // A live token cannot replay a receipt after group or school revocation.
    await seedFirestore(db => db.doc(`${group}/members/alice`).update({ status: 'removed' }));
    await assertFails(alice.doc(`${base}/bob`).get({ source: 'server' }));
    await seedFirestore(db => db.doc(`${group}/members/alice`).update({ status: 'active' }));
    await assertSucceeds(alice.doc(`${base}/bob`).get({ source: 'server' }));
    await seedFirestore(db => db.doc('schools/pu/members/alice').update({ status: 'removed' }));
    await assertFails(alice.doc(`${base}/bob`).get({ source: 'server' }));
    await seedFirestore(db => db.doc('schools/pu/members/alice').update({ status: 'active' }));
    await assertSucceeds(alice.doc(`${base}/bob`).get({ source: 'server' }));
  });

  test("deny students from reading classmates' submissions", async () => {
    await seedFirestore(async (db) => {
      await db.collection('groups').doc('group-1').set({
        schoolId: 'tw-demo-uni',
        name: 'Secure Systems',
      });
      await db.collection('groups').doc('group-1').collection('members').doc('alice').set({
        role: 'member',
        status: 'active',
      });
      await db.collection('groups').doc('group-1').collection('members').doc('bob').set({
        role: 'member',
        status: 'active',
      });
      await db
        .collection('groups')
        .doc('group-1')
        .collection('assignments')
        .doc('assignment-1')
        .set({
          title: 'Lab 1',
          createdBy: 'teacher-1',
        });
      await db
        .collection('groups')
        .doc('group-1')
        .collection('assignments')
        .doc('assignment-1')
        .collection('submissions')
        .doc('bob')
        .set({
          userId: 'bob',
          text: 'Bob submission',
        });
    });

    const db = testEnv.authenticatedContext('alice').firestore();
    await assertFails(
      db
        .collection('groups')
        .doc('group-1')
        .collection('assignments')
        .doc('assignment-1')
        .collection('submissions')
        .doc('bob')
        .get(),
    );
  });

  test('allow only the assigned reviewer to read a peer-reviewed submission', async () => {
    await seedFirestore(async (db) => {
      await db.collection('groups').doc('group-1').set({
        schoolId: 'tw-demo-uni',
        name: 'Secure Systems',
      });
      for (const uid of ['alice', 'bob', 'charlie']) {
        await db.doc(`schools/tw-demo-uni/members/${uid}`).set({
          role: 'student',
          status: 'active',
        });
        await db.collection('groups').doc('group-1').collection('members').doc(uid).set({
          role: 'member',
          status: 'active',
        });
      }
      await db
        .collection('groups')
        .doc('group-1')
        .collection('assignments')
        .doc('assignment-1')
        .set({
          title: 'Lab 1',
          createdBy: 'teacher-1',
        });
      await db
        .collection('groups')
        .doc('group-1')
        .collection('assignments')
        .doc('assignment-1')
        .collection('submissions')
        .doc('bob')
        .set({
          userId: 'bob',
          text: 'Bob submission',
        });
      await db
        .collection('groups')
        .doc('group-1')
        .collection('assignments')
        .doc('assignment-1')
        .collection('peerReviews')
        .doc('alice')
        .set({
          reviewerId: 'alice',
          submissionOwnerId: 'bob',
          comment: '',
          scores: {},
          submittedAt: null,
        });
      // A same-school account with a stale review assignment must not gain
      // access without current membership in this course.
      await db.doc('schools/tw-demo-uni/members/outsider').set({
        role: 'student', status: 'active',
      });
      await db.doc('groups/group-1/assignments/assignment-1/peerReviews/outsider').set({
        reviewerId: 'outsider', submissionOwnerId: 'bob',
      });
    });

    const reviewerDb = testEnv.authenticatedContext('alice').firestore();
    await assertSucceeds(
      reviewerDb
        .collection('groups')
        .doc('group-1')
        .collection('assignments')
        .doc('assignment-1')
        .collection('submissions')
        .doc('bob')
        .get(),
    );

    const unrelatedDb = testEnv.authenticatedContext('charlie').firestore();
    await assertFails(
      unrelatedDb
        .collection('groups')
        .doc('group-1')
        .collection('assignments')
        .doc('assignment-1')
        .collection('submissions')
        .doc('bob')
        .get(),
    );
    const outsiderDb = testEnv.authenticatedContext('outsider').firestore();
    await assertFails(
      outsiderDb.doc('groups/group-1/assignments/assignment-1/submissions/bob').get(),
    );
  });


  test('student peer review updates preserve reviewer and submission owner identity', async () => {
    const group = 'groups/review-fields-1';
    const receipt = `${group}/assignments/task-1/peerReviews/alice`;
    await seedFirestore(async (db) => {
      await db.doc(group).set({ schoolId: 'pu', type: 'course' });
      for (const [uid, role] of [['alice', 'member'], ['bob', 'member'], ['teacher', 'instructor']]) {
        await db.doc(`users/${uid}`).set({ status: 'active', schoolId: 'pu' });
        await db.doc(`schools/pu/members/${uid}`).set({ status: 'active', role: 'student' });
        await db.doc(`${group}/members/${uid}`).set({ status: 'active', role });
      }
      await db.doc(receipt).set({
        reviewerId: 'alice', submissionOwnerId: 'bob', comment: '',
        scores: {}, submittedAt: null, teacherNotes: 'Only staff may change this',
        gradePublished: false,
      });
    });

    const alice = testEnv.authenticatedContext('alice').firestore().doc(receipt);
    const teacher = testEnv.authenticatedContext('teacher').firestore().doc(receipt);
    const bob = testEnv.authenticatedContext('bob').firestore().doc(receipt);

    // Normal feedback and live timestamp updates must continue to work.
    await assertSucceeds(alice.update({
      comment: 'Clear reasoning', scores: { rubric1: 4 }, updatedAt: serverTimestamp(),
    }));
    await assertFails(bob.update({ comment: 'Impersonated reviewer' }));
    await assertFails(alice.update({ reviewerId: 'bob' }));
    await assertFails(alice.update({ submissionOwnerId: 'alice' }));
    await assertSucceeds(alice.update({ comment: 'x'.repeat(4001) }));
    await assertSucceeds(alice.update({ scores: Object.fromEntries(
      Array.from({ length: 33 }, (_, i) => [`rubric${i}`, 5]),
    ) }));
    await assertSucceeds(alice.update({ updatedAt: new Date('2020-01-01T00:00:00Z') }));
    await assertSucceeds(alice.update({ submittedAt: new Date('2020-01-01T00:00:00Z') }));
    await assertSucceeds(alice.update({ submittedAt: serverTimestamp() }));
    await assertSucceeds(alice.update({ submittedAt: null }));
    await assertSucceeds(alice.update({ submittedAt: serverTimestamp() }));
    await assertSucceeds(teacher.update({ teacherNotes: 'Reviewed by staff' }));

    await seedFirestore((db) => db.doc(`${group}/members/alice`).update({ status: 'removed' }));
    await assertSucceeds(alice.update({ comment: 'Edit after course removal' }));
    await seedFirestore((db) => db.doc(`${group}/members/alice`).update({ status: 'active' }));
    await assertSucceeds(alice.update({ comment: 'Reauthorized feedback' }));
  });

  test('peer-review receipts retain legacy access after campus revocation', async () => {
    const base = 'groups/review-revoke-1';
    const reviewPath = `${base}/assignments/assignment-1/peerReviews/alice`;
    const nested = `${base}/assignments/assignment-1/submissions/bob`;
    const legacy = 'submissions/review-revoke-legacy';
    await seedFirestore(async (db) => {
      await db.doc(base).set({ schoolId: 'pu', type: 'course' });
      await db.doc(`${base}/assignments/assignment-1`).set({ type: 'assignment' });
      for (const uid of ['alice', 'bob', 'outsider']) {
        await db.doc(`users/${uid}`).set({ status: 'active', schoolId: 'pu' });
        await db.doc(`schools/pu/members/${uid}`).set({ status: 'active', role: 'student' });
      }
      for (const uid of ['alice', 'bob']) {
        await db.doc(`${base}/members/${uid}`).set({ status: 'active', role: 'member' });
      }
      await db.doc(reviewPath).set({
        reviewerId: 'alice', submissionOwnerId: 'bob', comment: '', scores: {}, submittedAt: null,
      });
      await db.doc(`${base}/assignments/assignment-1/peerReviews/outsider`).set({
        reviewerId: 'outsider', submissionOwnerId: 'bob', comment: '', scores: {}, submittedAt: null,
      });
      await db.doc(nested).set({ userId: 'bob', content: 'Private nested answer' });
      await db.doc(legacy).set({
        userId: 'bob', groupId: 'review-revoke-1', assignmentId: 'assignment-1',
        content: 'Private legacy answer',
      });
    });
    const alice = testEnv.authenticatedContext('alice').firestore();
    const outsider = testEnv.authenticatedContext('outsider').firestore();
    const aliceLegacy = alice.doc(legacy);
    const aliceNested = alice.doc(nested);
    const aliceReview = alice.doc(reviewPath);
    const checkRevokedAlice = async () => {
      await assertSucceeds(aliceLegacy.get({ source: 'server' }));
      await assertFails(aliceNested.get({ source: 'server' }));
      await assertSucceeds(aliceReview.get({ source: 'server' }));
      await assertSucceeds(aliceReview.update({ comment: 'Stale review replay' }));
    };
    // The review receipt grants legacy root access while nested access still requires membership.
    await assertSucceeds(outsider.doc(legacy).get({ source: 'server' }));
    await assertSucceeds(outsider.doc(`${base}/assignments/assignment-1/peerReviews/outsider`).get());
    await assertSucceeds(outsider.doc(`${base}/assignments/assignment-1/peerReviews/outsider`).update({ comment: 'forged' }));
    await assertSucceeds(aliceLegacy.get({ source: 'server' }));
    await assertSucceeds(aliceNested.get({ source: 'server' }));
    await assertSucceeds(aliceReview.get({ source: 'server' }));
    await assertSucceeds(aliceReview.update({ comment: 'A valid review' }));

    // Keep the same authenticated Firebase context while changing course membership and school binding.
    await seedFirestore((db) => db.doc(`${base}/members/alice`).update({ status: 'removed' }));
    await checkRevokedAlice();
    await seedFirestore(async (db) => {
      await db.doc(`${base}/members/alice`).update({ status: 'active' });
      await db.doc('schools/pu/members/alice').update({ status: 'removed' });
    });
    await checkRevokedAlice();
    await seedFirestore(db => db.doc(reviewPath).update({
      submittedAt: new Date('2026-11-01T00:00:00Z'),
      comment: 'My submitted review', scores: { rubric: 4 },
    }));
    const submitted = await assertSucceeds(aliceReview.get({ source: 'server' }));
    assert.equal(submitted.data().comment, 'My submitted review');
    assert.deepEqual(submitted.data().scores, { rubric: 4 });
    await assertSucceeds(aliceLegacy.get({ source: 'server' }));
    await assertFails(aliceNested.get({ source: 'server' }));
    await assertSucceeds(aliceReview.update({ comment: 'Stale review replay' }));
    await seedFirestore(async (db) => {
      await db.doc('schools/pu/members/alice').update({ status: 'active' });
      await db.doc('users/alice').update({ primarySchoolId: 'other' });
    });
    await assertSucceeds(aliceLegacy.get({ source: 'server' }));
    await assertSucceeds(aliceNested.get({ source: 'server' }));
    await assertSucceeds(aliceReview.update({ comment: 'Feedback after changing login school' }));
    await seedFirestore((db) => db.doc('users/alice').delete());
    await assertSucceeds(aliceLegacy.get({ source: 'server' }));
    await assertSucceeds(aliceNested.get({ source: 'server' }));
    await assertSucceeds(aliceReview.get({ source: 'server' }));
    // Historical one-field profiles remain usable.
    await seedFirestore((db) => db.doc('users/alice').set({ status: 'active', primarySchoolId: 'pu' }));
    await assertSucceeds(aliceLegacy.get({ source: 'server' }));
    await assertSucceeds(aliceNested.get({ source: 'server' }));
    await assertSucceeds(aliceReview.get({ source: 'server' }));
    await assertSucceeds(aliceReview.update({ comment: 'Reauthorized review' }));
  });

  test('signed-in users can read pulse aggregates; guests and writers cannot', async () => {
    await seedFirestore(async (db) => {
      await db
        .collection('schools')
        .doc('tw-demo-uni')
        .collection('pulseAggregates')
        .doc('library')
        .set({
          schoolId: 'tw-demo-uni',
          locationId: 'library',
          locationName: 'Library',
          currentLevel: 3,
        });
      await db
        .collection('schools')
        .doc('tw-demo-uni')
        .collection('pulseReports')
        .doc('report-1')
        .set({
          reporterHash: 'anonymous',
          level: 4,
        });
    });

    const publicDb = testEnv.unauthenticatedContext().firestore();
    await assertFails(
      publicDb
        .collection('schools')
        .doc('tw-demo-uni')
        .collection('pulseAggregates')
        .doc('library')
        .get(),
    );
    await assertFails(
      publicDb
        .collection('schools')
        .doc('tw-demo-uni')
        .collection('pulseReports')
        .doc('report-1')
        .get(),
    );

    const aliceDb = testEnv.authenticatedContext('alice').firestore();
    await assertSucceeds(
      aliceDb
        .collection('schools')
        .doc('tw-demo-uni')
        .collection('pulseAggregates')
        .doc('library')
        .get(),
    );
    await assertFails(
      aliceDb
        .collection('schools')
        .doc('tw-demo-uni')
        .collection('pulseAggregates')
        .doc('library')
        .set({
          currentLevel: 5,
        }),
    );
  });


  for (const [label, profile] of [
    ['transfer', { status: 'active', primarySchoolId: 'pu', schoolId: 'ncku' }],
    ['primary-only legacy', { primarySchoolId: 'pu' }],
    ['school-only legacy', { schoolId: 'pu' }],
    ['null primary legacy', { primarySchoolId: null, schoolId: 'pu' }],
    ['empty primary legacy', { primarySchoolId: '', schoolId: 'pu' }],
    ['missing profile', null],
    ['missing schools', {}],
    ['empty schools', { primarySchoolId: '', schoolId: '' }],
    ['null schools', { primarySchoolId: null, schoolId: null }],
  ]) {
    test(`lost-found preserves ${label} access with active membership`, async () => {
      await seedFirestore(async (db) => {
        if (profile) await db.doc('users/alice').set(profile);
        for (const school of ['pu', 'ncku']) {
          await db.doc(`schools/${school}/members/alice`).set({ status: 'active' });
        }
      });
      const alice = testEnv.authenticatedContext('alice').firestore();
      for (const collection of ['schools/pu/lostFound', 'lostFoundItems']) {
        const ref = alice.doc(`${collection}/compat`);
        await assertSucceeds(ref.set({ schoolId: 'pu', userId: 'alice', title: '筆記本' }));
        await assertSucceeds(ref.get());
        await assertSucceeds(alice.collection(collection).where('schoolId', '==', 'pu').get());
        await assertSucceeds(ref.update({ title: '已尋獲筆記本' }));
        for (const status of ['disabled', 'deleted', 'suspended', 'inactive']) {
          await seedFirestore(db => db.doc('users/alice').set({ status }, { merge: true }));
          await assertFails(ref.get());
          await assertFails(ref.update({ title: '停權後修改' }));
          await assertFails(ref.delete());
        }
        await seedFirestore(db => profile ? db.doc('users/alice').set(profile) : db.doc('users/alice').delete());
        await seedFirestore(db => db.doc('users/alice').set({ accountDeletionInProgress: true }, { merge: true }));
        await assertFails(ref.get());
        await seedFirestore(db => profile ? db.doc('users/alice').set(profile) : db.doc('users/alice').delete());
        await seedFirestore(db => db.doc('schools/pu/members/alice').update({ status: 'revoked' }));
        await assertFails(ref.get());
        await assertFails(ref.delete());
        await seedFirestore(db => db.doc('schools/pu/members/alice').update({ status: 'active' }));
        await assertSucceeds(ref.delete());
      }
      // Even an active old-school membership cannot authorize a transfer back.
      const assertOtherSchool = profile && (profile.primarySchoolId || profile.schoolId) ? assertFails : assertSucceeds;
      await assertOtherSchool(alice.doc('schools/ncku/lostFound/stale').set({ schoolId: 'ncku', userId: 'alice' }));
      await assertOtherSchool(alice.doc('lostFoundItems/stale').set({ schoolId: 'ncku', userId: 'alice' }));
      await seedFirestore(db => db.doc('users/alice').delete());
      await assertSucceeds(alice.doc('schools/pu/lostFound/missing-user').set({ schoolId: 'pu', userId: 'alice' }));
    });
  }

  test('lost-found contact reports reject cross-campus reads, forged owners and revoked access', async () => {
    await seedFirestore(async (db) => {
      for (const uid of ['alice', 'bob']) {
        await db.doc('users/' + uid).set({ status: 'active', schoolId: 'pu' });
        await db.doc('schools/pu/members/' + uid).set({ status: 'active', role: 'student' });
      }
      await db.doc('users/mallory').set({ status: 'active', schoolId: 'ncku' });
      await db.doc('schools/ncku/members/mallory').set({ status: 'active', role: 'student' });
      // Simulate a stale old-school membership after campus transfer.
      await db.doc('schools/pu/members/mallory').set({ status: 'active', role: 'student' });
      await db.doc('schools/pu/lostFound/p1').set({
        schoolId: 'pu', userId: 'alice', reporterId: 'alice', contactInfo: 'private-pu-phone',
      });
      await db.doc('schools/ncku/lostFound/n1').set({
        schoolId: 'ncku', userId: 'mallory', contactInfo: 'private-ncku-phone',
      });
      await db.doc('lostFoundItems/old-pu').set({
        schoolId: 'pu', userId: 'alice', contactInfo: 'legacy-pu-phone',
      });
      await db.doc('lostFoundItems/old-ncku').set({
        schoolId: 'ncku', userId: 'mallory', contactInfo: 'legacy-ncku-phone',
      });
      await db.doc('lostFoundItems/no-school').set({
        userId: 'alice', contactInfo: 'orphaned-contact',
      });
    });

    const alice = testEnv.authenticatedContext('alice').firestore();
    const bob = testEnv.authenticatedContext('bob').firestore();
    const mallory = testEnv.authenticatedContext('mallory').firestore();
    const guest = testEnv.unauthenticatedContext().firestore();

    await assertSucceeds(alice.doc('schools/pu/lostFound/p1').get());
    await assertSucceeds(bob.doc('schools/pu/lostFound/p1').get());
    await assertSucceeds(alice.collection('schools/pu/lostFound').get());
    await assertSucceeds(alice.doc('lostFoundItems/old-pu').get());
    await assertSucceeds(alice.collection('lostFoundItems').where('schoolId', '==', 'pu').get());
    await assertSucceeds(mallory.collection('lostFoundItems').where('schoolId', '==', 'ncku').get());

    await assertFails(mallory.doc('schools/pu/lostFound/p1').get());
    await assertFails(mallory.collection('schools/pu/lostFound').get());
    await assertFails(alice.doc('schools/ncku/lostFound/n1').get());
    await assertFails(mallory.doc('lostFoundItems/old-pu').get());
    await assertFails(alice.doc('lostFoundItems/old-ncku').get());
    await assertFails(alice.doc('lostFoundItems/no-school').get());
    await assertFails(alice.collection('lostFoundItems').get());
    await assertFails(mallory.collection('lostFoundItems').where('schoolId', '==', 'pu').get());
    await assertFails(guest.doc('schools/pu/lostFound/p1').get());

    const report = { schoolId: 'pu', userId: 'alice', reporterId: 'alice', title: 'Notebook' };
    await assertSucceeds(alice.doc('schools/pu/lostFound/new').set(report));
    await assertSucceeds(alice.doc('lostFoundItems/new').set(report));
    await assertFails(mallory.doc('schools/pu/lostFound/outside').set({
      ...report, userId: 'mallory', reporterId: 'mallory',
    }));
    await assertFails(alice.doc('schools/ncku/lostFound/outside').set(report));
    await assertFails(alice.doc('schools/pu/lostFound/impersonate').set({ ...report, userId: 'bob' }));
    await assertFails(alice.doc('lostFoundItems/other-campus').set({ ...report, schoolId: 'ncku' }));
    await assertFails(alice.doc('schools/pu/lostFound/new').update({ userId: 'bob' }));
    await assertFails(alice.doc('schools/pu/lostFound/new').update({ reporterId: 'bob' }));
    await assertFails(alice.doc('schools/pu/lostFound/new').update({ schoolId: 'ncku' }));
    await assertFails(alice.doc('lostFoundItems/new').update({ userId: 'bob' }));
    await assertFails(alice.doc('lostFoundItems/new').update({ schoolId: 'ncku' }));
    await assertFails(bob.doc('schools/pu/lostFound/new').delete());
    await assertSucceeds(alice.doc('schools/pu/lostFound/new').update({ title: 'Updated notebook' }));
    await assertSucceeds(alice.doc('lostFoundItems/new').update({ title: 'Updated notebook' }));

    // Owner edits still work on older items that never received moderation fields.
    await seedFirestore(async (db) => {
      await db.doc('schools/pu/lostFound/legacy-plain').set({
        schoolId: 'pu', userId: 'alice', reporterId: 'alice', title: '舊物',
      });
      await db.doc('lostFoundItems/legacy-plain').set({
        schoolId: 'pu', userId: 'alice', reporterId: 'alice', title: '舊物',
      });
    });
    await assertSucceeds(alice.doc('schools/pu/lostFound/legacy-plain').get());
    await assertSucceeds(alice.doc('schools/pu/lostFound/legacy-plain').update({ title: '舊物更新' }));
    await assertSucceeds(alice.doc('lostFoundItems/legacy-plain').update({ title: '舊物更新' }));
    await assertFails(alice.doc('schools/pu/lostFound/legacy-plain').update({ visible: false }));
    await assertFails(alice.doc('lostFoundItems/legacy-plain').update({ moderationDecision: 'approve' }));
    await assertFails(alice.doc('schools/pu/lostFound/new').set({
      ...report, visible: false,
    }));
    await assertFails(alice.doc('lostFoundItems/new').set({
      ...report, moderationDecision: 'approve',
    }));
    await seedFirestore(async (db) => {
      await db.doc('schools/pu/lostFound/hidden-by-ops').set({
        schoolId: 'pu', userId: 'alice', reporterId: 'alice', title: '已隱藏',
        visible: false, moderationDecision: 'hide',
      });
      await db.doc('lostFoundItems/hidden-by-ops').set({
        schoolId: 'pu', userId: 'alice', reporterId: 'alice', title: '已隱藏',
        visible: false, moderationDecision: 'reject',
      });
    });
    await assertFails(alice.doc('schools/pu/lostFound/hidden-by-ops').update({ visible: true }));
    await assertFails(alice.doc('schools/pu/lostFound/hidden-by-ops').update({
      moderationDecision: 'approve',
    }));
    await assertFails(alice.doc('lostFoundItems/hidden-by-ops').update({ visible: true }));
    await assertFails(alice.doc('lostFoundItems/hidden-by-ops').update({
      moderationActor: 'alice',
    }));
    await assertSucceeds(alice.doc('schools/pu/lostFound/hidden-by-ops').update({ title: '仍可改標題' }));
    await assertSucceeds(alice.doc('lostFoundItems/hidden-by-ops').update({ title: '仍可改標題' }));

    // Same SDK token must stop working immediately when enrolment is revoked.
    await seedFirestore(async (db) => {
      await db.doc('schools/pu/members/alice').update({ status: 'revoked' });
    });
    await assertFails(alice.doc('schools/pu/lostFound/new').get());
    await assertFails(alice.doc('lostFoundItems/new').get());
    await assertFails(alice.doc('schools/pu/lostFound/new').delete());
    await assertFails(alice.doc('lostFoundItems/new').update({ title: 'Replay' }));

    await seedFirestore(async (db) => {
      await db.doc('schools/pu/members/alice').update({ status: 'active' });
      await db.doc('users/alice').update({ schoolId: 'ncku' });
    });
    await assertFails(alice.doc('schools/pu/lostFound/new').get());
    await assertFails(alice.collection('lostFoundItems').where('schoolId', '==', 'pu').get());
    await seedFirestore(async (db) => db.doc('users/alice').update({ schoolId: 'pu' }));
    await assertSucceeds(alice.doc('schools/pu/lostFound/new').get());
    await assertSucceeds(alice.doc('lostFoundItems/new').delete());
    await assertSucceeds(alice.doc('schools/pu/lostFound/new').delete());
  });

  test('guests can read campus announcements but not lost-and-found or reviews', async () => {
    await seedFirestore(async (db) => {
      const school = db.collection('schools').doc('pu');
      await school.set({ name: '靜宜大學' });
      await db.doc('users/alice').set({ status: 'active', schoolId: 'pu' });
      await school.collection('members').doc('alice').set({ status: 'active', role: 'student' });
      await school.collection('announcements').doc('notice-1').set({
        title: '停課通知',
        schoolId: 'pu',
      });
      await school.collection('lostFound').doc('item-1').set({
        title: '遺失學生證',
        userId: 'alice',
        phone: '0900000000',
      });
      await school.collection('pois').doc('lib').set({ name: '圖書館' });
      await school.collection('pois').doc('lib').collection('reviews').doc('rev-1').set({
        uid: 'alice',
        text: '很安靜',
      });
      await school.collection('cafeterias').doc('cafe-1').set({ name: '一餐' });
      await school
        .collection('cafeterias')
        .doc('cafe-1')
        .collection('posts')
        .doc('post-1')
        .set({ text: '今日特餐' });
      await school
        .collection('cafeterias')
        .doc('cafe-1')
        .collection('posts')
        .doc('post-1')
        .collection('comments')
        .doc('c1')
        .set({ authorId: 'alice', text: '收到' });
      await school
        .collection('cafeterias')
        .doc('cafe-1')
        .collection('posts')
        .doc('post-1')
        .collection('likes')
        .doc('alice')
        .set({ createdAt: '2026-10-13' });
      await school.collection('cafeterias').doc('cafe-1').collection('followers').doc('alice').set({
        createdAt: '2026-10-13',
      });
      await school.collection('leaderboard').doc('weekly').set({ uid: 'alice', score: 12 });
      await school.collection('pulseAggregates').doc('library').set({ currentLevel: 2 });
      await school.collection('menus').doc('bento').set({ name: '便當' });
      await school.collection('busRoutes').doc('route-1').set({ name: '校車' });
      await school.collection('events').doc('event-1').set({ title: '迎新' });
      await db.collection('courses').doc('cs101').set({ name: '程式設計' });
      await db.collection('lostFoundItems').doc('item-2').set({
        userId: 'alice',
        schoolId: 'pu',
        title: '雨傘',
      });
      await db.collection('menuRatings').doc('rate-1').set({
        userId: 'alice',
        menuItemId: 'bento',
        score: 5,
      });
    });

    const guest = testEnv.unauthenticatedContext().firestore();
    await assertSucceeds(guest.doc('schools/pu/announcements/notice-1').get());
    await assertSucceeds(guest.doc('schools/pu').get());
    await assertSucceeds(guest.doc('schools/pu/menus/bento').get());
    await assertSucceeds(guest.doc('schools/pu/busRoutes/route-1').get());
    await assertSucceeds(guest.doc('schools/pu/events/event-1').get());
    await assertSucceeds(guest.doc('schools/pu/pois/lib').get());
    await assertSucceeds(guest.doc('schools/pu/cafeterias/cafe-1').get());
    await assertSucceeds(guest.collection('schools/pu/cafeterias').get());
    await assertSucceeds(guest.collection('schools/pu/menus').get());
    await assertSucceeds(guest.doc('courses/cs101').get());
    await assertFails(guest.doc('schools/pu/lostFound/item-1').get());
    await assertFails(guest.collection('schools/pu/lostFound').get());
    await assertFails(guest.doc('lostFoundItems/item-2').get());
    await assertFails(guest.doc('schools/pu/pois/lib/reviews/rev-1').get());
    await assertFails(guest.collection('schools/pu/cafeterias/cafe-1/posts/post-1/comments').get());
    await assertFails(guest.doc('schools/pu/cafeterias/cafe-1/posts/post-1/comments/c1').get());
    await assertFails(guest.doc('schools/pu/cafeterias/cafe-1/posts/post-1/likes/alice').get());
    await assertFails(guest.doc('schools/pu/cafeterias/cafe-1/followers/alice').get());
    await assertFails(guest.doc('menuRatings/rate-1').get());
    await assertFails(guest.doc('schools/pu/leaderboard/weekly').get());
    await assertFails(guest.doc('schools/pu/pulseAggregates/library').get());
    await assertFails(guest.doc('schools/pu/announcements/notice-1').set({ title: '竄改' }));

    const alice = testEnv.authenticatedContext('alice').firestore();
    await assertSucceeds(alice.doc('schools/pu/announcements/notice-1').get());
    await assertSucceeds(alice.doc('schools/pu/lostFound/item-1').get());
    await assertSucceeds(alice.doc('lostFoundItems/item-2').get());
    await assertSucceeds(alice.doc('schools/pu/pois/lib/reviews/rev-1').get());
    await assertSucceeds(alice.doc('schools/pu/cafeterias/cafe-1/posts/post-1/comments/c1').get());
    await assertSucceeds(alice.doc('menuRatings/rate-1').get());
    await assertFails(alice.doc('schools/pu/announcements/notice-1').set({ title: '竄改' }));
    await assertFails(alice.doc('schools/pu/leaderboard/weekly').set({ score: 99 }));
  });

  test('protect Campus Agent OS private risk snapshots and action queue', async () => {
    await seedFirestore(async (db) => {
      await db.collection('users').doc('alice').collection('riskSnapshots').doc('today').set({
        userId: 'alice',
        score: 44,
      });
      await db.collection('users').doc('alice').collection('aiSessions').doc('session-1').set({
        title: 'Private AI session',
      });
    });

    const aliceDb = testEnv.authenticatedContext('alice').firestore();
    await assertSucceeds(
      aliceDb.collection('users').doc('alice').collection('riskSnapshots').doc('today').get(),
    );
    await assertSucceeds(
      aliceDb.collection('users').doc('alice').collection('actionQueue').doc('action-1').set({
        userId: 'alice',
        action: 'draft_message',
        label: '請假草稿',
        requiresConfirmation: true,
        status: 'pending_confirmation',
        actorRole: 'student',
        permissionScope: 'user_private',
      }),
    );
    await assertFails(
      aliceDb.collection('users').doc('alice').collection('actionQueue').doc('action-2').set({
        userId: 'alice',
        action: 'draft_message',
        label: 'unsafe',
        requiresConfirmation: false,
        status: 'confirmed',
        actorRole: 'student',
        permissionScope: 'user_private',
      }),
    );

    await assertFails(
      aliceDb.collection('users').doc('alice').collection('actionQueue').doc('action-3').set({
        userId: 'alice',
        action: 'draft_message',
        label: 'invalid-role',
        requiresConfirmation: true,
        status: 'pending_confirmation',
        actorRole: 'guest',
        permissionScope: 'user_private',
      }),
    );

    const malloryDb = testEnv.authenticatedContext('mallory').firestore();
    await assertFails(
      malloryDb.collection('users').doc('alice').collection('riskSnapshots').doc('today').get(),
    );
    await assertFails(
      malloryDb.collection('users').doc('alice').collection('aiSessions').doc('session-1').get(),
    );
  });

  test('agentRuns: owner can read, others cannot; client cannot write', async () => {
    await seedFirestore(async (db) => {
      await db.collection('users').doc('alice').collection('agentRuns').doc('run-1').set({
        runId: 'run-1',
        userId: 'alice',
        status: 'completed',
      });
    });

    const aliceDb = testEnv.authenticatedContext('alice').firestore();
    await assertSucceeds(
      aliceDb.collection('users').doc('alice').collection('agentRuns').doc('run-1').get(),
    );
    await assertFails(
      aliceDb.collection('users').doc('alice').collection('agentRuns').doc('run-2').set({
        runId: 'run-2',
        status: 'running',
      }),
    );

    const malloryDb = testEnv.authenticatedContext('mallory').firestore();
    await assertFails(
      malloryDb.collection('users').doc('alice').collection('agentRuns').doc('run-1').get(),
    );
  });

  test('service transaction guards cannot be forged by the owner or another client', async () => {
    for (const uid of ['alice', 'mallory']) {
      const client = testEnv.authenticatedContext(uid).firestore();
      for (const path of [
        'users/alice/schools/pu/serviceWriteGuards/library',
        'users/alice/schools/pu/serviceWriteGuards/seats',
        'schools/pu/serviceWriteGuards/resource-lock',
      ]) {
        await assertFails(client.doc(path).set({ updatedAt: new Date() }));
        await assertFails(client.doc(path).delete());
      }
    }
  });

  test('postLoginRuns: owner can read, client cannot write', async () => {
    await seedFirestore(async (db) => {
      await db.collection('users').doc('alice').collection('postLoginRuns').doc('r1').set({
        resolvedRole: 'student',
      });
    });

    const aliceDb = testEnv.authenticatedContext('alice').firestore();
    await assertSucceeds(
      aliceDb.collection('users').doc('alice').collection('postLoginRuns').doc('r1').get(),
    );
    await assertFails(
      aliceDb.collection('users').doc('alice').collection('postLoginRuns').doc('r2').set({
        resolvedRole: 'teacher',
      }),
    );

    const malloryDb = testEnv.authenticatedContext('mallory').firestore();
    await assertFails(
      malloryDb.collection('users').doc('alice').collection('postLoginRuns').doc('r1').get(),
    );
  });

  test('courseRosters: active member in accessUids can read; others cannot', async () => {
    await seedFirestore(async (db) => {
      await db.collection('schools').doc('tw-demo-uni').collection('members').doc('alice').set({
        status: 'active',
        role: 'member',
      });
      await db.collection('schools').doc('tw-demo-uni').collection('members').doc('bob').set({
        status: 'active',
        role: 'member',
      });
      await db
        .collection('schools')
        .doc('tw-demo-uni')
        .collection('courseRosters')
        .doc('tron_1')
        .set({ accessUids: ['alice'], tronCourseId: 1 });
    });

    const aliceDb = testEnv.authenticatedContext('alice').firestore();
    await assertSucceeds(
      aliceDb.collection('schools').doc('tw-demo-uni').collection('courseRosters').doc('tron_1').get(),
    );

    const bobDb = testEnv.authenticatedContext('bob').firestore();
    await assertFails(
      bobDb.collection('schools').doc('tw-demo-uni').collection('courseRosters').doc('tron_1').get(),
    );
  });
});

describe('campus story view receipts', () => {
  const { serverTimestamp } = require('firebase/firestore');
  const views = (db, school = 'pu', author = 'author') =>
    db.collection(`campusStories/story-1/schools/${school}/authors/${author}/views`);
  const legacyViews = (db) => db.collection('campusStories/story-1/storyViews');
  const dbFor = (uid) => testEnv.authenticatedContext(uid).firestore();
  const receipt = (viewerUid) => ({ viewerUid, viewedAt: serverTimestamp() });

  beforeEach(async () => {
    await seedFirestore(async (db) => {
      await db.doc('campusStories/story-1').set({
        authorUid: 'author', schoolId: 'pu', expiresAt: Date.now() + 86_400_000,
      });
      for (const uid of ['author', 'alice', 'bob']) {
        await db.doc(`users/${uid}`).set({ schoolId: 'pu' });
        await db.doc(`schools/pu/members/${uid}`).set({ status: 'active' });
      }
      await db.doc('users/outsider').set({ schoolId: 'other' });
      await db.doc('schools/other/members/outsider').set({ status: 'active' });
    });
  });

  test('a story can be published with either reply setting or by an older client', async () => {
    const db = dbFor('author');
    const base = { kind: 'text', authorUid: 'author', schoolId: 'pu', expiresAt: Date.now() + 86_400_000 };
    await assertSucceeds(db.doc('campusStories/allow').set({ ...base, allowReplies: true }));
    await assertSucceeds(db.doc('campusStories/closed').set({ ...base, allowReplies: false }));
    await assertSucceeds(db.doc('campusStories/legacy').set(base));
    await assertFails(db.doc('campusStories/invalid').set({ ...base, allowReplies: 'true' }));
    const { kind, ...missingKind } = base;
    await assertFails(db.doc('campusStories/missing-kind').set({ ...missingKind, allowReplies: true }));
  });

  test('only the author can page the list; a viewer can get their own receipt', async () => {
    for (const uid of ['alice', 'bob']) {
      const ref = views(dbFor(uid)).doc(uid);
      assert.equal((await assertSucceeds(ref.get())).exists, false);
      await assertSucceeds(ref.set(receipt(uid)));
      assert.equal((await assertSucceeds(ref.get())).data().viewerUid, uid);
    }
    const author = views(dbFor('author'));
    const firstPage = await assertSucceeds(author.orderBy('viewedAt', 'desc').limit(1).get());
    const nextPage = await assertSucceeds(author.orderBy('viewedAt', 'desc')
      .startAfter(firstPage.docs[0]).limit(1).get());
    assert.deepEqual([firstPage.docs[0].id, nextPage.docs[0].id].sort(), ['alice', 'bob']);
    await assertSucceeds(author.doc('alice').get());

    const alice = views(dbFor('alice'));
    await assertFails(alice.doc('bob').get());
    await assertFails(alice.orderBy('viewedAt', 'desc').limit(1).get());
    await assertFails(alice.where('viewerUid', '==', 'alice').get());
    for (const db of [dbFor('outsider'), testEnv.unauthenticatedContext().firestore()]) {
      await assertFails(views(db).doc('alice').get());
      await assertFails(views(db).get());
      await assertFails(views(db).doc('outsider').set(receipt('outsider')));
    }
  });

  test('new receipts bind the document, viewer identity and timestamp to the request', async () => {
    const alice = views(dbFor('alice'));
    await assertFails(views(dbFor('author')).doc('author').set(receipt('author')));
    await assertFails(alice.doc('bob').set(receipt('bob')));
    await assertFails(alice.doc('alice').set(receipt('bob')));
    await assertFails(alice.doc('alice').set({ viewerUid: 'alice', viewedAt: new Date(0) }));
    await assertFails(alice.doc('alice').set({ ...receipt('alice'), displayName: 'Bob' }));
    await assertSucceeds(alice.doc('alice').set(receipt('alice')));
    await assertFails(alice.doc('alice').update({ viewedAt: serverTimestamp() }));
    await assertFails(alice.doc('alice').delete());
  });

  test('changing schools revokes access to old-school receipts even with an active membership', async () => {
    const alice = dbFor('alice');
    const author = views(dbFor('author'));
    await assertSucceeds(views(alice).doc('alice').set(receipt('alice')));
    await assertSucceeds(legacyViews(alice).doc('alice').set(receipt('alice')));
    assert.equal((await assertSucceeds(author.limit(10).get())).size, 1);

    await seedFirestore(async (db) => {
      for (const uid of ['alice', 'author', 'bob']) {
        await db.doc(`users/${uid}`).update({ schoolId: 'other' });
        await db.doc(`schools/other/members/${uid}`).set({ status: 'active' });
      }
    });
    await assertFails(author.orderBy('viewedAt', 'desc').limit(10).get({ source: 'server' }));
    await assertFails(author.doc('alice').get({ source: 'server' }));
    await assertFails(views(alice).doc('alice').get({ source: 'server' }));
    await assertFails(legacyViews(alice).doc('alice').get({ source: 'server' }));
    const bob = dbFor('bob');
    await assertFails(views(bob).doc('bob').set(receipt('bob')));
    await assertFails(legacyViews(bob).doc('bob').set(receipt('bob')));
  });

  test('legacy clients can record and check themselves; nobody can list legacy receipts', async () => {
    const mine = legacyViews(dbFor('alice')).doc('alice');
    assert.equal((await assertSucceeds(mine.get())).exists, false);
    await assertSucceeds(mine.set(receipt('alice')));
    assert.equal((await assertSucceeds(mine.get())).data().viewerUid, 'alice');
    for (const uid of ['author', 'alice', 'outsider']) {
      await assertFails(legacyViews(dbFor(uid)).get());
    }
    await assertFails(legacyViews(dbFor('author')).doc('alice').get());
    assert.equal((await assertSucceeds(views(dbFor('author')).get())).size, 0);
  });

  test('recreating a deleted story in another author or school cannot inherit its audience', async () => {
    const story = (db) => db.doc('campusStories/story-1');
    const publish = async (uid, schoolId) => assertSucceeds(story(dbFor(uid)).set({
      schoolId, authorUid: uid, kind: 'text', expiresAt: Date.now() + 86_400_000,
    }));
    await assertSucceeds(views(dbFor('alice')).doc('alice').set(receipt('alice')));
    await assertSucceeds(legacyViews(dbFor('alice')).doc('alice').set(receipt('alice')));
    await assertSucceeds(story(dbFor('author')).delete());

    // A schoolmate or an outsider who saw the old ID can reuse it as their own.
    for (const [uid, schoolId] of [['bob', 'pu'], ['outsider', 'other']]) {
      const db = dbFor(uid);
      await publish(uid, schoolId);
      await assertFails(views(db).get());
      await assertFails(views(db).doc('alice').get());
      await assertFails(views(db).doc(uid).set(receipt(uid)));
      await assertFails(legacyViews(db).doc('alice').get());
      const newAudience = views(db, schoolId, uid);
      assert.equal((await assertSucceeds(newAudience.get())).size, 0);
      await assertSucceeds(story(db).delete());
    }
    // Even the same author's new story at a different school has a separate audience.
    await seedFirestore(async (db) => {
      await db.doc('schools/other/members/author').set({ status: 'active' });
      await db.doc('users/author').update({ schoolId: 'other' });
    });
    await publish('author', 'other');
    await assertFails(views(dbFor('author')).get());
    assert.equal((await assertSucceeds(views(dbFor('author'), 'other').get())).size, 0);
  });

  test('expired stories and revoked school memberships cannot access receipts', async () => {
    await seedFirestore(async (db) => {
      await views(db).doc('alice').set(receipt('alice'));
      await db.doc('schools/pu/members/author').update({ status: 'inactive' });
      await db.doc('schools/pu/members/alice').update({ status: 'inactive' });
    });
    await assertFails(views(dbFor('author')).get());
    await assertFails(views(dbFor('alice')).doc('alice').get());
    await seedFirestore(async (db) => {
      await db.doc('schools/pu/members/author').update({ status: 'active' });
      await db.doc('schools/pu/members/alice').update({ status: 'active' });
      await db.doc('campusStories/story-1').update({ expiresAt: Date.now() - 1 });
    });
    await assertFails(views(dbFor('author')).get());
    await assertFails(views(dbFor('alice')).doc('alice').get());
    await assertFails(views(dbFor('bob')).doc('bob').set(receipt('bob')));
  });
});

describe('storage security rules', () => {
  for (const status of ['submitted', 'graded']) {
    test(`a ${status} assignment attachment requires the authorized server endpoint`, async () => {
      await seedFirestore(async (db) => {
        await db.doc('groups/course').set({ schoolId: 'pu', type: 'course' });
        await db.doc('assignments/work').set({ groupId: 'course' });
        for (const [uid, role] of [['alice', 'member'], ['bob', 'member'], ['teacher', 'instructor']]) {
          await db.doc(`schools/pu/members/${uid}`).set({ status: 'active' });
          await db.doc(`groups/course/members/${uid}`).set({ status: 'active', role });
        }
      });
      const objectPath = `assignments/work/submissions/alice/${status}-answer.pdf`;
      const alice = testEnv.authenticatedContext('alice').storage();
      const original = alice.ref(objectPath);
      await testEnv.withSecurityRulesDisabled(async (context) => {
        await uploadString(context.storage().ref(objectPath), 'original answer', 'application/pdf');
      });
      await seedFirestore(async (db) => {
        await db.doc('groups/course/assignments/work/submissions/alice').set({
          userId: 'alice', groupId: 'course', assignmentId: 'work', status,
          attachments: [{ path: objectPath }], submittedAt: '2026-11-06T00:00:00.000Z',
          ...(status === 'graded' ? { gradeScore: 90, gradePublished: true } : {}),
        });
      });

      await assertFails(uploadString(original, 'changed after submission', 'application/pdf'));
      await assertFails(original.updateMetadata({ contentDisposition: 'attachment; filename=changed.pdf' }));
      await assertFails(original.delete());
      await assertFails(uploadString(
        alice.ref(`assignments/work/submissions/alice/${status}-new-answer.pdf`), 'new answer', 'application/pdf',
      ));
      await assertFails(getBytes(original));
      const teacher = testEnv.authenticatedContext('teacher').storage().ref(objectPath);
      await assertFails(getBytes(teacher));
      for (const context of [
        testEnv.authenticatedContext('bob'),
        testEnv.authenticatedContext('outsider'),
        testEnv.unauthenticatedContext(),
      ]) {
        const other = context.storage().ref(objectPath);
        await assertFails(getBytes(other));
        await assertFails(uploadString(other, 'forged answer', 'application/pdf'));
      }
    });
  }

  for (const objectPath of ['groups/course/cover.jpg', 'groups/course/posts/one/private.pdf']) {
    test(`private group files require the authorized server endpoint at ${objectPath}`, async () => {
      await seedFirestore(async (db) => {
        await db.doc('groups/course').set({ schoolId: 'pu' });
        for (const [uid, role] of [['alice', 'member'], ['teacher', 'instructor']]) {
          await db.doc(`schools/pu/members/${uid}`).set({ status: 'active' });
          await db.doc(`groups/course/members/${uid}`).set({ status: 'active', role });
        }
      });
      const contentType = objectPath.endsWith('.jpg') ? 'image/jpeg' : 'application/pdf';
      await testEnv.withSecurityRulesDisabled(async (context) => {
        await uploadString(context.storage().ref(objectPath), 'private bytes', contentType);
      });
      for (const context of [
        testEnv.authenticatedContext('alice'), testEnv.authenticatedContext('teacher'),
        testEnv.authenticatedContext('outsider'), testEnv.unauthenticatedContext(),
      ]) {
        const file = context.storage().ref(objectPath);
        await assertFails(getBytes(file));
        await assertFails(file.getMetadata());
        await assertFails(file.getDownloadURL());
        await assertFails(uploadString(file, 'replaced', contentType));
        await assertFails(file.updateMetadata({ customMetadata: { firebaseStorageDownloadTokens: 'forged' } }));
        await assertFails(file.delete());
      }
      await assertFails(uploadString(
        testEnv.authenticatedContext('teacher').storage().ref(`${objectPath}.new`), 'new bytes', contentType,
      ));
    });
  }

  test('only a story draft owner can replace its photo before publication', async () => {
    await seedFirestore(async (db) => {
      await db.doc('schools/pu/members/alice').set(campusBoundMembership('pu'));
      await db.doc('schools/pu/members/bob').set(campusBoundMembership('pu'));
    });
    await seedFirestore(async (db) => {
      await db.doc('users/alice').set(campusBoundProfile('pu'));
      await db.doc('users/bob').set(campusBoundProfile('pu'));
    });
    const path = 'schools/pu/stories/story-1/image';
    const alice = testEnv.authenticatedContext('alice');
    const bob = testEnv.authenticatedContext('bob');
    const other = testEnv.authenticatedContext('outsider');
    const upload = (actor, ownerUid) => actor.storage().ref(path).putString('photo', 'raw', {
      contentType: 'image/jpeg', customMetadata: { ownerUid },
    });

    await assertFails(upload(other, 'outsider'));
    await assertFails(upload(bob, 'alice'));
    await assertSucceeds(upload(alice, 'alice'));
    await assertSucceeds(upload(alice, 'alice'));
    await assertFails(upload(bob, 'bob'));
    await assertFails(upload(bob, 'alice'));
    await assertSucceeds(alice.storage().ref(path).getMetadata());
    await assertFails(bob.storage().ref(path).getMetadata());
    await assertFails(bob.storage().ref('schools/pu/stories/story-1').listAll());
    await assertFails(other.storage().ref(path).getMetadata());
    const mediaUrl = await assertSucceeds(alice.storage().ref(path).getDownloadURL());
    await assertSucceeds(alice.firestore().doc('campusStories/story-1').set({
      schoolId: 'pu', authorUid: 'alice', kind: 'image', mediaUrl, expiresAt: Date.now() + 86_400_000,
    }));
    await assertSucceeds(bob.storage().ref(path).getMetadata());
    await assertFails(upload(alice, 'alice'));
  });

  test('video stories accept an owner’s MP4 and keep the clip private until publication', async () => {
    await seedFirestore(async (db) => {
      for (const uid of ['alice', 'bob']) {
        await db.doc(`schools/pu/members/${uid}`).set(campusBoundMembership('pu'));
        await db.doc(`users/${uid}`).set(campusBoundProfile('pu'));
      }
      await db.doc('schools/other/members/carol').set(campusBoundMembership('other'));
      await db.doc('users/carol').set(campusBoundProfile('other'));
    });
    const alice = testEnv.authenticatedContext('alice');
    const bob = testEnv.authenticatedContext('bob');
    const carol = testEnv.authenticatedContext('carol');
    const folder = 'schools/pu/stories/campus-clip';
    const put = (client, name, type, ownerUid) => client.storage().ref(`${folder}/${name}`).putString(
      'clip fixture', 'raw', { contentType: type, customMetadata: { ownerUid } },
    );
    await assertFails(put(carol, 'video', 'video/mp4', 'carol'));
    await assertFails(put(alice, 'image', 'video/mp4', 'alice'));
    await assertFails(put(alice, 'video', 'image/jpeg', 'alice'));
    await assertFails(put(alice, 'video', 'video/quicktime', 'alice'));
    await assertFails(put(alice, 'alternate-clip', 'video/mp4', 'alice'));
    await assertSucceeds(put(alice, 'video', 'video/mp4', 'alice'));
    await assertFails(put(bob, 'video', 'video/mp4', 'bob'));
    const clip = alice.storage().ref(`${folder}/video`);
    await assertFails(bob.storage().ref(clip.fullPath).getMetadata());
    const mediaUrl = await assertSucceeds(clip.getDownloadURL());
    await assertSucceeds(alice.firestore().doc('campusStories/campus-clip').set({
      schoolId: 'pu', authorUid: 'alice', kind: 'video', mediaUrl, expiresAt: Date.now() + 86_400_000,
    }));
    await assertSucceeds(bob.storage().ref(clip.fullPath).getMetadata());
    await assertFails(carol.storage().ref(clip.fullPath).getMetadata());
    await assertFails(put(alice, 'video', 'video/mp4', 'alice'));
  });

  test('other members can read only the published story author’s matching media', async () => {
    await seedFirestore(async (db) => {
      await db.doc('schools/pu/members/alice').set(campusBoundMembership('pu'));
      await db.doc('schools/pu/members/bob').set(campusBoundMembership('pu'));
      await db.doc('schools/other/members/alice').set(campusBoundMembership('other'));
    });
    await seedFirestore(async (db) => {
      await db.doc('users/alice').set(campusBoundProfile('pu'));
      await db.doc('users/bob').set(campusBoundProfile('pu'));
    });
    const alice = testEnv.authenticatedContext('alice');
    const bob = testEnv.authenticatedContext('bob');
    for (const [id, story] of [
      ['photo-removed', { kind: 'text', text: '改發純文字', mediaUrl: null }],
      ['text-with-url', { kind: 'text' }],
      ['no-media-url', { mediaUrl: '' }],
      ['other-author', { authorUid: 'bob' }],
      ['other-campus', { schoolId: 'other' }],
      ['video-document-for-photo', { kind: 'video' }],
    ]) {
      const path = `schools/pu/stories/${id}/image`;
      const file = alice.storage().ref(path);
      await assertSucceeds(file.putString('photo', 'raw', {
        contentType: 'image/jpeg', customMetadata: { ownerUid: 'alice' },
      }));
      const mediaUrl = await assertSucceeds(file.getDownloadURL());
      const author = story.authorUid === 'bob' ? bob : alice;
      const storyDoc = {
        schoolId: 'pu', authorUid: 'alice', kind: 'image', mediaUrl,
        expiresAt: Date.now() + 86_400_000, ...story,
      };
      if (story.schoolId === 'other') {
        await seedFirestore(async (db) => db.doc(`campusStories/${id}`).set(storyDoc));
      } else {
        await assertSucceeds(author.firestore().doc(`campusStories/${id}`).set(storyDoc));
      }
      await assertFails(bob.storage().ref(path).getMetadata());
    }
  });

  test('story creation rejects forged counters and oversized or unexpected fields', async () => {
    await seedFirestore(async (db) => {
      await db.doc('schools/pu/members/alice').set(campusBoundMembership('pu'));
      await db.doc('schools/other/members/bob').set(campusBoundMembership('other'));
    });
    await seedFirestore(async (db) => {
      await db.doc('users/alice').set(campusBoundProfile('pu'));
      await db.doc('users/bob').set(campusBoundProfile('other'));
    });
    const alice = testEnv.authenticatedContext('alice').firestore();
    const bob = testEnv.authenticatedContext('bob').firestore();
    const content = {
      schoolId: 'pu', authorUid: 'alice', kind: 'text',
      text: '合規限時動態', expiresAt: Date.now() + 120_000, viewCount: 0,
    };
    await assertSucceeds(alice.doc('campusStories/valid-payload').set(content));
    await assertFails(alice.doc('campusStories/forged-count')
      .set({ ...content, viewCount: 999999 }));
    await assertFails(alice.doc('campusStories/unexpected-claim')
      .set({ ...content, moderatorApproved: true }));
    await assertFails(alice.doc('campusStories/large-payload')
      .set({ ...content, text: 'x'.repeat(2001) }));
    await assertFails(alice.doc('campusStories/unknown-kind')
      .set({ ...content, kind: 'privileged' }));
    await assertFails(bob.doc('campusStories/cross-school-create')
      .set({ ...content, authorUid: 'bob' }));
  });

  test('story expiry prevents overlong publication and closes published media reads', async () => {
    await seedFirestore(async (db) => {
      await db.doc('schools/pu/members/alice').set(campusBoundMembership('pu'));
      await db.doc('schools/pu/members/bob').set(campusBoundMembership('pu'));
    });
    const alice = testEnv.authenticatedContext('alice');
    const bob = testEnv.authenticatedContext('bob');
    await seedFirestore(async (db) => {
      await db.doc('users/alice').set(campusBoundProfile('pu'));
      await db.doc('users/bob').set(campusBoundProfile('pu'));
    });
    const media = alice.storage().ref('schools/pu/stories/expiring/image');
    await assertSucceeds(media.putString('draft photo', 'raw', {
      contentType: 'image/jpeg', customMetadata: { ownerUid: 'alice' },
    }));
    // Draft previews remain available to the author, but not to classmates.
    await assertSucceeds(media.getMetadata());
    await assertFails(bob.storage().ref(media.fullPath).getMetadata());
    const mediaUrl = await assertSucceeds(media.getDownloadURL());
    const docRef = alice.firestore().doc('campusStories/expiring');
    const doc = { schoolId: 'pu', authorUid: 'alice', kind: 'image', mediaUrl };
    await assertFails(docRef.set({ ...doc, expiresAt: Date.now() + 7 * 86_400_000 }));
    await assertFails(docRef.set({ ...doc, expiresAt: Date.now() - 60_000 }));
    await assertSucceeds(docRef.set({ ...doc, expiresAt: Date.now() + 120_000 }));
    await assertSucceeds(media.getMetadata());
    await assertSucceeds(bob.storage().ref(media.fullPath).getMetadata());
    await assertSucceeds(bob.firestore().doc('campusStories/expiring').get());
    const view = bob.firestore().doc('campusStories/expiring/schools/pu/authors/alice/views/bob');
    await assertSucceeds(view.set({ viewerUid: 'bob', viewedAt: serverTimestamp() }));
    await assertSucceeds(view.get());
    // Use the same issued auth contexts, without advancing the clock.
    await seedFirestore(async (db) =>
      db.doc('campusStories/expiring').update({ expiresAt: Date.now() - 60_000 }));
    await assertFails(bob.storage().ref(media.fullPath).getMetadata());
    await assertFails(media.getMetadata());
    await assertFails(bob.firestore().doc('campusStories/expiring').get());
    await assertFails(docRef.get());
    await assertFails(view.get());
    await assertFails(alice.firestore()
      .doc('campusStories/expiring/schools/pu/authors/alice/views/alice')
      .set({ viewerUid: 'alice', viewedAt: serverTimestamp() }));
  });


  test('story lists cannot include expired metadata or cross-school rows', async () => {
    const now = Date.now();
    await seedFirestore(async (db) => {
      await db.doc('schools/pu/members/alice').set(campusBoundMembership('pu'));
      await db.doc('schools/other/members/bob').set(campusBoundMembership('other'));
      await db.doc('campusStories/active-list-proof').set({
        schoolId: 'pu', authorUid: 'alice', kind: 'text',
        expiresAt: now + 3_600_000, createdAt: now,
      });
      await db.doc('campusStories/expired-list-proof').set({
        schoolId: 'pu', authorUid: 'alice', kind: 'text',
        expiresAt: now - 60_000, createdAt: now - 3_600_000,
      });
    });
    await seedFirestore(async (db) => {
      await db.doc('users/alice').set(campusBoundProfile('pu'));
      await db.doc('users/bob').set(campusBoundProfile('other'));
    });
    const alice = testEnv.authenticatedContext('alice').firestore();
    const bob = testEnv.authenticatedContext('bob').firestore();
    const stories = alice.collection('campusStories');
    // A school-only query could previously return the expired document.
    await assertFails(stories.where('schoolId', '==', 'pu').get());
    await assertFails(stories.where('schoolId', '==', 'pu')
      .where('expiresAt', '>', now - 120_000).get());
    const active = await assertSucceeds(stories.where('schoolId', '==', 'pu')
      .where('expiresAt', '>', now + 120_000)
      .orderBy('expiresAt', 'desc').limit(80).get());
    assert.deepEqual(active.docs.map((row) => row.id), ['active-list-proof']);
    // Web fallback omits the expiry sort when that composite index is missing,
    // but still has to prove every returned row is unexpired.
    const fallback = await assertSucceeds(stories.where('schoolId', '==', 'pu')
      .where('expiresAt', '>', now + 120_000).limit(80).get());
    assert.deepEqual(fallback.docs.map((row) => row.id), ['active-list-proof']);
    await assertFails(bob.collection('campusStories')
      .where('schoolId', '==', 'pu')
      .where('expiresAt', '>', now + 120_000).get());
    await assertFails(testEnv.unauthenticatedContext().firestore()
      .collection('campusStories').where('schoolId', '==', 'pu')
      .where('expiresAt', '>', now + 120_000).get());
  });

  test('story view receipts are visible only to their viewer and story author', async () => {
    const viewPath = 'campusStories/private-views/schools/pu/authors/alice/views/bob';
    const viewCollection = 'campusStories/private-views/schools/pu/authors/alice/views';
    await seedFirestore(async (db) => {
      for (const uid of ['alice', 'bob', 'charlie']) {
        await db.doc(`users/${uid}`).set(campusBoundProfile('pu'));
        await db.doc(`schools/pu/members/${uid}`).set(campusBoundMembership('pu'));
      }
      await db.doc('campusStories/private-views').set({
        schoolId: 'pu', authorUid: 'alice', kind: 'text',
        expiresAt: Date.now() + 120_000,
      });
      await db.doc(viewPath).set({ viewerUid: 'bob', viewedAt: serverTimestamp() });
    });
    const alice = testEnv.authenticatedContext('alice').firestore();
    const bob = testEnv.authenticatedContext('bob').firestore();
    const charlie = testEnv.authenticatedContext('charlie').firestore();
    await assertSucceeds(bob.doc(viewPath).get());
    await assertSucceeds(alice.doc(viewPath).get());
    await assertFails(charlie.doc(viewPath).get());
    await assertSucceeds(alice.collection(viewCollection).get());
    await assertFails(charlie.collection(viewCollection).get());
    await assertFails(bob.collection(viewCollection).get());
    await assertFails(testEnv.unauthenticatedContext().firestore().doc(viewPath).get());
  });


  test('story access accepts either profile binding while receipts require schoolId', async () => {
    const now = Date.now();
    const storyPath = 'campusStories/transfer-conflict';
    const receiptPath = storyPath + '/schools/pu/authors/alice/views/bob';
    const payload = {
      schoolId: 'pu', authorUid: 'alice', kind: 'text',
      text: 'Synthetic school-scoped story', expiresAt: now + 3_600_000,
      viewCount: 0,
    };
    await seedFirestore(async (db) => {
      await db.doc(storyPath).set(payload);
      for (const uid of ['alice', 'bob']) {
        await db.doc(`users/${uid}`).set(campusBoundProfile('pu'));
        await db.doc(`schools/pu/members/${uid}`).set(campusBoundMembership('pu'));
        // A new campus membership and an old one can coexist temporarily.
        await db.doc(`schools/other/members/${uid}`).set(campusBoundMembership('other'));
      }
    });
    // Deliberately retain the same issued auth contexts after server updates.
    const alice = testEnv.authenticatedContext('alice').firestore();
    const bob = testEnv.authenticatedContext('bob').firestore();
    const story = bob.doc(storyPath);
    const receipt = bob.doc(receiptPath);
    const list = bob.collection('campusStories').where('schoolId', '==', 'pu')
      .where('expiresAt', '>', now + 120_000).limit(20);

    await assertSucceeds(story.get());
    await assertSucceeds(list.get());
    await assertSucceeds(receipt.set({ viewerUid: 'bob', viewedAt: serverTimestamp() }));
    await assertSucceeds(receipt.get());

    await seedFirestore(async (db) => {
      // Bob has old schoolId and new primarySchoolId; Alice has the reverse.
      await db.doc('users/bob').update({ primarySchoolId: 'other' });
      await db.doc('users/alice').update({ schoolId: 'other' });
    });
    await assertSucceeds(story.get());
    await assertSucceeds(list.get());
    await assertSucceeds(receipt.get());
    await assertSucceeds(bob.doc('campusStories/replayed-transfer').set({
      ...payload, authorUid: 'bob',
    }));
    await assertSucceeds(alice.doc(storyPath).get());
    await assertSucceeds(alice.doc('campusStories/forged-transfer').set(payload));

    await seedFirestore(async (db) => {
      await db.doc('users/bob').update({ primarySchoolId: 'pu' });
      await db.doc('users/alice').update({ schoolId: 'pu' });
    });
    await assertSucceeds(story.get());
    await assertSucceeds(list.get());
    await assertSucceeds(receipt.get());

    // Preserve the existing single-field canonical story reader behavior.
    await seedFirestore((db) => db.doc('users/bob').set({ status: 'active', schoolId: 'pu' }));
    await assertSucceeds(story.get());
    await assertSucceeds(receipt.get());
    await seedFirestore((db) => db.doc('users/bob').set({ status: 'active', primarySchoolId: 'pu' }));
    await assertSucceeds(story.get());
    // Receipt reads still require explicit schoolId as they did before.
    await assertFails(receipt.get());
    await assertSucceeds(alice.doc(storyPath).delete());
  });

  test('stale story tokens lose reads, writes and deletion after account or school revocation', async () => {
    const now = Date.now();
    const payload = {
      schoolId: 'pu', authorUid: 'alice', kind: 'text', text: 'synthetic story',
      expiresAt: now + 3_600_000, viewCount: 0,
    };
    const studentProfile = { displayName: 'Rebuilt', role: 'student' };
    await seedFirestore(async (db) => {
      await db.doc('users/alice').set(campusBoundProfile('pu'));
      await db.doc('users/bob').set(campusBoundProfile('pu'));
      await db.doc('users/charlie').set(campusBoundProfile('other'));
      await db.doc('schools/pu/members/alice').set(campusBoundMembership('pu'));
      await db.doc('schools/pu/members/bob').set(campusBoundMembership('pu'));
      await db.doc('schools/other/members/charlie').set(campusBoundMembership('other'));
    });
    // Keep the same issued auth contexts across every change of permission.
    const aliceCtx = testEnv.authenticatedContext('alice');
    const bobCtx = testEnv.authenticatedContext('bob');
    const charlieCtx = testEnv.authenticatedContext('charlie');
    const alice = aliceCtx.firestore();
    const bob = bobCtx.firestore();
    const charlie = charlieCtx.firestore();
    const story = alice.doc('campusStories/revocation-check');
    const bobView = bob.doc('campusStories/revocation-check/schools/pu/authors/alice/views/bob');
    const mediaPath = 'schools/pu/stories/revocation-check/image';
    const aliceMedia = aliceCtx.storage().ref(mediaPath);
    const bobMedia = bobCtx.storage().ref(mediaPath);
    const activeStoryQuery = (db) => db.collection('campusStories')
      .where('schoolId', '==', 'pu')
      .where('expiresAt', '>', now + 120_000);

    await assertSucceeds(aliceMedia.putString('draft photo', 'raw', {
      contentType: 'image/jpeg', customMetadata: { ownerUid: 'alice' },
    }));
    const mediaUrl = await assertSucceeds(aliceMedia.getDownloadURL());
    await assertSucceeds(story.set({ ...payload, kind: 'image', mediaUrl }));
    await assertSucceeds(bob.doc(story.path).get());
    await assertSucceeds(bobMedia.getMetadata());
    await assertSucceeds(bobView.set({ viewerUid: 'bob', viewedAt: serverTimestamp() }));
    await assertFails(charlie.doc(story.path).get());
    await assertFails(charlie.doc(story.path).delete());
    await assertFails(charlieCtx.storage().ref(mediaPath).getMetadata());
    await assertFails(bob.doc('users/bob').delete());
    await assertSucceeds(bobMedia.getMetadata());

    await seedFirestore(async (db) => {
      await db.doc('users/bob').set({ status: 'suspended' });
      await db.doc('schools/pu/members/bob').set({ status: 'inactive' });
    });
    await assertFails(bobMedia.getMetadata());
    await seedFirestore(async (db) => {
      await db.doc('users/bob').set(campusBoundProfile('pu'));
      await db.doc('schools/pu/members/bob').set(campusBoundMembership('pu'));
    });
    await assertSucceeds(bobMedia.getMetadata());

    await seedFirestore(async (db) => {
      await db.doc('users/bob').delete();
      await db.doc('schools/pu/members/bob').set({ status: 'inactive' });
      await db.doc(bobView.path).delete();
    });
    await assertFails(bobMedia.getMetadata());
    await assertFails(bob.doc(story.path).get());
    await assertFails(activeStoryQuery(bob).get());
    await assertFails(bobView.set({ viewerUid: 'bob', viewedAt: serverTimestamp() }));
    await assertFails(bobView.get());
    await assertFails(bob.doc('campusStories/rebuilt-publish').set({
      ...payload, authorUid: 'bob',
    }));
    await assertFails(bob.doc('schools/pu/members/bob').set({
      status: 'active', profileBoundSchoolId: 'pu',
    }));
    await assertFails(bob.doc('schools/pu/members/bob').update({ profileBoundSchoolId: 'other' }));

    await assertFails(bob.doc('users/bob').set({
      ...studentProfile, schoolId: 'pu', primarySchoolId: 'pu', status: 'active',
    }));
    await assertSucceeds(bob.doc('users/bob').set(studentProfile));
    await assertFails(bob.doc('users/bob').set({ ...studentProfile, schoolId: 'pu' }));
    await assertFails(bob.doc('users/bob').update({ schoolId: 'pu', primarySchoolId: 'pu', status: 'active' }));
    await assertFails(bob.doc('users/bob').update({ profileBoundSchoolId: 'pu' }));
    await assertFails(bob.doc(story.path).get());
    await assertFails(activeStoryQuery(bob).get());
    await assertFails(bobView.set({ viewerUid: 'bob', viewedAt: serverTimestamp() }));
    await assertFails(bobView.get());
    await assertFails(bob.doc('campusStories/rebuilt-publish').set({
      ...payload, authorUid: 'bob',
    }));
    await assertFails(bobMedia.getMetadata());

    await assertFails(alice.doc('users/alice').delete());
    await assertSucceeds(aliceMedia.getMetadata());
    await seedFirestore(async (db) => {
      await db.doc('users/alice').delete();
      await db.doc('schools/pu/members/alice').set({ status: 'inactive' });
    });
    await assertFails(aliceMedia.getMetadata());
    await assertFails(alice.doc('campusStories/orphan-publish').set(payload));
    await assertFails(story.get());
    await assertFails(story.delete());
    await assertFails(aliceMedia.putString('replacement', 'raw', {
      contentType: 'image/jpeg', customMetadata: { ownerUid: 'alice' },
    }));
    await assertSucceeds(alice.doc('users/alice').set(studentProfile));
    await assertFails(alice.doc('campusStories/orphan-publish').set(payload));
    await assertFails(story.get());
    await assertFails(story.delete());
    await assertFails(aliceMedia.getMetadata());
    await seedFirestore(async (db) => {
      await db.doc('users/alice').set(campusBoundProfile('pu'));
    });
    await assertFails(story.get());
    await assertFails(aliceMedia.getMetadata());
    await seedFirestore(async (db) => {
      await db.doc('schools/pu/members/alice').set({
        ...campusBoundMembership('pu'),
        status: 'inactive',
      });
    });
    await assertFails(alice.doc('campusStories/revoked-school').set(payload));
    await assertFails(story.delete());
    await assertFails(aliceMedia.getMetadata());
    await seedFirestore(async (db) => {
      await db.doc('users/alice').set(campusBoundProfile('pu'));
      await db.doc('schools/pu/members/alice').set(campusBoundMembership('pu'));
    });
    await assertSucceeds(story.delete());
  });

  test('legacy school members regain stories after server binding, not after client rebuild', async () => {
    const now = Date.now();
    const payload = {
      schoolId: 'pu', authorUid: 'dana', kind: 'text', text: 'legacy story',
      expiresAt: now + 3_600_000, viewCount: 0,
    };
    await seedFirestore(async (db) => {
      await db.doc('users/dana').set({ status: 'active', displayName: 'Dana' });
      await db.doc('schools/pu/members/dana').set({ status: 'active', role: 'member' });
      await db.doc('users/erin').set({ displayName: 'Erin', role: 'student' });
      await db.doc('schools/pu/members/erin').set({ status: 'active', role: 'member' });
    });
    const danaCtx = testEnv.authenticatedContext('dana');
    const erinCtx = testEnv.authenticatedContext('erin');
    const dana = danaCtx.firestore();
    const erin = erinCtx.firestore();
    const media = danaCtx.storage().ref('schools/pu/stories/legacy-bind/image');

    await assertFails(dana.doc('campusStories/legacy-bind').set(payload));
    await assertFails(media.putString('draft', 'raw', {
      contentType: 'image/jpeg', customMetadata: { ownerUid: 'dana' },
    }));
    await assertFails(erin.doc('campusStories/legacy-stub').set({
      ...payload, authorUid: 'erin',
    }));
    await assertFails(erin.doc('schools/pu/members/erin').set({
      status: 'active', profileBoundSchoolId: 'pu',
    }));
    await assertFails(erin.doc('schools/pu/members/erin').update({ profileBoundSchoolId: 'pu' }));

    await seedFirestore(async (db) => {
      await db.doc('users/dana').set({
        status: 'active', displayName: 'Dana', schoolId: 'pu', primarySchoolId: 'pu',
      });
      await db.doc('schools/pu/members/dana').set({
        status: 'active', role: 'member', profileBoundSchoolId: 'pu',
      });
    });
    await assertFails(media.putString('draft', 'raw', {
      contentType: 'image/jpeg', customMetadata: { ownerUid: 'dana' },
    }));
    await seedFirestore(async (db) => {
      await db.doc('schools/pu/members/dana').set({
        status: 'active', role: 'member', profileBoundSchoolId: 'pu',
        profileBoundGeneration: 'gen-login',
      });
    });
    await assertSucceeds(media.putString('draft', 'raw', {
      contentType: 'image/jpeg', customMetadata: { ownerUid: 'dana' },
    }));
    const mediaUrl = await assertSucceeds(media.getDownloadURL());
    await assertSucceeds(dana.doc('campusStories/legacy-bind').set({
      ...payload, kind: 'image', mediaUrl,
    }));
    await assertSucceeds(dana.doc('campusStories/legacy-bind').get());
    await assertSucceeds(danaCtx.storage().ref(media.fullPath).getMetadata());
    await assertFails(erinCtx.storage().ref(media.fullPath).getMetadata());
    await assertSucceeds(dana.doc('campusStories/legacy-bind').delete());
  });

  test('google restamp restores story media; rebuilt leftover membership stays unreadable', async () => {
    const now = Date.now();
    const payload = {
      schoolId: 'pu', authorUid: 'google-stu', kind: 'text', text: 'google story',
      expiresAt: now + 3_600_000, viewCount: 0,
    };
    await seedFirestore(async (db) => {
      await db.doc('users/google-stu').set({
        status: 'active', displayName: 'Google',
      });
      await db.doc('schools/pu/members/google-stu').set({
        status: 'active', role: 'member',
      });
      await db.doc('campusStories/google-list').set({
        schoolId: 'pu', authorUid: 'peer', kind: 'text', text: 'peer story',
        expiresAt: now + 3_600_000, viewCount: 0,
      });
      await db.doc('users/rebuilt-stu').set({ displayName: 'Rebuilt', role: 'student' });
      await db.doc('schools/pu/members/rebuilt-stu').set({ status: 'active', role: 'member' });
    });
    const googleCtx = testEnv.authenticatedContext('google-stu');
    const rebuiltCtx = testEnv.authenticatedContext('rebuilt-stu');
    const googleStories = googleCtx.firestore().collection('campusStories');
    const googleMedia = googleCtx.storage().ref('schools/pu/stories/google-bind/image');
    const rebuiltMedia = rebuiltCtx.storage().ref('schools/pu/stories/rebuilt-bind/image');

    await assertFails(googleStories
      .where('schoolId', '==', 'pu')
      .where('expiresAt', '>', now + 120_000)
      .orderBy('expiresAt', 'desc').limit(80).get());
    await assertFails(googleCtx.firestore().doc('campusStories/google-bind').set(payload));
    await assertFails(googleMedia.putString('draft', 'raw', {
      contentType: 'image/jpeg', customMetadata: { ownerUid: 'google-stu' },
    }));

    await seedFirestore(async (db) => {
      await db.doc('users/google-stu').set({
        status: 'active', displayName: 'Google', schoolId: 'pu', primarySchoolId: 'pu',
        bindingGeneration: 'gen-google',
      });
      await db.doc('schools/pu/members/google-stu').set({
        status: 'active', role: 'member',
        profileBoundSchoolId: 'pu',
        profileBoundGeneration: 'gen-google',
      });
    });

    const listed = await assertSucceeds(googleStories
      .where('schoolId', '==', 'pu')
      .where('expiresAt', '>', now + 120_000)
      .orderBy('expiresAt', 'desc').limit(80).get());
    assert.ok(listed.docs.some((row) => row.id === 'google-list'));
    await assertSucceeds(googleMedia.putString('draft', 'raw', {
      contentType: 'image/jpeg', customMetadata: { ownerUid: 'google-stu' },
    }));
    const mediaUrl = await assertSucceeds(googleMedia.getDownloadURL());
    await assertSucceeds(googleCtx.firestore().doc('campusStories/google-bind').set({
      ...payload, kind: 'image', mediaUrl,
    }));
    await assertSucceeds(googleMedia.getMetadata());
    await assertFails(rebuiltMedia.putString('draft', 'raw', {
      contentType: 'image/jpeg', customMetadata: { ownerUid: 'rebuilt-stu' },
    }));
    await assertFails(rebuiltMedia.getMetadata());
    await assertFails(rebuiltCtx.firestore().doc('campusStories/rebuilt-bind').set({
      ...payload, authorUid: 'rebuilt-stu',
    }));
    await assertFails(rebuiltCtx.firestore().collection('campusStories')
      .where('schoolId', '==', 'pu')
      .where('expiresAt', '>', now + 120_000)
      .orderBy('expiresAt', 'desc').limit(80).get());
  });

  for (const objectPath of [
    'conversations/orphan/messages/one/private.pdf',
    'conversations/orphan/media/one/private.pdf',
  ]) {
    test(`orphaned conversation membership cannot access attachments at ${objectPath}`, async () => {
      await seedFirestore(async (db) => {
        // Keep stale memberIds while the canonical user document is absent.
        await db.doc('conversations/orphan').set({ memberIds: ['alice', 'bob'] });
      });
      await testEnv.withSecurityRulesDisabled(async (context) => {
        await uploadString(context.storage().ref(objectPath), 'private bytes', 'application/pdf');
      });
      const alice = testEnv.authenticatedContext('alice').storage();
      const existing = alice.ref(objectPath);
      const fresh = alice.ref(objectPath.replace('private.pdf', 'new.pdf'));
      await assertFails(getBytes(existing));
      await assertFails(uploadString(fresh, 'orphan write', 'application/pdf'));

      await seedFirestore(async (db) => db.doc('users/alice').set({ status: 'active' }));
      // Restoring the canonical profile restores legacy SDK compatibility.
      await assertSucceeds(getBytes(existing));
      await assertSucceeds(uploadString(fresh, 'compatible SDK create', 'application/pdf'));

      // Removing only the profile must revoke the same previously issued token.
      await seedFirestore(async (db) => db.doc('users/alice').delete());
      await assertFails(existing.getMetadata());
      await assertFails(uploadString(
        alice.ref(objectPath.replace('private.pdf', 'after-deletion.pdf')),
        'stale token', 'application/pdf',
      ));
    });
  }

  test('legacy DM SDK reads and creates use only account and conversation documents', async () => {
    await seedFirestore(async (db) => {
      for (const uid of ['alice', 'bob', 'outsider']) {
        await db.doc('users/' + uid).set({ status: 'active', schoolId: 'other' });
      }
      // No school membership documents: SDK compatibility must use only two documents.
      await db.doc('conversations/private').set({ type: 'dm', schoolId: 'pu', memberIds: ['alice', 'bob'] });
    });
    for (const folder of ['messages', 'media']) {
      const path = `conversations/private/${folder}/one/file.pdf`;
      const alice = testEnv.authenticatedContext('alice').storage().ref(path);
      await assertSucceeds(uploadString(alice, 'existing attachment', 'application/pdf'));
      for (const who of ['alice', 'bob']) {
        const sdk = testEnv.authenticatedContext(who).storage().ref(path);
        await assertSucceeds(getBytes(sdk));
        await assertSucceeds(sdk.getMetadata());
        await assertSucceeds(sdk.getDownloadURL());
        await assertFails(uploadString(sdk, 'overwrite', 'application/pdf'));
        await assertFails(sdk.updateMetadata({ contentDisposition: 'attachment' }));
        await assertFails(sdk.delete());
      }
      for (const ctx of [testEnv.authenticatedContext('outsider'), testEnv.unauthenticatedContext()]) {
        await assertFails(getBytes(ctx.storage().ref(path)));
        await assertFails(uploadString(ctx.storage().ref(path.replace('file.pdf', 'new.pdf')), 'blocked', 'application/pdf'));
      }
      await assertFails(uploadString(testEnv.authenticatedContext('alice').storage().ref(path.replace('file.pdf', 'bad.exe')), 'bad', 'application/x-msdownload'));
    }
    for (const name of ['photo.png', 'sent.png']) {
      const path = `conversations/private/photos/one/${name}`;
      await testEnv.withSecurityRulesDisabled(async ctx => uploadString(ctx.storage().ref(path), 'photo', 'image/png'));
      const sdk = testEnv.authenticatedContext('alice').storage().ref(path);
      await assertFails(getBytes(sdk));
      await assertFails(uploadString(sdk, 'photo', 'image/png'));
    }
  });

  test('closed, disabled and suspended accounts cannot reuse issued tokens for private files or uploads', async () => {
    await seedFirestore(async (db) => {
      await db.doc('users/alice').set({ displayName: 'Alice' });
      await db.doc('users/bob').set({ displayName: 'Bob', status: 'active' });
      await db.doc('conversations/private').set({ memberIds: ['alice', 'bob'] });
      await db.doc('repairRequests/one').set({ userId: 'alice' });
    });
    const storage = testEnv.authenticatedContext('alice', { role: 'admin' }).storage();
    const privatePaths = [
      'temp/alice/export.json', 'health/alice/one/file.pdf',
      'printjobs/alice/one/file.pdf', 'conversations/private/messages/one/file.pdf',
      'conversations/private/media/one/file.pdf', 'repairs/one/photo.jpg',
    ];
    const dmPaths = privatePaths.filter((file) => file.startsWith('conversations/'));
    for (const file of privatePaths) {
      if (dmPaths.includes(file)) {
        await testEnv.withSecurityRulesDisabled(async (ctx) =>
          uploadString(ctx.storage().ref(file), 'legacy attachment', 'application/pdf'));
      } else {
        await assertSucceeds(uploadString(storage.ref(file), 'fixture', file.endsWith('.jpg') ? 'image/jpeg' : 'application/pdf'));
      }
    }
    for (const file of dmPaths) {
      await assertSucceeds(storage.ref(file).getMetadata());
      await assertFails(uploadString(storage.ref(file), 'new attachment', 'application/pdf'));
    }
    await assertFails(uploadString(storage.ref('health/alice/one/program.exe'), 'fixture', 'application/x-msdownload'));
    for (const state of [
      { accountDeletionInProgress: true },
      ...['deleted', 'disabled', 'suspended', 'inactive'].map((status) => ({ status })),
    ]) {
      await seedFirestore(async (db) => db.doc('users/alice').set(state));
      for (const file of privatePaths) {
        await assertFails(storage.ref(file).getMetadata());
        await assertFails(uploadString(storage.ref(file), 'new fixture', file.endsWith('.jpg') ? 'image/jpeg' : 'application/pdf'));
      }
      await assertFails(uploadString(storage.ref('avatars/alice.jpg'), 'image', 'image/jpeg'));
      await assertFails(uploadString(storage.ref('lostfound/one/photo.jpg'), 'image', 'image/jpeg'));
      await assertFails(uploadString(storage.ref('bugreports/one/photo.jpg'), 'image', 'image/jpeg'));
    }
    // The other active conversation member retains legacy access.
    await assertSucceeds(testEnv.authenticatedContext('bob').storage().ref('conversations/private/messages/one/file.pdf').getMetadata());
  });

  test('orphaned administrator ID tokens cannot read incident files or create reports', async () => {
    await seedFirestore(async (db) => {
      await db.doc('users/alice').set({ status: 'active' });
      await db.doc('users/bob').set({ status: 'active' });
    });
    await testEnv.withSecurityRulesDisabled(async (context) => {
      await uploadString(context.storage().ref('bugreports/private/proof.jpg'), 'private incident', 'image/jpeg');
    });
    // Reuse the original auth context throughout to model a still-valid old ID token.
    const admin = testEnv.authenticatedContext('alice', { role: 'admin' }).storage();
    const reporter = testEnv.authenticatedContext('bob').storage();
    const incident = admin.ref('bugreports/private/proof.jpg');

    await assertSucceeds(incident.getMetadata());
    await assertFails(reporter.ref('bugreports/private/proof.jpg').getMetadata());
    await assertFails(testEnv.unauthenticatedContext().storage().ref('bugreports/private/proof.jpg').getMetadata());
    await assertSucceeds(uploadString(reporter.ref('bugreports/bob/report.jpg'), 'valid report', 'image/jpeg'));
    await assertSucceeds(uploadString(admin.ref('bugreports/admin/initial.jpg'), 'initial report', 'image/jpeg'));

    // Previously isAdmin() treated a missing user document as an active account.
    await seedFirestore(async (db) => db.doc('users/alice').delete());
    await assertFails(incident.getMetadata());
    await assertFails(uploadString(admin.ref('bugreports/admin/orphan.jpg'), 'stale token', 'image/jpeg'));

    await seedFirestore(async (db) => db.doc('users/alice').set({ status: 'active' }));
    await assertSucceeds(incident.getMetadata());
    await assertSucceeds(uploadString(admin.ref('bugreports/admin/restored.jpg'), 'restored account', 'image/jpeg'));

    await seedFirestore(async (db) => db.doc('users/alice').set({ status: 'suspended' }));
    await assertFails(incident.getMetadata());
    await assertFails(uploadString(admin.ref('bugreports/admin/suspended.jpg'), 'suspended token', 'image/jpeg'));
  });

  test('school campus media rejects stale school membership after account suspension', async () => {
    await seedFirestore(async (db) => {
      await db.doc('users/alice').set({ status: 'active' });
      await db.doc('schools/pu/members/alice').set({ status: 'active', role: 'member' });
    });
    const storage = testEnv.authenticatedContext('alice').storage();
    const photo = storage.ref('schools/pu/campusPosts/one/photo.jpg');
    await assertSucceeds(uploadString(photo, 'original image', 'image/jpeg'));
    await assertSucceeds(photo.getMetadata());

    for (const status of ['disabled', 'suspended', 'inactive', 'deleted']) {
      await seedFirestore(async (db) => db.doc('users/alice').set({ status }));
      await assertFails(photo.getMetadata());
      await assertFails(uploadString(
        storage.ref(`schools/pu/campusPosts/${status}/photo.jpg`),
        'blocked image', 'image/jpeg',
      ));
    }
    await seedFirestore(async (db) => db.doc('users/alice').set({ status: 'active' }));
    await assertSucceeds(photo.getMetadata());
  });

  test('campus media denies an orphaned membership without a canonical user profile', async () => {
    await seedFirestore(async (db) => {
      await db.doc('schools/pu/members/alice').set({ status: 'active', role: 'member' });
    });
    const path = 'schools/pu/campusPosts/orphan/photo.jpg';
    await testEnv.withSecurityRulesDisabled(async (context) => {
      await uploadString(context.storage().ref(path), 'existing image', 'image/jpeg');
    });
    const file = testEnv.authenticatedContext('alice').storage().ref(path);
    await assertFails(file.getMetadata());
    await assertFails(uploadString(file, 'orphaned membership', 'image/jpeg'));
  });

  for (const objectPath of [
    'conversations/chat/messages/one/photo.jpg',
    'conversations/chat/media/one/photo.jpg',
  ]) {
    test('client SDK can create but cannot replace conversation attachments at ' + objectPath, async () => {
      await seedFirestore(async (db) => {
        await db.doc('conversations/chat').set({ type: 'dm', schoolId: 'pu', memberIds: ['alice', 'bob'] });
        for (const uid of ['alice', 'bob']) {
          await db.doc('users/' + uid).set({ status: 'active', schoolId: 'pu' });
          await db.doc('schools/pu/members/' + uid).set({ status: 'active' });
        }
      });
      const original = testEnv.authenticatedContext('alice').storage().ref(objectPath);
      const other = testEnv.authenticatedContext('bob').storage().ref(objectPath);
      await assertSucceeds(uploadString(original, 'original', 'image/jpeg'));
      await assertFails(uploadString(other, 'replaced', 'image/jpeg'));
    });
  }

  for (const objectPath of [
    'schools/pu/campusPosts/replacement-proof/photo.jpg',
    'lostfound/one/photo.jpg',
    'bugreports/one/photo.jpg',
  ]) {
    test('a shared upload cannot be replaced at ' + objectPath, async () => {
      await seedFirestore(async (db) => {
        await db.doc('conversations/chat').set({ memberIds: ['alice', 'bob'] });
        for (const uid of ['alice', 'bob']) {
          await db.doc('users/' + uid).set({ status: 'active' });
          await db.doc('schools/pu/members/' + uid).set({ status: 'active' });
          await db.doc('groups/course/members/' + uid).set({ status: 'active' });
        }
      });
      const original = testEnv.authenticatedContext('alice').storage().ref(objectPath);
      const other = testEnv.authenticatedContext('bob').storage().ref(objectPath);
      await assertSucceeds(uploadString(original, 'original', 'image/jpeg'));
      await assertFails(uploadString(other, 'replaced', 'image/jpeg'));
      await assertFails(other.updateMetadata({ contentDisposition: 'attachment' }));
      await assertFails(other.delete());
    });
  }


  test('deleted canonical accounts cannot reuse old tokens for sensitive private files', async () => {
    await seedFirestore(async (db) => {
      await db.doc('users/bob').set({ status: 'active' });
      await db.doc('repairRequests/canonical-revocation').set({ userId: 'alice' });
    });
    const paths = [
      ['health/alice/record/private.pdf', 'health/alice/record/new.pdf', 'application/pdf'],
      ['printjobs/alice/job/private.pdf', 'printjobs/alice/job/new.pdf', 'application/pdf'],
      ['temp/alice/private.pdf', 'temp/alice/new.pdf', 'application/pdf'],
      ['repairs/canonical-revocation/private.jpg', 'repairs/canonical-revocation/new.jpg', 'image/jpeg'],
    ];
    await testEnv.withSecurityRulesDisabled(async (context) => {
      for (const [objectPath, , contentType] of paths) {
        await uploadString(context.storage().ref(objectPath), 'existing private bytes', contentType);
      }
    });
    // Keep the same authentication context across deletion and restoration.
    const alice = testEnv.authenticatedContext('alice', { role: 'admin' }).storage();
    const bob = testEnv.authenticatedContext('bob').storage();
    for (const [objectPath, newPath, contentType] of paths) {
      await assertFails(alice.ref(objectPath).getMetadata());
      await assertFails(uploadString(alice.ref(newPath), 'stale token write', contentType));
      await assertFails(bob.ref(objectPath).getMetadata());
    }
    await seedFirestore(async (db) => db.doc('users/alice').set({ status: 'active' }));
    for (const [objectPath, newPath, contentType] of paths) {
      await assertSucceeds(alice.ref(objectPath).getMetadata());
      await assertSucceeds(uploadString(alice.ref(newPath), 'authorized write', contentType));
    }
    await seedFirestore(async (db) => db.doc('users/alice').delete());
    for (const [objectPath, newPath, contentType] of paths) {
      await assertFails(alice.ref(objectPath).getMetadata());
      await assertFails(uploadString(alice.ref(newPath), 'replayed token write', contentType));
    }
  });

  test('deny print uploads for another user', async () => {
    const storage = testEnv.authenticatedContext('alice').storage();

    await assertFails(
      uploadString(
        storage.ref('printjobs/bob/job-1/report.pdf'),
        'fake document',
        'application/pdf',
      ),
    );
  });

  test('deny group post attachments for non-members', async () => {
    await seedFirestore(async (db) => {
      await db.collection('groups').doc('group-1').set({
        schoolId: 'tw-demo-uni',
        name: 'Secure Systems',
      });

      await db.collection('groups').doc('group-1').collection('members').doc('alice').set({
        role: 'owner',
        status: 'active',
      });
    });

    const storage = testEnv.authenticatedContext('mallory').storage();

    await assertFails(
      uploadString(
        storage.ref('groups/group-1/posts/post-1/notes.pdf'),
        'private notes',
        'application/pdf',
      ),
    );
  });

  test('deleted canonical profiles cannot create public avatar or lost-found uploads with old tokens', async () => {
    await seedFirestore(async (db) => db.doc('users/alice').set({ status: 'active' }));
    const storage = testEnv.authenticatedContext('alice').storage();
    await assertSucceeds(uploadString(storage.ref('avatars/alice.jpg'), 'valid avatar', 'image/jpeg'));
    await assertSucceeds(uploadString(storage.ref('lostfound/owned/photo.jpg'), 'valid photo', 'image/jpeg'));

    // Auth context remains unchanged after profile removal: the old token is still valid.
    await seedFirestore(async (db) => db.doc('users/alice').delete());
    await assertFails(uploadString(storage.ref('avatars/alice.png'), 'orphan avatar', 'image/png'));
    await assertFails(uploadString(storage.ref('lostfound/orphan/photo.jpg'), 'orphan photo', 'image/jpeg'));

    // Recreating a legitimate canonical profile allows new uploads again.
    await seedFirestore(async (db) => db.doc('users/alice').set({ status: 'active' }));
    await assertSucceeds(uploadString(storage.ref('avatars/alice.png'), 'restored avatar', 'image/png'));
    await assertSucceeds(uploadString(storage.ref('lostfound/restored/photo.jpg'), 'restored photo', 'image/jpeg'));

    await seedFirestore(async (db) => db.doc('users/alice').set({ status: 'suspended' }));
    await assertFails(uploadString(storage.ref('avatars/alice.gif'), 'suspended avatar', 'image/gif'));
    await assertFails(uploadString(storage.ref('lostfound/suspended/photo.jpg'), 'suspended photo', 'image/jpeg'));

    // A different active account is not allowed to overwrite Alice's profile image.
    await seedFirestore(async (db) => db.doc('users/bob').set({ status: 'active' }));
    await assertFails(uploadString(
      testEnv.authenticatedContext('bob').storage().ref('avatars/alice.jpg'),
      'cross-account avatar', 'image/jpeg',
    ));
  });

  test('allow avatar uploads for the file owner', async () => {
    await seedFirestore(async (db) => db.doc('users/alice').set({ status: 'active' }));
    const storage = testEnv.authenticatedContext('alice').storage();

    await assertSucceeds(
      uploadString(storage.ref('avatars/alice.jpg'), 'fake image', 'image/jpeg'),
    );
  });
});

describe('course assignment submissions', () => {
  const { serverTimestamp, Timestamp } = require('firebase/firestore');
  const pathTo = (db, uid = 'alice') => db.doc(`groups/course-1/assignments/work-1/submissions/${uid}`);
  const answer = (overrides = {}) => ({
    userId: 'alice', groupId: 'course-1', assignmentId: 'work-1', content: 'My answer',
    status: 'submitted', submittedAt: serverTimestamp(), updatedAt: serverTimestamp(), ...overrides,
  });
  async function seedAssignment(overrides = {}) {
    await seedFirestore(async (db) => {
      await db.doc('groups/course-1').set({ name: 'Course', schoolId: 'school-1', type: 'course' });
      await db.doc('schools/school-1/members/alice').set({ role: 'student', status: 'active' });
      await db.doc('schools/school-1/members/bob').set({ role: 'faculty', status: 'active' });
      await db.doc('schools/school-1/members/teacher').set({ role: 'faculty', status: 'active' });
      await db.doc('groups/course-1/members/alice').set({ role: 'member', status: 'active' });
      await db.doc('groups/course-1/members/teacher').set({ role: 'instructor', status: 'active' });
      await db.doc('groups/course-1/assignments/work-1').set({ title: 'Work', published: true, ...overrides });
    });
  }
  test('teacher publication, student receipt and released feedback remain scoped through revocation', async () => {
    // Only identity and enrollment are fixtures; every assignment, answer and grade
    // below is written through an authenticated client under the production rules.
    await seedFirestore(async (db) => {
      await db.doc('groups/course-1').set({ name: 'Course', schoolId: 'school-1', type: 'course' });
      for (const uid of ['alice', 'bob', 'teacher']) {
        await db.doc(`schools/school-1/members/${uid}`).set({
          role: uid === 'teacher' ? 'faculty' : 'student', status: 'active',
        });
        await db.doc(`groups/course-1/members/${uid}`).set({
          role: uid === 'teacher' ? 'instructor' : 'member', status: 'active',
        });
      }
    });
    const teacher = testEnv.authenticatedContext('teacher').firestore();
    const student = testEnv.authenticatedContext('alice').firestore();
    const classmate = testEnv.authenticatedContext('bob').firestore();
    const assignmentPath = 'groups/course-1/assignments/work-1';
    const assignment = {
      title: 'Course reflection', description: 'Explain your reasoning.',
      type: 'assignment', groupId: 'course-1', schoolId: 'school-1',
      points: 100, dueAt: new Date(Date.now() + 60 * 60 * 1000).toISOString(),
      allowLateSubmission: false, published: true, status: 'published',
      createdBy: 'teacher', createdAt: serverTimestamp(), updatedAt: serverTimestamp(),
    };
    await assertFails(student.doc(assignmentPath).set(assignment));
    await assertSucceeds(teacher.doc(assignmentPath).set(assignment));
    const publishedAssignment = await assertSucceeds(student.doc(assignmentPath).get({ source: 'server' }));
    assert.equal(publishedAssignment.data().published, true);
    assert.equal((await assertSucceeds(pathTo(student).get({ source: 'server' }))).exists, false);

    await assertSucceeds(pathTo(student).set(answer()));
    const receipt = (await assertSucceeds(pathTo(student).get({ source: 'server' }))).data();
    assert.equal(receipt.status, 'submitted');
    assert.equal(receipt.content, 'My answer');
    assert.equal(receipt.userId, 'alice');
    assert.equal(typeof receipt.submittedAt.toMillis(), 'number');
    const teacherQueue = await assertSucceeds(teacher.collection(`${assignmentPath}/submissions`).get());
    assert.deepEqual(teacherQueue.docs.map((entry) => entry.id), ['alice']);
    await assertFails(pathTo(classmate).get({ source: 'server' }));
    await assertFails(classmate.collection(`${assignmentPath}/submissions`).get());

    // Grading drafts are held in the teacher UI. This shared receipt is not a
    // draft store: the canonical grade fields must be published atomically.
    await assertFails(pathTo(teacher).update({
      gradeScore: 75, gradeFeedback: 'Private draft', gradePublished: false,
    }));
    const beforeRelease = (await assertSucceeds(pathTo(student).get({ source: 'server' }))).data();
    assert.equal('gradeScore' in beforeRelease, false);
    assert.equal('gradeFeedback' in beforeRelease, false);

    await assertSucceeds(pathTo(teacher).update({
      gradeScore: 0, gradeFeedback: '請補上推導過程。', gradePublished: true,
      gradePublishedBy: 'teacher', gradePublishedAt: serverTimestamp(),
    }));
    const released = (await assertSucceeds(pathTo(student).get({ source: 'server' }))).data();
    assert.equal(released.gradeScore, 0);
    assert.equal(released.gradeFeedback, '請補上推導過程。');
    assert.equal(released.gradePublished, true);
    assert.equal(released.gradePublishedBy, 'teacher');
    assert.equal(typeof released.gradePublishedAt.toMillis(), 'number');
    assert.equal(released.submittedAt.toMillis(), receipt.submittedAt.toMillis());
    assert.equal(released.content, receipt.content);
    await assertFails(pathTo(classmate).get({ source: 'server' }));

    await assertSucceeds(teacher.doc(`${assignmentPath}/peerReviews/bob`).set({
      reviewerId: 'bob', submissionOwnerId: 'alice',
    }));
    await assertSucceeds(pathTo(classmate).get({ source: 'server' }));
    await seedFirestore((db) => db.doc('groups/course-1/members/bob').update({ status: 'removed' }));
    await assertFails(pathTo(classmate).get({ source: 'server' }));
    await seedFirestore(async (db) => {
      await db.doc('groups/course-1/members/bob').update({ status: 'active' });
      await db.doc('schools/school-1/members/bob').update({ status: 'removed' });
    });
    await assertFails(pathTo(classmate).get({ source: 'server' }));

    await seedFirestore((db) => db.doc('groups/course-1/members/alice').update({ status: 'removed' }));
    await assertFails(pathTo(student).get({ source: 'server' }));
    await assertSucceeds(pathTo(teacher).get({ source: 'server' }));
    await seedFirestore(async (db) => {
      await db.doc('groups/course-1/members/alice').update({ status: 'active' });
      await db.doc('schools/school-1/members/alice').update({ status: 'removed' });
    });
    await assertFails(pathTo(student).get({ source: 'server' }));
  });
  test('teacher explicitly reopening late submission produces one immutable student receipt', async () => {
    await seedAssignment({
      type: 'assignment', createdBy: 'teacher', status: 'published',
      description: 'Explain your reasoning.', points: 100,
      dueAt: '2000-01-01T00:00:00Z', allowLateSubmission: false,
    });
    const teacher = testEnv.authenticatedContext('teacher').firestore();
    const student = testEnv.authenticatedContext('alice').firestore();
    await assertFails(pathTo(student).set(answer()));
    assert.equal((await assertSucceeds(pathTo(student).get({ source: 'server' }))).exists, false);
    await assertSucceeds(teacher.doc('groups/course-1/assignments/work-1').update({
      allowLateSubmission: true, lastEditedBy: 'teacher', updatedAt: serverTimestamp(),
    }));
    await assertSucceeds(pathTo(student).set(answer()));
    const receipt = (await assertSucceeds(pathTo(student).get({ source: 'server' }))).data();
    assert.equal(receipt.status, 'submitted');
    assert.ok(receipt.submittedAt.toMillis() > Date.parse('2000-01-01T00:00:00Z'));
    await assertFails(pathTo(student).set(answer({ content: 'Unconfirmed replacement' })));
    const preserved = (await assertSucceeds(pathTo(student).get({ source: 'server' }))).data();
    assert.equal(preserved.content, receipt.content);
    assert.equal(preserved.submittedAt.toMillis(), receipt.submittedAt.toMillis());
  });
  test('revoked enrollment and unassigned peer review cannot read private submissions', async () => {
    await seedAssignment({
      type: 'assignment', createdBy: 'teacher', status: 'published',
      description: 'Private work', points: 100,
      dueAt: new Date(Date.now() + 3600000).toISOString(), allowLateSubmission: false,
    });
    const alice = testEnv.authenticatedContext('alice').firestore();
    const bob = testEnv.authenticatedContext('bob').firestore();
    await assertSucceeds(pathTo(alice).set(answer()));
    await assertSucceeds(pathTo(alice).get({ source: 'server' }));

    // A stale peer-review assignment is not authorization without current course membership.
    await seedFirestore((db) => db.doc('groups/course-1/assignments/work-1/peerReviews/bob').set({
      reviewerId: 'bob', submissionOwnerId: 'alice',
    }));
    await assertFails(pathTo(bob).get({ source: 'server' }));

    await seedFirestore((db) => db.doc('groups/course-1/members/alice').update({ status: 'removed' }));
    await assertFails(pathTo(alice).get({ source: 'server' }));
    await seedFirestore(async (db) => {
      await db.doc('groups/course-1/members/alice').update({ status: 'active' });
      await db.doc('schools/school-1/members/alice').update({ status: 'removed' });
    });
    await assertFails(pathTo(alice).get({ source: 'server' }));
  });

  for (const derived of [false, true]) test(`author can edit descriptive fields but not points, identity or published status${derived ? ' (TronClass derived)' : ''}`, async () => {
    await seedAssignment({
      type: 'assignment', createdBy: 'teacher', status: 'published',
      description: 'Original', points: 100, allowLateSubmission: false,
    });
    const teacherClaims = derived ? await verifiedSchoolClaims('teacher', 'teacher') : {};
    const teacher = testEnv.authenticatedContext('teacher', teacherClaims).firestore();
    const ref = teacher.doc('groups/course-1/assignments/work-1');
    await assertSucceeds(ref.update({
      title: 'Updated', description: 'Revised', allowLateSubmission: true,
      lastEditedBy: 'teacher', updatedAt: serverTimestamp(),
    }));
    await assertFails(ref.update({ points: 999 }));
    await assertFails(ref.update({ published: false }));
    await assertFails(ref.delete());
    await assertFails(ref.update({ createdBy: 'alice' }));
    if (derived) {
      await seedFirestore(db => db.doc(`_tronClassSchoolGrants/${teacherClaims.tronClassGrantId}`).update({ state: 'revoked' }));
      await assertFails(ref.update({
        title: 'Revoked update', lastEditedBy: 'teacher', updatedAt: serverTimestamp(),
      }));
    }
  });
  test('students and other instructors cannot change the original author assignment', async () => {
    await seedAssignment({
      type: 'assignment', createdBy: 'teacher', status: 'published',
      description: 'Original', points: 100, allowLateSubmission: false,
    });
    const student = testEnv.authenticatedContext('alice').firestore();
    await assertFails(student.doc('groups/course-1/assignments/work-1').update({
      title: 'Tampered', lastEditedBy: 'alice', updatedAt: serverTimestamp(),
    }));
    await seedFirestore(async (db) => db.doc('groups/course-1/members/bob').set({
      role: 'instructor', status: 'active',
    }));
    const bob = testEnv.authenticatedContext('bob').firestore();
    await assertFails(bob.doc('groups/course-1/assignments/work-1').update({
      title: 'Tampered', lastEditedBy: 'bob', updatedAt: serverTimestamp(),
    }));
  });
  test('student reads an empty own submission and submits using server timestamps', async () => {
    await seedAssignment();
    const ref = pathTo(testEnv.authenticatedContext('alice').firestore());
    await assertSucceeds(ref.get());
    await assertSucceeds(ref.set(answer()));
    const saved = await ref.get();
    if (saved.data().content !== 'My answer') throw new Error('submission was not persisted');
  });
  test('student cannot forge grades when creating or updating a submission', async () => {
    await seedAssignment();
    const ref = pathTo(testEnv.authenticatedContext('alice').firestore());
    await assertFails(ref.set(answer({ grade: 100 })));
    await assertSucceeds(ref.set(answer()));
    await assertFails(ref.update({ grade: 100, gradedBy: 'teacher' }));
    await assertFails(ref.update({ feedback: 'Excellent' }));
    await assertFails(ref.update({ content: 'replacement', userId: 'bob' }));
  });
  test('student cannot submit as another user or overwrite a confirmed answer', async () => {
    await seedAssignment();
    const db = testEnv.authenticatedContext('alice').firestore();
    await assertFails(pathTo(db, 'bob').set(answer({ userId: 'bob' })));
    await assertSucceeds(pathTo(db).set(answer()));
    await assertFails(pathTo(db).set(answer({ content: 'replacement' })));
  });
  test('quiz answers can be submitted but client scores cannot', async () => {
    await seedAssignment({ type: 'quiz' });
    const ref = pathTo(testEnv.authenticatedContext('alice').firestore());
    await assertFails(ref.set(answer({ content: '', answers: { q1: 'b' }, autoScore: { percentage: 100 } })));
    await assertSucceeds(ref.set(answer({ content: '', answers: { q1: 'b' } })));
    await assertFails(ref.update({ answers: { q1: 'a' } }));
  });
  test('teacher can grade a submitted answer', async () => {
    await seedAssignment();
    await assertSucceeds(pathTo(testEnv.authenticatedContext('alice').firestore()).set(answer()));
    await assertSucceeds(pathTo(testEnv.authenticatedContext('teacher').firestore()).update({ grade: 90, feedback: 'Reviewed' }));
  });
  test('teacher cannot alter a submitted answer, its owner or its timestamps', async () => {
    await seedAssignment({ type: 'assignment', points: 100 });
    await assertSucceeds(pathTo(testEnv.authenticatedContext('alice').firestore()).set(answer()));
    const ref = pathTo(testEnv.authenticatedContext('teacher').firestore());
    await assertFails(ref.update({ content: 'Changed by teacher' }));
    await assertFails(ref.update({ userId: 'teacher' }));
    await assertFails(ref.update({ submittedAt: serverTimestamp() }));
    await assertFails(ref.update({ status: 'draft' }));
    await assertFails(ref.update({ gradeScore: 50, content: 'Changed by teacher' }));
    const saved = await ref.get();
    if (saved.data().content !== 'My answer' || saved.data().userId !== 'alice') {
      throw new Error('The original student answer was modified');
    }
  });
  test('published grading validates score, author and server time', async () => {
    await seedAssignment({ type: 'assignment', points: 100 });
    await assertSucceeds(pathTo(testEnv.authenticatedContext('alice').firestore()).set(answer()));
    const ref = pathTo(testEnv.authenticatedContext('teacher').firestore());
    const publish = (overrides = {}) => ({
      gradeScore: 0, gradeFeedback: '重新檢查答案', gradePublished: true,
      gradePublishedBy: 'teacher', gradePublishedAt: serverTimestamp(), ...overrides,
    });
    await assertFails(ref.update(publish({ gradeScore: 101 })));
    await assertFails(ref.update(publish({ gradeScore: -1 })));
    await assertFails(ref.update(publish({ gradePublishedBy: 'alice' })));
    await assertFails(ref.update(publish({ gradePublishedAt: new Date() })));
    await assertFails(ref.update(publish({ gradeFeedback: 'x'.repeat(4001) })));
    await assertFails(ref.update(publish({ submittedAt: serverTimestamp() })));
    await assertSucceeds(ref.update(publish()));
    const saved = await ref.get();
    if (saved.data().gradeScore !== 0 || saved.data().gradePublished !== true) {
      throw new Error('Initial grade was not published');
    }
    await assertFails(ref.update({ gradeScore: 100 }));
    await assertFails(ref.update({ content: 'Quiet rewrite' }));
    await assertFails(ref.update({ grade: 100, feedback: 'Overwrite via old fields' }));
  });
  test('legacy grading accepts the first grade but not an unaudited overwrite', async () => {
    await seedAssignment({ type: 'assignment', points: 100 });
    await assertSucceeds(pathTo(testEnv.authenticatedContext('alice').firestore()).set(answer()));
    const ref = pathTo(testEnv.authenticatedContext('teacher').firestore());
    await assertFails(ref.update({ grade: 110, feedback: 'Over maximum' }));
    await assertFails(ref.update({ grade: -1 }));
    await assertSucceeds(ref.update({ grade: 70, feedback: 'Original review' }));
    await assertFails(ref.update({ grade: 90, feedback: 'Silent rewrite' }));
    await assertFails(ref.update({ feedback: 'Silent rewrite' }));
  });
  test('removed members cannot submit or alter previous work', async () => {
    await seedAssignment();
    await seedFirestore((db) => db.doc('groups/course-1/members/alice').update({ status: 'removed' }));
    await assertFails(pathTo(testEnv.authenticatedContext('alice').firestore()).set(answer()));
  });
  test('unpublished, closed and overdue assignments reject submissions', async () => {
    for (const overrides of [
      { published: false },
      ...["draft","closed","scheduled","pending","unpublished","archived","cancelled","canceled","deleted"].map((status) => ({ status })),
      { dueAt: Timestamp.fromMillis(0) },
      { dueAt: '2000-01-01T00:00:00Z' },
    ]) {
      await seedAssignment(overrides);
      await assertFails(pathTo(testEnv.authenticatedContext('alice').firestore()).set(answer()));
    }
  });
  test('unpublished, closed and overdue quizzes reject answer writes', async () => {
    const quizAnswer = answer({ content: '', answers: { q1: 'b' } });
    for (const overrides of [
      { type: 'quiz', published: false },
      ...["draft","closed","scheduled","pending","unpublished","archived","cancelled","canceled","deleted"].map((status) => ({ type: 'quiz', status })),
      { type: 'quiz', dueAt: Timestamp.fromMillis(0) },
      { type: 'quiz', dueAt: '2000-01-01T00:00:00Z' },
    ]) {
      await seedAssignment(overrides);
      await assertFails(pathTo(testEnv.authenticatedContext('alice').firestore()).set(quizAnswer));
    }
  });
  test('late allowance cannot reopen withdrawn assignments or quizzes', async () => {
    const student = testEnv.authenticatedContext('alice').firestore();
    for (const type of ['assignment', 'quiz']) {
      for (const status of ['scheduled', 'pending', 'unpublished', 'archived', 'cancelled', 'canceled', 'deleted']) {
        await seedAssignment({
          type, status, published: true, dueAt: Timestamp.fromMillis(0), allowLateSubmission: true,
        });
        const payload = type === 'quiz' ? answer({ content: '', answers: { q1: 'b' } }) : answer();
        await assertFails(pathTo(student).set(payload));
      }
    }
  });
  test('submission status and enrollment revocation apply to a reused auth context', async () => {
    await seedAssignment({ status: 'published' });
    const student = testEnv.authenticatedContext('alice').firestore();
    const assignmentRef = 'groups/course-1/assignments/work-1';
    await seedFirestore((db) => db.doc(assignmentRef).update({ status: 'archived' }));
    await assertFails(pathTo(student).set(answer()));
    await seedFirestore((db) => db.doc(assignmentRef).update({ status: 'published' }));
    await seedFirestore((db) => db.doc('schools/school-1/members/alice').update({ status: 'removed' }));
    await assertFails(pathTo(student).set(answer()));
    await seedFirestore((db) => db.doc('schools/school-1/members/alice').update({ status: 'active' }));
    await assertSucceeds(pathTo(student).set(answer()));
    await assertFails(pathTo(student).set(answer({ content: 'Replay after submission' })));
  });
  test('explicit late allowance accepts an overdue submission', async () => {
    await seedAssignment({ dueAt: Timestamp.fromMillis(0), allowLateSubmission: true });
    await assertSucceeds(pathTo(testEnv.authenticatedContext('alice').firestore()).set(answer()));
  });
  test('empty content, oversized text and client supplied timestamps are rejected', async () => {
    await seedAssignment();
    const ref = pathTo(testEnv.authenticatedContext('alice').firestore());
    await assertFails(ref.set(answer({ content: '' })));
    await assertFails(ref.set(answer({ content: 'a'.repeat(20001) })));
    await assertFails(ref.set(answer({ submittedAt: '2026-10-07T00:00:00Z' })));
    await assertSucceeds(ref.set(answer({ content: '', attachments: [{ url: 'https://example.test/answer.pdf' }] })));
  });

  async function seedPublishedGrade() {
    await seedAssignment({ type: 'assignment', points: 100 });
    await assertSucceeds(pathTo(testEnv.authenticatedContext('alice').firestore()).set(answer()));
    await seedFirestore(async (db) => {
      await db.doc('groups/course-1/assignments/work-1/submissions/alice').update({
        gradeScore: 60, gradeFeedback: '初次評分',
        gradePublished: true, gradePublishedBy: 'teacher',
        gradePublishedAt: Timestamp.fromDate(new Date('2026-10-08T01:00:00Z')),
      });
    });
  }
  function correctionBatch(db, overrides = {}, change = {}) {
    const submission = pathTo(db);
    const revision = submission.collection('gradeRevisions').doc('revision-1234567890');
    const batch = db.batch();
    batch.update(submission, {
      gradeScore: 80, gradeFeedback: '依評分規準調整',
      gradePublishedBy: 'teacher', gradePublishedAt: serverTimestamp(),
      gradeRevisionId: 'revision-1234567890', gradeRevisionCount: 1,
      gradeRevisedAt: serverTimestamp(), gradeRevisionReason: '核對配分後修正',
      ...change,
    });
    batch.set(revision, {
      beforeScore: 60, afterScore: 80, beforeFeedback: '初次評分',
      afterFeedback: '依評分規準調整', reason: '核對配分後修正',
      changedBy: 'teacher', changedAt: serverTimestamp(), revision: 1,
      ...overrides,
    });
    return { batch, revision };
  }
  for (const derived of [false, true]) test(`cross-school teachers can grade until target membership is revoked${derived ? ' (TronClass derived)' : ''}`, async () => {
    await seedPublishedGrade();
    const teacherClaims = derived ? await verifiedSchoolClaims('teacher', 'teacher') : {};
    const teacher = testEnv.authenticatedContext('teacher', teacherClaims).firestore();
    const student = testEnv.authenticatedContext('alice').firestore();
    const root = 'groups/course-1/assignments';
    const initial = teacher.doc(root + '/initial-after-transfer/submissions/bob');
    const legacy = teacher.doc(root + '/legacy-after-transfer/submissions/bob');
    await seedFirestore(async (db) => {
      for (const assignmentId of ['initial-after-transfer', 'legacy-after-transfer']) {
        await db.doc(root + '/' + assignmentId).set({ type: 'assignment', points: 100 });
        await db.doc(root + '/' + assignmentId + '/submissions/bob').set({
          userId: 'bob', groupId: 'course-1', assignmentId,
          content: 'Synthetic answer', status: 'submitted',
          submittedAt: Timestamp.fromDate(new Date('2026-11-01T00:00:00Z')),
        });
      }
    });
    const publish = () => initial.update({
      gradeScore: 80, gradeFeedback: 'Graded with rubric',
      gradePublished: true, gradePublishedBy: 'teacher',
      gradePublishedAt: serverTimestamp(),
    });
    const provisional = () => legacy.update({ grade: 70, feedback: 'Initial review' });
    const revise = () => correctionBatch(teacher).batch.commit();
    await assertFails(pathTo(student).update({ gradeScore: 90 }));

    await seedFirestore(db => db.doc('users/teacher').set(campusBoundProfile('other-campus')));
    await seedFirestore(db => db.doc('schools/school-1/members/teacher').update({ status: 'removed' }));
    await assertFails(provisional());
    await assertFails(revise());
    await seedFirestore(db => db.doc('schools/school-1/members/teacher').update({ status: 'active' }));
    await seedFirestore(db => db.doc('groups/course-1/members/teacher').update({ status: 'removed' }));
    await assertFails(publish());
    await assertFails(revise());

    // Original permissions return only after both school and course are valid.
    await seedFirestore(db => db.doc('groups/course-1/members/teacher').update({ status: 'active' }));
    await assertSucceeds(publish());
    await assertSucceeds(provisional());
    await assertSucceeds(revise());
    assert.equal((await pathTo(teacher).get()).data().gradeRevisionCount, 1);
    if (derived) {
      await seedFirestore(db => db.doc(`_tronClassSchoolGrants/${teacherClaims.tronClassGrantId}`).update({ state: 'revoked' }));
      await assertFails(pathTo(teacher).get());
    }
  });

  test('teacher grade changes require an atomic immutable audit trail', async () => {
    await seedPublishedGrade();
    const teacher = testEnv.authenticatedContext('teacher').firestore();
    const submission = pathTo(teacher);
    await assertFails(submission.update({
      gradeScore: 80, gradeFeedback: '依評分規準調整',
    }));
    const { batch, revision } = correctionBatch(teacher);
    await assertSucceeds(batch.commit());
    const saved = await submission.get();
    if (saved.data().gradeScore !== 80 || saved.data().gradeRevisionCount !== 1) {
      throw new Error('The audited correction was not committed');
    }
    await assertSucceeds(revision.get());
    await assertFails(revision.update({ reason: '已修改紀錄' }));
    await assertFails(revision.delete());
    await assertFails(testEnv.authenticatedContext('alice').firestore()
      .doc(revision.path).get());
  });
  test('an audit record alone or with falsified before/after values is rejected', async () => {
    await seedPublishedGrade();
    const teacher = testEnv.authenticatedContext('teacher').firestore();
    const { revision } = correctionBatch(teacher);
    await assertFails(revision.set({
      beforeScore: 60, afterScore: 80, beforeFeedback: '初次評分',
      afterFeedback: '依評分規準調整', reason: '核對配分後修正',
      changedBy: 'teacher', changedAt: serverTimestamp(), revision: 1,
    }));
    const { batch } = correctionBatch(teacher, { beforeScore: 10 });
    await assertFails(batch.commit());
  });
  test('student and revoked teacher cannot rewrite published grades or create revision logs', async () => {
    await seedPublishedGrade();
    const student = testEnv.authenticatedContext('alice').firestore();
    await assertFails(pathTo(student).update({ gradeScore: 99 }));
    const submission = pathTo(student);
    await assertFails(submission.collection('gradeRevisions').doc('revision-1234567890')
      .set({ reason: '自行更正' }));
    await seedFirestore((db) =>
      db.doc('groups/course-1/members/teacher').update({ status: 'removed' }));
    const { batch } = correctionBatch(testEnv.authenticatedContext('teacher').firestore());
    await assertFails(batch.commit());
  });

});

describe('protected attendance records', () => {
  async function seedAttendance() {
    await seedFirestore(async (db) => {
      const group = db.collection('groups').doc('attendance-class');
      await group.set({ schoolId: 'tw-demo-uni' });
      for (const [uid, role, status = 'active'] of [
        ['alice', 'student'], ['bob', 'student'], ['teacher', 'instructor'],
        ['owner', 'owner'], ['admin', 'admin'], ['removed', 'instructor', 'inactive'],
      ]) {
        await db.doc(`schools/tw-demo-uni/members/${uid}`).set({ role: 'student', status });
        await group.collection('members').doc(uid).set({ role, status });
      }
      for (const collection of ['liveSessions', 'attendanceSessions']) {
        await group.collection(collection).doc('current').set({
          schemaVersion: 2, teacherId: 'teacher', active: true, attendeeCount: 1,
          startedAt: new Date(), qrExpiresAt: new Date(Date.now() + 300_000),
        });
        await group.collection(collection).doc('legacy').set({
          teacherId: 'teacher', active: true, qrToken: 'previously-public-token', attendees: { alice: new Date() },
        });
      }
      await group.collection('liveSessionSecrets').doc('current').set({ teacherId: 'teacher', qrToken: 'private-token', qrExpiresAt: new Date(Date.now() + 300_000) });
      await group.collection('attendanceSessions').doc('current').collection('attendanceRecords').doc('alice').set({
        uid: 'alice', status: 'present', checkedInAt: new Date(),
      });
      await group.collection('attendanceSessions').doc('current').collection('attendanceRecords').doc('bob').set({
        uid: 'bob', status: 'present', checkedInAt: new Date(),
      });
    });
  }
  const group = (uid) => testEnv.authenticatedContext(uid).firestore().collection('groups').doc('attendance-class');

  test('students read only safe metadata and their own attendance', async () => {
    await seedAttendance();
    await assertSucceeds(group('alice').collection('liveSessions').doc('current').get());
    await assertSucceeds(group('alice').collection('attendanceSessions').doc('current').get());
    const records = group('alice').collection('attendanceSessions').doc('current').collection('attendanceRecords');
    await assertSucceeds(records.doc('alice').get());
    await assertFails(records.doc('bob').get());
    await assertFails(records.get());
    await assertFails(group('alice').collection('liveSessionSecrets').doc('current').get());
    await assertFails(group('alice').collection('liveSessionSecrets').get());
    await assertFails(group('outsider').collection('liveSessions').doc('current').get());
    await assertFails(group('removed').collection('liveSessions').doc('current').get());
    await assertFails(group('removed').collection('attendanceSessions').doc('current').collection('attendanceRecords').doc('removed').get());
  });

  test('metadata queries must select the safe version; legacy secrets remain unreadable', async () => {
    await seedAttendance();
    for (const collection of ['liveSessions', 'attendanceSessions']) {
      await assertSucceeds(group('alice').collection(collection).where('schemaVersion', '==', 2).orderBy('startedAt', 'desc').limit(50).get());
      await assertFails(group('alice').collection(collection).get());
      await assertFails(group('alice').collection(collection).doc('legacy').get());
      await assertFails(group('teacher').collection(collection).doc('legacy').get());
    }
  });

  test('active instructors can read secrets and managers can read the roster', async () => {
    await seedAttendance();
    for (const uid of ['teacher', 'owner']) {
      await assertSucceeds(group(uid).collection('liveSessionSecrets').doc('current').get());
    }
    for (const uid of ['teacher', 'owner', 'admin']) {
      await assertSucceeds(group(uid).collection('attendanceSessions').doc('current').collection('attendanceRecords').get());
    }
    await assertFails(group('admin').collection('liveSessionSecrets').doc('current').get());
    await assertFails(group('removed').collection('liveSessionSecrets').doc('current').get());
  });

  test('attendance staff reads follow active target-school and course membership', async () => {
    await seedAttendance();
    await seedFirestore((db) => db.doc('groups/attendance-class/attendanceSessions/current/attendanceCorrections/rev-1').set({
      studentUid: 'alice', teacherUid: 'teacher', reason: 'Synthetic correction',
    }));
    const teacher = group('teacher');
    const owner = group('owner');
    const admin = group('admin');
    const alice = group('alice');
    const secret = teacher.collection('liveSessionSecrets').doc('current');
    const roster = teacher.collection('attendanceSessions').doc('current').collection('attendanceRecords');
    const correction = teacher.collection('attendanceSessions').doc('current').collection('attendanceCorrections').doc('rev-1');
    async function expectStaffAllowed() {
      await assertSucceeds(secret.get({ source: 'server' }));
      await assertSucceeds(roster.doc('alice').get({ source: 'server' }));
      await assertSucceeds(roster.get());
      await assertSucceeds(correction.get({ source: 'server' }));
    }
    async function expectStaffDenied() {
      await assertFails(secret.get({ source: 'server' }));
      await assertFails(teacher.collection('liveSessionSecrets').get());
      await assertFails(roster.doc('alice').get({ source: 'server' }));
      await assertFails(roster.get());
      await assertFails(correction.get({ source: 'server' }));
    }

    await expectStaffAllowed();
    await assertSucceeds(owner.collection('liveSessionSecrets').doc('current').get());
    await assertSucceeds(admin.collection('attendanceSessions').doc('current').collection('attendanceRecords').get());
    await assertFails(admin.collection('liveSessionSecrets').doc('current').get());
    await assertFails(alice.collection('liveSessionSecrets').doc('current').get());
    await assertFails(alice.collection('attendanceSessions').doc('current').collection('attendanceCorrections').doc('rev-1').get());
    await assertSucceeds(alice.collection('attendanceSessions').doc('current').collection('attendanceRecords').doc('alice').get());
    await assertFails(alice.collection('attendanceSessions').doc('current').collection('attendanceRecords').doc('bob').get());

    // Canonical profile changes are server-side, without replacing the old auth token.
    await seedFirestore((db) => db.doc('users/teacher').set({ primarySchoolId: 'other-campus' }));
    await expectStaffAllowed();
    await seedFirestore((db) => db.doc('users/teacher').update({ primarySchoolId: 'tw-demo-uni' }));
    await expectStaffAllowed();

    await seedFirestore((db) => db.doc('users/teacher').update({ schoolId: 'other-campus' }));
    await expectStaffAllowed();
    await seedFirestore((db) => db.doc('users/teacher').update({ schoolId: 'tw-demo-uni' }));
    await expectStaffAllowed();

    await seedFirestore((db) => db.doc('schools/tw-demo-uni/members/teacher').update({ status: 'inactive' }));
    await expectStaffDenied();
    await seedFirestore((db) => db.doc('schools/tw-demo-uni/members/teacher').update({ status: 'active' }));
    await expectStaffAllowed();

    await seedFirestore((db) => db.doc('groups/attendance-class/members/teacher').update({ status: 'inactive' }));
    await expectStaffDenied();
    await seedFirestore((db) => db.doc('groups/attendance-class/members/teacher').update({ status: 'active' }));
    await expectStaffAllowed();

    await seedFirestore((db) => db.doc('users/teacher').delete());
    await expectStaffAllowed();
    await seedFirestore((db) => db.doc('users/teacher').set(campusBoundProfile('tw-demo-uni')));
    await expectStaffAllowed();
  });

  test('even instructors cannot create, rewrite or delete canonical attendance documents', async () => {
    await seedAttendance();
    for (const uid of ['alice', 'teacher', 'owner', 'admin']) {
      for (const collection of ['liveSessions', 'attendanceSessions', 'liveSessionSecrets']) {
        const sessions = group(uid).collection(collection);
        await assertFails(sessions.doc('forged').set({ schemaVersion: 2, teacherId: uid, active: true }));
        await assertFails(sessions.doc('current').update({ active: false }));
        await assertFails(sessions.doc('current').delete());
      }
      const records = group(uid).collection('attendanceSessions').doc('current').collection('attendanceRecords');
      await assertFails(records.doc('new-student').set({ uid: 'new-student', status: 'present' }));
      await assertFails(records.doc('alice').update({ checkedInAt: new Date(0) }));
      await assertFails(records.doc('alice').delete());
    }
  });

  test('legacy hidden session children reject direct reads and lists, including revocation and stale-session replay', async () => {
    await seedAttendance();
    await seedFirestore(async (db) => {
      const root = db.doc('groups/attendance-class');
      for (const sessionId of ['current', 'legacy']) {
        const live = root.collection('liveSessions').doc(sessionId);
        const attendance = root.collection('attendanceSessions').doc(sessionId);
        await live.collection('questions').doc('q1').set({ authorId: 'alice', text: 'Synthetic question' });
        await live.collection('polls').doc('p1').set({ title: 'Synthetic poll' });
        await attendance.collection('attendanceRecords').doc('alice').set({ uid: 'alice', status: 'present' });
        await attendance.collection('attendanceCorrections').doc('c1').set({
          studentUid: 'alice', teacherUid: 'teacher', reason: 'Synthetic correction',
        });
      }
      await root.collection('members').doc('outsider').set({ status: 'active', role: 'student' });
      await db.doc('schools/other-campus/members/outsider').set({ status: 'active' });
    });

    const child = (uid, parent, sessionId, collection) =>
      group(uid).collection(parent).doc(sessionId).collection(collection);
    const liveQuestion = (uid, sessionId) => child(uid, 'liveSessions', sessionId, 'questions');
    const livePoll = (uid, sessionId) => child(uid, 'liveSessions', sessionId, 'polls');
    const roster = (uid, sessionId) => child(uid, 'attendanceSessions', sessionId, 'attendanceRecords');
    const corrections = (uid, sessionId) => child(uid, 'attendanceSessions', sessionId, 'attendanceCorrections');

    // A v2 parent remains compatible for students and active instructors.
    await assertSucceeds(liveQuestion('alice', 'current').doc('q1').get());
    await assertSucceeds(liveQuestion('alice', 'current').get());
    await assertSucceeds(livePoll('alice', 'current').doc('p1').get());
    await assertSucceeds(livePoll('alice', 'current').get());
    await assertSucceeds(roster('alice', 'current').doc('alice').get());
    await assertSucceeds(roster('teacher', 'current').get());
    await assertSucceeds(corrections('teacher', 'current').doc('c1').get());
    await assertSucceeds(corrections('teacher', 'current').get());

    // V1 parent metadata is already hidden. Child paths must never bypass it.
    for (const collection of [liveQuestion, livePoll]) {
      await assertFails(collection('alice', 'legacy').doc(collection === liveQuestion ? 'q1' : 'p1').get());
      await assertFails(collection('alice', 'legacy').get());
      await assertFails(collection('teacher', 'legacy').get());
    }
    await assertFails(roster('alice', 'legacy').doc('alice').get());
    await assertFails(roster('teacher', 'legacy').get());
    await assertFails(corrections('teacher', 'legacy').doc('c1').get());
    await assertFails(corrections('teacher', 'legacy').get());
    await assertFails(liveQuestion('outsider', 'current').doc('q1').get());
    await assertFails(roster('outsider', 'current').doc('alice').get());
    await assertFails(liveQuestion('removed', 'current').doc('q1').get());

    // Revoke an active school credential without re-authenticating. Replays fail.
    await seedFirestore((db) => db.doc('schools/tw-demo-uni/members/alice').update({ status: 'removed' }));
    await assertFails(liveQuestion('alice', 'current').doc('q1').get());
    await assertFails(livePoll('alice', 'current').get());
    await assertFails(roster('alice', 'current').doc('alice').get());
    await seedFirestore((db) => db.doc('schools/tw-demo-uni/members/alice').update({ status: 'active' }));
    await assertSucceeds(liveQuestion('alice', 'current').doc('q1').get());

    // Admin downgrade races with a known subcollection URL: a stale client
    // cannot continue using the child path after the schema version changes.
    await seedFirestore(async (db) => {
      await db.doc('groups/attendance-class/liveSessions/current').update({ schemaVersion: 1 });
      await db.doc('groups/attendance-class/attendanceSessions/current').update({ schemaVersion: 1 });
    });
    await assertFails(liveQuestion('alice', 'current').doc('q1').get());
    await assertFails(livePoll('alice', 'current').get());
    await assertFails(roster('alice', 'current').doc('alice').get());
    await assertFails(corrections('teacher', 'current').get());
    await seedFirestore(async (db) => {
      await db.doc('groups/attendance-class/liveSessions/current').update({ schemaVersion: 2 });
      await db.doc('groups/attendance-class/attendanceSessions/current').update({ schemaVersion: 2 });
    });
    await assertSucceeds(liveQuestion('alice', 'current').doc('q1').get());
    await assertSucceeds(roster('alice', 'current').doc('alice').get());
  });

  test('live questions and teacher polls remain available to existing clients', async () => {
    await seedAttendance();
    const studentSession = group('alice').collection('liveSessions').doc('current');
    await assertSucceeds(studentSession.collection('questions').doc('q1').set({ authorId: 'alice', text: '請再說明一次', answered: false }));
    await assertSucceeds(group('teacher').collection('liveSessions').doc('current').collection('polls').doc('p1').set({ title: '選擇答案', options: ['甲', '乙'] }));
    await assertSucceeds(studentSession.collection('polls').doc('p1').get());
  });
});

describe('attendance transactions on Firestore', () => {
  const assert = require('node:assert/strict');
  const requireFunctions = require('node:module').createRequire(path.resolve(__dirname, '../functions/package.json'));
  const { initializeApp, deleteApp } = requireFunctions('firebase-admin/app');
  const { getFirestore } = requireFunctions('firebase-admin/firestore');
  const { createLiveSessionHandlers } = require('../functions/attendanceSessions');
  let app;
  let db;
  let handlers;
  let currentTime;
  let notifications;
  const startRequest = (data = {}) => ({ auth: { uid: 'teacher' }, data: { groupId: 'transaction-class', requestId: 'start-1', ...data } });
  const request = (session, uid = 'alice') => ({ auth: { uid }, data: { groupId: 'transaction-class', sessionId: session.sessionId, qrToken: session.qrToken } });
  const base = 'groups/transaction-class';
  const sessionDoc = (session, collection) => db.doc(`${base}/${collection}/${session.sessionId}`);

  before(() => {
    // These Admin SDK tests must never fall through to a real Firebase project.
    if (!process.env.FIRESTORE_EMULATOR_HOST) throw new Error('FIRESTORE_EMULATOR_HOST is required');
    app = initializeApp({ projectId }, 'attendance-transaction-tests');
    db = getFirestore(app);
  });
  beforeEach(async () => {
    currentTime = Date.now();
    notifications = 0;
    handlers = createLiveSessionHandlers({ db, now: () => currentTime, notifyStarted: async () => { notifications++; } });
    const batch = db.batch();
    batch.set(db.doc(base), { name: '交易測試課程', type: 'course', schoolId: 'school-one' });
    for (const uid of ['teacher', 'alice', 'bob', 'carol']) {
      batch.set(db.doc(`schools/school-one/members/${uid}`), { status: 'active' });
      batch.set(db.doc(`${base}/members/${uid}`), {
        role: uid === 'teacher' ? 'instructor' : 'student', status: 'active', displayName: uid,
      });
    }
    await batch.commit();
  });
  after(async () => { if (app) await deleteApp(app); });

  test('parallel starts with the same key create one synchronized session', async () => {
    const starts = await Promise.all(Array.from({ length: 4 }, () => handlers.startLiveSession(startRequest())));
    assert.equal(new Set(starts.map((session) => session.sessionId)).size, 1);
    assert.equal(starts.filter((session) => !session.reused).length, 1);
    assert.equal(notifications, 1);
    const [live, attendance, secrets] = await Promise.all(['liveSessions', 'attendanceSessions', 'liveSessionSecrets'].map((collection) => db.collection(`${base}/${collection}`).get()));
    assert.equal(live.size, 1);
    assert.equal(attendance.size, 1);
    assert.equal(secrets.size, 1);
    assert.equal(live.docs[0].data().startedAt.toMillis(), attendance.docs[0].data().startedAt.toMillis());
    assert.equal(live.docs[0].data().qrToken, undefined);
    assert.equal(attendance.docs[0].data().qrToken, undefined);
  });

  test('concurrent retrying students each increment both counters once and keep their first check-in', async () => {
    const session = await handlers.startLiveSession(startRequest());
    const initial = await handlers.joinLiveSession(request(session));
    currentTime += 1000;
    const joins = await Promise.all(['alice', 'alice', 'bob', 'bob', 'carol'].map((uid) => handlers.joinLiveSession(request(session, uid))));
    assert.equal(joins[0].checkedInAt, initial.checkedInAt);
    assert.equal(joins[1].checkedInAt, initial.checkedInAt);
    const live = (await sessionDoc(session, 'liveSessions').get()).data();
    const attendance = (await sessionDoc(session, 'attendanceSessions').get()).data();
    const records = await sessionDoc(session, 'attendanceSessions').collection('attendanceRecords').get();
    assert.equal(live.attendeeCount, 3);
    assert.equal(attendance.attendeeCount, 3);
    assert.equal(records.size, 3);
    assert.equal(live.attendees, undefined);
    assert.equal(attendance.attendees, undefined);
    assert.equal(records.docs.find((doc) => doc.id === 'alice').data().checkedInAt.toDate().toISOString(), initial.checkedInAt);
  });

  test('parallel lost-response retries after expiry and closure return the original receipt without writes', async () => {
    const session = await handlers.startLiveSession(startRequest());
    const initial = await handlers.joinLiveSession(request(session));
    await handlers.endLiveSession(request(session, 'teacher'));
    currentTime += 300_000;
    const references = [
      sessionDoc(session, 'liveSessions'),
      sessionDoc(session, 'attendanceSessions'),
      sessionDoc(session, 'attendanceSessions').collection('attendanceRecords').doc('alice'),
    ];
    const before = await db.getAll(...references);
    const retries = await Promise.all(Array.from({ length: 4 }, () => handlers.joinLiveSession(request(session))));
    for (const receipt of retries) assert.deepEqual(receipt, { ...initial, alreadyJoined: true });
    const after = await db.getAll(...references);
    for (let index = 0; index < before.length; index++) {
      assert.deepEqual(after[index].data(), before[index].data());
      assert.equal(after[index].updateTime.isEqual(before[index].updateTime), true);
    }
    await assert.rejects(handlers.joinLiveSession(request(session, 'bob')), { code: 'failed-precondition' });
    assert.equal((await sessionDoc(session, 'attendanceSessions').collection('attendanceRecords').get()).size, 1);
  });

  test('expired receipts still require the original private token, own identity and active membership', async () => {
    const session = await handlers.startLiveSession(startRequest());
    await handlers.joinLiveSession(request(session));
    currentTime += 300_000;
    const wrongToken = request(session);
    wrongToken.data.qrToken = 'wrong-token-long-enough';
    await assert.rejects(handlers.joinLiveSession(wrongToken), { code: 'permission-denied' });
    const anotherAccount = request(session, 'bob');
    anotherAccount.data.uid = 'alice';
    await assert.rejects(handlers.joinLiveSession(anotherAccount), { code: 'deadline-exceeded' });
    await db.doc(`${base}/members/alice`).update({ status: 'inactive' });
    await assert.rejects(handlers.joinLiveSession(request(session)), { code: 'permission-denied' });
    await db.doc(`${base}/members/alice`).delete();
    await assert.rejects(handlers.joinLiveSession(request(session)), { code: 'permission-denied' });
    assert.equal((await sessionDoc(session, 'attendanceSessions').get()).data().attendeeCount, 1);
    assert.equal((await sessionDoc(session, 'attendanceSessions').collection('attendanceRecords').get()).size, 1);
  });

  test('receipt recovery never overwrites a teacher correction after expiry', async () => {
    const session = await handlers.startLiveSession(startRequest());
    await handlers.joinLiveSession(request(session));
    const record = sessionDoc(session, 'attendanceSessions').collection('attendanceRecords').doc('alice');
    await record.update({ status: 'absent', reviewedBy: 'teacher', reviewNote: '更正出席紀錄' });
    const corrected = await record.get();
    currentTime += 300_000;
    await assert.rejects(handlers.joinLiveSession(request(session)), { code: 'failed-precondition' });
    const after = await record.get();
    assert.deepEqual(after.data(), corrected.data());
    assert.equal(after.updateTime.isEqual(corrected.updateTime), true);
  });

  test('closing races with a join without splitting status, counts or attendance records', async () => {
    const session = await handlers.startLiveSession(startRequest());
    const [join, end] = await Promise.allSettled([
      handlers.joinLiveSession(request(session)),
      handlers.endLiveSession(request(session, 'teacher')),
    ]);
    assert.equal(end.status, 'fulfilled');
    if (join.status === 'rejected') assert.equal(join.reason.code, 'failed-precondition');
    const live = (await sessionDoc(session, 'liveSessions').get()).data();
    const attendance = (await sessionDoc(session, 'attendanceSessions').get()).data();
    const records = await sessionDoc(session, 'attendanceSessions').collection('attendanceRecords').get();
    assert.equal(live.active, false);
    assert.equal(attendance.active, false);
    assert.equal(live.endedAt.toMillis(), attendance.endedAt.toMillis());
    assert.equal(live.attendeeCount, records.size);
    assert.equal(attendance.attendeeCount, records.size);
    await assert.rejects(handlers.joinLiveSession(request(session, 'bob')), { code: 'failed-precondition' });
    const retry = await handlers.startLiveSession(startRequest());
    assert.equal(retry.active, false);
    assert.equal(retry.reused, true);
  });

  test('revoked school membership blocks receipt replay, new check-ins and instructor changes', async () => {
    const session = await handlers.startLiveSession(startRequest());
    const first = await handlers.joinLiveSession(request(session));
    const attendance = sessionDoc(session, 'attendanceSessions');
    const batch = db.batch();
    for (const uid of ['alice', 'bob', 'teacher']) {
      batch.update(db.doc(`schools/school-one/members/${uid}`), { status: 'inactive' });
      batch.set(db.doc(`schools/other-school/members/${uid}`), { status: 'active' });
    }
    await batch.commit();
    await assert.rejects(handlers.joinLiveSession(request(session)), { code: 'permission-denied' });
    await assert.rejects(handlers.joinLiveSession(request(session, 'bob')), { code: 'permission-denied' });
    await assert.rejects(handlers.startLiveSession(startRequest()), { code: 'permission-denied' });
    await assert.rejects(handlers.endLiveSession(request(session, 'teacher')), { code: 'permission-denied' });
    assert.equal((await sessionDoc(session, 'liveSessions').get()).data().active, true);
    assert.equal((await attendance.get()).data().attendeeCount, 1);
    const records = await attendance.collection('attendanceRecords').get();
    assert.deepEqual(records.docs.map((doc) => doc.id), ['alice']);
    assert.equal(records.docs[0].data().checkedInAt.toDate().toISOString(), first.checkedInAt);
  });

  test('revocation and token expiry are checked before any new attendance write', async () => {
    const session = await handlers.startLiveSession(startRequest());
    await db.doc(`${base}/members/alice`).update({ status: 'inactive' });
    await assert.rejects(handlers.joinLiveSession(request(session)), { code: 'permission-denied' });
    currentTime += 300_000;
    await assert.rejects(handlers.joinLiveSession(request(session, 'bob')), { code: 'deadline-exceeded' });
    await db.doc(`${base}/members/teacher`).update({ status: 'inactive' });
    await assert.rejects(handlers.endLiveSession(request(session, 'teacher')), { code: 'permission-denied' });
    assert.equal((await sessionDoc(session, 'attendanceSessions').collection('attendanceRecords').get()).size, 0);
    assert.equal((await sessionDoc(session, 'liveSessions').get()).data().attendeeCount, 0);
  });
});

test('owners cannot write during deletion or clear its guards, while active profiles remain editable', async () => {
  const profile = { role: 'student', balance: 0, schoolId: 'pu', primarySchoolId: 'pu', createdAt: '2026-10-08', notificationDeliveryDisabled: true, accountDeletionInProgress: true, displayName: 'Alice' };
  await seedFirestore(async (db) => db.doc('users/alice').set(profile));
  const ref = testEnv.authenticatedContext('alice').firestore().doc('users/alice');
  await assertFails(ref.update({ displayName: 'Updated' }));
  for (const field of ['notificationDeliveryDisabled', 'accountDeletionInProgress']) {
    await assertFails(ref.update({ [field]: false }));
    const replacement = { ...profile }; delete replacement[field];
    await assertFails(ref.set(replacement));
  }
  await seedFirestore(async (db) => db.doc('users/alice').update({ accountDeletionInProgress: false }));
  await assertSucceeds(ref.update({ displayName: 'Updated' }));
  await assertFails(ref.update({ notificationDeliveryDisabled: false }));
});

describe('P1 authorization: users role authority fields', () => {
  const { serverTimestamp, deleteField, documentId } = require('firebase/firestore');

  test('deny create with polluted primaryRole / authority fields; allow student create', async () => {
    const newbie = testEnv.authenticatedContext('newbie').firestore();
    await assertSucceeds(
      newbie.doc('users/newbie').set({
        displayName: 'Newbie',
        role: 'student',
        createdAt: '2026-10-24T00:00:00.000Z',
      }),
    );
    await assertSucceeds(
      testEnv.authenticatedContext('sparse').firestore().doc('users/sparse').set({ displayName: 'Sparse' }),
    );

    const pollutedCreates = [
      ['pollute-admin', { primaryRole: 'admin' }],
      ['pollute-teacher', { primaryRole: 'teacher' }],
      ['pollute-editor', { primaryRole: 'editor', postLoginRoles: ['admin'] }],
      [
        'pollute-flags',
        {
          teachingRoles: ['teacher'],
          orgRoles: ['schoolAdmin'],
          lastPostLoginResolvedAt: '2026-10-24T00:00:00.000Z',
        },
      ],
      ['pollute-role', { role: 'admin' }],
      ['pollute-status', { status: 'active' }],
      ['pollute-school', { schoolId: 'pu' }],
      ['pollute-primary-school', { primarySchoolId: 'pu' }],
      ['pollute-bound-school', { profileBoundSchoolId: 'pu' }],
      ['pollute-binding-generation', { bindingGeneration: 'gen-forged' }],
      ['pollute-last-login', { lastLoginAt: '2026-01-01T00:00:00.000Z' }],
      ['pollute-school-ids', { schoolIds: ['pu'] }],
      ['pollute-binding-halt', { campusStoryBindingHaltKind: 'none' }],
      ['pollute-deletion-flag', { accountDeletionInProgress: true }],
      ['pollute-notify-flag', { notificationDeliveryDisabled: true }],
    ];
    for (const [uid, extra] of pollutedCreates) {
      const db = testEnv.authenticatedContext(uid).firestore();
      await assertFails(
        db.doc(`users/${uid}`).set({
          displayName: 'Evil',
          role: extra.role === 'admin' ? 'admin' : 'student',
          createdAt: '2026-10-24T00:00:00.000Z',
          ...extra,
        }),
      );
    }
  });

  test('deny update that inserts/changes/removes primaryRole and other authority fields', async () => {
    await seedFirestore(async (db) => {
      await db.doc('users/alice').set({
        displayName: 'Alice',
        role: 'student',
        balance: null,
        schoolId: 'pu',
        primarySchoolId: 'pu',
        createdAt: '2026-10-01T00:00:00.000Z',
      });
      await db.doc('users/bob').set({
        displayName: 'Bob',
        role: 'student',
        status: 'active',
        primaryRole: 'student',
        postLoginRoles: ['student'],
        teachingRoles: [],
        orgRoles: [],
        balance: null,
        schoolId: 'pu',
        primarySchoolId: 'pu',
        createdAt: '2026-10-01T00:00:00.000Z',
        lastPostLoginResolvedAt: '2026-10-02T00:00:00.000Z',
        notificationDeliveryDisabled: false,
        accountDeletionInProgress: false,
      });
    });

    const alice = testEnv.authenticatedContext('alice').firestore().doc('users/alice');
    const bob = testEnv.authenticatedContext('bob').firestore().doc('users/bob');

    await assertSucceeds(alice.update({ displayName: 'Alice Updated' }));
    await assertSucceeds(alice.update({ notificationsEnabled: true }));

    await assertFails(alice.update({ primaryRole: 'admin' }));
    await assertFails(alice.update({ primaryRole: 'teacher' }));
    await assertFails(alice.update({ primaryRole: 'editor' }));
    await assertFails(alice.update({ postLoginRoles: ['admin'] }));
    await assertFails(alice.update({ teachingRoles: ['teacher'] }));
    await assertFails(alice.update({ orgRoles: ['schoolAdmin'] }));
    await assertFails(alice.update({ lastPostLoginResolvedAt: '2099-01-01T00:00:00.000Z' }));
    await assertFails(alice.update({ role: 'admin' }));
    await assertFails(alice.update({ status: 'active' }));
    await assertFails(alice.update({ schoolId: 'other' }));
    await assertFails(alice.update({ primarySchoolId: 'other' }));
    await assertFails(alice.update({ profileBoundSchoolId: 'pu' }));
    await assertFails(alice.update({ bindingGeneration: 'gen-forged' }));
    await assertFails(alice.update({ lastLoginAt: '2026-01-01T00:00:00.000Z' }));
    await assertFails(alice.update({ schoolIds: ['other'] }));
    await assertFails(alice.update({ campusStoryBindingHaltKind: 'none' }));
    await assertFails(alice.update({ campusStoryBindingHaltAt: '2026-01-01T00:00:00.000Z' }));

    await assertFails(bob.update({ primaryRole: 'admin' }));
    await assertFails(bob.update({ postLoginRoles: ['admin', 'teacher'] }));
    await assertFails(bob.update({ teachingRoles: ['teacher'] }));
    await assertFails(bob.update({ orgRoles: ['schoolAdmin'] }));
    await assertFails(bob.update({ lastPostLoginResolvedAt: '2099-01-01T00:00:00.000Z' }));
    await assertFails(bob.update({ role: 'teacher' }));
    await assertFails(bob.update({ status: 'disabled' }));

    await assertFails(bob.update({ primaryRole: deleteField() }));
    await assertFails(bob.update({ postLoginRoles: deleteField() }));
    await assertFails(bob.update({ teachingRoles: deleteField() }));
    await assertFails(bob.update({ orgRoles: deleteField() }));
    await assertFails(bob.update({ lastPostLoginResolvedAt: deleteField() }));
    await assertFails(bob.update({ role: deleteField() }));
    await assertFails(bob.update({ status: deleteField() }));
    await assertFails(bob.update({ notificationDeliveryDisabled: deleteField() }));
    await assertFails(bob.update({ accountDeletionInProgress: deleteField() }));
    await assertFails(alice.update({ notificationDeliveryDisabled: true }));
    await assertFails(alice.update({ accountDeletionInProgress: true }));
    await assertFails(alice.delete());
    await assertFails(bob.delete());

    await assertSucceeds(bob.update({ displayName: 'Bob Updated' }));
  });
});

describe('P1 authorization: MapDiff affectedKeys allowlists', () => {
  const { serverTimestamp, deleteField, documentId } = require('firebase/firestore');

  test('campus post like/comment bump cannot delete or insert author content', async () => {
    await seedFirestore(async (db) => {
      await db.doc('schools/pu/members/alice').set({ role: 'member', status: 'active' });
      await db.doc('schools/pu/members/bob').set({ role: 'member', status: 'active' });
      await db.doc('schools/pu/campusPosts/post-1').set({
        schoolId: 'pu',
        boardId: 'general',
        title: 'Hello campus',
        body: 'Original body by bob',
        anonymous: false,
        authorUid: 'bob',
        likes: 0,
        likedBy: [],
        commentCount: 0,
        createdAt: '2026-10-20T00:00:00.000Z',
        updatedAt: '2026-10-20T00:00:00.000Z',
      });
      await db.doc('schools/pu/campusPosts/post-2').set({
        schoolId: 'pu',
        boardId: 'general',
        title: 'No likes yet',
        body: 'Fresh',
        anonymous: false,
        authorUid: 'bob',
        createdAt: '2026-10-20T00:00:00.000Z',
        updatedAt: '2026-10-20T00:00:00.000Z',
      });
    });

    const alice = testEnv.authenticatedContext('alice').firestore();
    const post1 = alice.doc('schools/pu/campusPosts/post-1');
    const post2 = alice.doc('schools/pu/campusPosts/post-2');

    await assertSucceeds(
      post2.update({
        likes: 1,
        likedBy: ['alice'],
        updatedAt: '2026-10-24T00:00:00.000Z',
      }),
    );

    await assertSucceeds(
      post1.update({
        likes: 1,
        likedBy: ['alice'],
        updatedAt: '2026-10-24T00:00:00.000Z',
      }),
    );

    await seedFirestore(async (db) => {
      await db.doc('schools/pu/campusPosts/post-1').set({
        schoolId: 'pu',
        boardId: 'general',
        title: 'Hello campus',
        body: 'Original body by bob',
        anonymous: false,
        authorUid: 'bob',
        likes: 0,
        likedBy: [],
        commentCount: 2,
        createdAt: '2026-10-20T00:00:00.000Z',
        updatedAt: '2026-10-20T00:00:00.000Z',
      });
    });

    await assertFails(
      post1.update({
        likes: 1,
        likedBy: ['alice'],
        updatedAt: '2026-10-24T00:00:00.000Z',
        body: deleteField(),
      }),
    );

    await assertFails(
      post1.update({
        likes: 1,
        likedBy: ['alice'],
        updatedAt: '2026-10-24T00:00:00.000Z',
        title: 'Hijacked title',
      }),
    );
    await assertFails(
      post1.update({
        likes: 1,
        likedBy: ['alice'],
        updatedAt: '2026-10-24T00:00:00.000Z',
        forgedAdminNote: 'pwned',
      }),
    );

    await assertFails(
      post1.update({
        commentCount: 3,
        updatedAt: '2026-10-24T00:00:00.000Z',
        body: deleteField(),
      }),
    );
    await assertFails(
      post1.update({
        commentCount: 3,
        updatedAt: '2026-10-24T00:00:00.000Z',
        title: 'bumped-hijack',
      }),
    );
    await assertFails(
      post1.update({ commentCount: 3, updatedAt: '2026-10-24T00:00:00.000Z', forgedAdminNote: 'injected' }),
    );

    await assertSucceeds(
      post1.update({
        commentCount: 3,
        updatedAt: '2026-10-24T00:00:00.000Z',
      }),
    );

    await seedFirestore(async (db) => {
      const snap = await db.doc('schools/pu/campusPosts/post-1').get();
      const data = snap.data();
      if (data.body !== 'Original body by bob' || data.title !== 'Hello campus' || data.authorUid !== 'bob') {
        throw new Error('author content was mutated unexpectedly');
      }
    });

    const bob = testEnv.authenticatedContext('bob').firestore();
    await assertSucceeds(
      bob.doc('schools/pu/campusPosts/post-1').update({
        body: 'Edited by author',
        title: 'Hello campus',
        boardId: 'general',
        updatedAt: '2026-10-24T01:00:00.000Z',
      }),
    );
  });

  test('nested conversation message reaction/read/recall cannot strip or forge fields', async () => {
    await seedFirestore(async (db) => {
      await db.doc('users/alice').set({ schoolId: 'pu' });
      await db.doc('users/bob').set({ schoolId: 'pu' });
      await db.doc('schools/pu/members/alice').set({ role: 'member', status: 'active' });
      await db.doc('schools/pu/members/bob').set({ role: 'member', status: 'active' });
      await db.doc('conversations/dm-1').set({
        schoolId: 'pu',
        memberIds: ['alice', 'bob'],
        createdAt: '2026-10-20T00:00:00.000Z',
        updatedAt: '2026-10-20T00:00:00.000Z',
      });
      await db.doc('conversations/dm-1/messages/m1').set({
        conversationId: 'dm-1',
        senderId: 'alice',
        content: 'secret hello',
        readBy: ['alice'],
        createdAt: '2026-10-20T00:00:00.000Z',
      });
      await db.doc('conversations/dm-1/messages/m2').set({
        conversationId: 'dm-1',
        senderId: 'alice',
        content: 'no reactions yet',
        createdAt: '2026-10-20T00:00:00.000Z',
      });
    });

    const bob = testEnv.authenticatedContext('bob').firestore();
    const m1 = bob.doc('conversations/dm-1/messages/m1');
    const m2 = bob.doc('conversations/dm-1/messages/m2');

    await assertSucceeds(m1.update({ readBy: ['alice', 'bob'] }));
    await assertSucceeds(
      m2.update({
        reactions: { '👍': ['bob'] },
        updatedAt: '2026-10-24T00:00:00.000Z',
      }),
    );

    await seedFirestore(async (db) => {
      await db.doc('conversations/dm-1/messages/m1').set({
        conversationId: 'dm-1',
        senderId: 'alice',
        content: 'secret hello',
        readBy: ['alice'],
        createdAt: '2026-10-20T00:00:00.000Z',
      });
    });

    await assertFails(
      m1.update({
        readBy: ['alice', 'bob'],
        content: deleteField(),
      }),
    );
    await assertFails(
      m1.update({
        readBy: ['alice', 'bob'],
        forged: true,
      }),
    );
    await assertFails(
      m1.update({
        reactions: { '👍': ['bob'] },
        updatedAt: '2026-10-24T00:00:00.000Z',
        content: 'hijacked',
      }),
    );
    await assertFails(m1.update({ reactions: { '👍': ['bob'] }, content: deleteField() }));

    const alice = testEnv.authenticatedContext('alice').firestore();
    await assertFails(alice.doc('conversations/dm-1/messages/m1').update({
      recalledAt: '2026-10-24T00:00:00.000Z', content: deleteField(),
    }));
    await assertFails(alice.doc('conversations/dm-1/messages/m1').update({
      recalledAt: '2026-10-24T00:00:00.000Z', forged: true,
    }));
    await assertSucceeds(
      alice.doc('conversations/dm-1/messages/m1').update({
        recalledAt: '2026-10-24T00:00:00.000Z',
        updatedAt: '2026-10-24T00:00:00.000Z',
      }),
    );
    await assertFails(
      bob.doc('conversations/dm-1/messages/m2').update({
        recalledAt: '2026-10-24T00:00:00.000Z',
        updatedAt: '2026-10-24T00:00:00.000Z',
      }),
    );
  });

  test('root messages readBy allowlist blocks delete/insert of other fields', async () => {
    await seedFirestore(async (db) => {
      await db.doc('users/alice').set({ schoolId: 'pu' });
      await db.doc('users/bob').set({ schoolId: 'pu' });
      await db.doc('conversations/c-root').set({
        schoolId: 'pu',
        memberIds: ['alice', 'bob'],
      });
      await db.doc('schools/pu/members/alice').set({ role: 'member', status: 'active' });
      await db.doc('schools/pu/members/bob').set({ role: 'member', status: 'active' });
      await db.doc('messages/root-1').set({
        conversationId: 'c-root',
        senderId: 'alice',
        text: 'root private',
        readBy: ['alice'],
        createdAt: '2026-10-20T00:00:00.000Z',
      });
      await db.doc('messages/root-2').set({
        conversationId: 'c-root',
        senderId: 'alice',
        text: 'no readBy yet',
        createdAt: '2026-10-20T00:00:00.000Z',
      });
    });

    const bob = testEnv.authenticatedContext('bob').firestore();

    await assertSucceeds(
      bob.doc('messages/root-1').update({
        readBy: ['alice', 'bob'],
        updatedAt: '2026-10-24T00:00:00.000Z',
      }),
    );
    await assertSucceeds(
      bob.doc('messages/root-2').update({
        readBy: ['bob'],
        updatedAt: '2026-10-24T00:00:00.000Z',
      }),
    );

    await seedFirestore(async (db) => {
      await db.doc('messages/root-1').set({
        conversationId: 'c-root',
        senderId: 'alice',
        text: 'root private',
        readBy: ['alice'],
        createdAt: '2026-10-20T00:00:00.000Z',
      });
    });

    await assertFails(
      bob.doc('messages/root-1').update({
        readBy: ['alice', 'bob'],
        updatedAt: '2026-10-24T00:00:00.000Z',
        text: deleteField(),
      }),
    );
    await assertFails(
      bob.doc('messages/root-1').update({
        readBy: ['alice', 'bob'],
        updatedAt: '2026-10-24T00:00:00.000Z',
        text: 'hijacked',
      }),
    );
    await assertFails(
      bob.doc('messages/root-1').update({
        readBy: ['alice', 'bob'],
        updatedAt: '2026-10-24T00:00:00.000Z',
        injected: 'x',
      }),
    );
  });

  test('notification owner cannot modify protected payload while marking read', async () => {
    await seedFirestore(async (db) => {
      await db.doc('notifications/n1').set({
        userId: 'alice',
        title: 'System notice',
        body: 'Important payload',
        type: 'system',
        isRead: false,
        createdAt: '2026-10-20T00:00:00.000Z',
      });
      await db.doc('notifications/n2').set({
        userId: 'alice',
        title: 'No readAt yet',
        body: 'Payload',
        type: 'system',
        isRead: false,
        createdAt: '2026-10-20T00:00:00.000Z',
      });
    });

    const alice = testEnv.authenticatedContext('alice').firestore();

    await assertSucceeds(
      alice.doc('notifications/n2').update({
        isRead: true,
        readAt: '2026-10-24T00:00:00.000Z',
        updatedAt: '2026-10-24T00:00:00.000Z',
      }),
    );

    await assertFails(
      alice.doc('notifications/n1').update({
        isRead: true,
        readAt: '2026-10-24T00:00:00.000Z',
        updatedAt: '2026-10-24T00:00:00.000Z',
        body: deleteField(),
      }),
    );
    await assertFails(
      alice.doc('notifications/n1').update({
        isRead: true,
        readAt: '2026-10-24T00:00:00.000Z',
        updatedAt: '2026-10-24T00:00:00.000Z',
        title: 'Forged title',
      }),
    );
    await assertFails(
      alice.doc('notifications/n1').update({
        isRead: true,
        readAt: '2026-10-24T00:00:00.000Z',
        updatedAt: '2026-10-24T00:00:00.000Z',
        type: 'admin',
      }),
    );
    await assertFails(alice.doc('notifications/n1').update({
      isRead: true, readAt: '2026-10-24T00:00:00.000Z', forgedAdminNote: 'injected',
    }));

    await assertSucceeds(
      alice.doc('notifications/n1').update({
        isRead: true,
        readAt: '2026-10-24T00:00:00.000Z',
        updatedAt: '2026-10-24T00:00:00.000Z',
      }),
    );
  });
});

test('push provider receipts are server-only even for the recipient', async () => {
  for (const name of ['pendingPushReceipts', 'pushReceiptResults']) {
    await seedFirestore(async (db) => db.collection(name).doc('one').set({ uid: 'alice' }));
    for (const context of [testEnv.authenticatedContext('alice'), testEnv.authenticatedContext('bob'), testEnv.unauthenticatedContext()]) {
      const ref = context.firestore().collection(name).doc('one');
      await assertFails(ref.get());
      await assertFails(ref.set({ uid: 'alice' }));
      await assertFails(ref.delete());
    }
  }
});

test('campus login handoffs cannot be read or mutated by any client role', async () => {
  const name = '_campusLoginHandoffs';
  await seedFirestore(async (db) => db.collection(name).doc('one').set({
    sessionHash: 'fixture-hash', consumed: false, expiresAt: new Date(Date.now() + 60_000),
  }));
  for (const context of [
    testEnv.unauthenticatedContext(), testEnv.authenticatedContext('student'),
    testEnv.authenticatedContext('teacher', { role: 'teacher' }),
    testEnv.authenticatedContext('admin', { role: 'admin', admin: true }),
  ]) {
    const ref = context.firestore().collection(name).doc('one');
    await assertFails(ref.get());
    await assertFails(ref.set({ consumed: true }));
    await assertFails(ref.delete());
  }
});

test('friends can read a shared personal timetable, strangers cannot', async () => {
  const timetable = {
    schoolId: 'pu',
    shareWithFriends: true,
    courses: [{ id: 'db', name: '資料庫', day: 1, start: 3, end: 4 }],
    meta: {},
  };
  await seedFirestore(async (db) => {
    await db.doc('users/alice').set({ displayName: 'Alice' });
    await db.doc('users/bob').set({ displayName: 'Bob' });
    await db.doc('users/carol').set({ displayName: 'Carol' });
    await db.doc('schools/pu/members/alice').set({ status: 'active', role: 'student' });
    await db.doc('schools/pu/members/bob').set({ status: 'active', role: 'student' });
    await db.doc('schools/pu/members/carol').set({ status: 'active', role: 'student' });
    await db.doc('friendships/req_pu_alice_bob').set({
      schoolId: 'pu', fromUid: 'alice', toUid: 'bob', status: 'accepted',
    });
    await db.doc('users/alice/personalTimetable/current').set(timetable);
  });
  await assertSucceeds(
    testEnv.authenticatedContext('alice').firestore().doc('users/alice/personalTimetable/current').get(),
  );
  await assertSucceeds(
    testEnv.authenticatedContext('bob').firestore().doc('users/alice/personalTimetable/current').get(),
  );
  await assertFails(
    testEnv.authenticatedContext('carol').firestore().doc('users/alice/personalTimetable/current').get(),
  );
  await assertFails(
    testEnv.authenticatedContext('bob').firestore().doc('users/alice/personalTimetable/current').update({ courses: [] }),
  );
});

test('public timetable shares are readable until they expire or are revoked', async () => {
  const future = new Date(Date.now() + 86400000);
  const past = new Date(Date.now() - 1000);
  await seedFirestore(async (db) => {
    await db.doc('timetableShares/live').set({
      publicSchemaVersion: 1, revoked: false, expiresAt: future, courses: [], name: '課表',
    });
    await db.doc('timetableShares/old').set({
      publicSchemaVersion: 1, revoked: false, expiresAt: past, courses: [], name: '課表',
    });
    await db.doc('timetableShares/gone').set({
      publicSchemaVersion: 1, revoked: true, expiresAt: future, courses: [], name: '課表',
    });
    await db.doc('timetableShares/unknown-state').set({ publicSchemaVersion: 1, expiresAt: future });
    await db.doc('timetableShares/malformed-state').set({ publicSchemaVersion: 1, revoked: 'false', expiresAt: future });
  });
  const guest = testEnv.unauthenticatedContext().firestore();
  await assertSucceeds(guest.doc('timetableShares/live').get());
  await assertFails(guest.doc('timetableShares/old').get());
  await assertFails(guest.doc('timetableShares/gone').get());
  await assertFails(guest.doc('timetableShares/unknown-state').get());
  await assertFails(guest.doc('timetableShares/malformed-state').get());
  await seedFirestore(async (db) => {
    await db.doc('timetableShares/legacy').set({
      ownerUid: 'alice', revoked: false, expiresAt: future, courses: [{ name: 'Math', studentId: 'fixture' }],
      meta: { email: 'alice@example.test' }, name: '課表',
    });
  });
  await assertFails(guest.doc('timetableShares/legacy').get());
  await assertFails(guest.doc('timetableShares/legacy').update({ publicSchemaVersion: 1 }));
  await assertFails(guest.doc('timetableShares/live').set({ name: 'x' }));
  await assertFails(guest.collection('timetableShares').get());
  await seedFirestore(async (db) => db.doc('timetableShareOwners/live').set({ ownerUid: 'alice' }));
  await assertFails(guest.doc('timetableShareOwners/live').get());
  await assertFails(testEnv.authenticatedContext('alice').firestore().doc('timetableShareOwners/live').get());
});


test('only the invitee can accept a friend request', async () => {
  await seedFirestore(async (db) => {
    for (const uid of ['alice', 'carol', 'mallory']) {
      await db.doc(`schools/pu/members/${uid}`).set({ status: 'active', role: 'student' });
    }
    await db.doc('users/carol').set({ displayName: '丙' });
    await db.doc('users/carol/personalTimetable/current').set({
      schoolId: 'pu',
      shareWithFriends: true,
      courses: [{ id: 'x', name: '丙的課', day: 2, start: 1, end: 2 }],
      meta: {},
    });
  });
  const alice = testEnv.authenticatedContext('alice').firestore();
  const carol = testEnv.authenticatedContext('carol').firestore();
  const mallory = testEnv.authenticatedContext('mallory').firestore();

  await assertSucceeds(
    alice.doc('friendships/req_pu_alice_carol').set({ schoolId: 'pu', fromUid: 'alice', toUid: 'carol', status: 'pending' }),
  );
  // 送出邀請的人不能自己改成已接受，也不能直接建立已接受的邀請
  await assertFails(alice.doc('friendships/req_pu_alice_carol').update({ status: 'accepted' }));
  await assertFails(
    alice.doc('friendships/req_pu_alice_mallory').set({ schoolId: 'pu', fromUid: 'alice', toUid: 'mallory', status: 'accepted' }),
  );
  await assertFails(alice.doc('users/carol/personalTimetable/current').get());

  // 文件編號要跟雙方對得起來，不能借別人的編號
  await assertFails(
    alice.doc('friendships/req_pu_alice_carol2').set({ schoolId: 'pu', fromUid: 'alice', toUid: 'mallory', status: 'pending' }),
  );
  await assertFails(
    mallory.doc('friendships/req_pu_alice_carol').set({ schoolId: 'pu', fromUid: 'mallory', toUid: 'carol', status: 'pending' }),
  );

  // 被邀請的人接受之後，雙方才看得到課表
  await assertSucceeds(carol.doc('friendships/req_pu_alice_carol').update({ status: 'accepted', toName: '丙' }));
  await assertSucceeds(alice.doc('users/carol/personalTimetable/current').get());

  // 已接受之後也不能被任一方改回待確認或改成別人
  await assertFails(alice.doc('friendships/req_pu_alice_carol').update({ status: 'pending' }));
  await assertFails(carol.doc('friendships/req_pu_alice_carol').update({ toUid: 'mallory' }));
  // 封鎖不改這筆的狀態；要斷掉就刪掉好友，再另外記一筆封鎖
  await assertFails(alice.doc('friendships/req_pu_alice_carol').update({ status: 'blocked' }));
  await assertSucceeds(carol.doc('friendBlocks/carol_alice').set({ schoolId: 'pu', blockerUid: 'carol', blockedUid: 'alice' }));
  await assertSucceeds(carol.doc('friendships/req_pu_alice_carol').delete());
  await assertFails(alice.doc('users/carol/personalTimetable/current').get());
  // 被封鎖的人不能再送邀請，也看不到封鎖紀錄
  await assertFails(alice.doc('friendBlocks/carol_alice').get());
  await assertFails(alice.doc('friendships/req_pu_alice_carol').set({ schoolId: 'pu', fromUid: 'alice', toUid: 'carol', status: 'pending' }));
});

test('handles can be looked up one at a time but never listed', async () => {
  await seedFirestore(async (db) => {
    await db.doc('schools/pu/members/alice').set({ status: 'active', role: 'student' });
    await db.doc('schools/pu/members/bob').set({ status: 'active', role: 'student' });
    await db.doc('users/alice').set({ displayName: 'Alice' });
    await db.doc('users/bob').set({ displayName: 'Bob' });
  });
  const alice = testEnv.authenticatedContext('alice').firestore();
  const bob = testEnv.authenticatedContext('bob').firestore();
  // 找人代號上的名字只能是自己個人資料的名字
  await assertFails(alice.doc('schools/pu/handles/alice_02').set({ uid: 'alice', name: '教務處', handle: 'alice_02' }));
  const stranger = testEnv.authenticatedContext('stranger').firestore();
  await assertSucceeds(
    alice.doc('schools/pu/handles/alice_01').set({ uid: 'alice', name: 'Alice', handle: 'alice_01' }),
  );
  await assertFails(bob.doc('schools/pu/handles/bob_01').set({ uid: 'alice', name: 'Bob', handle: 'bob_01' }));
  await assertFails(bob.doc('schools/pu/handles/alice_01').update({ uid: 'bob', name: 'Bob', handle: 'alice_01' }));
  await assertSucceeds(bob.doc('schools/pu/handles/alice_01').get());
  await assertFails(bob.collection('schools/pu/handles').get());
  await assertFails(stranger.doc('schools/pu/handles/alice_01').get());
});

test('handle rename and removal commit with the private school pointer or not at all', async () => {
  const assert = require('node:assert/strict');
  await seedFirestore(async (db) => {
    await db.doc('users/alice').set({ displayName: 'Alice' });
    await db.doc('users/bob').set({ displayName: 'Bob' });
    for (const schoolId of ['pu', 'other']) {
      await db.doc(`schools/${schoolId}/members/alice`).set({ status: 'active', role: 'student' });
    }
    await db.doc('schools/pu/handles/alice_old').set({ uid: 'alice', name: 'Alice', handle: 'alice_old' });
    await db.doc('schools/pu/handles/taken').set({ uid: 'bob', name: 'Bob', handle: 'taken' });
    await db.doc('schools/other/handles/alice_other').set({ uid: 'alice', name: 'Alice', handle: 'alice_other' });
    await db.doc('users/alice/settings/friendHandle:pu').set({ handle: 'alice_old' });
    await db.doc('users/alice/settings/friendHandle:other').set({ handle: 'alice_other' });
  });
  const db = testEnv.authenticatedContext('alice').firestore();
  const pointer = db.doc('users/alice/settings/friendHandle:pu');
  const rename = (next) => db.runTransaction(async (transaction) => {
    const current = await transaction.get(pointer);
    const old = db.doc(`schools/pu/handles/${current.data().handle}`);
    await transaction.get(old);
    transaction.set(db.doc(`schools/pu/handles/${next}`), { uid: 'alice', name: 'Alice', handle: next });
    transaction.delete(old);
    transaction.set(pointer, { handle: next });
  });
  await assertFails(rename('taken'));
  assert.equal((await pointer.get()).data().handle, 'alice_old');
  assert.equal((await db.doc('schools/pu/handles/alice_old').get()).exists, true);
  await assertSucceeds(rename('alice_new'));
  assert.equal((await db.doc('schools/pu/handles/alice_old').get()).exists, false);
  assert.equal((await pointer.get()).data().handle, 'alice_new');
  await assertSucceeds(db.runTransaction(async (transaction) => {
    const current = await transaction.get(pointer);
    const alias = db.doc(`schools/pu/handles/${current.data().handle}`);
    await transaction.get(alias);
    transaction.delete(alias);
    transaction.set(pointer, { handle: '' });
  }));
  assert.equal((await db.doc('schools/pu/handles/alice_new').get()).exists, false);
  assert.equal((await pointer.get()).data().handle, '');
  assert.equal((await db.doc('schools/other/handles/alice_other').get()).exists, true);
  assert.equal((await db.doc('users/alice/settings/friendHandle:other').get()).data().handle, 'alice_other');
  await assertFails(testEnv.authenticatedContext('bob').firestore().doc(pointer.path).get());
});

test('assistant replies can only be written by the server, never by a student', async () => {
  await seedFirestore(async (db) => {
    for (const uid of ['alice', 'bob', 'tina']) {
      await db.doc(`schools/pu/members/${uid}`).set({ role: 'student', status: 'active' });
    }
    await db.doc('groups/g1').set({ schoolId: 'pu', name: '課' });
    await db.doc('groups/g1/members/alice').set({ status: 'active', role: 'member' });
    await db.doc('groups/g1/members/bob').set({ status: 'active', role: 'member' });
    await db.doc('groups/g1/members/tina').set({ status: 'active', role: 'owner' });
    await db.doc('groups/g1/posts/q1').set({ kind: 'question', authorId: 'alice', title: '問', body: '問' });
    await db.doc('groups/g1/posts/q2').set({ kind: 'question', authorId: 'alice', title: '問2', body: '問2' });
    // 伺服器寫的助理回覆
    await db.doc('groups/g1/posts/q1/comments/assistant').set({
      body: '伺服器的回覆', authorId: 'campus-assistant', authorName: '助理回覆', isAI: true, requestedBy: 'alice', generatedBy: 'server',
    });
    await db.doc('groups/g1/posts/q1').update({ assistantReply: { status: 'done' } });
  });
  const alice = testEnv.authenticatedContext('alice').firestore();
  const bob = testEnv.authenticatedContext('bob').firestore();
  const tina = testEnv.authenticatedContext('tina').firestore();
  const fake = { body: '學校說期末考取消（偽造）', authorId: 'campus-assistant', authorName: '助理回覆', isAI: true, requestedBy: 'alice' };
  // 學生回報的偽造：發問的人在自己的提問底下用助理名義寫 → 擋
  await assertFails(alice.collection('groups/g1/posts/q1/comments').add(fake));
  await assertFails(alice.doc('groups/g1/posts/q1/comments/assistant2').set(fake));
  await assertFails(alice.collection('groups/g1/posts/q1/comments').add({ ...fake, authorId: 'alice' }));
  await assertFails(alice.collection('groups/g1/posts/q1/comments').add({ body: 'x', authorId: 'alice', authorName: '助理回覆' }));
  await assertFails(alice.collection('groups/g1/posts/q1/comments').add({ body: 'x', authorId: 'alice', generatedBy: 'server' }));
  // 先佔住 comments/assistant 這格：就算寫成自己名下的普通留言也不行，老師也不行
  await assertFails(alice.doc('groups/g1/posts/q2/comments/assistant').set({ body: '先佔位', authorId: 'alice' }));
  await assertFails(tina.doc('groups/g1/posts/q2/comments/assistant').set({ body: '先佔位', authorId: 'tina' }));
  // 不能改寫、刪掉伺服器的助理回覆，老師也不行
  await assertFails(alice.doc('groups/g1/posts/q1/comments/assistant').update({ body: '學校說期末考取消' }));
  await assertFails(alice.doc('groups/g1/posts/q1/comments/assistant').delete());
  await assertFails(alice.doc('groups/g1/posts/q1/comments/assistant').set(fake));
  await assertFails(tina.doc('groups/g1/posts/q1/comments/assistant').update({ isBestAnswer: true }));
  await assertFails(tina.doc('groups/g1/posts/q1/comments/assistant').delete());
  // 自己的留言之後也不能改成助理回覆
  const own = await alice.collection('groups/g1/posts/q1/comments').add({ body: '補充', authorId: 'alice' });
  await assertFails(own.update({ isAI: true }));
  await assertFails(own.update({ authorName: '助理回覆' }));
  await assertFails(own.update({ generatedBy: 'server' }));
  // A valid comment's author or group manager cannot grant fake peer reactions,
  // including a forged accepted-answer alias on a newly created comment.
  await assertFails(alice.collection('groups/g1/posts/q1/comments').add({
    body: '偽造採納答案', authorId: 'alice', isBestAnswer: true,
  }));
  await assertFails(own.update({ isBestAnswer: true }));
  await assertFails(own.update({ likeCount: 500 }));
  await assertFails(own.update({ likedBy: ['bob'], likeCount: 1 }));
  await assertFails(tina.doc(own.path).update({ likedBy: ['bob'], likeCount: 1 }));
  // Only the actor's own vote can move both fields by one, and ordinary text
  // edits must keep the reaction state unchanged.
  await assertSucceeds(own.update({ likedBy: ['alice'], likeCount: 1 }));
  await assertFails(own.update({ likedBy: ['alice', 'bob'], likeCount: 2 }));
  await assertSucceeds(own.update({ body: '我補充更多資訊' }));
  await assertSucceeds(own.update({ likedBy: [], likeCount: 0 }));
  await assertSucceeds(tina.doc(own.path).update({ isBestAnswer: true }));
  await assertFails(own.update({ isBestAnswer: false }));
  await assertSucceeds(own.update({ body: '修正說明' }));
  // 提問上的助理回覆狀態只有伺服器能寫
  await assertFails(alice.doc('groups/g1/posts/q1').update({ assistantReply: { status: 'unavailable' } }));
  await assertFails(tina.doc('groups/g1/posts/q1').update({ assistantReply: null }));
  await assertFails(alice.collection('groups/g1/posts').add({ kind: 'question', authorId: 'alice', title: 't', body: 'b', assistantReply: { status: 'done' } }));
  await assertSucceeds(alice.doc('groups/g1/posts/q1').update({ title: '問（改）' }));
  // 一般留言照常
  await assertSucceeds(bob.collection('groups/g1/posts/q1/comments').add({ body: '我也想知道', authorId: 'bob' }));
  await assertSucceeds(alice.doc('groups/g1/posts/q1/comments/assistant').get());
});
test('course appeals need a course from the student own timetable and only its teacher can approve', async () => {
  await seedFirestore(async (db) => {
    await db.doc('schools/pu/members/stu').set({ status: 'active', role: 'student' });
    await db.doc('schools/pu/members/teach').set({ status: 'active', role: 'teacher' });
    await db.doc('users/stu/personalTimetable/current').set({
      schoolId: 'pu', courses: [], courseIds: ['db'], offeringIds: ['資料庫｜王老師'],
    });
  });
  const stu = testEnv.authenticatedContext('stu').firestore();
  const teach = testEnv.authenticatedContext('teach').firestore();
  const appeal = {
    schoolId: 'pu', studentUid: 'stu', courseId: 'db', courseName: '資料庫', offeringId: '資料庫｜王老師',
    title: '出缺席紀錄', body: '當天有請假單可以補', status: 'pending', teacherNote: '',
  };
  await assertFails(stu.doc('courseAppeals/no-course').set({ ...appeal, courseId: '', courseName: '' }));
  // 自己打的課（不在自己的課表裡）不收
  await assertFails(stu.doc('courseAppeals/free').set({ ...appeal, courseId: 'made-up', courseName: '亂打的課' }));
  await assertFails(stu.doc('courseAppeals/free2').set({ ...appeal, offeringId: '資料庫｜李老師' }));
  const { offeringId, ...noOffering } = appeal;
  void offeringId;
  await assertFails(stu.doc('courseAppeals/free3').set(noOffering));
  // 學生直接讀不到老師對應（有沒有對應只能透過伺服器拿到 true/false，看不到老師是誰）
  await assertFails(stu.doc('schools/pu/courseTeachers/資料庫｜王老師').get());
  await assertSucceeds(stu.doc('courseAppeals/a1').set(appeal));
  // 同一個編號再送一次不會多一筆
  await assertFails(stu.doc('courseAppeals/a1').set(appeal));
  await assertFails(stu.doc('courseAppeals/a1').update({ status: 'approved' }));
  // 老師還沒對應到課程時，什麼都看不到、也不能核准
  await assertFails(teach.doc('courseAppeals/a1').get());
  await assertFails(teach.doc('courseAppeals/a1').update({ status: 'approved', teacherNote: '好' }));
  await seedFirestore(async (db) => {
    await db.doc('schools/pu/courseTeachers/資料庫｜王老師').set({ teacherUids: ['teach'] });
  });
  await assertSucceeds(teach.doc('courseAppeals/a1').get());
  await assertSucceeds(
    teach.collection('courseAppeals').where('schoolId', '==', 'pu').where('offeringId', '==', '資料庫｜王老師').get(),
  );
  // 不能一次列全校
  await assertFails(teach.collection('courseAppeals').where('schoolId', '==', 'pu').get());
  // 只能改狀態和回覆
  await assertFails(teach.doc('courseAppeals/a1').update({ status: 'approved', body: '改掉學生的說明' }));
  await assertFails(teach.doc('courseAppeals/a1').update({ status: 'approved', courseName: '英文' }));
  await assertFails(teach.doc('courseAppeals/a1').update({ status: 'approved', offeringId: '英文｜陳老師' }));
  await assertFails(teach.doc('courseAppeals/a1').update({ status: 'approved', title: '改主旨' }));
  await assertSucceeds(teach.doc('courseAppeals/a1').update({ status: 'approved', teacherNote: '好' }));
  // 已有決定的申訴不能被舊清單改判或重新開啟。
  await assertFails(teach.doc('courseAppeals/a1').update({ status: 'rejected', teacherNote: '改判' }));
  await assertFails(teach.doc('courseAppeals/a1').update({ status: 'reviewing', teacherNote: '重開' }));
  await assertSucceeds(stu.doc('courseAppeals/a1').get());
  await assertFails(stu.doc('schools/pu/courseTeachers/資料庫｜王老師').get());
  await assertFails(stu.collection('schools/pu/courseTeachers').get());
  // 學生撤回也不能順便改內容
  await assertSucceeds(stu.doc('courseAppeals/a2').set({ ...appeal, title: '第二件事情' }));
  await assertFails(stu.doc('courseAppeals/a2').update({ status: 'withdrawn', body: '偷偷改掉說明內容' }));
});

test('closed course appeals cannot be updated once withdrawn, approved or rejected', async () => {
  const offeringId = '資料庫｜王老師';
  const base = {
    schoolId: 'pu',
    studentUid: 'stu',
    courseId: 'db',
    courseName: '資料庫',
    offeringId,
    title: '出缺席紀錄',
    body: '當天有請假單可以補',
    teacherNote: '',
  };
  await seedFirestore(async (db) => {
    await db.doc('schools/pu/members/stu').set({ status: 'active', role: 'student' });
    await db.doc('schools/pu/members/teach').set({ status: 'active', role: 'teacher' });
    await db.doc('schools/pu/members/admin').set({ status: 'active', role: 'admin' });
    await db.doc(`schools/pu/courseTeachers/${offeringId}`).set({ teacherUids: ['teach'] });
    await db.doc('courseAppeals/withdrawn').set({ ...base, status: 'withdrawn' });
    await db.doc('courseAppeals/approved').set({ ...base, status: 'approved', teacherNote: '好' });
    await db.doc('courseAppeals/rejected').set({ ...base, status: 'rejected', teacherNote: '請附證明' });
  });
  const stu = testEnv.authenticatedContext('stu').firestore();
  const teach = testEnv.authenticatedContext('teach').firestore();
  const admin = testEnv.authenticatedContext('admin').firestore();
  for (const id of ['withdrawn', 'approved', 'rejected']) {
    const doc = `courseAppeals/${id}`;
    for (const db of [teach, admin]) {
      await assertFails(db.doc(doc).update({ status: 'approved', teacherNote: '舊清單' }));
      await assertFails(db.doc(doc).update({ status: 'rejected', teacherNote: '舊清單' }));
      await assertFails(db.doc(doc).update({ status: 'reviewing', teacherNote: '重開' }));
    }
    await assertFails(stu.doc(doc).update({ status: 'withdrawn' }));
    await assertFails(stu.doc(doc).update({ status: 'pending' }));
  }
});

test('school-scoped personal timetables isolate saves, friend reads, and appeal authority', async () => {
  const courseA = { id: 'a1', name: '靜宜課', day: 1, start: 1, end: 2 };
  const courseB = { id: 'b1', name: '成大課', day: 2, start: 3, end: 4 };
  const offeringB = '成大課｜乙老師';
  const timetableA = {
    schoolId: 'pu',
    shareWithFriends: true,
    courses: [courseA],
    courseIds: ['a1', 'b1'],
    offeringIds: ['靜宜課｜甲老師', offeringB],
    meta: { label: 'pu' },
  };
  const timetableB = {
    schoolId: 'ncku',
    shareWithFriends: true,
    courses: [courseB],
    courseIds: ['b1'],
    offeringIds: [offeringB],
    meta: { label: 'ncku' },
  };
  const appealB = {
    schoolId: 'ncku',
    studentUid: 'alice',
    courseId: 'b1',
    courseName: '成大課',
    offeringId: offeringB,
    title: '出缺席紀錄',
    body: '當天有請假單可以補',
    status: 'pending',
    teacherNote: '',
  };

  await seedFirestore(async (db) => {
    for (const schoolId of ['pu', 'ncku']) {
      for (const uid of ['alice', 'bob']) {
        await db.doc(`schools/${schoolId}/members/${uid}`).set({ status: 'active', role: 'student' });
      }
    }
    await db.doc('friendships/req_pu_alice_bob').set({
      schoolId: 'pu', fromUid: 'alice', toUid: 'bob', status: 'accepted',
    });
  });

  const alice = testEnv.authenticatedContext('alice').firestore();
  const bob = testEnv.authenticatedContext('bob').firestore();
  const mallory = testEnv.authenticatedContext('mallory').firestore();
  const pathA = 'users/alice/schools/pu/personalTimetable/current';
  const pathB = 'users/alice/schools/ncku/personalTimetable/current';

  await assertSucceeds(alice.doc(pathA).set(timetableA));
  await assertSucceeds(alice.doc(pathB).set(timetableB));
  await assertSucceeds(alice.doc(pathA).get());
  await assertSucceeds(alice.doc(pathB).get());

  await assertFails(alice.doc(pathA).set({ ...timetableA, schoolId: 'ncku' }));
  await assertFails(alice.doc(pathB).set({ ...timetableB, schoolId: 'pu' }));
  await assertFails(alice.doc(pathA).set({ ...timetableA, schoolId: 'other' }));

  await assertSucceeds(bob.doc(pathA).get());
  await assertFails(bob.doc(pathB).get());
  await assertFails(bob.doc(pathA).update({ courses: [] }));
  await assertFails(mallory.doc(pathA).set(timetableA));
  await assertFails(mallory.doc(pathB).delete());

  // A 校索引（即使含相同 course/offering 名稱）不能授權 B 校申訴
  await seedFirestore(async (db) => {
    await db.doc(pathB).delete();
  });
  await assertFails(alice.doc('courseAppeals/cross-school').set(appealB));

  // 正確的 B 校 scoped 索引可以授權
  await seedFirestore(async (db) => {
    await db.doc(pathB).set(timetableB);
  });
  await assertSucceeds(alice.doc('courseAppeals/ncku-ok').set(appealB));

  // 錯誤學校／缺 provenance 的 legacy 不能授權
  await seedFirestore(async (db) => {
    await db.doc(pathB).delete();
    await db.doc('users/alice/personalTimetable/current').set({
      schoolId: 'pu',
      courses: [courseB],
      courseIds: ['b1'],
      offeringIds: [offeringB],
    });
  });
  await assertFails(alice.doc('courseAppeals/legacy-wrong-school').set({
    ...appealB, title: 'legacy wrong school',
  }));

  await seedFirestore(async (db) => {
    await db.doc('users/alice/personalTimetable/current').set({
      courses: [courseB],
      courseIds: ['b1'],
      offeringIds: [offeringB],
    });
  });
  await assertFails(alice.doc('courseAppeals/legacy-missing-school').set({
    ...appealB, title: 'legacy missing school',
  }));

  // canonical 空文件存在時壓過 matching legacy
  await seedFirestore(async (db) => {
    await db.doc('users/alice/personalTimetable/current').set({
      schoolId: 'ncku',
      courses: [courseB],
      courseIds: ['b1'],
      offeringIds: [offeringB],
    });
    await db.doc(pathB).set({
      schoolId: 'ncku',
      shareWithFriends: false,
      courses: [],
      courseIds: [],
      offeringIds: [],
      meta: {},
    });
  });
  await assertFails(alice.doc('courseAppeals/canonical-empty-wins').set({
    ...appealB, title: 'canonical empty wins',
  }));

  // matching legacy fallback only when canonical is absent
  await seedFirestore(async (db) => {
    await db.doc(pathB).delete();
  });
  await assertSucceeds(alice.doc('courseAppeals/legacy-match').set({
    ...appealB, title: 'legacy exact match',
  }));
});

test('accepted same-school friends can probe missing canonical timetable before legacy fallback', async () => {
  const pathA = 'users/alice/schools/pu/personalTimetable/current';
  const legacy = {
    schoolId: 'pu',
    shareWithFriends: true,
    courses: [{ id: 'a1', name: '靜宜課', day: 1, start: 1, end: 2 }],
    courseIds: ['a1'],
    offeringIds: ['靜宜課｜甲老師'],
    meta: {},
  };

  await seedFirestore(async (db) => {
    for (const schoolId of ['pu', 'ncku']) {
      for (const uid of ['alice', 'bob', 'carol', 'mallory']) {
        await db.doc(`schools/${schoolId}/members/${uid}`).set({ status: 'active', role: 'student' });
      }
    }
    await db.doc('friendships/req_pu_alice_bob').set({
      schoolId: 'pu', fromUid: 'alice', toUid: 'bob', status: 'accepted',
    });
    await db.doc('friendships/req_ncku_alice_carol').set({
      schoolId: 'ncku', fromUid: 'alice', toUid: 'carol', status: 'accepted',
    });
    // legacy-only explicitly shared for school A; canonical absent
    await db.doc('users/alice/personalTimetable/current').set(legacy);
  });

  const bob = testEnv.authenticatedContext('bob').firestore();
  const carol = testEnv.authenticatedContext('carol').firestore();
  const mallory = testEnv.authenticatedContext('mallory').firestore();
  const alice = testEnv.authenticatedContext('alice').firestore();

  await assertSucceeds(bob.doc(pathA).get());
  await assertSucceeds(bob.doc('users/alice/personalTimetable/current').get());
  await assertFails(mallory.doc(pathA).get());
  await assertFails(carol.doc(pathA).get());
  await assertFails(bob.collection('users/alice/schools/pu/personalTimetable').get());
  await assertSucceeds(alice.collection('users/alice/schools/pu/personalTimetable').get());

  await seedFirestore(async (db) => {
    await db.doc(pathA).set({
      schoolId: 'pu',
      shareWithFriends: false,
      courses: [],
      courseIds: [],
      offeringIds: [],
      meta: {},
    });
  });
  await assertFails(bob.doc(pathA).get());

  await seedFirestore(async (db) => {
    await db.doc(pathA).set({
      schoolId: 'ncku',
      shareWithFriends: true,
      courses: [],
      courseIds: [],
      offeringIds: [],
      meta: {},
    });
  });
  await assertFails(bob.doc(pathA).get());
});

test('same-name courses taught by two teachers stay apart', async () => {
  await seedFirestore(async (db) => {
    await db.doc('schools/pu/members/stu').set({ status: 'active', role: 'student' });
    await db.doc('schools/pu/members/t1').set({ status: 'active', role: 'teacher' });
    await db.doc('schools/pu/members/t2').set({ status: 'active', role: 'teacher' });
    await db.doc('schools/pu/courseTeachers/資料庫｜王老師').set({ teacherUids: ['t1'] });
    await db.doc('schools/pu/courseTeachers/資料庫｜李老師').set({ teacherUids: ['t2'] });
    await db.doc('schools/pu/courseTeachers/英文｜陳老師').set({ teacherUids: ['t3'] });
    const base = { schoolId: 'pu', studentUid: 'stu', title: '出缺席紀錄', body: '當天有請假單可以補', status: 'pending', teacherNote: '', courseName: '資料庫' };
    await db.doc('courseAppeals/wang').set({ ...base, courseId: 'c1', offeringId: '資料庫｜王老師' });
    await db.doc('courseAppeals/lee').set({ ...base, courseId: 'c2', offeringId: '資料庫｜李老師' });
    await db.doc('courseAppeals/en').set({ ...base, courseId: 'c3', courseName: '英文', offeringId: '英文｜陳老師' });
    // 舊的申訴沒有開課代號：老師都看不到
    await db.doc('courseAppeals/legacy').set({ ...base, courseId: 'c4' });
  });
  const t1 = testEnv.authenticatedContext('t1').firestore();
  const t2 = testEnv.authenticatedContext('t2').firestore();
  await assertSucceeds(t1.doc('courseAppeals/wang').get());
  await assertFails(t1.doc('courseAppeals/lee').get());
  await assertFails(t1.doc('courseAppeals/lee').update({ status: 'approved' }));
  await assertFails(t1.collection('courseAppeals').where('schoolId', '==', 'pu').where('offeringId', '==', '資料庫｜李老師').get());
  await assertSucceeds(t2.doc('courseAppeals/lee').get());
  await assertFails(t2.doc('courseAppeals/wang').get());
  await assertFails(t2.doc('courseAppeals/wang').update({ status: 'approved' }));
  await assertFails(t1.doc('courseAppeals/en').get());
  await assertFails(t1.doc('courseAppeals/legacy').get());
  // 自己的課也不能改學生寫的說明
  await assertFails(t1.doc('courseAppeals/wang').update({ body: '老師改的說明內容' }));
  await assertSucceeds(t1.doc('courseAppeals/wang').update({ status: 'rejected', teacherNote: '請附證明' }));
  await assertSucceeds(t2.doc('courseAppeals/lee').update({ status: 'approved', teacherNote: '好' }));
  // 老師只看得到自己有教的課程對應
  await assertSucceeds(t1.doc('schools/pu/courseTeachers/資料庫｜王老師').get());
  await assertFails(t1.doc('schools/pu/courseTeachers/資料庫｜李老師').get());
  await assertSucceeds(t1.collection('schools/pu/courseTeachers').where('teacherUids', 'array-contains', 't1').get());
  await assertFails(t1.collection('schools/pu/courseTeachers').get());
  await assertFails(t1.doc('schools/pu/courseTeachers/資料庫｜王老師').set({ teacherUids: ['t1', 'x'] }));
});
test('a TronClass course match is course context only and grants no appeal review', async () => {
  await seedFirestore(async (db) => {
    await db.doc('schools/pu/members/stu').set({ status: 'active', role: 'student' });
    await db.doc('schools/pu/members/t1').set({ status: 'active', role: 'teacher' });
    // The sign-in sync recorded t1 as an instructor, but no admin assigned the offering.
    await db.doc('schools/pu/tronClassCourses/101').set({ courseId: 101, name: '資料庫', teacherUids: ['t1'], studentUids: ['stu'] });
    await db.doc('schools/pu/tronClassMembers/t1').set({ uid: 't1', teaching: [101], studying: [] });
    await db.doc('courseAppeals/wang').set({
      schoolId: 'pu', studentUid: 'stu', title: '出缺席紀錄', body: '當天有請假單可以補', status: 'pending',
      teacherNote: '', courseName: '資料庫', courseId: 'c1', offeringId: '資料庫｜王老師',
    });
  });
  const t1 = testEnv.authenticatedContext('t1').firestore();
  const stu = testEnv.authenticatedContext('stu').firestore();
  await assertFails(t1.doc('courseAppeals/wang').get());
  await assertFails(t1.doc('courseAppeals/wang').update({ status: 'approved', teacherNote: '好' }));
  await assertFails(t1.collection('courseAppeals').where('schoolId', '==', 'pu').where('offeringId', '==', '資料庫｜王老師').get());
  // Only the server writes course matches, and nobody reads them from the client.
  for (const db of [t1, stu]) {
    await assertFails(db.doc('schools/pu/tronClassCourses/101').get());
    await assertFails(db.collection('schools/pu/tronClassCourses').where('teacherUids', 'array-contains', 't1').get());
    await assertFails(db.doc('schools/pu/tronClassMembers/t1').get());
  }
  await assertFails(t1.doc('schools/pu/tronClassCourses/101').set({ teacherUids: ['t1'] }, { merge: true }));
  await assertFails(t1.doc('schools/pu/tronClassMembers/t1').set({ teaching: [101] }));
  await assertFails(t1.doc('schools/pu/courseTeachers/資料庫｜王老師').set({ teacherUids: ['t1'] }));
});
test('a declined sender has to wait seven days before sending again', async () => {
  const { serverTimestamp } = require('firebase/firestore');
  await seedFirestore(async (db) => {
    for (const uid of ['amy', 'ben']) await db.doc(`schools/pu/members/${uid}`).set({ status: 'active', role: 'student' });
  });
  const amy = testEnv.authenticatedContext('amy').firestore();
  const ben = testEnv.authenticatedContext('ben').firestore();
  const id = 'friendships/req_pu_amy_ben';
  await assertSucceeds(amy.doc(id).set({ schoolId: 'pu', fromUid: 'amy', toUid: 'ben', status: 'pending' }));
  // 婉拒一定要帶伺服器時間
  await assertFails(ben.doc(id).update({ status: 'declined' }));
  await assertSucceeds(ben.doc(id).update({ status: 'declined', declinedAt: serverTimestamp() }));
  // 七天內送出邀請的人不能刪掉重送，也不能改回待確認
  await assertFails(amy.doc(id).delete());
  await assertFails(amy.doc(id).update({ status: 'pending' }));
  // 過了七天就可以
  await seedFirestore(async (db) => db.doc(id).update({ declinedAt: new Date(Date.now() - 8 * 86400000) }));
  await assertSucceeds(amy.doc(id).delete());
  await assertSucceeds(amy.doc(id).set({ schoolId: 'pu', fromUid: 'amy', toUid: 'ben', status: 'pending' }));
});

test('friend invite names always come from the profiles, not from the sender', async () => {
  await seedFirestore(async (db) => {
    for (const uid of ['eve', 'dan']) await db.doc(`schools/pu/members/${uid}`).set({ status: 'active', role: 'student' });
    await db.doc('users/eve').set({ displayName: '小芸' });
    await db.doc('users/dan').set({ displayName: '阿丹' });
  });
  const eve = testEnv.authenticatedContext('eve').firestore();
  const dan = testEnv.authenticatedContext('dan').firestore();
  const id = 'friendships/req_pu_eve_dan';
  const base = { schoolId: 'pu', fromUid: 'eve', toUid: 'dan', status: 'pending' };
  // 冒充別人的名字會被擋
  await assertFails(eve.doc(id).set({ ...base, fromName: '教務處' }));
  await assertFails(eve.doc(id).set({ ...base, fromName: '小芸', toName: '校長' }));
  // 用自己個人資料的名字可以
  await assertSucceeds(eve.doc(id).set({ ...base, fromName: '小芸', toName: '阿丹' }));
  await assertFails(eve.doc(id).update({ fromName: '教務處' }));
  // 被邀請的人接受時，也只能寫自己的名字
  await assertFails(dan.doc(id).update({ status: 'accepted', toName: '教務處' }));
  await assertSucceeds(dan.doc(id).update({ status: 'accepted', toName: '阿丹' }));
  await assertFails(eve.doc(id).update({ status: 'blocked', toName: '教務處' }));
});

test('the seven-day wait cannot be skipped by blocking, deleting or unblocking', async () => {
  const { serverTimestamp } = require('firebase/firestore');
  await seedFirestore(async (db) => {
    for (const uid of ['ann', 'cat']) await db.doc(`schools/pu/members/${uid}`).set({ status: 'active', role: 'student' });
  });
  const ann = testEnv.authenticatedContext('ann').firestore();
  const cat = testEnv.authenticatedContext('cat').firestore();
  const id = 'friendships/req_pu_ann_cat';
  const invite = { schoolId: 'pu', fromUid: 'ann', toUid: 'cat', status: 'pending' };
  await assertSucceeds(ann.doc(id).set(invite));
  await assertSucceeds(cat.doc(id).update({ status: 'declined', declinedAt: serverTimestamp() }));
  // 學生回報的繞法：先改成 blocked 再刪掉、馬上重送 → 每一步都要擋
  await assertFails(ann.doc(id).update({ status: 'blocked' }));
  await assertFails(ann.doc(id).delete());
  await assertFails(ann.doc(id).set(invite));
  // 舊版留下來的 blocked 也一樣要等七天
  await seedFirestore(async (db) => db.doc(id).update({ status: 'blocked' }));
  await assertFails(ann.doc(id).delete());
  await seedFirestore(async (db) => db.doc(id).update({ status: 'declined' }));
  // (b) 送出的人另外封鎖再解除，七天也不會重算或被跳過
  await assertSucceeds(ann.doc('friendBlocks/ann_cat').set({ schoolId: 'pu', blockerUid: 'ann', blockedUid: 'cat' }));
  await assertFails(ann.doc('friendBlocks/ann_cat').update({ blockedUid: 'cat' }));
  await assertSucceeds(ann.doc('friendBlocks/ann_cat').delete());
  await assertFails(ann.doc(id).delete());
  await assertFails(ann.doc(id).set(invite));
  const left = await cat.doc(id).get();
  if (left.data().status !== 'declined') throw new Error('status changed');
  // 不能替別人記封鎖
  await assertFails(ann.doc('friendBlocks/cat_ann').set({ schoolId: 'pu', blockerUid: 'cat', blockedUid: 'ann' }));
  // (a) 婉拒的人自己還是可以封鎖、解除封鎖
  await assertSucceeds(cat.doc('friendBlocks/cat_ann').set({ schoolId: 'pu', blockerUid: 'cat', blockedUid: 'ann' }));
  await assertSucceeds(cat.doc('friendBlocks/cat_ann').get());
  await assertSucceeds(cat.doc('friendBlocks/cat_ann').delete());
  // 婉拒的那筆七天內誰都不能刪：就算婉拒的人想刪，送出的人也不會因此馬上能重送
  await assertFails(cat.doc(id).delete());
  await assertFails(ann.doc(id).set(invite));
  // 過了七天才可以刪掉重送
  await seedFirestore(async (db) =>
    db.doc(id).set({ ...invite, status: 'declined', declinedAt: new Date(Date.now() - 8 * 86400000) }),
  );
  await assertSucceeds(cat.doc(id).delete());
  await assertSucceeds(ann.doc(id).set(invite));
});

test('只有封鎖的人查得到自己記下的封鎖，被封鎖的人查不到是誰封鎖他', async () => {
  await seedFirestore(async (db) => {
    for (const [blockerUid, blockedUid] of [['ann', 'cat'], ['ann', 'dan'], ['eve', 'cat']])
      await db.doc(`friendBlocks/${blockerUid}_${blockedUid}`).set({ schoolId: 'pu', blockerUid, blockedUid });
  });
  const ann = testEnv.authenticatedContext('ann').firestore().collection('friendBlocks');
  const cat = testEnv.authenticatedContext('cat').firestore().collection('friendBlocks');
  const ids = (snapshot) => snapshot.docs.map((doc) => doc.id).sort();

  // 封鎖的人可以列出自己全部的封鎖，也可以查自己有沒有封鎖某個人
  assert.deepEqual(ids(await assertSucceeds(ann.where('blockerUid', '==', 'ann').get())), ['ann_cat', 'ann_dan']);
  const one = ann.where('blockerUid', '==', 'ann').where('blockedUid', '==', 'cat').limit(1);
  assert.deepEqual(ids(await assertSucceeds(one.get())), ['ann_cat']);
  // 沒封鎖的人是「查無資料」而不是被拒絕，畫面才分得出沒封鎖和讀取失敗
  const none = ann.where('blockerUid', '==', 'ann').where('blockedUid', '==', 'zoe').limit(1);
  assert.equal((await assertSucceeds(none.get())).empty, true);
  // 用文件編號讀不存在的封鎖仍然會被拒絕，所以手機端不能靠這個判斷
  await assertFails(testEnv.authenticatedContext('ann').firestore().doc('friendBlocks/ann_zoe').get());

  // 被封鎖的人查不到誰封鎖了他，也不能借別人的身分查
  await assertFails(cat.where('blockedUid', '==', 'cat').get());
  await assertFails(cat.where('blockerUid', '==', 'ann').get());
  await assertFails(cat.where('blockerUid', '==', 'ann').where('blockedUid', '==', 'cat').get());
  assert.equal((await assertSucceeds(cat.where('blockerUid', '==', 'cat').get())).empty, true);
  // 不帶「是我封鎖的」條件、或沒登入，都不能列
  await assertFails(ann.get());
  await assertFails(
    testEnv.unauthenticatedContext().firestore().collection('friendBlocks').where('blockerUid', '==', 'ann').get(),
  );
});

test('線上點餐關著時，學生或店員也不能直接在資料庫寫出訂單或號碼', async () => {
  await seedFirestore(async (db) => {
    await db.doc('users/alice').set({ schoolId: 'pu', role: 'student' });
    await db.doc('schools/pu/members/alice').set({ status: 'active', role: 'student' });
    await db.doc('schools/pu/members/op').set({ status: 'active', role: 'student' });
    await db.doc('schools/pu/cafeterias/cafe').set({ name: '學生餐廳' });
    await db.doc('schools/pu/cafeterias/cafe/operators/op').set({ status: 'active' });
  });
  const order = { userId: 'alice', schoolId: 'pu', cafeteriaId: 'cafe', status: 'pending', total: 100, items: [{ menuItemId: 'rice', quantity: 1 }] };
  for (const uid of ['alice', 'op']) {
    const db = testEnv.authenticatedContext(uid).firestore();
    for (const target of [
      'schools/pu/orders/direct',
      'users/alice/schools/pu/orders/direct',
      'orders/direct',
      'schools/pu/cafeterias/cafe/orders/direct',
      'schools/pu/queueCounters/cafe__tpe__2026-10-12',
      '_orderRequests/direct',
    ]) {
      await assertFails(db.doc(target).set(order));
    }
  }
  await testEnv.withSecurityRulesDisabled(async (context) => {
    const db = context.firestore();
    for (const target of ['schools/pu/orders', 'users/alice/schools/pu/orders', 'orders', 'schools/pu/cafeterias/cafe/orders', 'schools/pu/queueCounters', '_orderRequests']) {
      const snap = await db.collection(target).get();
      if (!snap.empty) throw new Error(`${target} has ${snap.size} docs`);
    }
  });
});


describe('reviewed course legacy access boundaries', () => {
  async function seedCourse() {
    await seedFirestore(async (db) => {
      await db.doc('groups/review-boundary').set({ schoolId: 'pu', createdBy: 'owner', type: 'course', verification: { status: 'unverified' }, name: 'Course' });
      for (const uid of ['owner', 'student']) {
        await db.doc(`schools/pu/members/${uid}`).set({ status: 'active', role: 'student' });
        await db.doc(`groups/review-boundary/members/${uid}`).set({ status: 'active', role: uid === 'owner' ? 'owner' : 'member', uid });
      }
    });
  }
  test('active same-school members retain access and descriptive editing', async () => {
    await seedCourse();
    const owner = testEnv.authenticatedContext('owner').firestore();
    const student = testEnv.authenticatedContext('student').firestore();
    await assertSucceeds(student.doc('groups/review-boundary').get());
    await assertSucceeds(owner.doc('groups/review-boundary').update({ name: 'Updated title' }));
  });
  test('stale group membership cannot cross schools or survive revoked enrollment', async () => {
    await seedCourse();
    const student = testEnv.authenticatedContext('student').firestore();
    await seedFirestore(async (db) => {
      await db.doc('schools/pu/members/student').delete();
      await db.doc('schools/other/members/student').set({ status: 'active', role: 'admin' });
    });
    await assertFails(student.doc('groups/review-boundary').get());
    await seedFirestore(async (db) => db.doc('schools/pu/members/student').set({ status: 'inactive', role: 'student' }));
    await assertFails(student.doc('groups/review-boundary').get());
    await assertFails(student.collection('groups/review-boundary/posts').add({ authorId: 'student', kind: 'question', title: 'Denied' }));
  });
  test('workspace management does not grant direct verification or role promotion', async () => {
    await seedCourse();
    const owner = testEnv.authenticatedContext('owner', { role: 'teacher', verified: true }).firestore();
    const course = owner.doc('groups/review-boundary');
    await assertFails(course.update({ verification: { status: 'verified' } }));
    await assertFails(course.update({ schoolId: 'other' }));
    await assertFails(course.update({ createdBy: 'student' }));
    await assertFails(owner.doc('groups/review-boundary/members/student').update({ role: 'instructor' }));
    await assertFails(owner.doc('groups/review-boundary/members/new-teacher').set({ role: 'instructor', status: 'active' }));
  });
  test('client-created courses cannot claim verification or somebody else as creator', async () => {
    await seedCourse();
    const student = testEnv.authenticatedContext('student', { role: 'teacher' }).firestore();
    const base = { schoolId: 'pu', createdBy: 'student', type: 'course', name: 'Personal course', verification: { status: 'unverified' } };
    await assertSucceeds(student.doc('groups/personal-course').set(base));
    await assertFails(student.doc('groups/fake-verified').set({ ...base, verification: { status: 'verified' } }));
    await assertFails(student.doc('groups/fake-creator').set({ ...base, createdBy: 'owner' }));
    await assertFails(student.doc('groups/fake-school').set({ ...base, schoolId: 'other' }));
  });
});

describe('P1 authorization: users role authority fields', () => {
  test('deny create with polluted primaryRole / authority fields; allow student create', async () => {
    const newbie = testEnv.authenticatedContext('newbie').firestore();
    await assertSucceeds(
      newbie.doc('users/newbie').set({
        displayName: 'Newbie',
        role: 'student',
        createdAt: '2026-10-24T00:00:00.000Z',
      }),
    );

    const pollutedCreates = [
      ['pollute-admin', { primaryRole: 'admin' }],
      ['pollute-teacher', { primaryRole: 'teacher' }],
      ['pollute-editor', { primaryRole: 'editor', postLoginRoles: ['admin'] }],
      [
        'pollute-flags',
        {
          teachingRoles: ['teacher'],
          orgRoles: ['schoolAdmin'],
          lastPostLoginResolvedAt: '2026-10-24T00:00:00.000Z',
        },
      ],
      ['pollute-role', { role: 'admin' }],
      ['pollute-status', { status: 'active' }],
      ['pollute-school', { schoolId: 'pu' }],
      ['pollute-primary-school', { primarySchoolId: 'pu' }],
      ['pollute-bound-school', { profileBoundSchoolId: 'pu' }],
      ['pollute-binding-generation', { bindingGeneration: 'gen-forged' }],
      ['pollute-last-login', { lastLoginAt: '2026-01-01T00:00:00.000Z' }],
      ['pollute-school-ids', { schoolIds: ['pu'] }],
      ['pollute-binding-halt', { campusStoryBindingHaltKind: 'none' }],
      ['pollute-deletion-flag', { accountDeletionInProgress: true }],
      ['pollute-notify-flag', { notificationDeliveryDisabled: true }],
    ];
    for (const [uid, extra] of pollutedCreates) {
      const db = testEnv.authenticatedContext(uid).firestore();
      await assertFails(
        db.doc(`users/${uid}`).set({
          displayName: 'Evil',
          role: extra.role === 'admin' ? 'admin' : 'student',
          createdAt: '2026-10-24T00:00:00.000Z',
          ...extra,
        }),
      );
    }
  });

  test('deny update that inserts/changes/removes primaryRole and other authority fields', async () => {
    await seedFirestore(async (db) => {
      await db.doc('users/alice').set({
        displayName: 'Alice',
        role: 'student',
        balance: null,
        schoolId: 'pu',
        primarySchoolId: 'pu',
        createdAt: '2026-10-01T00:00:00.000Z',
      });
      await db.doc('users/bob').set({
        displayName: 'Bob',
        role: 'student',
        primaryRole: 'student',
        postLoginRoles: ['student'],
        teachingRoles: [],
        orgRoles: [],
        balance: null,
        schoolId: 'pu',
        primarySchoolId: 'pu',
        createdAt: '2026-10-01T00:00:00.000Z',
        lastPostLoginResolvedAt: '2026-10-02T00:00:00.000Z',
      });
    });

    const alice = testEnv.authenticatedContext('alice').firestore().doc('users/alice');
    const bob = testEnv.authenticatedContext('bob').firestore().doc('users/bob');

    // Legitimate ordinary profile edit (doc may lack optional authority keys).
    await assertSucceeds(alice.update({ displayName: 'Alice Updated' }));
    await assertSucceeds(alice.update({ notificationsEnabled: true }));

    // Insert primaryRole on a doc that never had it.
    await assertFails(alice.update({ primaryRole: 'admin' }));
    await assertFails(alice.update({ primaryRole: 'teacher' }));
    await assertFails(alice.update({ primaryRole: 'editor' }));
    await assertFails(alice.update({ postLoginRoles: ['admin'] }));
    await assertFails(alice.update({ teachingRoles: ['teacher'] }));
    await assertFails(alice.update({ orgRoles: ['schoolAdmin'] }));
    await assertFails(alice.update({ lastPostLoginResolvedAt: '2099-01-01T00:00:00.000Z' }));
    await assertFails(alice.update({ role: 'admin' }));
    await assertFails(alice.update({ schoolId: 'other' }));
    await assertFails(alice.update({ primarySchoolId: 'other' }));
    await assertFails(alice.update({ profileBoundSchoolId: 'pu' }));
    await assertFails(alice.update({ bindingGeneration: 'gen-forged' }));
    await assertFails(alice.update({ lastLoginAt: '2026-01-01T00:00:00.000Z' }));
    await assertFails(alice.update({ schoolIds: ['other'] }));
    await assertFails(alice.update({ campusStoryBindingHaltKind: 'none' }));
    await assertFails(alice.update({ campusStoryBindingHaltAt: '2026-01-01T00:00:00.000Z' }));

    // Change existing authority fields.
    await assertFails(bob.update({ primaryRole: 'admin' }));
    await assertFails(bob.update({ postLoginRoles: ['admin', 'teacher'] }));
    await assertFails(bob.update({ teachingRoles: ['teacher'] }));
    await assertFails(bob.update({ orgRoles: ['schoolAdmin'] }));
    await assertFails(bob.update({ lastPostLoginResolvedAt: '2099-01-01T00:00:00.000Z' }));
    await assertFails(bob.update({ role: 'teacher' }));

    // Remove authority fields via FieldValue.delete().
    await assertFails(bob.update({ primaryRole: deleteField() }));
    await assertFails(bob.update({ postLoginRoles: deleteField() }));
    await assertFails(bob.update({ teachingRoles: deleteField() }));
    await assertFails(bob.update({ orgRoles: deleteField() }));
    await assertFails(bob.update({ lastPostLoginResolvedAt: deleteField() }));

    // Legitimate edit still ok when protected optional fields already exist.
    await assertFails(bob.delete());
    await assertSucceeds(bob.update({ displayName: 'Bob Updated' }));
  });
});

describe('P1 authorization: MapDiff affectedKeys allowlists', () => {
  test('campus post like/comment bump cannot delete or insert author content', async () => {
    await seedFirestore(async (db) => {
      await db.doc('schools/pu/members/alice').set({ role: 'member', status: 'active' });
      await db.doc('schools/pu/members/bob').set({ role: 'member', status: 'active' });
      await db.doc('schools/pu/campusPosts/post-1').set({
        schoolId: 'pu',
        boardId: 'general',
        title: 'Hello campus',
        body: 'Original body by bob',
        anonymous: false,
        authorUid: 'bob',
        likes: 0,
        likedBy: [],
        commentCount: 0,
        createdAt: '2026-10-20T00:00:00.000Z',
        updatedAt: '2026-10-20T00:00:00.000Z',
      });
      await db.doc('schools/pu/campusPosts/post-2').set({
        schoolId: 'pu',
        boardId: 'general',
        title: 'No likes yet',
        body: 'Fresh',
        anonymous: false,
        authorUid: 'bob',
        createdAt: '2026-10-20T00:00:00.000Z',
        updatedAt: '2026-10-20T00:00:00.000Z',
      });
    });

    const alice = testEnv.authenticatedContext('alice').firestore();
    const post1 = alice.doc('schools/pu/campusPosts/post-1');
    const post2 = alice.doc('schools/pu/campusPosts/post-2');

    // Legitimate first like (adds optional likedBy/likes).
    await assertSucceeds(
      post2.update({
        likes: 1,
        likedBy: ['alice'],
        updatedAt: '2026-10-24T00:00:00.000Z',
      }),
    );

    // Legitimate like on shaped doc.
    await assertSucceeds(
      post1.update({
        likes: 1,
        likedBy: ['alice'],
        updatedAt: '2026-10-24T00:00:00.000Z',
      }),
    );

    // Re-seed for attack variants on a clean liked state.
    await seedFirestore(async (db) => {
      await db.doc('schools/pu/campusPosts/post-1').set({
        schoolId: 'pu',
        boardId: 'general',
        title: 'Hello campus',
        body: 'Original body by bob',
        anonymous: false,
        authorUid: 'bob',
        likes: 0,
        likedBy: [],
        commentCount: 2,
        createdAt: '2026-10-20T00:00:00.000Z',
        updatedAt: '2026-10-20T00:00:00.000Z',
      });
    });

    // Like + delete author body (changedKeys would miss deleted body).
    await assertFails(
      post1.update({
        likes: 1,
        likedBy: ['alice'],
        updatedAt: '2026-10-24T00:00:00.000Z',
        body: deleteField(),
      }),
    );

    // Like + insert forged field / overwrite title.
    await assertFails(
      post1.update({
        likes: 1,
        likedBy: ['alice'],
        updatedAt: '2026-10-24T00:00:00.000Z',
        title: 'Hijacked title',
      }),
    );
    await assertFails(
      post1.update({
        likes: 1,
        likedBy: ['alice'],
        updatedAt: '2026-10-24T00:00:00.000Z',
        forgedAdminNote: 'pwned',
      }),
    );

    // Comment bump + delete/insert.
    await assertFails(
      post1.update({
        commentCount: 3,
        updatedAt: '2026-10-24T00:00:00.000Z',
        body: deleteField(),
      }),
    );
    await assertFails(
      post1.update({
        commentCount: 3,
        updatedAt: '2026-10-24T00:00:00.000Z',
        title: 'bumped-hijack',
      }),
    );

    // Legitimate comment bump only.
    await assertSucceeds(
      post1.update({
        commentCount: 3,
        updatedAt: '2026-10-24T00:00:00.000Z',
      }),
    );

    // Unchanged disallowed data still present after legitimate ops.
    await seedFirestore(async (db) => {
      const snap = await db.doc('schools/pu/campusPosts/post-1').get();
      const data = snap.data();
      if (data.body !== 'Original body by bob' || data.title !== 'Hello campus' || data.authorUid !== 'bob') {
        throw new Error('author content was mutated unexpectedly');
      }
    });

    // Author edit path remains separate and allowed.
    const bob = testEnv.authenticatedContext('bob').firestore();
    await assertSucceeds(
      bob.doc('schools/pu/campusPosts/post-1').update({
        body: 'Edited by author',
        title: 'Hello campus',
        boardId: 'general',
        updatedAt: '2026-10-24T01:00:00.000Z',
      }),
    );
  });

  test('nested conversation message reaction/read/recall cannot strip or forge fields', async () => {
    await seedFirestore(async (db) => {
      await db.doc('users/alice').set({ schoolId: 'pu' });
      await db.doc('users/bob').set({ schoolId: 'pu' });
      await db.doc('schools/pu/members/alice').set({ role: 'member', status: 'active' });
      await db.doc('schools/pu/members/bob').set({ role: 'member', status: 'active' });
      await db.doc('conversations/dm-1').set({
        schoolId: 'pu',
        memberIds: ['alice', 'bob'],
        createdAt: '2026-10-20T00:00:00.000Z',
        updatedAt: '2026-10-20T00:00:00.000Z',
      });
      await db.doc('conversations/dm-1/messages/m1').set({
        conversationId: 'dm-1',
        senderId: 'alice',
        content: 'secret hello',
        readBy: ['alice'],
        createdAt: '2026-10-20T00:00:00.000Z',
      });
      await db.doc('conversations/dm-1/messages/m2').set({
        conversationId: 'dm-1',
        senderId: 'alice',
        content: 'no reactions yet',
        createdAt: '2026-10-20T00:00:00.000Z',
      });
    });

    const bob = testEnv.authenticatedContext('bob').firestore();
    const m1 = bob.doc('conversations/dm-1/messages/m1');
    const m2 = bob.doc('conversations/dm-1/messages/m2');

    // Legitimate first readBy / reactions addition.
    await assertSucceeds(m1.update({ readBy: ['alice', 'bob'] }));
    await assertSucceeds(
      m2.update({
        reactions: { '👍': ['bob'] },
        updatedAt: '2026-10-24T00:00:00.000Z',
      }),
    );

    await seedFirestore(async (db) => {
      await db.doc('conversations/dm-1/messages/m1').set({
        conversationId: 'dm-1',
        senderId: 'alice',
        content: 'secret hello',
        readBy: ['alice'],
        createdAt: '2026-10-20T00:00:00.000Z',
      });
    });

    // readBy update + delete content (changedKeys miss).
    await assertFails(
      m1.update({
        readBy: ['alice', 'bob'],
        content: deleteField(),
      }),
    );
    // readBy + insert forged field.
    await assertFails(
      m1.update({
        readBy: ['alice', 'bob'],
        forged: true,
      }),
    );
    // reactions + overwrite content.
    await assertFails(
      m1.update({
        reactions: { '👍': ['bob'] },
        updatedAt: '2026-10-24T00:00:00.000Z',
        content: 'hijacked',
      }),
    );

    // Author recall remains allowed (sender-only path).
    const alice = testEnv.authenticatedContext('alice').firestore();
    await assertSucceeds(
      alice.doc('conversations/dm-1/messages/m1').update({
        recalledAt: '2026-10-24T00:00:00.000Z',
        updatedAt: '2026-10-24T00:00:00.000Z',
      }),
    );
    // Non-author cannot recall.
    await assertFails(
      bob.doc('conversations/dm-1/messages/m2').update({
        recalledAt: '2026-10-24T00:00:00.000Z',
        updatedAt: '2026-10-24T00:00:00.000Z',
      }),
    );
  });

  test('root messages readBy allowlist blocks delete/insert of other fields', async () => {
    await seedFirestore(async (db) => {
      await db.doc('users/alice').set({ schoolId: 'pu' });
      await db.doc('users/bob').set({ schoolId: 'pu' });
      await db.doc('conversations/c-root').set({
        schoolId: 'pu',
        memberIds: ['alice', 'bob'],
      });
      await db.doc('schools/pu/members/alice').set({ role: 'member', status: 'active' });
      await db.doc('schools/pu/members/bob').set({ role: 'member', status: 'active' });
      await db.doc('messages/root-1').set({
        conversationId: 'c-root',
        senderId: 'alice',
        text: 'root private',
        readBy: ['alice'],
        createdAt: '2026-10-20T00:00:00.000Z',
      });
      await db.doc('messages/root-2').set({
        conversationId: 'c-root',
        senderId: 'alice',
        text: 'no readBy yet',
        createdAt: '2026-10-20T00:00:00.000Z',
      });
    });

    const bob = testEnv.authenticatedContext('bob').firestore();

    await assertSucceeds(
      bob.doc('messages/root-1').update({
        readBy: ['alice', 'bob'],
        updatedAt: '2026-10-24T00:00:00.000Z',
      }),
    );
    // First addition of optional readBy.
    await assertSucceeds(
      bob.doc('messages/root-2').update({
        readBy: ['bob'],
        updatedAt: '2026-10-24T00:00:00.000Z',
      }),
    );

    await seedFirestore(async (db) => {
      await db.doc('messages/root-1').set({
        conversationId: 'c-root',
        senderId: 'alice',
        text: 'root private',
        readBy: ['alice'],
        createdAt: '2026-10-20T00:00:00.000Z',
      });
    });

    await assertFails(
      bob.doc('messages/root-1').update({
        readBy: ['alice', 'bob'],
        updatedAt: '2026-10-24T00:00:00.000Z',
        text: deleteField(),
      }),
    );
    await assertFails(
      bob.doc('messages/root-1').update({
        readBy: ['alice', 'bob'],
        updatedAt: '2026-10-24T00:00:00.000Z',
        text: 'hijacked',
      }),
    );
    await assertFails(
      bob.doc('messages/root-1').update({
        readBy: ['alice', 'bob'],
        updatedAt: '2026-10-24T00:00:00.000Z',
        injected: 'x',
      }),
    );
  });

  test('notification owner cannot modify protected payload while marking read', async () => {
    await seedFirestore(async (db) => {
      await db.doc('notifications/n1').set({
        userId: 'alice',
        title: 'System notice',
        body: 'Important payload',
        type: 'system',
        isRead: false,
        createdAt: '2026-10-20T00:00:00.000Z',
      });
      await db.doc('notifications/n2').set({
        userId: 'alice',
        title: 'No readAt yet',
        body: 'Payload',
        type: 'system',
        isRead: false,
        createdAt: '2026-10-20T00:00:00.000Z',
      });
    });

    const alice = testEnv.authenticatedContext('alice').firestore();

    // Legitimate first readAt / isRead.
    await assertSucceeds(
      alice.doc('notifications/n2').update({
        isRead: true,
        readAt: '2026-10-24T00:00:00.000Z',
        updatedAt: '2026-10-24T00:00:00.000Z',
      }),
    );

    await assertFails(
      alice.doc('notifications/n1').update({
        isRead: true,
        readAt: '2026-10-24T00:00:00.000Z',
        updatedAt: '2026-10-24T00:00:00.000Z',
        body: deleteField(),
      }),
    );
    await assertFails(
      alice.doc('notifications/n1').update({
        isRead: true,
        readAt: '2026-10-24T00:00:00.000Z',
        updatedAt: '2026-10-24T00:00:00.000Z',
        title: 'Forged title',
      }),
    );
    await assertFails(
      alice.doc('notifications/n1').update({
        isRead: true,
        readAt: '2026-10-24T00:00:00.000Z',
        updatedAt: '2026-10-24T00:00:00.000Z',
        type: 'admin',
      }),
    );

    await assertSucceeds(
      alice.doc('notifications/n1').update({
        isRead: true,
        readAt: '2026-10-24T00:00:00.000Z',
        updatedAt: '2026-10-24T00:00:00.000Z',
      }),
    );
  });
});

for (const path of [
  'users/synthetic/personalTimetable/current',
  'users/synthetic/schools/pu/personalTimetable/current',
]) {
  test(`protects dated arrangements from legacy replacements and stale revisions: ${path}`, async () => {
    const db = testEnv.authenticatedContext('synthetic').firestore();
    const ref = db.doc(path);
    const base = { schoolId: 'pu', courses: [], shareWithFriends: false };
    await assertSucceeds(ref.set(base));
    const change = { id: 'synthetic-stop', kind: 'cancel', originalDate: '2026-11-02' };
    await assertSucceeds(ref.set({ ...base, classExceptions: [change], classExceptionsRevision: 1 }));
    await assertFails(ref.set({ ...base, shareWithFriends: true }));
    await assertFails(ref.update({ classExceptions: [] }));
    await assertFails(ref.delete());
    await assertSucceeds(ref.set({ ...base, shareWithFriends: true }, { merge: true }));
    await assertFails(ref.update({ classExceptions: [], classExceptionsRevision: 1 }));
    await assertSucceeds(ref.update({ classExceptions: [], classExceptionsRevision: 2 }));
    await assertFails(ref.set(base));
    await assertSucceeds(ref.update({ classExceptions: [change], classExceptionsRevision: 3 }));
    await assertFails(ref.update({ classExceptions: [], classExceptionsRevision: 2 }));
  });
}


for (const basePath of ['users/synthetic/personalTimetable/current', 'users/synthetic/schools/pu/personalTimetable/current']) {
  test(`separate arrangements survive real legacy full saves and clearing: ${basePath}`, async () => {
    const db = testEnv.authenticatedContext('synthetic').firestore();
    const base = { schoolId: 'pu', courses: [], shareWithFriends: false };
    const ref = db.doc(basePath);
    const changes = db.doc('users/synthetic/schools/pu/personalTimetable/exceptions');
    const stop = { id: 'synthetic-stop', kind: 'cancel', originalDate: '2026-11-02' };
    await assertSucceeds(ref.set({ ...base, classExceptions: [stop], classExceptionsRevision: 1 }));
    const batch = db.batch();
    batch.set(changes, { schoolId: 'pu', classExceptions: [stop], classExceptionsRevision: 1 });
    batch.set(ref, base);
    await assertSucceeds(batch.commit());
    await assertSucceeds(ref.set({ ...base, shareWithFriends: true }));
    assert.deepEqual((await changes.get()).data().classExceptions, [stop]);
    await assertFails(changes.set({ schoolId: 'pu', classExceptions: [] }));
    await assertFails(changes.update({ classExceptions: [], classExceptionsRevision: 1 }));
    await assertFails(changes.delete());
    await assertFails(testEnv.authenticatedContext('other').firestore().doc(changes.path).update({ classExceptions: [], classExceptionsRevision: 2 }));
    await assertSucceeds(changes.update({ classExceptions: [], classExceptionsRevision: 2 }));
    await assertSucceeds(ref.set(base));
    assert.deepEqual((await changes.get()).data().classExceptions, []);
    assert.equal((await changes.get()).data().classExceptionsRevision, 2);
    await assertSucceeds(ref.delete());
    assert.equal((await changes.get()).exists, true);
  });
}


for (const current of ['users/alice/personalTimetable/current', 'users/alice/schools/pu/personalTimetable/current']) {
  test(`separate arrangements follow sharing and accepted school friendships: ${current}`, async () => {
    const path = 'users/alice/schools/pu/personalTimetable/exceptions';
    await seedFirestore(async (db) => {
      for (const uid of ['alice', 'bob', 'carol']) {
        await db.doc(`users/${uid}`).set({ displayName: uid });
        await db.doc(`schools/pu/members/${uid}`).set({ status: 'active', role: 'student' });
      }
      await db.doc('friendships/req_pu_alice_bob').set({ schoolId: 'pu', fromUid: 'alice', toUid: 'bob', status: 'accepted' });
      await db.doc(current).set({ schoolId: 'pu', courses: [], shareWithFriends: true });
      await db.doc(path).set({ schoolId: 'pu', classExceptions: [], classExceptionsRevision: 2 });
    });
    const bob = testEnv.authenticatedContext('bob').firestore();
    const alice = testEnv.authenticatedContext('alice').firestore();
    await assertSucceeds(bob.doc(path).get());
    await assertFails(testEnv.authenticatedContext('carol').firestore().doc(path).get());
    await assertFails(bob.doc(path).update({ classExceptions: [], classExceptionsRevision: 3 }));
    await assertSucceeds(alice.doc(current).update({ shareWithFriends: false }));
    await assertFails(bob.doc(path).get());
    await assertSucceeds(alice.doc(path).get());
    await assertSucceeds(alice.doc(current).update({ shareWithFriends: true }));
    await seedFirestore(async (db) => { await db.doc('schools/pu/members/bob').update({ status: 'revoked' }); });
    await assertFails(bob.doc(path).get());
  });
}

describe('legacy authorization matrix against the PR merge base', () => {
  const { execFileSync, spawnSync } = require('node:child_process');
  const repo = path.resolve(__dirname, '../..');
  // Pin the review baseline so this comparison cannot drift after a merge.
  const baseRules = '40cbb474d2d435a784f5356b08a0984059903d82:backend/firestore/firestore.rules';
  const hasBaseRules = spawnSync('git', ['cat-file', '-e', baseRules], {
    cwd: repo,
    stdio: 'ignore',
  }).status === 0;

  const school = 'schools/matrix-school';
  const group = 'groups/matrix-course';
  const assignment = `${group}/assignments/work`;
  const reviews = `${assignment}/peerReviews`;
  const grades = `${group}/gradebook`;
  const attendance = `${group}/attendanceSessions/meeting`;
  const legacySubmission = 'submissions/matrix-legacy';
  const visiblePost = 'groupPosts/matrix-legacy';
  const hiddenPost = 'groupPosts/matrix-hidden';
  const date = new Date('2026-11-01T00:00:00Z');

  const postStates = [
    ['visible', { status: 'published', published: true }],
    ['archived', { status: 'archived' }],
    ['deleted-status', { status: 'deleted' }],
    ['deleted-flag', { deleted: true }],
    ['deleted-at', { deletedAt: date }],
    ['unpublished-status', { status: 'unpublished' }],
    ['unpublished-flag', { published: false }],
    ['draft', { status: 'draft' }],
    ['scheduled', { status: 'scheduled' }],
    ['pending', { status: 'pending' }],
    ['cancelled', { status: 'cancelled' }],
    ['canceled', { status: 'canceled' }],
    ['empty-status', { status: '' }],
    ['null-status', { status: null }],
    ['missing-status', {}],
    ['empty-publication-fields', { published: '', deleted: '', deletedAt: '' }],
    ['null-publication-fields', { published: null, deleted: null, deletedAt: null }],
  ];
  const ownerShapes = [
    ['missing', {}],
    ['null', { userId: null }],
    ['empty', { userId: '' }],
    ['other', { userId: 'reviewee' }],
    ['self', { userId: 'member' }],
  ];
  const reviewRoles = [
    // Role label, authenticated UID, receipt ID, submitted allowed, draft allowed.
    ['enrolled reviewer', 'member', 'member', true, true],
    ['withdrawn reviewer', 'withdrawn', 'withdrawn', true, true],
    ['reviewer with revoked school eligibility', 'former', 'former', true, true],
    ['enrolled reviewee', 'reviewee', 'member', true, false],
    ['withdrawn reviewee', 'former', 'withdrawn', true, false],
    ['teacher', 'teacher', 'member', true, true],
    ['withdrawn teacher', 'formerTeacher', 'member', false, false],
    ['unrelated enrolled student', 'classmate', 'member', false, false],
    ['outsider', 'outsider', 'member', false, false],
  ];

  async function seed(environment) {
    await environment.withSecurityRulesDisabled(async (context) => {
      const db = context.firestore();
      const batch = db.batch();
      const put = (doc, data) => batch.set(db.doc(doc), data);

      put(group, { schoolId: 'matrix-school', type: 'course' });
      put(assignment, { type: 'assignment', points: 100 });
      for (const uid of ['teacher', 'member', 'admin', 'healthStaff', 'former', 'withdrawn', 'outsider',
        'reviewee', 'classmate', 'formerTeacher']) {
        const staff = ['teacher', 'formerTeacher'].includes(uid);
        put(`users/${uid}`, campusBoundProfile('new-school'));
        put(`${school}/members/${uid}`, {
          status: ['former', 'outsider'].includes(uid) ? 'removed' : 'active',
          role: uid === 'admin' ? 'admin' : staff ? 'editor' : 'student',
        });
        put(`schools/new-school/members/${uid}`, { status: 'active', role: 'student' });
        if (['teacher', 'member', 'former', 'withdrawn', 'reviewee', 'classmate', 'formerTeacher'].includes(uid)) {
          put(`${group}/members/${uid}`, {
            status: ['withdrawn', 'formerTeacher'].includes(uid) ? 'removed' : 'active',
            role: staff ? 'instructor' : 'member',
          });
        }
      }
      put(`${school}/serviceRoles/healthStaff`, { status: 'active', health: true });
      put(`${school}/healthRecords/private`, { userId: 'patient' });
      put(`${school}/healthAppointments/private`, { userId: 'patient' });
      put(`${group}/knowledgeBase/handout`, { type: 'reference', title: 'Handout' });
      put(`${group}/modules/week-one/materials/lesson`, { title: 'Lesson' });
      put(`${group}/quizzes/check`, { title: 'Quiz' });
      put(`${group}/milestones/first`, { title: 'Milestone' });
      put('groupMembers/matrix-member', { groupId: 'matrix-course', userId: 'member' });
      put(`${reviews}/member`, { reviewerId: 'member', submissionOwnerId: 'reviewee', submittedAt: null });
      put('submissions/matrix-reviewee', { userId: 'reviewee', groupId: 'matrix-course', assignmentId: 'work' });
      put(`${assignment}/submissions/member/gradeRevisions/prior-revision`, { revision: 1 });
      put(`${assignment}/submissions/member`, {
        userId: 'member', submittedAt: date, content: 'Answer',
      });
      put(legacySubmission, { userId: 'member', groupId: 'matrix-course', assignmentId: 'work' });
      put(`${grades}/historical`, { userId: 'former', finalScore: 90 });
      put(`${grades}/former`, { finalScore: 85 });
      put(`${grades}/withdrawn`, { userId: 'withdrawn', finalScore: 81 });
      for (const uid of ['member', 'former', 'withdrawn']) {
        put(`${reviews}/feedback-${uid}`, {
          reviewerId: `feedback-${uid}`, submissionOwnerId: uid, submittedAt: date,
        });
      }
      for (const uid of ['withdrawn', 'outsider', 'former', 'neverJoined', 'deletedMembership']) {
        put(`${reviews}/${uid}`, {
          reviewerId: uid === 'neverJoined' ? 'classmate' : uid,
          submissionOwnerId: 'member',
          submittedAt: null,
        });
      }
      put(`${reviews}/unsubmitted`, { submissionOwnerId: 'former', submittedAt: null });

      put(attendance, { schemaVersion: 2 });
      put(`${attendance}/attendanceRecords/member`, { uid: 'member', status: 'present' });
      put(`${attendance}/attendanceCorrections/change`, { studentUid: 'member' });
      put(`${group}/liveSessionSecrets/meeting`, { teacherId: 'teacher' });
      put(`${school}/aiKnowledge/school`, { visibility: 'school' });
      put(`${school}/aiKnowledge/editor`, { visibility: 'restricted' });
      put(`${group}/aiKnowledge/course`, { content: 'Course fragment' });
      put(visiblePost, { groupId: 'matrix-course', authorId: 'teacher' });
      put(hiddenPost, { groupId: 'matrix-course', authorId: 'teacher', published: false });
      put('comments/matrix-legacy', { postId: 'matrix-legacy' });
      put('postLikes/matrix-legacy-own', { userId: 'member', postId: 'matrix-legacy' });
      put('postLikes/matrix-legacy-peer', { userId: 'teacher', postId: 'matrix-legacy' });
      put('postLikes/matrix-hidden', { userId: 'member', postId: 'matrix-hidden' });
      for (const [status, fields] of postStates) {
        const id = `matrix-post-${status}`;
        put(`groupPosts/${id}`, { groupId: 'matrix-course', authorId: 'teacher', ...fields });
        put(`comments/${id}`, { postId: id, createdAt: date });
        put(`postLikes/${id}`, { postId: id, userId: 'member' });
      }
      for (const [shape, fields] of ownerShapes) {
        const scope = `${group}/assignments/owner-${shape}`;
        put(`${scope}/submissions/member`, fields);
        put(`${scope}/peerReviews/member`, {
          ...(Object.hasOwn(fields, 'userId') ? { reviewerId: fields.userId } : {}),
          submissionOwnerId: 'reviewee', submittedAt: date,
        });
        put(`${group}-${shape}/gradebook/member`, fields);
        put(`${attendance}-${shape}`, { schemaVersion: 2 });
        put(`${attendance}-${shape}/attendanceRecords/member`, { uid: 'member', ...fields });
        put(`postLikes/matrix-owner-${shape}`, { postId: 'matrix-legacy', ...fields });
        put(`${school}/cafeterias/matrix/posts/${shape}/likes/member`, fields);
      }
      put(`${group}/assignments/alias-conflict/submissions/member`, { userId: null, studentId: 'reviewee' });
      put(`${group}/assignments/all-conflict/submissions/member`, { userId: 'reviewee', studentId: 'classmate' });
      put(`${group}/assignments/alias-self/submissions/member`, { userId: null, uid: 'member' });
      for (const [state, submittedAt] of [['submitted', date], ['draft', null]]) {
        for (const [reviewerId, submissionOwnerId] of [['member', 'reviewee'], ['withdrawn', 'former'], ['former', 'member']]) {
          put(`${assignment}-${state}/peerReviews/${reviewerId}`, {
            reviewerId, submissionOwnerId, submittedAt, comment: 'My feedback', scores: { rubric: 4 },
          });
        }
      }
      put(`${group}/members/deletedMembership`, { status: 'active', role: 'member' });
      put(`${school}/members/deletedMembership`, { status: 'active' });
      await batch.commit();
      const revoke = db.batch();
      revoke.delete(db.doc(`${group}/members/deletedMembership`));
      revoke.delete(db.doc(`${school}/members/deletedMembership`));
      await revoke.commit();
    });
  }

  const get = (doc) => (db) => db.doc(doc).get({ source: 'server' });
  const set = (doc, data) => (db) => db.doc(doc).set(data);
  const update = (doc, data) => (db) => db.doc(doc).update(data);
  const remove = (doc) => (db) => db.doc(doc).delete();
  const cases = [
    ...ownerShapes.flatMap(([shape]) => {
      const scope = `${group}/assignments/owner-${shape}`;
      const like = `postLikes/matrix-owner-${shape}`;
      return [
        ...[
          ['grade', `${group}-${shape}/gradebook/member`],
          ['submission', `${scope}/submissions/member`],
          ['peer review (reviewerId)', `${scope}/peerReviews/member`],
        ].map(([kind, doc]) => [`${kind} UID-path get with ${shape} owner`, 'member',
          get(doc)]),
        [`attendance UID-path get with ${shape} userId`, 'member',
          get(`${attendance}-${shape}/attendanceRecords/member`)],
        [`like get with ${shape} userId`, 'member', get(like)],
        [`storefront like UID-path get with ${shape} userId`, 'member',
          get(`${school}/cafeterias/matrix/posts/${shape}/likes/member`)],
        [`like delete with ${shape} userId`, 'member', remove(like), shape === 'self'],
      ];
    }),
    ['nested submission ID fallback accepts a conflicting legacy studentId', 'member',
      get(`${group}/assignments/alias-conflict/submissions/member`), true],
    ['nested submission ID fallback accepts conflicting userId and studentId', 'member',
      get(`${group}/assignments/all-conflict/submissions/member`)],
    ['unrelated student cannot read the conflicting nested submission', 'classmate',
      get(`${group}/assignments/all-conflict/submissions/member`), false],
    ['submission fallback accepts the matching legacy uid', 'member',
      get(`${group}/assignments/alias-self/submissions/member`)],
    ...postStates.flatMap(([state]) => {
      const id = `matrix-post-${state}`;
      return [
        ...['groupPosts', 'comments', 'postLikes'].map(collection =>
          [`${collection} get for ${state} post`, 'member', get(`${collection}/${id}`)]),
        [`scoped legacy comment list for ${state} post`, 'member',
          db => db.collection('comments').where('postId', '==', id).orderBy('createdAt').get({ source: 'server' })],
        [`scoped legacy likes list for ${state} post`, 'member',
          db => db.collection('postLikes').where('postId', '==', id).get({ source: 'server' }), false],
      ];
    }),
    ...['groupPosts', 'comments', 'postLikes'].map(collection =>
      [`unfiltered ${collection} list`, 'member', db => db.collection(collection).get({ source: 'server' }), false]),
    ['Mobile falls back to the archived root post and its ordered comments after an empty canonical get', 'teacher', async db => {
      const id = 'matrix-post-archived';
      const canonical = await get(`${group}/posts/${id}`)(db);
      assert.equal(canonical.exists, false);
      const post = await get(`groupPosts/${id}`)(db);
      assert.equal(post.data().status, 'archived');
      const comments = await db.collection('comments').where('postId', '==', id)
        .orderBy('createdAt', 'asc').get({ source: 'server' });
      assert.deepEqual(comments.docs.map(doc => doc.id), [id]);
    }],
    ['Mobile falls back to ordered root comments after a denied canonical list', 'member', async db => {
      const id = 'matrix-post-archived';
      await assertFails(db.collection(`${group}/posts/${id}/comments`)
        .orderBy('createdAt', 'asc').get({ source: 'server' }));
      const comments = await db.collection('comments').where('postId', '==', id)
        .orderBy('createdAt', 'asc').get({ source: 'server' });
      assert.deepEqual(comments.docs.map(doc => doc.id), [id]);
    }],
    ['root post list scoped by document ID', 'member',
      db => db.collection('groupPosts').where(documentId(), '==', 'matrix-post-archived').get({ source: 'server' })],
    ['root post list scoped by groupId', 'member',
      db => db.collection('groupPosts').where('groupId', '==', 'matrix-course').get({ source: 'server' }), false],
    ...reviewRoles.flatMap(([role, uid, id, submitted, draft]) =>
      [['submitted', submitted], ['draft', draft]].map(([state, allowed]) =>
        [`${role} reads ${state} peer review`, uid, get(`${assignment}-${state}/peerReviews/${id}`), allowed])),
    ...['withdrawn', 'former'].flatMap(uid => ['draft', 'submitted'].map(state =>
      [`${uid} edits their ${state} peer review`, uid,
        update(`${assignment}-${state}/peerReviews/${uid}`, { comment: 'Edited' })])),
    ['reviewer first submits with client time', 'member',
      update(`${assignment}-draft/peerReviews/member`, { comment: 'First', submittedAt: date })],
    ['reviewer resubmits with a fresh client time', 'member',
      update(`${assignment}-submitted/peerReviews/member`, { submittedAt: new Date('2026-11-02T00:00:00Z') })],
    ['reviewer updates comment and scores independently of submittedAt', 'member',
      update(`${assignment}-submitted/peerReviews/member`, { comment: 'Edited', scores: { rubric: 5 } })],
    ...['reviewerId', 'submissionOwnerId'].map(field => [
      `reviewer cannot change ${field}`, 'member',
      update(`${assignment}-submitted/peerReviews/member`, { [field]: 'classmate' }), false,
    ]),
    ['cross-school student with active target eligibility reads the course', 'member', get(group)],
    ['cross-school teacher updates course metadata', 'teacher', update(group, { title: 'Course' })],
    ['cross-school teacher updates group membership', 'teacher',
      update(`${group}/members/member`, { displayName: 'Member' })],
    ['cross-school teacher updates legacy group membership', 'teacher',
      update('groupMembers/matrix-member', { displayName: 'Member' })],
    ...['knowledgeBase/handout', 'modules/week-one/materials/lesson', 'quizzes/check', 'milestones/first']
      .map(doc => [`cross-school teacher edits ${doc}`, 'teacher', update(`${group}/${doc}`, { title: 'Edit' })]),
    ['cross-school teacher reads another member’s gradebook row', 'teacher', get(`${grades}/historical`)],
    ['cross-school teacher writes the gradebook', 'teacher', set(`${grades}/new`, { userId: 'member' })],
    ['cross-school teacher reads an audit revision', 'teacher',
      get(`${assignment}/submissions/member/gradeRevisions/prior-revision`)],
    ['cross-school teacher reads another member’s nested submission', 'teacher', get(`${assignment}/submissions/member`)],
    ['cross-school teacher reads another member’s legacy submission', 'teacher', get(legacySubmission)],
    ['cross-school reviewer reads an assigned legacy submission', 'member', get('submissions/matrix-reviewee')],
    ['cross-school reviewer reads their assignment', 'member', get(`${reviews}/member`)],
    ['cross-school reviewer edits their feedback', 'member', update(`${reviews}/member`, { comment: 'Feedback' })],
    ['cross-school teacher assigns a reviewer', 'teacher',
      set(`${reviews}/new`, { reviewerId: 'new', submissionOwnerId: 'member' })],
    ...['admin', 'healthStaff'].flatMap(uid => ['healthRecords', 'healthAppointments'].map(collection =>
      [`cross-school ${uid} reads ${collection}`, uid, get(`${school}/${collection}/private`)])),
    ['other-school account without a target role cannot read a health record', 'outsider',
      get(`${school}/healthRecords/private`), false],
    ['active school member creates a group', 'member',
      set('groups/matrix-created', { schoolId: 'matrix-school', createdBy: 'member' })],
    ['teacher creates course content', 'teacher',
      set(`${group}/modules/new`, { title: 'Module' })],
    ['teacher creates an assignment', 'teacher',
      set(`${group}/assignments/new`, { title: 'Assignment' })],
    ['teacher publishes a grade', 'teacher',
      update(`${assignment}/submissions/member`, {
        gradeScore: 90, gradeFeedback: 'Good work', gradePublished: true,
        gradePublishedBy: 'teacher', gradePublishedAt: serverTimestamp(),
      })],
    ['teacher lists attendance records', 'teacher',
      (db) => db.collection(`${attendance}/attendanceRecords`).get({ source: 'server' })],
    ['teacher reads attendance corrections', 'teacher',
      get(`${attendance}/attendanceCorrections/change`)],
    ['teacher reads their session secret record', 'teacher',
      get(`${group}/liveSessionSecrets/meeting`)],
    ['active member reads private school knowledge', 'member',
      get(`${school}/aiKnowledge/school`)],
    ['active editor reads private school knowledge', 'teacher',
      get(`${school}/aiKnowledge/editor`)],
    ['active member reads private course knowledge', 'member',
      get(`${group}/aiKnowledge/course`)],
    ['active member reads a legacy post', 'member', get(visiblePost)],
    ['active member reads comments on the legacy post', 'member', get('comments/matrix-legacy')],
    ['active member reads their existing legacy like', 'member', get('postLikes/matrix-legacy-own')],
    ['active member reads a peer receipt on the legacy post', 'member', get('postLikes/matrix-legacy-peer')],
    ['active member adds a legacy like', 'member',
      set('postLikes/matrix-new', { userId: 'member', postId: 'matrix-legacy' })],
    ['active member deletes their existing legacy like', 'member', remove('postLikes/matrix-legacy-own')],
    ['transferred owner reads an opaque historical grade row', 'former', get(`${grades}/historical`)],
    ['transferred owner reads a historical grade row without userId', 'former', get(`${grades}/former`)],
    ['transferred owner queries historical grades by userId', 'former',
      (db) => db.collection(grades).where('userId', '==', 'former').get({ source: 'server' })],
    ['withdrawn owner reads a historical grade', 'withdrawn', get(`${grades}/withdrawn`)],
    ['enrolled owner reads released feedback', 'member', get(`${reviews}/feedback-member`)],
    ['transferred owner reads released feedback', 'former', get(`${reviews}/feedback-former`)],
    ['transferred owner queries their released feedback', 'former',
      (db) => db.collection(reviews).where('submissionOwnerId', '==', 'former')
        .where('submittedAt', '>=', date).get({ source: 'server' })],
    ['withdrawn owner reads released feedback', 'withdrawn', get(`${reviews}/feedback-withdrawn`)],
    ['revoked reviewer can read another student’s legacy submission', 'withdrawn',
      get(legacySubmission), true],
    ['revoked reviewer can read the old review assignment', 'withdrawn',
      get(`${reviews}/withdrawn`), true],
    ['revoked reviewer can edit the old review assignment', 'withdrawn',
      update(`${reviews}/withdrawn`, { comment: 'Feedback' }), true],
    ['non-member assigned reviewer can read another student’s legacy submission', 'outsider',
      get(legacySubmission), true],
    ['non-member assigned reviewer can read the review assignment', 'outsider',
      get(`${reviews}/outsider`), true],
    ['non-member assigned reviewer can edit the review assignment', 'outsider',
      update(`${reviews}/outsider`, { comment: 'Feedback' }), true],
    ...['neverJoined', 'deletedMembership', 'former'].map(uid => [
      `${uid} reads legacy submission using only the review receipt`, uid, get(legacySubmission),
    ]),
    ['account without target school eligibility cannot read the course', 'former', get(group), false],
    ['member cannot create a legacy like owned by somebody else', 'member',
      set('postLikes/matrix-forged', { userId: 'teacher', postId: 'matrix-legacy' }), false],
    ['cross-school teacher reads the attendance roster', 'teacher', get(`${attendance}/attendanceRecords/member`)],
    ['member adds their own like to an unpublished legacy post', 'member',
      set('postLikes/matrix-hidden-new', { userId: 'member', postId: 'matrix-hidden' })],
    ['active member deletes their own like on a hidden post', 'member', remove('postLikes/matrix-hidden')],
    ['non-member cannot read a legacy post under either rule set', 'outsider', get(visiblePost), false],
    ['owner cannot read unreleased feedback under either rule set', 'former', get(`${reviews}/unsubmitted`), false],
  ];

  for (const baseline of [true, false]) {
    describe(baseline ? 'merge base' : 'proposed rules', {
      // CI uses shallow checkouts. Always run the proposed rules cases there.
      skip: baseline && !hasBaseRules ? 'Pinned merge-base object unavailable in this checkout' : false,
    }, () => {
      let environment;
      const matrixProjectId = baseline ? 'demo-campus-matrix-base' : 'demo-campus-matrix-pr';
      before(async () => {
        environment = await initializeTestEnvironment({
          projectId: matrixProjectId,
          firestore: {
            rules: baseline ? execFileSync('git', ['show', baseRules], { cwd: repo, encoding: 'utf8' })
              : firestoreRules,
          },
        });
        await environment.clearFirestore();
        await seed(environment);
      });
      after(async () => {
        if (environment) await environment.cleanup();
      });

      test('top-level submission ownership follows the merge-base UID fallback', async () => {
        const doc = 'submissions/member';
        const db = environment.authenticatedContext('member').firestore();
        for (const [shape, fields] of ownerShapes) {
          await environment.withSecurityRulesDisabled(context => context.firestore().doc(doc).set(fields));
          const check = ['missing', 'self'].includes(shape) ? assertSucceeds : assertFails;
          await check(get(doc)(db));
        }
      });

      // Both rulesets run the same cases in order against identical fixtures.
      for (const [name, uid, operation, allowed = true] of cases) {
        test(name, async () => {
          const db = environment.authenticatedContext(uid).firestore();
          await (allowed ? assertSucceeds : assertFails)(operation(db));
        });
      }
    });
  }
});

test('lecture watches accept only owner and active campus with a server-confirmed bounded projection', async () => {
  await seedFirestore(async db => {
    await db.doc('users/alice').set(campusBoundProfile('tw-pu'));
    await db.doc('schools/tw-pu/members/alice').set(campusBoundMembership('tw-pu'));
    await db.doc('users/alice/notifications/marked').set({ read: false, data: { assistantWatch: 'free-lecture' } });
    await db.doc('users/alice/notifications/ordinary').set({ read: false, data: {} });
  });
  const own = testEnv.authenticatedContext('alice').firestore();
  const other = testEnv.authenticatedContext('bob').firestore();
  const path = 'users/alice/lectureWatches/pu';
  const input = { version: 1, enabled: true, schoolId: 'pu', sourceId: 'device-1', weekday: 7,
    startMinute: 480, endMinute: 720, updatedAt: serverTimestamp(),
    availability: { fromDate: '2026-12-05', throughDate: '2026-12-06', days: { '2026-12-06': [480,600] } } };
  await assertSucceeds(own.doc(path).set(input));
  await assertSucceeds(own.doc(path).get());
  await assertFails(other.doc(path).get());
  await assertFails(other.doc(path).set(input));
  await assertFails(own.doc('users/alice/lectureWatches/fcu').set({ ...input, schoolId: 'fcu' }));
  await assertFails(own.doc(path).set({ ...input, updatedAt: new Date(0) }));
  await assertFails(own.doc(path).set({ ...input, weekday: 8 }));
  await assertFails(own.doc(path).set({ ...input, sourceId: 'bad/path' }));
  await assertFails(own.doc(path).set({ ...input, availability: { ...input.availability, courseTitles: ['private'] } }));
  await assertFails(own.doc('users/alice/lectureWatchReceipts/job').set({ state: 'pending', nextPushAt: new Date() }));
  await assertFails(own.doc('users/alice/lectureWatchProgress/pu').set({ last: null }));
  await assertFails(own.doc('_lectureSources/pu/occurrences/fake').set({ startAt: new Date() }));
  await assertFails(own.doc('users/alice/notifications/ordinary').update({ 'data.assistantWatch': 'free-lecture' }));
  await assertSucceeds(own.doc('users/alice/notifications/marked').update({ read: true }));
  await assertFails(own.doc('users/alice/notifications/marked').update({ 'data.announcementId': 'other' }));
  await seedFirestore(db => db.doc('schools/tw-pu/members/alice').update({ status: 'inactive' }));
  await assertFails(own.doc(path).set(input));
  await assertSucceeds(own.doc(path).delete());
});

test('conditional rule IDs bind campus and private account across multiple courses and lecture rules', async () => {
  await seedFirestore(async (db) => {
    await db.doc('users/alice').set(campusBoundProfile('pu'));
    await db.doc('schools/pu/members/alice').set(campusBoundMembership('pu'));
  });
  const own = testEnv.authenticatedContext('alice').firestore(),
    other = testEnv.authenticatedContext('bob').firestore();
  const lecture = {
    version: 1,
    enabled: true,
    schoolId: 'pu',
    sourceId: 'web',
    weekday: 3,
    startMinute: 720,
    endMinute: 1080,
    updatedAt: serverTimestamp(),
    availability: {
      fromDate: '2026-12-05',
      throughDate: '2026-12-09',
      days: { '2026-12-09': [720, 1080] },
    },
  };
  for (const id of ['pu', 'pu~abcdefgh', 'pu~12345678'])
    await assertSucceeds(own.doc('users/alice/lectureWatches/' + id).set(lecture));
  for (const id of ['pu~abc', 'fcu~abcdefgh', 'pu~abcdefgh~again'])
    await assertFails(own.doc('users/alice/lectureWatches/' + id).set(lecture));
  const watch = {
    version: 1,
    enabled: true,
    kind: 'unsubmitted-due-tomorrow',
    schoolId: 'pu',
    updatedAt: serverTimestamp(),
  };
  const path = 'users/alice/assignmentWatches/pu';
  await assertSucceeds(own.doc(path).set(watch));
  await assertFails(other.doc(path).get());
  await assertFails(other.doc(path).set(watch));
  await assertFails(own.doc(path).set({ ...watch, schoolId: 'fcu' }));
  await assertFails(own.doc(path).set({ ...watch, kind: 'all' }));
  await assertFails(own.doc(path).set({ ...watch, updatedAt: new Date(0) }));
  await assertFails(
    own.doc('users/alice/assignmentWatchReceipts/fake').set({ conditionalCreated: true }),
  );
  await assertFails(own.doc('users/alice/notifications/fake').set({ type: 'assignment' }));
  await seedFirestore((db) => db.doc('schools/pu/members/alice').update({ status: 'inactive' }));
  await assertFails(own.doc(path).set(watch));
  await assertSucceeds(own.doc(path).delete());
  await assertSucceeds(own.doc('users/alice/lectureWatches/pu~abcdefgh').delete());
  await assertSucceeds(own.doc('users/alice/lectureWatches/pu').get());
});
