import { EVERY_ASSISTANT_WORK_CONTEXT } from '@/test/assistantWorkContexts';
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { AssistantThread } from './AssistantThread';
import {
  AssistantWorkspaceContext,
  type AssistantWorkspace,
} from '@/components/AssistantWorkspaceContext';
import { assistantPermissionMessage } from './copy';
import { resolvePublicCourseOperation } from '@campus/shared/src/publicCourseOperations';

beforeEach(() => {
  Element.prototype.scrollIntoView = vi.fn();
});
afterEach(() => {
  vi.useRealTimers();
});

const base = {
  schoolId: 'pu',
  ready: true,
  fallback: false,
  consent: false,
  onConsent: vi.fn(),
  question: '',
  onQuestion: vi.fn(),
  turns: [],
  states: {},
  pending: false,
  asking: false,
  onStopAsk: vi.fn(),
  error: '',
  recoverableQuestion: '',
  onRecoverQuestion: vi.fn(),
  onAsk: vi.fn(),
  onConfirm: vi.fn(),
  onCancel: vi.fn(),
};

it('shows a compound task result once and retains the answer if its task contract is invalid', () => {
  const reply = {
    answer: '來源完整回覆：查到資料庫課程',
    dataRead: true,
    steps: [],
    cards: [],
    taskPlan: {
      version: 1 as const,
      steps: [
        {
          id: 'read-course',
          serviceId: 'timetable' as const,
          label: '核對課表',
          dependsOn: [],
          status: 'completed' as const,
          summary: '查到資料庫課程',
        },
      ],
    },
  };
  const { rerender } = render(
    <AssistantThread {...base} turns={[{ question: '查課表和餐廳', reply }]} />,
  );
  expect(screen.getAllByText('查到資料庫課程')).toHaveLength(1);
  expect(screen.queryByText('來源完整回覆：查到資料庫課程')).toBeNull();
  rerender(
    <AssistantThread
      {...base}
      turns={[
        {
          question: '查課表和餐廳',
          reply: {
            ...reply,
            taskPlan: { ...reply.taskPlan, steps: [] },
          },
        },
      ]}
    />,
  );
  expect(screen.getByText('來源完整回覆：查到資料庫課程')).toBeTruthy();
});

it('shows empty state, suggestion chips and a labelled composer', () => {
  render(<AssistantThread {...base} />);
  expect(screen.getByRole('heading', { name: '今天想處理什麼？' })).toBeTruthy();
  expect(screen.getByText('草稿可先修改再送出；安排行程會先顯示確認卡。')).toBeTruthy();
  fireEvent.click(screen.getByText('這禮拜有什麼要交的'));
  expect(base.onQuestion).toHaveBeenCalledWith('這禮拜有什麼要交的');
  expect(screen.getByLabelText('問題')).toBeTruthy();
  expect((screen.getByRole('button', { name: '送出' }) as HTMLButtonElement).disabled).toBe(true);
});

it('shows a typing status instead of a blank wait', () => {
  render(<AssistantThread {...base} pending asking consent onConsent={vi.fn()} />);
  expect(screen.getByRole('status').textContent).toMatch(/正在整理回覆/);
});

it('preserves the legacy status when no explicit pending label is supplied', () => {
  const { rerender } = render(<AssistantThread {...base} pending asking />);
  expect(screen.getByRole('status').textContent).toContain('正在整理回覆');
  rerender(<AssistantThread {...base} pending asking={false} />);
  expect(screen.getByRole('status').textContent).toContain('正在核對操作結果');
});

it('reports confirmation, reconciliation and cancellation as distinct pending actions', () => {
  const { rerender } = render(
    <AssistantThread {...base} pending pendingLabel="正在確認操作結果" />,
  );
  expect(screen.getByRole('status').textContent).toContain('正在確認操作結果');
  expect(screen.queryByRole('button', { name: '停止回答' })).toBeNull();
  rerender(<AssistantThread {...base} pending pendingLabel="正在核對執行結果" />);
  expect(screen.getByRole('status').textContent).toContain('正在核對執行結果');
  rerender(<AssistantThread {...base} pending pendingLabel="正在確認撤銷結果" />);
  expect(screen.getByRole('status').textContent).toContain('正在確認撤銷結果');
});

