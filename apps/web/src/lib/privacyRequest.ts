import { POLICY_VERSION, SUPPORT_EMAIL } from './legal';

export const PRIVACY_REQUEST_RIGHTS = [
  { value: 'access', label: '查詢或閱覽個人資料' },
  { value: 'copy', label: '取得個人資料複製本' },
  { value: 'correct', label: '補充或更正個人資料' },
  { value: 'stop', label: '停止蒐集、處理或利用' },
  { value: 'delete', label: '刪除個人資料或帳號' },
  { value: 'marketing', label: '停止使用我的資料行銷' },
] as const;

export const PRIVACY_REQUEST_SCOPES = [
  { value: 'account', label: '帳號與個人檔案' },
  { value: 'school', label: '學校連線與匯入課務' },
  { value: 'assistant', label: '助理對話、檔案與任務紀錄' },
  { value: 'social', label: '社群、訊息與共同內容' },
  { value: 'all', label: '我在 nuni 的全部個人資料' },
  { value: 'other', label: '其他或尚不確定的範圍' },
] as const;

export const PRIVACY_REQUEST_DETAIL_LIMIT = 500;

export type PrivacyRequestInput = {
  right: string;
  scope: string;
  detail: string;
  noticeAcknowledged: boolean;
  draftUnderstood: boolean;
};

export type PrivacyRequestPreset = Pick<PrivacyRequestInput, 'right' | 'scope'>;

/** An entry link may suggest a task, never consent, personal data or submission. */
export function getPrivacyRequestPreset(params: {
  right?: string | string[];
  scope?: string | string[];
}): PrivacyRequestPreset {
  return {
    right:
      typeof params.right === 'string' &&
      PRIVACY_REQUEST_RIGHTS.some((item) => item.value === params.right)
        ? params.right
        : '',
    scope:
      typeof params.scope === 'string' &&
      PRIVACY_REQUEST_SCOPES.some((item) => item.value === params.scope)
        ? params.scope
        : '',
  };
}

export type PrivacyRequestDraft = {
  recipient: string;
  subject: string;
  body: string;
  text: string;
  mailto: string;
};

export type PrivacyRequestResult =
  | { ok: true; draft: PrivacyRequestDraft }
  | { ok: false; error: string };

/** Pure, local-only preparation. No account identifiers, requests or persistence. */
export function preparePrivacyRequest(input: PrivacyRequestInput): PrivacyRequestResult {
  const right = PRIVACY_REQUEST_RIGHTS.find((item) => item.value === input.right);
  const scope = PRIVACY_REQUEST_SCOPES.find((item) => item.value === input.scope);
  if (!right || !scope) return { ok: false, error: '請選擇申請事項與資料範圍。' };
  if (input.noticeAcknowledged !== true || input.draftUnderstood !== true) {
    return { ok: false, error: '請先閱讀本次資料使用告知，並確認信件需要由你自行寄出。' };
  }
  if (typeof input.detail !== 'string' || input.detail.length > PRIVACY_REQUEST_DETAIL_LIMIT) {
    return { ok: false, error: `補充說明請保持在 ${PRIVACY_REQUEST_DETAIL_LIMIT} 字以內。` };
  }
  if (
    [...input.detail].some((character) => {
      const code = character.charCodeAt(0);
      return (code < 32 && code !== 9 && code !== 10 && code !== 13) || code === 127;
    })
  ) {
    return { ok: false, error: '補充說明包含無法用於信件的控制字元，請移除後再試。' };
  }
  const detail = input.detail.trim().replace(/\r\n?/g, '\n');
  const subject = `nuni 個人資料申請：${right.label}`;
  const body = [
    '您好，我希望提出以下個人資料申請：',
    '',
    `申請事項：${right.label}`,
    `資料範圍：${scope.label}`,
    ...(detail ? ['', '補充說明：', detail] : []),
    '',
    '請告知受理與後續處理方式；如需核對身分，請告知處理此申請所必要的資訊。',
    `我已閱讀本次資料使用告知（版本 ${POLICY_VERSION}）。`,
  ].join('\n');
  let mailto: string;
  try {
    mailto = `mailto:${SUPPORT_EMAIL}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`;
  } catch {
    return { ok: false, error: '補充說明含有無法轉換的文字，請重新輸入後再試。' };
  }
  return {
    ok: true,
    draft: {
      recipient: SUPPORT_EMAIL,
      subject,
      body,
      text: `收件人：${SUPPORT_EMAIL}\n主旨：${subject}\n\n${body}`,
      mailto,
    },
  };
}
