import { fireEvent, render, screen } from '@testing-library/react';
import { useState, type ComponentProps } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, expect, it, vi } from 'vitest';
import { assistantRoleToolAllowed, type AssistantRoleProfileId } from '@campus/shared/src/assistantRoleProfiles';
import { AssistantThread, assistantQuestionReadRoute } from './AssistantThread';
import { EVERY_ASSISTANT_WORK_CONTEXT } from '@/test/assistantWorkContexts';
import { STUDENT_ONLY_ASSISTANT_WORK_CONTEXTS } from '@campus/shared/src/accountWork';

type Props = ComponentProps<typeof AssistantThread>;
const noop = () => {};
function Harness({ initialProfile = 'student', ...props }: Partial<Props> & { initialProfile?: AssistantRoleProfileId }) {
  const [taskProfile, onTaskProfile] = useState<AssistantRoleProfileId>(initialProfile);
  const [question, onQuestion] = useState(props.question ?? '');
  return <AssistantThread schoolId="pu" ready fallback={false} consent onConsent={noop}
    workContexts={EVERY_ASSISTANT_WORK_CONTEXT}
    turns={[]} states={{}} pending={false} asking={false} onStopAsk={noop} error=""
    recoverableQuestion="" onRecoverQuestion={noop} onConfirm={noop} onCancel={noop}
    {...props} onAsk={props.onAsk ?? noop} taskProfile={taskProfile} onTaskProfile={next => {
      props.onTaskProfile?.(next);
      onTaskProfile(next);
    }} question={question} onQuestion={onQuestion} />;
}
const work = () => screen.getByLabelText('目前處理的工作') as HTMLSelectElement;
const profile = () => screen.getByLabelText('目前要處理') as HTMLSelectElement;
beforeEach(() => { Element.prototype.scrollIntoView = vi.fn(); });

it.each([
  ['teacher', '查我的授課概況', 'get_teaching_overview'],
  ['merchant', '查我的門市營運概況，查學校電話', 'get_merchant_overview'],
] as const)('selecting %s work updates the submitted profile and lets the overview reach readers', (context, question, tool) => {
  const onAsk = vi.fn(() => {
    expect(assistantQuestionReadRoute(profile().value as AssistantRoleProfileId, question).roleGuide).toBeNull();
    expect(assistantRoleToolAllowed(profile().value, tool)).toBe(true);
  });
  render(<Harness question={question} onAsk={onAsk} />);
  fireEvent.change(work(), { target: { value: context } });
  expect(profile().value).toBe(context);
  expect(assistantRoleToolAllowed(profile().value, tool)).toBe(true);
  expect(assistantRoleToolAllowed(profile().value, 'get_due_work')).toBe(false);
  expect(assistantRoleToolAllowed(profile().value, 'list_food_orders')).toBe(false);
  fireEvent.click(screen.getByRole('button', { name: '送出' }));
  expect(onAsk).toHaveBeenCalledOnce();
});

it.each([['teacher', 'teacher'], ['merchant', 'merchant'], ['school', 'staff'], ['platform', 'operator']] as const)(
  'selecting profile %s synchronizes work context %s', (next, context) => {
    render(<Harness />);
    fireEvent.change(profile(), { target: { value: next } });
    expect(work().value).toBe(context);
    expect(profile().value).toBe(next);
  },
);

it.each(['teacher', 'merchant'] as const)('selecting a %s workspace suggestion explicitly aligns the submitted profile', preferredWorkContext => {
  const onTaskProfile = vi.fn();
  const onAsk = vi.fn(() => expect(profile().value).toBe(preferredWorkContext));
  const view = render(<Harness preferredWorkContext={preferredWorkContext} onTaskProfile={onTaskProfile} onAsk={onAsk} />);
  expect(profile().value).toBe('student');
  expect(work().value).toBe(preferredWorkContext);
  expect(onTaskProfile).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: preferredWorkContext === 'teacher' ? '查我的授課概況' : '查我的門市營運概況' }));
  fireEvent.click(screen.getByRole('button', { name: '送出' }));
  expect(onAsk).toHaveBeenCalledOnce();
  expect(onTaskProfile).toHaveBeenCalledExactlyOnceWith(preferredWorkContext);
  fireEvent.change(work(), { target: { value: 'merchant' } });
  expect(onTaskProfile).toHaveBeenLastCalledWith('merchant');
  view.rerender(<Harness preferredWorkContext="student" />);
  expect(profile().value).toBe('merchant');
  expect(work().value).toBe('merchant');
});

it('shows the loaded workspace preference on the first render without changing the task profile', () => {
  const container = document.createElement('div');
  container.innerHTML = renderToStaticMarkup(<Harness preferredWorkContext="teacher" />);
  const selects = Array.from(container.querySelectorAll('select'));
  expect(selects.map(select => select.value)).toEqual(['student', 'teacher']);
});

it('a generic daily briefing suggestion carries the explicitly chosen workspace without sending it', () => {
  const onTaskProfile = vi.fn();
  const onAsk = vi.fn();
  render(<Harness preferredWorkContext="teacher" ready={false} consent={false}
    onTaskProfile={onTaskProfile} onAsk={onAsk} />);
  expect(profile().value).toBe('student');
  fireEvent.click(screen.getByRole('button', { name: '整理今天的工作' }));
  expect(profile().value).toBe('teacher');
  expect((screen.getByLabelText('問題') as HTMLTextAreaElement).value).toBe('整理今天的工作');
  expect(onTaskProfile).toHaveBeenCalledExactlyOnceWith('teacher');
  expect(onAsk).not.toHaveBeenCalled();
  expect((screen.getByRole('checkbox') as HTMLInputElement).checked).toBe(false);
  fireEvent.click(screen.getByRole('button', { name: '送出' }));
  expect(onAsk).toHaveBeenCalledOnce();
});