it('surfaces a friendly error region', () => {
  render(<AssistantThread {...base} error="查詢未完成，請稍後再試。" />);
  expect(screen.getByRole('alert').textContent).toBe('查詢未完成，請稍後再試。');
});

it('offers the working assistant settings route when an action permission is denied', () => {
  render(
    <AssistantThread
      {...base}
      error={assistantPermissionMessage('ASSISTANT_PERMISSION_DENIED')!}
    />,
  );
  expect(screen.getByRole('alert').textContent).toContain('這次沒有執行');
  expect(screen.getByRole('link', { name: '設定 AI 代辦權限' }).getAttribute('href')).toBe(
    '/settings?section=assistant',
  );
});

it('measures the composer dock height onto the thread shell', () => {
  class MockObserver {
    callback: ResizeObserverCallback;
    constructor(callback: ResizeObserverCallback) {
      this.callback = callback;
    }
    observe(node: Element) {
      Object.defineProperty(node, 'getBoundingClientRect', {
        value: () => ({
          height: 128,
          width: 390,
          top: 0,
          left: 0,
          bottom: 128,
          right: 390,
          x: 0,
          y: 0,
          toJSON() {},
        }),
      });
      this.callback(
        [{ target: node, contentRect: { height: 128, width: 390 } } as ResizeObserverEntry],
        this as unknown as ResizeObserver,
      );
    }
    unobserve() {}
    disconnect() {}
  }
  vi.stubGlobal('ResizeObserver', MockObserver);
  const { container } = render(<AssistantThread {...base} />);
  const shell = container.querySelector('[aria-label="任務對話"]') as HTMLElement;
  expect(shell.style.getPropertyValue('--assistant-dock-height')).toBe('128px');
  vi.unstubAllGlobals();
});

it('collapses suggestion chips to one scrolling row after a turn', () => {
  render(
    <AssistantThread
      {...base}
      consent
      onConsent={vi.fn()}
      turns={[{ question: '下一堂課', reply: { answer: '在圖書館', steps: [], cards: [] } }]}
    />,
  );
  const row = screen.getByLabelText('建議問題');
  expect(row.className).toMatch(/chipsCompact/);
  expect(screen.getByRole('button', { name: '送出' }).hasAttribute('disabled')).toBe(true);
});

it('enables explicit public reads without model consent but blocks keyboard submission of ordinary questions', () => {
  const onAsk = vi.fn();
  const view = render(
    <AssistantThread {...base} ready={false} question="幫我查清大資料庫課程" onAsk={onAsk} />,
  );
  expect((screen.getByRole('button', { name: '送出' }) as HTMLButtonElement).disabled).toBe(false);
  fireEvent.keyDown(screen.getByLabelText('問題'), { key: 'Enter' });
  expect(onAsk).toHaveBeenCalledOnce();
  view.rerender(
    <AssistantThread {...base} ready={false} question="請幫我想一個社團介紹稿" onAsk={onAsk} />,
  );
  expect((screen.getByRole('button', { name: '送出' }) as HTMLButtonElement).disabled).toBe(true);
  fireEvent.keyDown(screen.getByLabelText('問題'), { key: 'Enter' });
  fireEvent.submit(screen.getByRole('form', { name: '傳送問題' }));
  expect(onAsk).toHaveBeenCalledOnce();
});

it.each([
  [false, false],
  [false, true],
  [true, false],
])('keeps compound public/private requests behind ready=%s and consent=%s', (ready, consent) => {
  const onAsk = vi.fn();
  render(
    <AssistantThread
      {...base}
      ready={ready}
      consent={consent}
      question="查清大資料庫課程，另外查我的行程"
      onAsk={onAsk}
    />,
  );
  expect((screen.getByRole('button', { name: '送出' }) as HTMLButtonElement).disabled).toBe(true);
  fireEvent.keyDown(screen.getByLabelText('問題'), { key: 'Enter' });
  fireEvent.submit(screen.getByRole('form', { name: '傳送問題' }));
  expect(onAsk).not.toHaveBeenCalled();
});

