import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react-native';
import { answerAgentAsk, parseAgentAsk } from '@campus/shared/src/agentAsk';
import { createAgentMind } from '@campus/shared/src/agentMind';
import { AgentDeviceReply } from '../components/agentPerception/AgentDeviceReply';
import { agentDeviceReplyData } from '../features/campusAssistant';

jest.mock('@expo/vector-icons', () => ({ Ionicons: () => null }));
jest.mock('../firebase', () => ({
  getAuthInstance: () => ({ currentUser: null }),
  getFunctionsInstance: () => ({}),
  isFirebaseMockMode: () => false,
}));

const NOW = Date.parse('2026-12-07T09:00:00+08:00');

/** What the engine itself answers to a sentence, on a fresh mind. */
function engineReply(sentence: string) {
  const intent = parseAgentAsk(sentence, NOW);
  if (!intent) throw new Error('not a device sentence: ' + sentence);
  return answerAgentAsk(createAgentMind('pu', NOW), intent, NOW).reply;
}

const empty = { links: [], suggestions: [], basis: '', saved: [] };

test('renders nothing when an answer has nothing besides its text', () => {
  const { toJSON } = render(<AgentDeviceReply reply={empty} onOpenHref={jest.fn()} />);
  expect(toJSON()).toBeNull();
});

test('a link opens through the host, and suggestions are offered only on the latest answer', () => {
  const onOpenHref = jest.fn();
  const onSuggest = jest.fn();
  const reply = { ...empty, links: [{ label: '查看課表', href: '/timetable' }], suggestions: ['今天有什麼事'],
    basis: '根據這支手機上的課表' };
  const { rerender } = render(<AgentDeviceReply reply={reply} onOpenHref={onOpenHref} onSuggest={onSuggest} />);
  fireEvent.press(screen.getByRole('button', { name: '查看課表' }));
  expect(onOpenHref).toHaveBeenCalledWith('/timetable');
  expect(screen.getByText('根據這支手機上的課表')).toBeTruthy();
  fireEvent.press(screen.getByRole('button', { name: '今天有什麼事' }));
  expect(onSuggest).toHaveBeenCalledWith('今天有什麼事');
  rerender(<AgentDeviceReply reply={reply} onOpenHref={onOpenHref} />);
  expect(screen.queryByRole('button', { name: '今天有什麼事' })).toBeNull();
});

test('what was noted shows with a way to take it back, and the undo is confirmed', () => {
  const onUndo = jest.fn();
  const saved = { ...empty, saved: [{ id: 'm1', text: '住在宿舍' }] };
  const { rerender } = render(<AgentDeviceReply reply={saved} onOpenHref={jest.fn()} onUndo={onUndo} />);
  expect(screen.getByText('已記在這支手機：住在宿舍')).toBeTruthy();
  // Several answers can each offer this: the name says which memory it takes back.
  fireEvent.press(screen.getByRole('button', { name: '不要記這個：住在宿舍' }));
  expect(onUndo).toHaveBeenCalledTimes(1);
  rerender(<AgentDeviceReply reply={empty} undone onOpenHref={jest.fn()} />);
  expect(screen.queryByText(/已記在這支手機/)).toBeNull();
  expect(screen.getByText('已取消，這件事不會被記住。')).toBeTruthy();
});

test('buttons are disabled while the conversation is busy', () => {
  const onOpenHref = jest.fn();
  render(<AgentDeviceReply disabled reply={{ ...empty, links: [{ label: '查看課表', href: '/timetable' }] }}
    onOpenHref={onOpenHref} />);
  fireEvent.press(screen.getByRole('button', { name: '查看課表' }));
  expect(onOpenHref).not.toHaveBeenCalled();
});

test('renders a real engine reply: a reminder set on the phone, with its provenance', () => {
  const reply = engineReply('提醒我明天早上八點交報告');
  const data = agentDeviceReplyData(reply);
  const onSuggest = jest.fn();
  render(<AgentDeviceReply reply={data} onOpenHref={jest.fn()} onSuggest={onSuggest} />);
  if (data.basis) expect(screen.getByText(data.basis)).toBeTruthy();
  for (const link of data.links) expect(screen.getByRole('button', { name: link.label })).toBeTruthy();
  for (const phrase of data.suggestions) expect(screen.getByRole('button', { name: phrase })).toBeTruthy();
  expect(data.links.length + data.suggestions.length + (data.basis ? 1 : 0)).toBeGreaterThan(0);
});
