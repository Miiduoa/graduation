'use client';

import Link from 'next/link';
import { useState, type ChangeEvent } from 'react';
import { SUPPORT_EMAIL } from '@/lib/legal';
import styles from './request.module.css';

const topics = {
  功能操作: ['/services', '所有服務'],
  登入與校園身分: ['/profile', '檢查帳號連線'],
  課表或作業同步: ['/classroom', '確認課程與作業'],
  訂單與取餐: ['/orders', '查看訂單'],
  個人資料: ['/privacy/requests', '個人資料申請'],
  其他: ['/settings', '檢查設定'],
} as const;
type Topic = keyof typeof topics;
const MIME = new Set(['image/png', 'image/jpeg', 'image/webp', 'text/plain']);
const maxBytes = 10 * 1024 * 1024;

export function SupportRequest({
  headingId = 'support-form',
  title = '聯絡支援',
}: { headingId?: string; title?: string } = {}) {
  const [topic, setTopic] = useState<Topic>('功能操作');
  const [problem, setProblem] = useState('');
  const [files, setFiles] = useState<File[]>([]);
  const [issue, setIssue] = useState('');
  const [status, setStatus] = useState('');
  const [preview, setPreview] = useState(false);
  const [busy, setBusy] = useState(false);
  const [path, label] = topics[topic];
  const subject = 'nuni 支援｜' + topic;
  const body = problem.trim();
  const params = new URLSearchParams({ subject, body: body.replace(/\r?\n/g, '\r\n') });
  const mail = 'mailto:' + SUPPORT_EMAIL + '?' + params.toString().replace(/\+/g, '%20');
  function selectFiles(event: ChangeEvent<HTMLInputElement>) {
    const selected = Array.from(event.currentTarget.files ?? []);
    event.currentTarget.value = '';
    if (!selected.length) return;
    const next = [...files, ...selected];
    if (selected.some((file) => !MIME.has(file.type) || !file.size)) {
      setIssue('請選擇非空白的 PNG、JPEG、WebP 圖片或純文字紀錄。');
      return;
    }
    if (next.length > 3 || next.reduce((sum, file) => sum + file.size, 0) > maxBytes) {
      setIssue('最多選擇 3 個附件，合計不超過 10 MB。');
      return;
    }
    setIssue('');
    setFiles(next);
  }
  async function share() {
    setBusy(true);
    setIssue('');
    setStatus('');
    try {
      if (!navigator.share || !navigator.canShare?.({ files })) {
        setIssue('這個瀏覽器無法分享附件。請複製內容，在郵件中手動加入檔案。');
        return;
      }
      await navigator.share({ title: subject, text: body, files });
      setStatus('請回到所選的應用程式確認寄送狀態。');
    } catch (error) {
      if (
        typeof error === 'object' &&
        error !== null &&
        'name' in error &&
        error.name === 'AbortError'
      )
        setStatus('已取消分享，草稿仍保留。');
      else setIssue('無法分享附件，請複製內容並手動附檔。');
    } finally {
      setBusy(false);
    }
  }
  async function copy() {
    setBusy(true);
    setStatus('');
    setIssue('');
    try {
      await navigator.clipboard.writeText([SUPPORT_EMAIL, subject, '', body].join('\n'));
      setStatus('已複製收件人、主旨及說明。');
    } catch {
      setIssue('無法複製，請選取上方文字手動複製。');
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className={styles.panel} aria-labelledby={headingId}>
      <h2 id={headingId}>{title}</h2>
      {preview ? (
        <>
          <div className={styles.message}>
            <p>{SUPPORT_EMAIL}</p>
            <h3>{subject}</h3>
            <p>{body}</p>
            {files.length > 0 && (
              <>
                <ul>
                  {files.map((file, index) => (
                    <li key={index}>{file.name}</li>
                  ))}
                </ul>
                <p>請選擇郵件 App，收件人填入上方地址。寄出前請確認附件與內文。</p>
              </>
            )}
          </div>
          <div className={styles.actions}>
            {files.length > 0 ? (
              <button type="button" className="btn primary" disabled={busy} onClick={share}>
                選擇 App 分享附件
              </button>
            ) : mail.length <= 1900 ? (
              <a className="btn primary" href={mail}>
                開啟郵件草稿
              </a>
            ) : (
              <p>說明較長，請複製內容至郵件。</p>
            )}
            <button type="button" className="btn" disabled={busy} onClick={copy}>
              複製郵件內容
            </button>
            <button
              type="button"
              className="btn"
              disabled={busy}
              onClick={() => {
                setPreview(false);
                setIssue('');
                setStatus('');
              }}
            >
              返回編輯
            </button>
          </div>
        </>
      ) : (
        <form
          onSubmit={(event) => {
            event.preventDefault();
            if (!body) {
              setIssue('請填寫問題說明。');
              return;
            }
            setIssue('');
            setPreview(true);
          }}
        >
          <label>
            問題類型
            <select value={topic} onChange={(event) => setTopic(event.target.value as Topic)}>
              {Object.keys(topics).map((key) => (
                <option key={key}>{key}</option>
              ))}
            </select>
          </label>
          <Link className={styles.quick} href={path}>
            {label}
          </Link>
          <label>
            問題說明
            <textarea
              value={problem}
              maxLength={3000}
              rows={5}
              aria-describedby="support-privacy"
              placeholder="描述發生的狀況、時間與操作步驟"
              onChange={(event) => setProblem(event.target.value)}
            />
          </label>
          <p id="support-privacy">請勿填入密碼、付款卡號或驗證碼。附圖前請遮住私人資料。</p>
          <label>
            附上畫面與操作紀錄（選填）
            <input
              type="file"
              multiple
              accept="image/png,image/jpeg,image/webp,text/plain"
              onChange={selectFiles}
            />
          </label>
          {files.map((file, index) => (
            <div key={index} className={styles.file}>
              <span>{file.name}</span>
              <button
                type="button"
                className="btn"
                aria-label={'移除 ' + file.name}
                onClick={() => {
                  setFiles(files.filter((_, i) => i !== index));
                  setIssue('');
                }}
              >
                移除
              </button>
            </div>
          ))}
          <div className={styles.actions}>
            <button type="submit" className="btn primary">
              預覽支援信
            </button>
            {(problem || files.length > 0) && (
              <button
                type="button"
                className="btn"
                onClick={() => {
                  setFiles([]);
                  setProblem('');
                  setTopic('功能操作');
                  setIssue('');
                  setStatus('');
                }}
              >
                清除草稿
              </button>
            )}
          </div>
        </form>
      )}
      {issue && <p role="alert">{issue}</p>}
      {status && <p role="status">{status}</p>}
    </section>
  );
}