it('renders reviewed public results from multiple campuses without changing the active private scope', () => {
  const publicCourseResults = (['nthu', 'ncnu'] as const).map((schoolId) => ({
    search: { kind: 'search' as const, schoolId, query: '資料庫' },
    data: {
      schoolId,
      sourceUrl: resolvePublicCourseOperation(schoolId)!.sourceUrl,
      fetchedAt: '2026-11-14T08:00:00.000Z',
      operation: {
        id: schoolId + '.courses.search',
        access: 'anonymous-public',
        version: 1,
        responseSchemaVersion: 1,
      },
      courses: [
        {
          code: 'CS1',
          title: '資料庫',
          section: '01',
          department: '資訊系',
          teacher: '王老師',
          credits: '3',
          time: '三34',
          room: '資訊101',
          semester: '1151',
        },
      ],
      truncated: false,
    },
  }));
  const reply = {
    answer: '同時取得兩校公開課程與本校公車結果。',
    steps: [],
    cards: [],
    publicCourseResults,
  };
  const view = render(
    <AssistantThread {...base} consent turns={[{ question: '查兩校開課和公車', reply }]} />,
  );
  expect(screen.getByRole('region', { name: '國立清華大學公開開課查詢' })).toBeTruthy();
  expect(screen.getByRole('region', { name: '國立暨南國際大學公開開課查詢' })).toBeTruthy();
  const links = screen.getAllByRole('link', { name: '查看課程與課表核對' });
  expect(
    links.map((link) =>
      new URL(link.getAttribute('href')!, 'https://nuni.tw').searchParams.get('schoolId'),
    ),
  ).toEqual(['nthu', 'ncnu']);
  view.rerender(
    <AssistantThread
      {...base}
      consent
      turns={[
        {
          question: '查兩校開課和公車',
          reply: {
            ...reply,
            publicCourseResults: [
              publicCourseResults[0],
              {
                ...publicCourseResults[1],
                data: { ...publicCourseResults[1].data, sourceUrl: 'https://untrusted.test' },
              },
            ],
          },
        },
      ]}
    />,
  );
  expect(screen.queryByRole('link', { name: '校方資料來源（另開分頁）' })).toBeNull();
  expect(screen.queryByRole('region', { name: '國立清華大學公開開課查詢' })).toBeNull();
  expect(screen.getByText('公開課程結果尚未通過核對，請重新查詢。')).toBeTruthy();
});

it.each(['查詢我的行程', '列出未交作業'])(
  'enables personal reads without cloud readiness or model consent: %s',
  (question) => {
    const onAsk = vi.fn();
    render(<AssistantThread {...base} ready={false} question={question} onAsk={onAsk} />);
    expect((screen.getByRole('button', { name: '送出' }) as HTMLButtonElement).disabled).toBe(
      false,
    );
    fireEvent.keyDown(screen.getByLabelText('問題'), { key: 'Enter' });
    expect(onAsk).toHaveBeenCalledOnce();
  },
);

it('enables only recognized pickup planning when its server capability is available, without model consent', () => {
  const onAsk = vi.fn();
  const question = '把我最近一筆訂單的取餐時間加入行事曆，預留15分鐘';
  const view = render(
    <AssistantThread {...base} ready={false} foodPickupEnabled question={question} onAsk={onAsk} />,
  );
  expect((screen.getByRole('button', { name: '送出' }) as HTMLButtonElement).disabled).toBe(false);
  fireEvent.keyDown(screen.getByLabelText('問題'), { key: 'Enter' });
  expect(onAsk).toHaveBeenCalledOnce();
  view.rerender(
    <AssistantThread
      {...base}
      foodPickupEnabled={false}
      consent
      question={question}
      onAsk={onAsk}
    />,
  );
  expect((screen.getByRole('button', { name: '送出' }) as HTMLButtonElement).disabled).toBe(true);
  fireEvent.submit(screen.getByRole('form', { name: '傳送問題' }));
  view.rerender(
    <AssistantThread
      {...base}
      ready={false}
      foodPickupEnabled
      question="請幫我寫社團介紹稿"
      onAsk={onAsk}
    />,
  );
  fireEvent.submit(screen.getByRole('form', { name: '傳送問題' }));
  expect(onAsk).toHaveBeenCalledOnce();
});

