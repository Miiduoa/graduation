import { describe, expect, it } from 'vitest';
import { POLICY_VERSION, SUPPORT_EMAIL } from './legal';
import { preparePrivacyRequest, PRIVACY_REQUEST_RIGHTS, type PrivacyRequestInput } from './privacyRequest';

const request: PrivacyRequestInput = {
  right: 'delete', scope: 'account', detail: '', noticeAcknowledged: true, draftUnderstood: true,
};

describe('local privacy request preparation', () => {
  it.each(PRIVACY_REQUEST_RIGHTS)('prepares the requested $value right without asking for identifiers', (right) => {
    const result = preparePrivacyRequest({ ...request, right: right.value });
    expect(result.ok).toBe(true);
    if (!result.ok) throw new Error(result.error);
    expect(result.draft.recipient).toBe(SUPPORT_EMAIL);
    expect(result.draft.body).toContain(right.label);
    expect(result.draft.body).toContain(POLICY_VERSION);
    expect(result.draft.body).not.toMatch(/生日：|身分證：|電話：|密碼：/u);
  });

  it.each([
    { right: '' }, { right: 'unknown' }, { scope: '' }, { scope: 'unknown' },
    { noticeAcknowledged: false }, { draftUnderstood: false },
    { detail: 'a'.repeat(501) }, { detail: 'private\u0000data' }, { detail: '\ud800' },
  ])('refuses an incomplete or invalid request: %j', (invalid) => {
    expect(preparePrivacyRequest({ ...request, ...invalid }).ok).toBe(false);
  });

  it('encodes user text only as the mail body, without adding recipients or headers', () => {
    const detail = '課程 A&B？\nBcc: stranger@example.test\r\n請更正：顧同學 🙂';
    const result = preparePrivacyRequest({ ...request, right: 'correct', detail });
    if (!result.ok) throw new Error(result.error);
    const mail = new URL(result.draft.mailto);
    expect(mail.protocol).toBe('mailto:');
    expect(mail.pathname).toBe(SUPPORT_EMAIL);
    expect([...mail.searchParams.keys()]).toEqual(['subject', 'body']);
    expect(mail.searchParams.get('subject')).toBe('nuni 個人資料申請：補充或更正個人資料');
    expect(mail.searchParams.get('body')).toBe(result.draft.body);
    expect(result.draft.body).toContain('課程 A&B？\nBcc: stranger@example.test\n請更正：顧同學 🙂');
  });
});
