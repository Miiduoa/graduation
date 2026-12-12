'use client';

import { useLayoutEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { Button } from '@/components/ui/Button';
import { Select, Textarea, Input } from '@/components/ui/Input';
import { POLICY_VERSION, SUPPORT_EMAIL } from '@/lib/legal';
import {
  preparePrivacyRequest,
  PRIVACY_REQUEST_DETAIL_LIMIT,
  PRIVACY_REQUEST_RIGHTS,
  PRIVACY_REQUEST_SCOPES,
  type PrivacyRequestDraft,
  type PrivacyRequestInput,
} from '@/lib/privacyRequest';
import styles from './requests.module.css';

const EMPTY_REQUEST: PrivacyRequestInput = {
  right: '',
  scope: '',
  detail: '',
  noticeAcknowledged: false,
  draftUnderstood: false,
};

export function PrivacyRequestForm({
  initialRequest,
}: {
  initialRequest?: Pick<PrivacyRequestInput, 'right' | 'scope'>;
}) {
  const [request, setRequest] = useState<PrivacyRequestInput>(() => ({
    ...EMPTY_REQUEST,
    right: initialRequest?.right ?? '',
    scope: initialRequest?.scope ?? '',
  }));
  const [draft, setDraft] = useState<PrivacyRequestDraft | null>(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const requestField = useRef<HTMLSelectElement>(null);
  const draftHeading = useRef<HTMLHeadingElement>(null);
  const draftField = useRef<HTMLTextAreaElement>(null);
  const revision = useRef(0);
  const returningToEdit = useRef(false);

  useLayoutEffect(() => {
    if (draft) draftHeading.current?.focus();
    else if (returningToEdit.current) {
      returningToEdit.current = false;
      requestField.current?.focus();
    }
  }, [draft]);

  function update<K extends keyof PrivacyRequestInput>(key: K, value: PrivacyRequestInput[K]) {
    revision.current += 1;
    setRequest((current) => ({ ...current, [key]: value }));
    setDraft(null);
    setError('');
    setNotice('');
  }

  async function copyDraft() {
    if (!draft) return;
    const copiedRevision = revision.current;
    try {
      if (!navigator.clipboard?.writeText) throw new Error('clipboard unavailable');
      await navigator.clipboard.writeText(draft.text);
      if (revision.current !== copiedRevision) return;
      setNotice('草稿已複製；請貼到郵件程式，核對後自行寄出。申請尚未送出。');
    } catch {
      if (revision.current !== copiedRevision) return;
      draftField.current?.focus();
      draftField.current?.select();
      setNotice('無法自動複製，已選取下方草稿。請使用複製指令或長按選取，再貼到郵件程式寄出。');
    }
  }

  function clearRequest() {
    revision.current += 1;
    setRequest(EMPTY_REQUEST);
    setDraft(null);
    setError('');
    setNotice('已清空這個頁面的內容。');
    requestField.current?.focus();
  }

  return (
    <div className={styles.page}>
      <ol className={styles.srOnly} aria-label="申請步驟">
        <li aria-current={draft ? undefined : 'step'}>填寫申請內容</li>
        <li aria-current={draft ? 'step' : undefined}>核對申請信</li>
        <li>到郵件程式自行寄出</li>
      </ol>
      <section aria-labelledby="request-notice-title" className={styles.notice}>
        <h2 id="request-notice-title">這封信會怎麼使用</h2>
        <p>
          表單內容只留在目前瀏覽器頁面，未送到 nuni 伺服器。開啟郵件草稿後，內容會交給你選用的郵件程式；
          只有你自行寄出，nuni 團隊才會收到申請，並用來聯絡、核對本人與處理你選擇的事項。
        </p>
        <p>
          請用原本登入 nuni 的信箱寄出。不用先填完整生日、電話、身分證號或上傳證件，也不要提供密碼。
          如需補充身分核對資料，會再告知必要範圍。
        </p>
        <p>
          你也可以不使用表單，直接寄至 <a href={`mailto:${SUPPORT_EMAIL}`}>{SUPPORT_EMAIL}</a>。
          完整說明請見 <Link href="/privacy">隱私權政策</Link> 與 <Link href="/terms">服務條款</Link>。
        </p>
        <p className={styles.secondary}>告知版本：{POLICY_VERSION}</p>
      </section>
      <form
        className={styles.form}
        hidden={Boolean(draft)}
        aria-label="準備個人資料申請信"
        aria-describedby={error ? 'request-error' : undefined}
        onSubmit={(event) => {
          event.preventDefault();
          revision.current += 1;
          const result = preparePrivacyRequest(request);
          if (!result.ok) {
            setError(result.error);
            setDraft(null);
            return;
          }
          setError('');
          setDraft(result.draft);
          setNotice('草稿已準備好，申請尚未送出。');
        }}
      >
        <section className={styles.card} aria-labelledby="request-content-title">
          <h2 id="request-content-title">申請內容</h2>
          <Select
            ref={requestField}
            label="申請事項"
            required
            value={request.right}
            options={[{ value: '', label: '請選擇' }, ...PRIVACY_REQUEST_RIGHTS]}
            onChange={(event) => update('right', event.target.value)}
          />
          <Select
            label="資料範圍"
            required
            value={request.scope}
            options={[{ value: '', label: '請選擇' }, ...PRIVACY_REQUEST_SCOPES]}
            onChange={(event) => update('scope', event.target.value)}
          />
          <Textarea
            label="補充說明（選填）"
            rows={3}
            maxLength={PRIVACY_REQUEST_DETAIL_LIMIT}
            value={request.detail}
            onChange={(event) => update('detail', event.target.value)}
            aria-describedby="request-detail-limit"
          />
          <p id="request-detail-limit" className={styles.secondary}>
            最多 {PRIVACY_REQUEST_DETAIL_LIMIT}{' '}
            字。說明需要更正或處理的內容即可；不要填與申請無關的個資。
          </p>
          {request.right === 'delete' && (
            <p className={styles.scopeNotice}>
              刪除範圍會先核對。nuni 無法刪除你的 Google、學校或 TronClass
              帳號；共同內容、交易紀錄或依法需要保留的部分，會另行說明處理方式。
              請先保存需要的內容。<Link href="/account-deletion">查看帳號刪除方式</Link>
            </p>
          )}
        </section>
        <section className={styles.card} aria-labelledby="request-confirm-title">
          <h2 id="request-confirm-title">確認</h2>
          <label className={styles.check}>
            <input
              type="checkbox"
              required
              checked={request.noticeAcknowledged}
              onChange={(event) => update('noticeAcknowledged', event.target.checked)}
            />
            <span>我已閱讀上方本次申請的資料使用告知。</span>
          </label>
          <label className={styles.check}>
            <input
              type="checkbox"
              required
              checked={request.draftUnderstood}
              onChange={(event) => update('draftUnderstood', event.target.checked)}
            />
            <span>我了解這裡只準備草稿，需由我自行寄出，才會提出申請。</span>
          </label>
          {error && (
            <p id="request-error" role="alert" className={styles.error}>
              {error}
            </p>
          )}
          <Button variant="primary" type="submit" fullWidth>
            準備申請信件
          </Button>
          <Button variant="outline" type="button" fullWidth onClick={clearRequest}>
            清空內容
          </Button>
        </section>
      </form>
      <p className={styles.status} role="status" aria-live="polite">
        {notice}
      </p>
      {draft && (
        <div className={styles.preview}>
          <section className={styles.card} aria-labelledby="request-draft-title">
            <h2 ref={draftHeading} id="request-draft-title" tabIndex={-1}>
              核對申請信件
            </h2>
            <h2 className={styles.srOnly}>核對你的申請信</h2>
            <p className={styles.draftState}>申請尚未送出</p>
            <p>請確認事項與範圍。確認後可開啟郵件草稿，或複製到你慣用的郵件程式，再用原登入信箱自行寄出。</p>
            <dl className={styles.values}>
              <div>
                <dt>收件人</dt>
                <dd>
                  <bdi>{draft.recipient}</bdi>
                </dd>
              </div>
            </dl>
            <Input label="主旨" readOnly value={draft.subject} />
            <Textarea
              label="可複製的申請草稿"
              ref={draftField}
              readOnly
              value={draft.text}
              rows={10}
            />
          </section>
          <section className={styles.card} aria-label="交接到郵件">
            <h2>交接到郵件</h2>
            <a
              className={`btn primary ${styles.mailLink}`}
              href={draft.mailto}
              onClick={() =>
                setNotice(
                  '已嘗試開啟郵件程式，申請尚未送出。請核對草稿後自行寄送；若沒有開啟，請複製內容。',
                )
              }
            >
              開啟郵件草稿
            </a>
            <Button variant="outline" type="button" fullWidth onClick={() => void copyDraft()}>
              複製申請草稿
            </Button>
            <Button
              variant="outline"
              type="button"
              fullWidth
              onClick={() => {
                revision.current += 1;
                setDraft(null);
                setError('');
                setNotice('內容已保留。修改後請再準備申請信件。');
                returningToEdit.current = true;
              }}
            >
              返回修改
            </Button>
          </section>
        </div>
      )}
    </div>
  );
}
