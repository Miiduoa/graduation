'use client';
import { useEffect, useState } from 'react';
import Image from 'next/image';
import { buildAddFriendDeepLink } from '@campus/shared/src/campusQr';
import { Button } from '@/components/ui/Button';
import { Panel } from './Panel';
import styles from './qr.module.css';

export function ShareCode({ uid, onBack }: { uid?: string; onBack: () => void }) {
  const [draft, setDraft] = useState('');
  const [value, setValue] = useState(uid ? buildAddFriendDeepLink(uid) : '');
  const [step, setStep] = useState<
    'edit' | 'code' | 'share' | 'copied' | 'invalid' | 'shareFailed'
  >(uid ? 'code' : 'edit');
  const [image, setImage] = useState('');
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    let active = true;
    if (value)
      void import('qrcode')
        .then(({ default: qr }) =>
          qr.toDataURL(value, { width: 640, margin: 4, errorCorrectionLevel: 'M' }),
        )
        .then((png) => {
          if (active) setImage(png);
        })
        .catch(() => {
          if (active) setImage('failed');
        });
    return () => {
      active = false;
    };
  }, [value]);
  function change(next: typeof step) {
    setMessage('');
    setStep(next);
  }
  function generate() {
    const text = draft.trim();
    if (!text || Array.from(text).length > 500) {
      change('invalid');
      return;
    }
    setImage('');
    setValue(text);
    change('code');
  }
  async function share(copy: boolean) {
    if (busy) return;
    setBusy(true);
    setMessage('');
    try {
      if (copy) {
        await navigator.clipboard.writeText(value);
        change('copied');
      } else if (navigator.share) {
        await navigator.share({ text: value });
        change('code');
      } else {
        change('shareFailed');
        setMessage('這個瀏覽器無法開啟系統分享，請複製內容。');
      }
    } catch (error) {
      if (!(error instanceof Error && error.name === 'AbortError')) {
        if (!copy) change('shareFailed');
        setMessage(copy ? '複製失敗，請選取內容後手動複製。' : '請重新開啟系統分享。');
      }
    } finally {
      setBusy(false);
    }
  }
  const sharingLink = Boolean(uid) || /^https?:\/\//i.test(value);
  if (step === 'invalid')
    return (
      <Panel title="請輸入要分享的內容">
        <p role="alert">請輸入文字或網址，最多 500 字。</p>
        <Button onClick={() => change('edit')}>返回編輯</Button>
      </Panel>
    );
  if (step === 'shareFailed')
    return (
      <Panel title="分享未完成">
        <p role="alert">{message}</p>
        <Button disabled={busy} onClick={() => void share(false)}>
          重試分享
        </Button>
        <Button onClick={() => change('share')}>返回</Button>
      </Panel>
    );
  const title =
    step === 'edit'
      ? '分享文字或網址'
      : step === 'share'
        ? '選擇分享方式'
        : step === 'copied'
          ? sharingLink
            ? '已複製連結'
            : '已複製內容'
          : uid
            ? '我的加好友連結'
            : '分享 QR 碼';
  return (
    <Panel title={title}>
      {step === 'edit' ? (
        <label className={styles.field}>
          文字或網址
          <textarea rows={4} value={draft} onChange={(e) => setDraft(e.target.value)} />
        </label>
      ) : (
        <section className={styles.panel}>
          {step === 'code' &&
            (image === 'failed' ? (
              <p role="alert">無法產生 QR 碼，請縮短內容後再試。</p>
            ) : image ? (
              <Image
                className={styles.image}
                unoptimized
                width={240}
                height={240}
                src={image}
                alt={uid ? '我的好友 QR 碼' : '分享 QR 碼'}
              />
            ) : (
              <p role="status">正在產生 QR 碼…</p>
            ))}
          <strong>{uid ? '我的帳號 ID' : '內容'}</strong>
          <bdi className={styles.text}>{uid && step === 'code' ? uid : value}</bdi>
        </section>
      )}
      {message && <p role="alert">{message}</p>}
      <div className={styles.actions}>
        {step === 'edit' && (
          <Button variant="primary" onClick={generate}>
            產生 QR 碼
          </Button>
        )}
        {step === 'code' && (
          <Button variant="primary" onClick={() => change('share')}>
            {uid ? '分享加好友連結' : '分享'}
          </Button>
        )}
        {step === 'code' && !uid && (
          <Button
            onClick={() => {
              setValue('');
              setImage('');
              change('edit');
            }}
          >
            編輯內容
          </Button>
        )}
        {step === 'share' && (
          <>
            <Button variant="primary" disabled={busy} onClick={() => void share(true)}>
              {sharingLink ? '複製連結' : '複製內容'}
            </Button>
            <Button disabled={busy} onClick={() => void share(false)}>
              系統分享
            </Button>
          </>
        )}
        <Button
          disabled={busy}
          onClick={step === 'share' || step === 'copied' ? () => change('code') : onBack}
        >
          {step === 'share' || step === 'copied' ? '完成' : step === 'edit' ? '取消' : '返回'}
        </Button>
      </div>
    </Panel>
  );
}
