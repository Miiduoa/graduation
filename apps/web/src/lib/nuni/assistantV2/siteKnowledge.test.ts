import { describe, expect, it } from 'vitest';
import { ASSISTANT_SERVICES } from '@campus/shared/src/assistantServices';
import { isSiteKnowledgeQuestion, siteKnowledgeAnswer, siteKnowledgeIndex } from './siteKnowledge';

describe('site capability knowledge', () => {
  it.each(['nuni有哪些功能', '全站的所有功能', '這個網站有什麼服務', '你可以幫我做什麼？',
    '請介紹系統功能', '你有哪些工具'])('answers the full request %s without a model', question => {
    expect(isSiteKnowledgeQuestion(question)).toBe(true);
  });
  it.each(['nuni有哪些功能，順便查我的作業', '翻譯「你有哪些功能」', '不要介紹全站功能',
    '幫我查我的個人資料', '請介紹系統功能並幫我新增明天行程'])('keeps other requests intact: %s', question => {
    expect(isSiteKnowledgeQuestion(question)).toBe(false);
  });
  it('derives all names from the navigation registry in both prompt and direct answer', () => {
    const index = siteKnowledgeIndex(), answer = siteKnowledgeAnswer('student', 'pu');
    for (const service of ASSISTANT_SERVICES) {
      expect(index).toContain(`${service.id}=${service.label}`);
      expect(answer).toContain(service.label);
    }
    expect(answer).toContain('可找到入口');
    expect(answer).toContain('操作確認後會核對回執');
  });
  it('does not present Providence profile reads as connected for another campus', () => {
    const answer = siteKnowledgeAnswer('student', 'nthu');
    const readLine = answer.split('\n\n').find(line => line.startsWith('可查詢：'));
    const account = ASSISTANT_SERVICES.find(service => service.id === 'account')!;
    expect(readLine).not.toContain(account.label);
    expect(answer.split('\n\n').find(line => line.startsWith('可找到入口：'))).toContain(account.label);
  });
});
