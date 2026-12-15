'use strict';

/**
 * 管理員對「自動同步的公告」所做的修改，以及同步時如何保留這些修改。
 *
 * 公告同步每 20 分鐘重抓學校網站（sync.js），文件 ID 由原文網址決定。
 * 管理員在 App／Web 透過 upsertSchoolAnnouncement、deleteSchoolAnnouncement、
 * bulkUpdateSchoolAnnouncements 編輯標題／內文／來源、置頂與刪除。這裡記錄：
 *   - adminOverrides（公告文件上的字串陣列）：管理員改過的來源欄位（title、body、source），
 *     同步之後不再覆寫這些欄位；body 被改過時連 summary 一起保留。
 *   - pinned 只由管理員決定：同步只在第一次建立文件時寫 pinned: false。
 *   - schools/{schoolId}/announcement-tombstones/{announcementId}：管理員刪除自動同步的公告時留下，
 *     同步看到就不再建立同一則公告。
 * 兩者都只由伺服器（Admin SDK）寫入；Firestore 規則不讓用戶端寫公告，
 * tombstone 集合沒有任何規則，用戶端預設無法讀寫。
 */

const ANNOUNCEMENT_TOMBSTONES = 'announcement-tombstones';
const SCRAPE_ORIGIN = 'public_scrape';

/** 管理員表單可改、同步也會寫的欄位，以及各自在比對時的長度上限（與 normalizeSchoolAnnouncementInput 相同）。 */
const ADMIN_EDITABLE_SOURCE_FIELDS = Object.freeze({ title: 160, body: 4000, source: 160 });

function isScrapedAnnouncement(data) {
  return data?.origin === SCRAPE_ORIGIN;
}

function normalized(value, maxLength) {
  return typeof value === 'string' ? value.trim().slice(0, maxLength) : '';
}

/**
 * 管理員編輯一則自動同步的公告時，找出實際改動的來源欄位。
 * 表單會連同沒改的欄位一起送出（例如只切換置頂），所以只記錄值真的不同的欄位。
 */
function adminEditedSourceFields(existing, payload) {
  if (!isScrapedAnnouncement(existing)) return [];
  return Object.entries(ADMIN_EDITABLE_SOURCE_FIELDS)
    .filter(([field]) => Object.prototype.hasOwnProperty.call(payload || {}, field))
    .filter(([field, maxLength]) => normalized(payload[field], maxLength) !== normalized(existing[field], maxLength))
    .map(([field]) => field);
}

function adminOverrideSet(data) {
  const list = Array.isArray(data?.adminOverrides) ? data.adminOverrides : [];
  return new Set(list.filter((field) => Object.prototype.hasOwnProperty.call(ADMIN_EDITABLE_SOURCE_FIELDS, field)));
}

/**
 * 同步更新既有公告時要寫的欄位：只寫來源欄位，跳過管理員改過的欄位，不碰 pinned。
 */
function sourceFieldsForExistingAnnouncement(sourceFields, existing) {
  const overrides = adminOverrideSet(existing);
  const update = { ...sourceFields };
  delete update.pinned;
  for (const field of overrides) delete update[field];
  if (overrides.has('body')) delete update.summary;
  const decision = existing?.moderationDecision;
  if (decision === 'hide' || decision === 'reject') delete update.visible;
  return update;
}

function tombstonesCol(db, schoolId) {
  return db.collection('schools').doc(schoolId).collection(ANNOUNCEMENT_TOMBSTONES);
}

/**
 * 刪除公告；自動同步來的公告同時留下 tombstone，避免下一輪同步重新建立。
 * 每批在同一個交易內讀取、留 tombstone、刪除，和同步的交易互相排序。
 */
async function deleteAnnouncementsWithTombstones(db, { schoolId, announcementIds, actorUid, FieldValue, chunkSize = 200 }) {
  const announcements = db.collection('schools').doc(schoolId).collection('announcements');
  let tombstoned = 0;
  for (let index = 0; index < announcementIds.length; index += chunkSize) {
    const ids = announcementIds.slice(index, index + chunkSize);
    tombstoned += await db.runTransaction(async (tx) => {
      const refs = ids.map((id) => announcements.doc(id));
      const snaps = await tx.getAll(...refs);
      let count = 0;
      snaps.forEach((snap, position) => {
        const data = snap.exists ? snap.data() || {} : null;
        if (data && isScrapedAnnouncement(data)) {
          tx.set(tombstonesCol(db, schoolId).doc(ids[position]), {
            schoolId,
            announcementId: ids[position],
            sourceId: typeof data.sourceId === 'string' ? data.sourceId : null,
            originalUrl: typeof data.originalUrl === 'string' ? data.originalUrl : null,
            deletedBy: actorUid,
            deletedAt: FieldValue.serverTimestamp(),
          });
          count += 1;
        }
        tx.delete(refs[position]);
      });
      return count;
    });
  }
  return { deleted: announcementIds.length, tombstoned };
}

module.exports = {
  ANNOUNCEMENT_TOMBSTONES,
  ADMIN_EDITABLE_SOURCE_FIELDS,
  adminEditedSourceFields,
  adminOverrideSet,
  deleteAnnouncementsWithTombstones,
  isScrapedAnnouncement,
  sourceFieldsForExistingAnnouncement,
  tombstonesCol,
};
