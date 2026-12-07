import { expect, it } from 'vitest';
import { clearAllAssistantQuestions, clearAssistantQuestions, rememberAssistantQuestion } from './assistantRecentQuestions';

const read = (account: string) => JSON.parse(localStorage.getItem('nuni:assistant-recent:' + account) ?? '[]');

it('keeps a short, de-duplicated, per-account list', () => {
  for (const question of ['一', '二', '三', '四', '五', '六', '七']) rememberAssistantQuestion('alpha', question);
  rememberAssistantQuestion('alpha', '  三  ');
  expect(read('alpha')).toEqual(['三', '七', '六', '五', '四', '二']);
  rememberAssistantQuestion('alpha', '長'.repeat(200));
  expect(read('alpha')[0]).toHaveLength(120);
  rememberAssistantQuestion('', '匿名問題');
  rememberAssistantQuestion('beta', '   ');
  expect(localStorage.getItem('nuni:assistant-recent:')).toBeNull();
  expect(read('beta')).toEqual([]);
});

it('clears one account or every account on sign-out', () => {
  rememberAssistantQuestion('alpha', '問題 A');
  rememberAssistantQuestion('beta', '問題 B');
  localStorage.setItem('unrelated', 'kept');
  clearAssistantQuestions('alpha');
  expect(read('alpha')).toEqual([]);
  expect(read('beta')).toEqual(['問題 B']);
  clearAllAssistantQuestions();
  expect(read('beta')).toEqual([]);
  expect(localStorage.getItem('unrelated')).toBe('kept');
});