it('offers pickup planning only when enabled and fills the draft without sending it', () => {
  const onQuestion = vi.fn(),
    onAsk = vi.fn();
  const phrase = '把最近訂單的取餐時間加入行事曆';
  const view = render(
    <AssistantThread
      {...base}
      ready={false}
      foodPickupEnabled
      onQuestion={onQuestion}
      onAsk={onAsk}
    />,
  );
  // An enabled pickup capability is one of the visible starters, not folded into 「更多用法」.
  expect(screen.getByRole('button', { name: phrase }).closest('details')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: phrase }));
  expect(onQuestion).toHaveBeenCalledWith(phrase);
  expect(onAsk).not.toHaveBeenCalled();
  view.rerender(<AssistantThread {...base} ready={false} onQuestion={onQuestion} onAsk={onAsk} />);
  expect(screen.queryByRole('button', { name: phrase })).toBeNull();
});

it.each(['local', 'dataRead'])(
  'renders %s source text literally instead of creating links or formatting',
  (source) => {
    const answer = '2026-11-12 09:10–10:00｜[假的設定入口](/settings) **私人課程**';
    const reply = {
      answer,
      steps: [],
      cards: [],
      ...(source === 'local'
        ? { local: { kind: 'personal' as const, content: answer, serviceIds: [] } }
        : { dataRead: true }),
    };
    const { container } = render(
      <AssistantThread {...base} turns={[{ question: '課程資料', reply }]} />,
    );
    expect(screen.getByText(answer)).toBeTruthy();
    expect(screen.queryByRole('link', { name: '假的設定入口' })).toBeNull();
    expect(container.querySelector('strong')).toBeNull();
  },
);

it('does not send while Enter is selecting an IME candidate, but sends with normal Enter', () => {
  const onAsk = vi.fn();
  render(<AssistantThread {...base} consent question="請查詢校園行程" onAsk={onAsk} />);
  const input = screen.getByLabelText('問題');
  fireEvent.keyDown(input, { key: 'Enter', isComposing: true, keyCode: 229 });
  fireEvent.keyDown(input, { key: 'Enter', shiftKey: true });
  expect(onAsk).not.toHaveBeenCalled();
  fireEvent.keyDown(input, { key: 'Enter' });
  expect(onAsk).toHaveBeenCalledTimes(1);
});

it('shows the failed question separately without clearing the draft', () => {
  const recover = vi.fn();
  render(
    <AssistantThread
      {...base}
      consent
      question="剛寫好的下一句"
      recoverableQuestion="請幫我排讀書計畫"
      onRecoverQuestion={recover}
    />,
  );
  expect((screen.getByLabelText('問題') as HTMLTextAreaElement).value).toBe('剛寫好的下一句');
  expect(screen.getByText('請幫我排讀書計畫')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: '切換到這個問題' }));
  expect(recover).toHaveBeenCalledTimes(1);
});

it('lets people read earlier replies without forced scrolling, then jump to the latest reply', () => {
  const scroll = vi.fn();
  Element.prototype.scrollIntoView = scroll;
  const first = { question: '前一個問題', reply: { answer: '前一個回答', steps: [], cards: [] } };
  const next = { question: '後一個問題', reply: { answer: '後一個回答', steps: [], cards: [] } };
  const view = render(<AssistantThread {...base} consent turns={[first]} />);
  scroll.mockClear();
  const end = view.container.querySelector('[class*="logEnd"]') as HTMLElement;
  Object.defineProperty(end, 'getBoundingClientRect', {
    configurable: true,
    value: () => ({ top: window.innerHeight + 500 }),
  });
  fireEvent.scroll(window);
  expect(screen.getByRole('button', { name: '回到最新回覆' })).toBeTruthy();
  view.rerender(<AssistantThread {...base} consent turns={[first, next]} />);
  expect(scroll).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: '回到最新回覆' }));
  expect(scroll).toHaveBeenCalledTimes(1);
});

