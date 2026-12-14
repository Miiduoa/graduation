'use client';

import Link from 'next/link';
import { useRef, useState } from 'react';
import { Input } from '@/components/ui/Input';
import styles from './questions.module.css';

const questions = [
  {
    question: '忘記 TronClass 帳號密碼怎麼辦？',
    answer: '請在校方帳號服務重設密碼，或聯絡學校的帳號服務窗口。',
  },
  {
    question: '如何修改個人資料？',
    answer: '登入後，在設定的「帳號」修改資料，按下「儲存資料」後可查看儲存結果。',
    href: '/settings?section=account',
    action: '前往帳號設定',
  },
  {
    question: '如何設定通知？',
    answer:
      '在通知設定選擇通知類型、設定免打擾時段，再儲存偏好。使用瀏覽器推播時，請在這台裝置授權。',
    href: '/settings?section=notifications',
    action: '前往通知設定',
  },
  {
    question: '問 nuni 可以做什麼？',
    answer: '可以查詢課程、公告與校園服務。若有可執行的動作，請依畫面確認對象與內容。',
    href: '/ai-assistant',
    action: '問 nuni',
  },
  {
    question: '如何切換深色模式？',
    answer: '在設定的「外觀」選擇淺色、深色或跟隨系統。',
    href: '/settings?section=appearance',
    action: '前往外觀設定',
  },
  {
    question: '如何匯出資料或刪除帳號？',
    answer: '可以在個人資料申請頁選擇要取得的資料與處理方式，再依頁面指示提出申請。',
    href: '/privacy/requests',
    action: '前往資料申請',
  },
];

export function SupportQuestions() {
  const [query, setQuery] = useState('');
  const [open, setOpen] = useState('');
  const search = useRef<HTMLInputElement>(null);
  const keyword = query.trim().toLocaleLowerCase();
  const matches = questions.filter(({ question, answer }) =>
    (question + answer).toLocaleLowerCase().includes(keyword),
  );

  return (
    <section className={styles.questions} aria-labelledby="help-questions">
      <h2 id="help-questions">幫助與回饋</h2>
      <Input
        ref={search}
        type="search"
        label="搜尋常見問題"
        placeholder="請輸入搜尋常見問題"
        value={query}
        onChange={(event) => {
          setQuery(event.target.value);
          setOpen('');
        }}
      />
      {matches.length === 0 && (
        <>
          <p role="status">找不到相關說明</p>
          <button
            type="button"
            className="btn"
            onClick={() => {
              setQuery('');
              search.current?.focus();
            }}
          >
            清除搜尋
          </button>
          <a className="btn" href="#support-form">
            意見回饋
          </a>
        </>
      )}
      {matches.map(({ question, answer, href, action }) => {
        const expanded = open === question;
        return (
          <div key={question} className={styles.item}>
            <button
              type="button"
              aria-label={expanded ? question + '，收合說明' : question}
              aria-expanded={expanded}
              onClick={() => setOpen(expanded ? '' : question)}
            >
              {question}
              <span aria-hidden="true">{expanded ? '⌄' : '›'}</span>
            </button>
            {expanded && (
              <div className={styles.answer}>
                <p>{answer}</p>
                {href && (
                  <Link href={href} className="btn primary">
                    {action}
                  </Link>
                )}
              </div>
            )}
          </div>
        );
      })}
    </section>
  );
}
