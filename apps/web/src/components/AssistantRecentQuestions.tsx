'use client';

import { useState } from 'react';
import { useNuniSession } from '@/features/nuni/Session';
import { clearAssistantQuestions, useAssistantRecentQuestions } from '@/lib/assistantRecentQuestions';
import { useOptionalAssistantWorkspace } from './AssistantWorkspaceContext';
import styles from './AppHeader.module.css';

/** Recent questions of the signed-in account on this browser. Choosing one
 * reopens it as a draft through the workspace's explicit entry review. */
export function AssistantRecentQuestions() {
  const workspace = useOptionalAssistantWorkspace();
  const nuni = useNuniSession();
  const accountId = nuni?.session?.platformAccountId ?? '';
  const questions = useAssistantRecentQuestions(accountId);
  const [notice, setNotice] = useState('');
  if (!workspace || !accountId || !questions.length) return null;
  return (
    <section className={styles.recentQuestions} aria-labelledby="assistant-recent-questions">
      <div className={styles.recentHeading}>
        <h2 id="assistant-recent-questions">最近問題</h2>
        <button type="button" className={styles.recentClear} onClick={() => clearAssistantQuestions(accountId)}>
          清除
        </button>
      </div>
      <ul>
        {questions.map((question) => (
          <li key={question}>
            <button
              type="button"
              title={question}
              disabled={workspace.paused}
              onClick={() => {
                setNotice(workspace.requestEntry({ prompt: question }) ? '' : '目前無法帶入這個問題，請先確認登入與校園。');
              }}
            >
              {question}
            </button>
          </li>
        ))}
      </ul>
      {notice ? <p role="status" className={styles.recentNotice}>{notice}</p> : null}
    </section>
  );
}