it('explains that a follow-up can be typed while the prior answer is pending', () => {
  render(<AssistantThread {...base} consent pending question="我先寫下一句" />);
  expect(screen.getByText('正在處理上一個問題，可以先輸入下一句。')).toBeTruthy();
  expect((screen.getByLabelText('問題') as HTMLTextAreaElement).value).toBe('我先寫下一句');
});

it('lets users stop only a pending read, never a write confirmation or recovery', () => {
  const onStopAsk = vi.fn();
  const view = render(<AssistantThread {...base} consent pending asking onStopAsk={onStopAsk} />);
  fireEvent.click(screen.getByRole('button', { name: '停止回答' }));
  expect(onStopAsk).toHaveBeenCalledTimes(1);
  view.rerender(<AssistantThread {...base} consent pending asking={false} onStopAsk={onStopAsk} />);
  expect(screen.queryByRole('button', { name: '停止回答' })).toBeNull();
  expect(screen.getByRole('status').textContent).toContain('正在核對操作結果');
  expect(onStopAsk).toHaveBeenCalledTimes(1);
});

function ConsentHarness({
  onAsk,
  question: initial = '請幫我寫社團介紹稿',
}: {
  onAsk: () => void;
  question?: string;
}) {
  const [consent, setConsent] = useState(false);
  const [question, setQuestion] = useState(initial);
  return (
    <AssistantThread
      {...base}
      consent={consent}
      onConsent={setConsent}
      question={question}
      onQuestion={setQuestion}
      onAsk={onAsk}
    />
  );
}

it('asks for cloud consent inline only when consent is the one thing blocking a send', () => {
  const onAsk = vi.fn();
  render(<ConsentHarness onAsk={onAsk} question="" />);
  const checkbox = screen.getByRole('checkbox') as HTMLInputElement;
  expect(checkbox.checked).toBe(false);
  fireEvent.change(screen.getByLabelText('問題'), { target: { value: '請幫我寫社團介紹稿' } });
  expect(screen.queryByRole('group', { name: /這個問題需要雲端回答/ })).toBeNull();
  fireEvent.keyDown(screen.getByLabelText('問題'), { key: 'Enter' });
  expect(onAsk).not.toHaveBeenCalled();
  expect((screen.getByRole('button', { name: '送出' }) as HTMLButtonElement).disabled).toBe(true);
  const step = screen.getByRole('group', { name: /這個問題需要雲端回答/ });
  expect(step.textContent).toMatch(/傳送\s*Groq/);
  expect(checkbox.checked).toBe(false);
  fireEvent.click(within(step).getByRole('button', { name: '同意並送出' }));
  expect(checkbox.checked).toBe(true);
  expect(onAsk).toHaveBeenCalledOnce();
});

it('shows the consent step once typing settles, and never for questions that need no cloud model', () => {
  vi.useFakeTimers();
  const onAsk = vi.fn();
  render(<ConsentHarness onAsk={onAsk} question="列出未交作業" />);
  act(() => {
    vi.advanceTimersByTime(1000);
  });
  expect(screen.queryByRole('group', { name: /這個問題需要雲端回答/ })).toBeNull();
  fireEvent.change(screen.getByLabelText('問題'), { target: { value: '請幫我寫社團介紹稿' } });
  expect(screen.queryByRole('group', { name: /這個問題需要雲端回答/ })).toBeNull();
  act(() => {
    vi.advanceTimersByTime(1000);
  });
  const step = screen.getByRole('group', { name: /這個問題需要雲端回答/ });
  fireEvent.click(within(step).getByRole('button', { name: '會傳送哪些資料' }));
  expect(onAsk).not.toHaveBeenCalled();
  expect((screen.getByRole('checkbox') as HTMLInputElement).checked).toBe(false);
});

it('does not offer the consent step when the cloud model is unavailable', () => {
  render(<AssistantThread {...base} ready={false} question="請幫我寫社團介紹稿" />);
  fireEvent.keyDown(screen.getByLabelText('問題'), { key: 'Enter' });
  expect(screen.queryByRole('button', { name: '同意並送出' })).toBeNull();
  expect(screen.getByText('這個問題需要雲端回答，目前暫時無法使用。')).toBeTruthy();
});

