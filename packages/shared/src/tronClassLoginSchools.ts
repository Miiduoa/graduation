import { toPublicSchoolId } from './schoolIds';

/**
 * 可以用 TronClass 帳號密碼登入 nuni 的學校。
 *
 * 每一筆都在 2026-12-14 從 TronClass 官方選校頁（https://az.tronclass.com/login#/）點進該校，
 * 再打開該校 `/login?next=/user/index` 看轉到哪裡確認過：全都是 TronClass 的 Keycloak
 * CAS 登入頁，只有帳號、密碼兩欄，沒有圖片驗證碼。密碼只會送到這裡寫死的
 * `identityOrigin`，登入後只從 `lmsOrigin/api/profile` 讀 TronClass 回傳的身分。
 *
 * 有圖片驗證碼、學校自建 SSO 或新版 OIDC 登入的學校不在這裡，伺服器代登入做不到或還沒驗證。
 * 清單上的學校也要在伺服器設定 `TRONCLASS_LOGIN_SCHOOLS` 列出才會真的開放。
 */
export type TronClassLoginSchool = Readonly<{
  /** 網站的學校代號，和選校、成員資料用的代號相同。 */
  schoolId: string;
  name: string;
  /** 該校 TronClass 網址，也是這個學校登入身分的發行者（issuer）。 */
  lmsOrigin: string;
  /** 該校 TronClass 的 Keycloak 登入主機；密碼只會 POST 到這個主機。 */
  identityOrigin: string;
  /** Keycloak realm，用來辨認登入失敗時被彈回登入頁。 */
  realm: string;
}>;

const SCHOOLS: readonly TronClassLoginSchool[] = Object.freeze([
  { schoolId: 'pu', name: '靜宜大學', lmsOrigin: 'https://tronclass.pu.edu.tw', identityOrigin: 'https://identity.pu.edu.tw', realm: 'pu' },
  { schoolId: 'thu', name: '東海大學', lmsOrigin: 'https://ilearn.thu.edu.tw', identityOrigin: 'https://tcidentity.thu.edu.tw', realm: 'thu' },
  { schoolId: 'nsysu', name: '國立中山大學', lmsOrigin: 'https://elearn.nsysu.edu.tw', identityOrigin: 'https://identity.nsysu.edu.tw', realm: 'nsysu' },
  { schoolId: 'yuntech', name: '國立雲林科技大學', lmsOrigin: 'https://eclass.yuntech.edu.tw', identityOrigin: 'https://identity.yuntech.edu.tw', realm: 'yuntech' },
  { schoolId: 'cyut', name: '朝陽科技大學', lmsOrigin: 'https://tronclass.cyut.edu.tw', identityOrigin: 'https://tcidentity.cyut.edu.tw', realm: 'cyut' },
  { schoolId: 'cgust', name: '長庚科技大學', lmsOrigin: 'https://tronclass.cgust.edu.tw', identityOrigin: 'https://identity.cgust.edu.tw', realm: 'cgust' },
  { schoolId: 'ntut', name: '國立臺北科技大學', lmsOrigin: 'https://ntut.tronclass.com', identityOrigin: 'https://az-identity.tronclass.com', realm: 'platform' },
  { schoolId: 'ncut', name: '國立勤益科技大學', lmsOrigin: 'https://ncut.tronclass.com', identityOrigin: 'https://az-identity.tronclass.com', realm: 'platform' },
].map(school => Object.freeze(school)));

export const PU_TRONCLASS_LOGIN_SCHOOL = SCHOOLS[0]!;

export function listTronClassLoginSchools(): readonly TronClassLoginSchool[] {
  return SCHOOLS;
}

/** 依網站學校代號找；`tw-pu` 這類靜宜別名也會找到靜宜。 */
export function getTronClassLoginSchool(schoolId: unknown): TronClassLoginSchool | null {
  if (typeof schoolId !== 'string') return null;
  const id = toPublicSchoolId(schoolId.trim().toLowerCase());
  return SCHOOLS.find(school => school.schoolId === id) ?? null;
}

/** 已儲存資料上的學校代號是否就是清單上的學校（不接受別名，只比對原樣）。 */
export function isTronClassLoginSchoolId(schoolId: unknown): schoolId is string {
  return typeof schoolId === 'string' && SCHOOLS.some(school => school.schoolId === schoolId);
}

/** 依登入身分的發行者（該校 TronClass 網址）找。 */
export function getTronClassLoginSchoolByIssuer(issuer: unknown): TronClassLoginSchool | null {
  return typeof issuer === 'string' ? SCHOOLS.find(school => school.lmsOrigin === issuer) ?? null : null;
}

/** 網址的 origin 是否正好是清單上某校的 TronClass 網址。 */
export function isTronClassLoginSchoolOrigin(origin: unknown): origin is string {
  return typeof origin === 'string' && SCHOOLS.some(school => school.lmsOrigin === origin);
}

/**
 * 連結是否正好是清單上某校 TronClass 的 `path`（例如 `/course/12/content`）；是的話回傳該校網址。
 * 只接受完全相同的字串，不接受帳號、連接埠、查詢字串或其他網址。
 */
export function tronClassListedOriginOf(href: unknown, path: string): string | null {
  if (typeof href !== 'string' || !path.startsWith('/')) return null;
  return SCHOOLS.find(school => href === `${school.lmsOrigin}${path}`)?.lmsOrigin ?? null;
}

/**
 * 開放 TronClass 登入的學校：靜宜一定開放，伺服器設定可以再加開清單上的其他學校。
 * 沒設定時只有靜宜，和之前一樣；設定裡不在清單上的代號一律忽略，不會因此開放未驗證的學校。
 */
export function enabledTronClassLoginSchoolIds(setting: string | undefined | null): readonly string[] {
  const listed = (setting ?? '').split(',').map(item => item.trim().toLowerCase()).filter(Boolean);
  const wanted = ['pu', ...listed];
  return SCHOOLS.filter(school => wanted.includes(school.schoolId)).map(school => school.schoolId);
}

/**
 * 使用者輸入的 TronClass 帳號只做最基本的檢查：不是空的、不超過長度、沒有空白或控制字元。
 * 每間學校的帳號格式都不同，不拆解成學號，也不拿來判斷身分；身分一律看 TronClass 登入後回傳的資料。
 */
export function normalizeTronClassLoginAccount(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const account = value.trim();
  if (!account || account.length > 128 || /\s/u.test(account)) return null;
  for (const char of account) {
    const code = char.codePointAt(0) ?? 0;
    if (code <= 0x1f || code === 0x7f) return null;
  }
  return account;
}
