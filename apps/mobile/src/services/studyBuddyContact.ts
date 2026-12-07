import { prepareDmConversation, type DmPeer } from './dmConversations';
import { UNNAMED_CLASSMATE, type BuddyMatch } from './studyBuddyEngine';

export type BuddyContactAccess =
  | { allowed: true; peer: DmPeer }
  | { allowed: false; reason: string };

/** 對話畫面（訊息 › Chat）的路由參數。 */
export type BuddyChatRoute = { peerId: string; conversationId?: string };

/** 同校成員搜尋（訊息 › FriendSearch）的路由參數。 */
export type BuddyMemberSearchRoute = { initialQuery: string };

/** 搜尋框的字數上限（同 FriendSearchScreen 的輸入框）。 */
const MEMBER_SEARCH_MAX_LENGTH = 128;

/**
 * 「聯絡學伴」能不能開啟私訊，以及不能時要告訴使用者的原因。
 * 配對資料必須帶有 App 帳號 uid：名冊編號與示範資料都不是私訊對象。
 * 登入狀態、校籍與對象格式仍由私訊服務檢查，這裡不重複判斷。
 */
export function buddyContactAccess(
  match: Pick<BuddyMatch, 'accountUid' | 'isSample'>,
  viewer: { uid?: string | null; schoolId?: string | null },
): BuddyContactAccess {
  if (match.isSample) {
    return { allowed: false, reason: '這是示範配對，不是實際同學，無法傳訊息。' };
  }
  if (!match.accountUid) {
    return {
      allowed: false,
      reason: '課程名冊沒有這位同學的 App 帳號，所以不能從這裡直接傳訊息。',
    };
  }
  if (!viewer.uid) return { allowed: false, reason: '登入後才能傳訊息給學伴。' };
  if (!viewer.schoolId) return { allowed: false, reason: '尚未確認所屬學校，無法開啟私訊。' };
  if (match.accountUid === viewer.uid) return { allowed: false, reason: '這是你自己的帳號。' };
  return {
    allowed: true,
    peer: { viewerUid: viewer.uid, schoolId: viewer.schoolId, peerUid: match.accountUid },
  };
}

/**
 * 名冊同學沒有 App 帳號可對應時，改讓使用者到同校成員搜尋用名字找人。
 * 搜尋只列出允許被搜尋的同校成員，是不是同一個人由使用者自己確認，
 * 這裡不拿名冊編號或姓名替他認定帳號。示範資料與沒有姓名的同學沒有可找的對象。
 */
export function buddyMemberSearchRoute(
  match: Pick<BuddyMatch, 'accountUid' | 'isSample' | 'displayName'>,
): BuddyMemberSearchRoute | null {
  if (match.isSample || match.accountUid) return null;
  const name = match.displayName.trim().slice(0, MEMBER_SEARCH_MAX_LENGTH);
  if (!name || name === UNNAMED_CLASSMATE) return null;
  return { initialQuery: name };
}

/**
 * 向私訊服務確認與這位學伴的對話。已有對話就帶著對話 id 進入；
 * 還沒有的話只帶對象，對話畫面會在送出第一則訊息時依既有規則建立。
 */
export async function resolveBuddyChatRoute(
  peer: DmPeer,
  signal: AbortSignal,
): Promise<BuddyChatRoute> {
  const prepared = await prepareDmConversation(peer, signal);
  return prepared.exists
    ? { peerId: prepared.peerUid, conversationId: prepared.conversationId }
    : { peerId: prepared.peerUid };
}

/** 私訊服務拒絕與連線失敗分開說明；兩者都可以再試一次。 */
export function buddyContactFailureMessage(error: unknown): string {
  const code = String((error as { code?: unknown } | null)?.code ?? '');
  return code.endsWith('permission-denied') || code.endsWith('unauthenticated')
    ? '目前無法與這位同學開啟私訊，請確認登入帳號與所屬學校。'
    : '暫時無法開啟對話，請檢查網路後再試一次。';
}