/** Like the real engine: a submitted read starts pending in the same update as the submit. */
function ReadHarness({ startsRead = true }: { startsRead?: boolean }) {
  const [question, setQuestion] = useState('下一堂課在哪裡？');
  const [asked, setAsked] = useState('');
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  const [turns, setTurns] = useState<Parameters<typeof AssistantThread>[0]['turns']>([]);
  return (
    <>
      <AssistantThread
        {...base}
        consent
        question={question}
        onQuestion={setQuestion}
        pending={pending}
        asking={pending}
        turns={turns}
        error={error}
        onAsk={() => {
          setAsked(question.trim());
          setQuestion('');
          if (startsRead) {
            setPending(true);
            setError('');
          }
        }}
      />
      <button
        type="button"
        onClick={() => {
          setTurns((previous) => [
            ...previous,
            { question: asked, reply: { answer: '在圖書館', steps: [], cards: [] } },
          ]);
          setPending(false);
        }}
      >
        模擬回覆
      </button>
      <button
        type="button"
        onClick={() => {
          setPending(false);
          setError('這次回答沒有完成。');
        }}
      >
        模擬失敗
      </button>
      <button type="button" onClick={() => setPending(true)}>
        模擬其他查詢
      </button>
    </>
  );
}

it('keeps the sent question visible while waiting and shows it once the reply arrives', () => {
  const view = render(<ReadHarness />);
  fireEvent.keyDown(screen.getByLabelText('問題'), { key: 'Enter' });
  expect(screen.getAllByText('下一堂課在哪裡？')).toHaveLength(1);
  const status = screen.getByRole('status');
  expect(status.textContent).toContain('正在整理回覆');
  // The placeholder reply is busy; the single polite status sits beside it, not inside it.
  const placeholder = view.container.querySelector('[data-assistant-pending-reply]')!;
  expect(placeholder.getAttribute('aria-busy')).toBe('true');
  expect(placeholder.contains(status)).toBe(false);
  expect(screen.getByRole('log').getAttribute('aria-busy')).toBe('true');
  fireEvent.click(screen.getByRole('button', { name: '模擬回覆' }));
  expect(screen.getAllByText('下一堂課在哪裡？')).toHaveLength(1);
  expect(screen.queryByRole('status')).toBeNull();
  // The question was already on screen, so only the reply enters; the question does not rise again.
  expect(view.container.querySelector('article')!.className).toMatch(/turnContinued/);
});

it('keeps keyboard focus in the composer when the send control turns into stop', () => {
  render(<ReadHarness />);
  const send = screen.getByRole('button', { name: '送出' });
  send.focus();
  fireEvent.click(send);
  expect(screen.getByRole('button', { name: '停止回答' })).toBeTruthy();
  expect(document.activeElement).toBe(screen.getByRole('textbox', { name: '問題' }));
});

it('never labels a later read with an earlier question that started no read of its own', () => {
  render(<ReadHarness startsRead={false} />);
  // This submit is answered (or refused) without a pending read.
  fireEvent.keyDown(screen.getByLabelText('問題'), { key: 'Enter' });
  // A read started elsewhere (e.g. a coursework choice) must not show the old question as sent.
  fireEvent.click(screen.getByRole('button', { name: '模擬其他查詢' }));
  expect(screen.queryByText('下一堂課在哪裡？')).toBeNull();
  expect(screen.getByRole('status').textContent).toContain('正在整理回覆');
});

it('drops the sent question when its read ends without a reply', () => {
  render(<ReadHarness />);
  fireEvent.keyDown(screen.getByLabelText('問題'), { key: 'Enter' });
  expect(screen.getByText('下一堂課在哪裡？')).toBeTruthy();
  // Stopped or failed: no turn was added, and the next read is a different one.
  fireEvent.click(screen.getByRole('button', { name: '模擬失敗' }));
  fireEvent.click(screen.getByRole('button', { name: '模擬其他查詢' }));
  expect(screen.queryByText('下一堂課在哪裡？')).toBeNull();
});

