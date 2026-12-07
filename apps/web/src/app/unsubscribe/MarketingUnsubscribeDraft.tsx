'use client';

import { useId, useRef, useState } from 'react';
import { SUPPORT_EMAIL } from '@/lib/legal';
import styles from './unsubscribe.module.css';

const subject = 'nuni 行銷訊息退訂';
const body = '您好，請停止使用這個寄件信箱及對應個人資料寄送 nuni 行銷訊息。請回覆處理結果，謝謝。';
const draft = `收件人：${SUPPORT_EMAIL}\n主旨：${subject}\n\n${body}`;
const mailto = `mailto:${SUPPORT_EMAIL}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`;

export function MarketingUnsubscribeDraft() {
  const helpId = useId();
  const draftField = useRef<HTMLTextAreaElement>(null);
  const [notice, setNotice] = useState('');

  async function copyDraft() {
    try {
      if (!navigator.clipboard?.writeText) throw new Error('clipboard unavailable');
      await navigator.clipboard.writeText(draft);
      setNotice('退訂信已複製。請貼到郵件程式，核對後自行寄出；複製草稿不代表已提出退訂。'); // ui-copy-allow: legal notice
    } catch {
      draftField.current?.focus();
      draftField.current?.select();
      setNotice('無法自動複製，已選取草稿。請使用複製指令或長按選取，再貼到郵件程式自行寄出。');
    }
  }

  return (
    <div className={styles.draft}>
      <label className={styles.draftField}>
        可複製的行銷退訂信
        <textarea ref={draftField} readOnly value={draft} rows={7} aria-describedby={helpId} />
      </label>
      <p id={helpId}>沒有設定預設郵件程式時，可複製草稿後貼到你慣用的 Webmail，再自行寄出。</p>
      <div className={styles.draftActions}>
        <a className="btn primary" href={mailto} onClick={() => setNotice(
          '已嘗試開啟郵件程式。開啟草稿不代表已提出退訂，請核對後自行寄出；若沒有開啟，可複製草稿。', // ui-copy-allow: legal notice
        )}>準備行銷退訂信</a>
        <button className="btn" type="button" onClick={() => void copyDraft()}>複製退訂信</button>
      </div>
      <p role="status" aria-live="polite">{notice}</p>
    </div>
  );
}
