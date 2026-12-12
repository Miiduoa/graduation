import { useState } from 'react';
import { createRoot } from 'react-dom/client';
import { AssistantAssignmentComposer } from '@/features/nuni/assistant/AssistantAssignmentComposer';
import { AssistantCardStack } from '@/features/nuni/assistant/AssistantCards';
import type { V2ActionStates, V2Card } from '@/features/nuni/assistant/types';
import '@/app/globals.css';

// Real product components and CSS; only transport/authentication data is synthetic.
const target = {
  workspaceId: 'cw_11111111-1111-4111-8111-111111111111',
  assignmentId: 'cwa_22222222-2222-4222-8222-222222222222',
  courseTitle: '網頁程式設計', assignmentTitle: '作業三', dueAt: '2099-12-15T15:59:00.000Z',
};
const original = '本次作業說明網頁表單的輸入驗證與錯誤回饋。\n\n  第二段保留原本縮排。';
const card: V2Card = {
  tool: 'propose_assignment_submission', schoolId: 'pu', mutationId: 'synthetic-submission-001',
  token: 'synthetic.signature', destination: '課程作業',
  args: { ...target, body: original, bodyHash: 'a'.repeat(64), sourceFingerprint: 'b'.repeat(64) },
};
const receipt = {
  version: 1 as const, operation: 'assignment.submit' as const, status: 'verified' as const,
  mutationId: card.mutationId, schoolId: 'pu', ...target,
  platformAccountId: 'pa_33333333-3333-4333-8333-333333333333', body: original,
  bodyHash: 'a'.repeat(64), submittedAt: '2026-12-12T00:00:00.000Z', verifiedAt: '2026-12-12T00:00:01.000Z', replay: false,
};
const counts = { confirm: 0, reconcile: 0, prepare: 0, cancel: 0 };
Object.assign(window, { __assignmentProbe: counts });

function Fixture() {
  const view = new URLSearchParams(location.search).get('view') || 'compose';
  const [states, setStates] = useState<V2ActionStates>(() =>
    view === 'submitted' ? { [card.mutationId]: { status: 'submitted', receipt } }
      : ['unknown', 'conflict', 'historical'].includes(view)
        ? { [card.mutationId]: { status: view as 'unknown' | 'conflict' | 'historical', message: '原操作結果需要重新核對。' } }
        : {},
  );
  const [prepared, setPrepared] = useState(false);
  const [preparedBody, setPreparedBody] = useState(original);
  const currentCard = { ...card, args: { ...card.args, body: preparedBody } };
  const currentReceipt = { ...receipt, body: preparedBody };
  return <main style={{ maxWidth: 720, margin: '0 auto', padding: 20 }}>
    <h1 style={{ fontSize: 20, lineHeight: '30px', margin: '12px 0 24px' }}>
      {view === 'compose' && !prepared ? '助理 · 繳交文字作業' : '核對作業與原文'}
    </h1>
    {view === 'compose' && !prepared
      ? <AssistantAssignmentComposer targets={[target]} selector="作業三" initialBody={original} expanded pending={false}
          onPrepare={(_target, body) => { counts.prepare += 1; setPreparedBody(body); setPrepared(true); }} />
      : <AssistantCardStack cards={[currentCard]} states={states} pending={false}
          onConfirm={() => { counts.confirm += 1; setStates({ [card.mutationId]: { status: 'submitted', receipt: currentReceipt } }); }}
          onCancel={() => { counts.cancel += 1; setStates({ [card.mutationId]: { status: 'cancelled' } }); }}
          onReconcile={() => { counts.reconcile += 1; setStates({ [card.mutationId]: { status: 'submitted', receipt: currentReceipt } }); }} />}
  </main>;
}
createRoot(document.getElementById('root')!).render(<Fixture />);