it('adds an elapsed hint after ten seconds without pretending to stream', () => {
  vi.useFakeTimers();
  render(<AssistantThread {...base} consent pending asking />);
  expect(screen.getByRole('status').textContent).not.toContain('仍在整理');
  act(() => {
    vi.advanceTimersByTime(10_000);
  });
  expect(screen.getByRole('status').textContent).toContain('仍在整理，可停止');
  expect(screen.getAllByRole('status')).toHaveLength(1);
});

it('does not offer to stop a slow confirmation and does not claim it is only checking', () => {
  vi.useFakeTimers();
  render(<AssistantThread {...base} consent pending pendingLabel="正在確認操作結果" />);
  act(() => {
    vi.advanceTimersByTime(10_000);
  });
  const status = screen.getByRole('status');
  expect(status.textContent).toContain('仍在處理，請稍候');
  expect(status.textContent).not.toContain('可停止');
  expect(screen.queryByRole('button', { name: '停止回答' })).toBeNull();
});

it('stops a pending read with Escape from the composer, but never a confirmation', () => {
  const onStopAsk = vi.fn();
  const view = render(<AssistantThread {...base} consent pending asking onStopAsk={onStopAsk} />);
  fireEvent.keyDown(screen.getByLabelText('問題'), { key: 'Escape' });
  expect(onStopAsk).toHaveBeenCalledOnce();
  view.rerender(
    <AssistantThread
      {...base}
      consent
      pending
      pendingLabel="正在確認操作結果"
      onStopAsk={onStopAsk}
    />,
  );
  fireEvent.keyDown(screen.getByLabelText('問題'), { key: 'Escape' });
  expect(onStopAsk).toHaveBeenCalledOnce();
});

it('focuses the composer with / unless the reader is already typing', () => {
  render(
    <>
      <input aria-label="其他欄位" />
      <AssistantThread {...base} />
    </>,
  );
  const field = screen.getByLabelText('問題');
  expect(field.getAttribute('aria-keyshortcuts')).toBe('/');
  const other = screen.getByLabelText('其他欄位');
  other.focus();
  fireEvent.keyDown(other, { key: '/' });
  expect(document.activeElement).toBe(other);
  other.blur();
  fireEvent.keyDown(document.body, { key: '/' });
  expect(document.activeElement).toBe(field);
});

it('ignores Enter while an IME composition is active', () => {
  const onAsk = vi.fn();
  render(<AssistantThread {...base} consent question="下一堂課" onAsk={onAsk} />);
  fireEvent.keyDown(screen.getByLabelText('問題'), { key: 'Enter', isComposing: true });
  fireEvent.keyDown(screen.getByLabelText('問題'), { key: 'Enter', keyCode: 229 });
  fireEvent.keyDown(screen.getByLabelText('問題'), { key: 'Enter', shiftKey: true });
  expect(onAsk).not.toHaveBeenCalled();
  fireEvent.keyDown(screen.getByLabelText('問題'), { key: 'Enter' });
  expect(onAsk).toHaveBeenCalledOnce();
});

it('keeps extra uses folded until the person switches to another work context', () => {
  const onTaskProfile = vi.fn();
  const view = render(
    <AssistantThread {...base} workContexts={EVERY_ASSISTANT_WORK_CONTEXT} onTaskProfile={onTaskProfile} />,
  );
  const more = () => screen.getByText('更多用法').closest('details')!;
  expect(more().open).toBe(false);
  fireEvent.change(screen.getByRole('combobox', { name: '目前要處理' }), {
    target: { value: 'teacher' },
  });
  expect(onTaskProfile).toHaveBeenCalledWith('teacher');
  view.rerender(
    <AssistantThread
      {...base}
      workContexts={EVERY_ASSISTANT_WORK_CONTEXT}
      taskProfile="teacher"
      onTaskProfile={onTaskProfile}
    />,
  );
  expect(more().open).toBe(true);
  expect(screen.getByRole('button', { name: '查我的授課概況，查近期活動' })).toBeTruthy();
});

