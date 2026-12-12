import { resolveSchoolPublicServices } from './schoolPublicServices';

/**
 * 校園健康入口：只列校方公開網頁，不推測個人健康紀錄、預約或檢查結果。
 * 靜宜的分項頁面於 2026-10-08 核對；其他學校只有一個已核對的校方入口。
 */
export type SchoolHealthEntry = {
  id: 'counselling' | 'hospitals' | 'checkup' | 'aed' | 'centre';
  name: string;
  url: string;
  /** 原本放在畫面上的說明，改給讀屏器（AGENTS.md）。 */
  hint: string;
};

export type SchoolHealthDirectory =
  | { kind: 'unsupported' }
  | { kind: 'directory'; schoolId: string; schoolName: string; entries: readonly SchoolHealthEntry[] }
  | { kind: 'single'; schoolId: string; schoolName: string; entry: SchoolHealthEntry; label: string };

const PU_ENTRIES: readonly SchoolHealthEntry[] = [
  { id: 'counselling', name: '諮商申請', url: 'https://osachc.pu.edu.tw/p/412-1067-1754.php?Lang=zh-tw', hint: '開啟校方網頁，依校方流程申請個別諮商' },
  { id: 'hospitals', name: '特約醫院', url: 'https://osachc.pu.edu.tw/p/412-1067-1775.php?Lang=zh-tw', hint: '開啟校方網頁；看診與掛號請向醫療院所確認' },
  { id: 'checkup', name: '學生健康檢查', url: 'https://osachc.pu.edu.tw/p/412-1067-1787.php?Lang=zh-tw', hint: '開啟校方健檢公告；個人結果請向校方查詢' },
  { id: 'aed', name: '校園 AED 位置', url: 'https://osachc.pu.edu.tw/p/412-1067-1797.php?Lang=zh-tw', hint: '開啟校方 AED 分布圖；實際位置以現場為準' },
];

export function resolveSchoolHealthDirectory(schoolId: string | null | undefined): SchoolHealthDirectory {
  const profile = resolveSchoolPublicServices(schoolId ?? null);
  const health = profile?.services.health;
  if (!profile || !health) return { kind: 'unsupported' };
  if (profile.schoolId === 'pu') {
    const centre: SchoolHealthEntry = { id: 'centre', name: '諮商暨健康中心', url: health.url, hint: `開啟${health.label}` };
    return { kind: 'directory', schoolId: profile.schoolId, schoolName: profile.schoolName, entries: [...PU_ENTRIES, centre] };
  }
  return {
    kind: 'single',
    schoolId: profile.schoolId,
    schoolName: profile.schoolName,
    label: health.label,
    entry: { id: 'centre', name: '學校健康服務', url: health.url, hint: `開啟${health.label}` },
  };
}

/** 「開啟位置」只顯示主機名稱。 */
export function healthEntryHost(url: string): string {
  const match = /^https?:\/\/([^/?#]+)/i.exec(url);
  return match ? match[1] : url;
}
