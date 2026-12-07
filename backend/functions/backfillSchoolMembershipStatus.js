'use strict';

/**
 * 補上 schools/{schoolId}/members/{uid} 缺少的 status。
 *
 * 背景：有效 membership 已統一為「status 必須明確為 'active'」
 * （generated/shared/schoolMembership，與 Firestore 規則相同）。
 * 目前所有寫入路徑都會寫 status，但更早寫入的舊文件可能沒有這個欄位；
 * 這些帳號在 Web、functions 原本被視為有效，現在與規則、App 一樣視為無效。
 *
 * 預設只檢視（dry run），不寫入任何資料。加上 --apply 才會寫入，且只補符合條件的文件：
 *   - membership 沒有 status（欄位不存在、null 或空字串）；
 *   - users/{uid} 存在、沒有停用或刪除中；
 *   - 使用者資料仍綁定這間學校（schoolId、primarySchoolId 或 schoolIds）。
 * 其他沒有 status 的文件只列出原因，留給人工判斷；它們在新規則下已是無效。
 * 寫入時會在交易內重讀並重新確認條件。補上 status 會觸發 onSchoolMembershipChanged
 * （重建名錄、校園動態綁定），屬於授權變更，執行前需人工審查。
 *
 * 用法：
 *   node backfillSchoolMembershipStatus.js                 # 只檢視
 *   node backfillSchoolMembershipStatus.js --school pu     # 只檢視一間學校
 *   node backfillSchoolMembershipStatus.js --apply         # 寫入（需人工審查後才執行）
 *   node backfillSchoolMembershipStatus.js --limit 100     # 每間學校最多檢查幾筆
 */

const SOURCE = 'backfillSchoolMembershipStatus';
const CLOSED_ACCOUNT_STATUSES = ['deleted', 'disabled', 'suspended', 'inactive'];
const PAGE_SIZE = 300;

function hasMissingStatus(membership) {
  const status = membership?.status;
  return status === undefined || status === null || status === '';
}

function isClosedProfile(profile) {
  return (
    profile?.accountDeletionInProgress === true ||
    CLOSED_ACCOUNT_STATUSES.includes(String(profile?.status ?? ''))
  );
}

function profileBoundToSchool(profile, schoolId) {
  if (!profile) return false;
  if (profile.schoolId === schoolId || profile.primarySchoolId === schoolId) return true;
  return Array.isArray(profile.schoolIds) && profile.schoolIds.includes(schoolId);
}

/** 純函式：決定一筆 membership 要補 status，或只列出待人工判斷。 */
function classifyMembership({ schoolId, membership, profileExists, profile }) {
  if (!hasMissingStatus(membership)) return { action: 'skip', reason: 'has-status' };
  if (!profileExists) return { action: 'review', reason: 'profile-missing' };
  if (isClosedProfile(profile)) return { action: 'review', reason: 'account-closed' };
  if (!profileBoundToSchool(profile, schoolId)) {
    return { action: 'review', reason: 'profile-not-bound-to-school' };
  }
  return { action: 'activate', reason: 'bound-active-profile' };
}

async function listSchoolRefs(db, onlySchoolId) {
  if (onlySchoolId) return [db.collection('schools').doc(onlySchoolId)];
  // listDocuments 也會列出只有子集合、沒有欄位的學校文件。
  return db.collection('schools').listDocuments();
}

async function* membershipDocs(schoolRef, { FieldPath, limit = 0, pageSize = PAGE_SIZE }) {
  let last = null;
  let seen = 0;
  for (;;) {
    let query = schoolRef.collection('members').orderBy(FieldPath.documentId()).limit(pageSize);
    if (last) query = query.startAfter(last);
    const page = await query.get();
    for (const doc of page.docs) {
      if (limit > 0 && seen >= limit) return;
      seen += 1;
      yield doc;
    }
    if (page.docs.length < pageSize) return;
    last = page.docs[page.docs.length - 1];
  }
}

async function runMembershipStatusBackfill({
  db,
  FieldValue,
  FieldPath,
  apply = false,
  schoolId = null,
  limit = 0,
  pageSize = PAGE_SIZE,
  log = console.log,
}) {
  const summary = { scanned: 0, hasStatus: 0, activate: 0, activated: 0, review: 0, changed: 0 };
  const rows = [];
  for (const schoolRef of await listSchoolRefs(db, schoolId)) {
    for await (const memberDoc of membershipDocs(schoolRef, { FieldPath, limit, pageSize })) {
      summary.scanned += 1;
      const membership = memberDoc.data() || {};
      if (!hasMissingStatus(membership)) {
        summary.hasStatus += 1;
        continue;
      }
      const uid = memberDoc.id;
      const userSnap = await db.collection('users').doc(uid).get();
      const decision = classifyMembership({
        schoolId: schoolRef.id,
        membership,
        profileExists: userSnap.exists,
        profile: userSnap.exists ? userSnap.data() || {} : null,
      });
      const row = { path: memberDoc.ref.path, uid, schoolId: schoolRef.id, ...decision };
      rows.push(row);
      if (decision.action === 'review') {
        summary.review += 1;
        log(`[review] ${row.path} ${decision.reason}`);
        continue;
      }
      summary.activate += 1;
      if (!apply) {
        log(`[dry-run] ${row.path} -> status: 'active'`);
        continue;
      }
      const written = await db.runTransaction(async (tx) => {
        const [freshMember, freshUser] = await tx.getAll(memberDoc.ref, db.collection('users').doc(uid));
        const recheck = classifyMembership({
          schoolId: schoolRef.id,
          membership: freshMember.exists ? freshMember.data() || {} : { status: 'deleted' },
          profileExists: freshUser.exists,
          profile: freshUser.exists ? freshUser.data() || {} : null,
        });
        if (!freshMember.exists || recheck.action !== 'activate') return false;
        tx.update(memberDoc.ref, {
          status: 'active',
          statusBackfilledAt: FieldValue.serverTimestamp(),
          statusBackfillSource: SOURCE,
        });
        return true;
      });
      if (written) {
        summary.activated += 1;
        log(`[apply] ${row.path} -> status: 'active'`);
      } else {
        summary.changed += 1;
        log(`[skip] ${row.path} 在寫入前已變更，未處理`);
      }
    }
  }
  return { summary, rows };
}

function parseArgs(argv) {
  const valueOf = (flag) => {
    const index = argv.indexOf(flag);
    return index >= 0 ? argv[index + 1] : undefined;
  };
  const limit = Number(valueOf('--limit') || 0);
  return {
    apply: argv.includes('--apply'),
    schoolId: valueOf('--school') || null,
    limit: Number.isFinite(limit) && limit > 0 ? limit : 0,
  };
}

async function main(argv = process.argv.slice(2)) {
  const { getApps, initializeApp } = require('firebase-admin/app');
  const { FieldPath, FieldValue, getFirestore } = require('firebase-admin/firestore');
  if (!getApps().length) initializeApp();
  const options = parseArgs(argv);
  console.log(`[${SOURCE}] starting${options.apply ? ' (apply)' : ' (dry-run)'}`);
  const { summary } = await runMembershipStatusBackfill({
    db: getFirestore(),
    FieldValue,
    FieldPath,
    ...options,
  });
  console.log(`[${SOURCE}] completed`, summary);
}

if (require.main === module) {
  main().catch((error) => {
    console.error(`[${SOURCE}] failed`, error);
    process.exitCode = 1;
  });
}

module.exports = {
  classifyMembership,
  hasMissingStatus,
  parseArgs,
  runMembershipStatusBackfill,
};