it('shows the consent step above the bottom-anchored workspace composer without moving the field', () => {
  const workspace: AssistantWorkspace = {
    open: true,
    hasStarted: true,
    paused: false,
    draft: '',
    setDraft: () => {},
    openWorkspace: () => {},
    requestEntry: () => true,
    minimize: () => {},
    scopeKey: 'scope',
    identityKey: 'identity',
    presentation: 'workspace',
  };
  render(
    <AssistantWorkspaceContext.Provider value={workspace}>
      <div data-assistant-scroll-root>
        <AssistantThread {...base} inline question="請幫我寫社團介紹稿" />
      </div>
    </AssistantWorkspaceContext.Provider>,
  );
  const form = screen.getByRole('form', { name: '傳送問題' });
  const step = screen.getByRole('group', { name: /這個問題需要雲端回答/ });
  expect(form.compareDocumentPosition(step) & Node.DOCUMENT_POSITION_PRECEDING).toBeTruthy();
  // The hint below the field stays, so nothing under the line being typed disappears.
  expect(screen.getByText('Enter 送出 · Shift + Enter 換行')).toBeTruthy();
  const described = screen
    .getByRole('textbox', { name: '問題' })
    .getAttribute('aria-describedby')!
    .split(' ');
  expect(described.map((id) => document.getElementById(id)?.textContent).join(' ')).toMatch(
    /傳送\s*Groq/,
  );
  expect(described).toHaveLength(2);
});

it('shows the consent step below the field and describes the field with it', () => {
  render(<AssistantThread {...base} question="請幫我寫社團介紹稿" />);
  const form = screen.getByRole('form', { name: '傳送問題' });
  const step = screen.getByRole('group', { name: /這個問題需要雲端回答/ });
  expect(form.compareDocumentPosition(step) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  const described = screen.getByLabelText('問題').getAttribute('aria-describedby')!;
  expect(document.getElementById(described)?.textContent).toMatch(/傳送\s*Groq/);
});

it('leads the full page with the greeting and composer, then role, availability and consent', () => {
  render(
    <AssistantThread {...base} ready={false} workContexts={EVERY_ASSISTANT_WORK_CONTEXT} onTaskProfile={vi.fn()} />,
  );
  const greeting = screen.getByRole('heading', { name: '今天想處理什麼？' });
  const form = screen.getByRole('form', { name: '傳送問題' });
  const role = screen.getByRole('combobox', { name: '目前要處理' });
  const notice = screen.getByText('雲端回答暫時無法使用，仍可查已接通的資料與校園服務。');
  const consent = screen.getByRole('checkbox');
  const follows = (a: Node, b: Node) =>
    Boolean(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING);
  expect(follows(greeting, form)).toBe(true);
  for (const control of [role, notice, consent]) expect(follows(form, control)).toBe(true);
  // Consent stays an explicit, unchecked choice for this conversation.
  expect((consent as HTMLInputElement).checked).toBe(false);
});

it('lets Return add a line on touch screens and describes the send button instead of Enter', () => {
  vi.stubGlobal(
    'matchMedia',
    vi.fn((media: string) => ({
      matches: media === '(pointer: coarse)',
      media,
      addEventListener: () => {},
      removeEventListener: () => {},
    })),
  );
  try {
    const onAsk = vi.fn();
    render(<AssistantThread {...base} question="下一堂課在哪裡？" onAsk={onAsk} />);
    const field = screen.getByLabelText('問題');
    expect(field.getAttribute('enterkeyhint')).toBe('enter');
    fireEvent.keyDown(field, { key: 'Enter' });
    expect(onAsk).not.toHaveBeenCalled();
    expect(screen.queryByText('Enter 送出 · Shift + Enter 換行')).toBeNull();
    const described = field.getAttribute('aria-describedby')!.split(' ');
    expect(described.map((id) => document.getElementById(id)?.textContent).join(' ')).toContain(
      '換行不會送出，按送出按鈕傳送。',
    );
    // A hardware keyboard's Ctrl/⌘+Enter still sends.
    fireEvent.keyDown(field, { key: 'Enter', ctrlKey: true });
    expect(onAsk).toHaveBeenCalledOnce();
  } finally {
    vi.unstubAllGlobals();
  }
});
