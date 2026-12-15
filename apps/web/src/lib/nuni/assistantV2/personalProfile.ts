import { findSchoolById } from '@campus/shared/src/schools';

/** A projection of the current person's verified school profile, never an authority grant. */
export type PersonalProfileRead = {
  source: 'tronclass';
  schoolId: string;
  checkedAt: string;
  status: 'ready' | 'unavailable';
  reason?: 'not_connected' | 'permission_required' | 'unsupported_school' | 'source_unavailable';
  fields?: {
    name: string | null;
    studentId: string | null;
    department: string | null;
    yearLevel: string | null;
    className: string | null;
    program: string | null;
    role: 'student' | 'teacher' | 'unknown';
  };
};

/** Whole self-profile questions only; a mention in another task must not swallow that task. */
export function isPersonalProfileQuestion(question: string): boolean {
  if (typeof question !== 'string' || question.length > 240 ||
      /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}「」『』“”"`]/u.test(question)) return false;
  const text = question.normalize('NFKC').replace(/[\s？?。！!，,、]/gu, '');
  if (/不要|不用|別|假設|例如|翻譯|修改|更改|刪除|新增|同學|老師的|他的|她的|別人|其他人/.test(text)) return false;
  if (/^(?:請問|你知道|你記得|告訴我|幫我查)?我(?:是誰|叫什麼(?:名字)?|是幾年級|讀什麼(?:系|科系)|在哪個(?:班|系|學校))(?:嗎|呢)?$/.test(text)) return true;
  const prefix = /^(?:(?:請問|麻煩|請|幫我|替我|你知道|你記得|我想知道|告訴我|查詢|查看|查一下|看一下|列出|看看|查|看))*我的?/;
  const match = prefix.exec(text);
  if (!match) return false;
  const rest = text.slice(match[0].length).replace(/(?:是什麼|是多少|有哪些|是|什麼|多少|嗎|呢)$/u, '');
  return /^(?:個人資料|個人檔案|校籍資料|學校資料|姓名|名字|學號|科系|系所|年級|班級|學程|身分|身份|學校)(?:(?:和|與|及)?(?:姓名|名字|學號|科系|系所|年級|班級|學程|身分|身份|學校))*$/.test(rest);
}

/** Tool retrieval may consume an explicit self-profile clause without
 * intercepting the other tasks. This never changes the current account. */
export function hasPersonalProfileRequest(question: string): boolean {
  if (typeof question !== 'string' || question.length > 1000 ||
      /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}「」『』“”"`]|假設|例如|翻譯/u.test(question)) return false;
  return question.normalize('NFKC').split(/[，,；;。！？!?]|(?:然後|接著|順便|並且|另外|以及|也幫我|並幫我|再幫我|並)|(?:和|與)(?=\s*(?:查|看|幫我|未交|待繳|公車|作業|課表|行程))/u)
    .some(clause => isPersonalProfileQuestion(clause.trim().replace(/^(?:還有|也想知道|先|再|也|順便)/, '')));
}

const clean = (value: unknown): string | null => typeof value === 'string'
  ? value.replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, ' ').trim().slice(0, 120) || null : null;

export function formatPersonalProfile(read: PersonalProfileRead): string {
  if (read.status !== 'ready' || !read.fields) {
    const reason = read.reason === 'not_connected' ? '目前沒有有效的學校連線，請先連接你的學校帳號。'
      : read.reason === 'permission_required' ? '請先在助理權限開啟 TronClass 課程資料讀取，再查詢自己的校籍資料。'
      : read.reason === 'unsupported_school' ? '目前選取校園尚未接通助理的個人校籍資料來源。'
      : '目前無法核對學校個人資料，請稍後再查詢。';
    return reason;
  }
  const fields = read.fields;
  const items: Array<[string, unknown]> = [
    ['學校', findSchoolById(read.schoolId)?.name],
    ['姓名', fields.name], ['學號', fields.studentId], ['系所', fields.department],
    ['年級', fields.yearLevel], ['班級', fields.className], ['學程', fields.program],
    ['身分', fields.role === 'student' ? '學生' : fields.role === 'teacher' ? '教師' : null],
  ];
  return ['學校目前提供的個人資料：', ...items.map(([label, value]) =>
    `${label}：${clean(value) ?? '學校尚未提供'}`)].join('\n');
}