it('the inline student entrance exposes the briefing without requiring model consent', () => {
  const onAsk = vi.fn();
  render(<Harness inline ready={false} consent={false} onAsk={onAsk} />);
  fireEvent.click(screen.getByRole('button', { name: '整理今天的工作' }));
  expect((screen.getByLabelText('問題') as HTMLTextAreaElement).value).toBe('整理今天的工作');
  expect(onAsk).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: '送出' }));
  expect(onAsk).toHaveBeenCalledOnce();
});

it('a rejected third draft does not silently switch the original question into another context', () => {
  const onTaskProfile = vi.fn();
  const view = render(<Harness question="第一份手寫內容" onTaskProfile={onTaskProfile} />);
  fireEvent.click(screen.getByRole('button', { name: '這禮拜有什麼要交的' }));
  fireEvent.change(screen.getByLabelText('問題'), { target: { value: '第二份手寫內容' } });
  view.rerender(<Harness preferredWorkContext="teacher" onTaskProfile={onTaskProfile} />);
  expect(work().value).toBe('teacher');
  fireEvent.click(screen.getByRole('button', { name: '整理今天的工作' }));
  expect(profile().value).toBe('student');
  expect((screen.getByLabelText('問題') as HTMLTextAreaElement).value).toBe('第二份手寫內容');
  expect(screen.getByRole('status').textContent).toContain('兩份草稿都已保留');
  expect(onTaskProfile).not.toHaveBeenCalled();
});

it('locks a suggested context that differs from the pending task, including direct handler events', () => {
  const onTaskProfile = vi.fn();
  render(<Harness preferredWorkContext="teacher" taskProfileLocked onTaskProfile={onTaskProfile} />);
  const chip = screen.getByRole('button', { name: '整理今天的工作' }) as HTMLButtonElement;
  expect(chip.disabled).toBe(true);
  fireEvent.click(chip);
  fireEvent.change(work(), { target: { value: 'teacher' } });
  expect(profile().value).toBe('student');
  expect((screen.getByLabelText('問題') as HTMLTextAreaElement).value).toBe('');
  expect(onTaskProfile).not.toHaveBeenCalled();
});

it('initializes explicit overview entries and respects an existing nonstudent task profile', () => {
  const view = render(<Harness question="查我的授課概況" />);
  expect(profile().value).toBe('teacher');
  view.unmount();
  render(<Harness initialProfile="merchant" preferredWorkContext="teacher" />);
  expect(profile().value).toBe('merchant');
  expect(work().value).toBe('merchant');
});

it('locks both context controls while an existing operation is unresolved', () => {
  const onTaskProfile = vi.fn();
  const onAsk = vi.fn();
  const view = render(<Harness initialProfile="teacher" taskProfileLocked onTaskProfile={onTaskProfile} onAsk={onAsk} />);
  const conversation = screen.getByRole('log');
  expect(profile().disabled).toBe(true);
  expect(work().disabled).toBe(true);
  fireEvent.change(work(), { target: { value: 'merchant' } });
  expect(profile().value).toBe('teacher');
  expect(work().value).toBe('teacher');
  expect(screen.queryByRole('button', { name: '查我的門市營運概況' })).toBeNull();
  expect(screen.getByRole('log')).toBe(conversation);
  expect(onTaskProfile).not.toHaveBeenCalled();
  expect(onAsk).not.toHaveBeenCalled();
  view.rerender(<Harness initialProfile="teacher" onTaskProfile={onTaskProfile} onAsk={onAsk} />);
  expect(profile().value).toBe('teacher');
  expect(onTaskProfile).not.toHaveBeenCalled();
  fireEvent.change(work(), { target: { value: 'teacher' } });
  expect(onTaskProfile).toHaveBeenCalledExactlyOnceWith('teacher');
});

it('lists only the work this account has in both menus', () => {
  render(<Harness workContexts={{ contexts: ['student', 'merchant'], settled: true }} />);
  expect(Array.from(work().options).map(option => option.value)).toEqual(['student', 'merchant']);
  expect(Array.from(profile().options).map(option => option.value)).toEqual(['student', 'merchant']);
});

it('shows 學生與個人 without a menu or a switching hint when the account has no other work', () => {
  render(<Harness taskProfileLocked workContexts={STUDENT_ONLY_ASSISTANT_WORK_CONTEXTS} />);
  expect(screen.queryByLabelText('目前處理的工作')).toBeNull();
  expect(screen.queryByLabelText('目前要處理')).toBeNull();
  expect(screen.getByText('目前要處理：學生與個人')).toBeTruthy();
  expect(screen.queryByText('先完成或取消目前的安排，再切換工作情境。')).toBeNull();
});

it('applies a teaching entry question only after teaching work is confirmed', () => {
  const onTaskProfile = vi.fn();
  const view = render(<Harness question="查我的授課概況" onTaskProfile={onTaskProfile}
    workContexts={STUDENT_ONLY_ASSISTANT_WORK_CONTEXTS} />);
  expect(onTaskProfile).not.toHaveBeenCalled();
  expect(screen.getByText('目前要處理：學生與個人')).toBeTruthy();
  view.rerender(<Harness question="查我的授課概況" onTaskProfile={onTaskProfile}
    workContexts={{ contexts: ['student', 'teacher'], settled: true }} />);
  expect(onTaskProfile).toHaveBeenCalledExactlyOnceWith('teacher');
  expect(profile().value).toBe('teacher');
  expect(work().value).toBe('teacher');
});
