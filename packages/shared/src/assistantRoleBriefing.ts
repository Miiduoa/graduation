import type { AssistantRoleProfileId } from './assistantRoleProfiles';

/** A bounded read request, not a role grant, priority score or work execution. */
export type AssistantRoleBriefing = {
  readonly profileId: AssistantRoleProfileId;
  readonly title: string;
  readonly request: string;
  readonly scopeNote: string;
};

export const ASSISTANT_ROLE_BRIEFING_PROMPT = '整理今天的工作';

const personalTime = '查今天課表，查今天個人行程';
const briefings: Readonly<Record<AssistantRoleProfileId, AssistantRoleBriefing>> = Object.freeze({
  student: Object.freeze({
    profileId: 'student',
    title: '今天的課業與行程',
    request: `查我的待繳，${personalTime}`,
    scopeNote: '範圍：本人 nuni 課程的近期待繳作業與測驗、查詢日已同步課表及個人行程。TronClass 課務及未同步裝置資料需另查；本次不含全部歷史作業。',
  }),
  teacher: Object.freeze({
    profileId: 'teacher',
    title: '今天的教學工作',
    request: `查我的待批改作業，${personalTime}`,
    scopeNote: '範圍：已授權授課課程的目前待批份數，以及本人的查詢日課表與個人行程。待批不限定查詢日到期；實際批改仍在課程工作區處理。',
  }),
  merchant: Object.freeze({
    profileId: 'merchant',
    title: '今天的門市工作',
    request: `查我的門市營運概況，${personalTime}`,
    scopeNote: '範圍：本人已授權門市的目前訂單與當班概況，以及本人的查詢日課表與個人行程。個人時間不代表員工班表；接單、退款與交班仍在門市工作區處理。',
  }),
  club: Object.freeze({
    profileId: 'club',
    title: '今天的社團工作',
    request: `查我管理的社團動態，${personalTime}`,
    scopeNote: '範圍：本人實際管理社團的近期可見動態，以及本人的查詢日課表與個人行程。動態不等於未完成任務；活動發布與成員管理仍在社團工作區處理。',
  }),
  school: Object.freeze({
    profileId: 'school',
    title: '今天的校務安排',
    request: `查校園公告，${personalTime}`,
    scopeNote: '範圍：所選校園的公開公告，以及本人的查詢日課表與個人行程；尚未讀取行政案件或全校待辦，行政核閱仍在原服務頁處理。',
  }),
  platform: Object.freeze({
    profileId: 'platform',
    title: '今天的維運安排',
    request: `查學校資訊，${personalTime}`,
    scopeNote: '範圍：所選學校的公開資訊，以及本人的查詢日課表與個人行程；尚未讀取平台私有營運、待審核清單或全站異常，維運處置仍在管理工作區處理。',
  }),
});

/** Match complete, present-day briefing requests only. Source adapters retain
 * account, school and resource authorization; no caller text becomes a tool,
 * date, role or action. Other people, filters and extra clauses stay unconsumed. */
export function resolveAssistantRoleBriefing(profileId: unknown, question: unknown): AssistantRoleBriefing | null {
  if (typeof profileId !== 'string' || !Object.hasOwn(briefings, profileId) ||
      typeof question !== 'string' || !question.trim() || question.length > 120 ||
      /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u.test(question)) return null;
  const text = question.normalize('NFKC').trim().replace(/[。.!！?？]+$/u, '').replace(/\s+/gu, '');
  const match = /^(?:(?:請|麻煩)(?:你)?)?(?:幫我|替我)?(?:今天我該先處理什麼|今天我該做什麼|整理今天的工作|整理今天要做的事|今天有哪些待辦|我今天有哪些待辦)$/u.test(text);
  return match ? briefings[profileId as AssistantRoleProfileId] : null;
}
