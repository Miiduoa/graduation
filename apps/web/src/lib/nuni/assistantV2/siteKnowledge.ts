import { ASSISTANT_SERVICES } from '@campus/shared/src/assistantServices';
import { getAssistantServiceCapability } from '@campus/shared/src/assistantTaskPlan';
import { assistantRoleToolAllowed, type AssistantRoleProfileId } from '@campus/shared/src/assistantRoleProfiles';

/** Built from the same registry as navigation; new service entries cannot silently disappear. */
export function siteKnowledgeIndex(): string {
  return '全站服務索引（服務存在不表示目前帳號已有讀寫權限；要查資料請用已提供的工具，細節用 list_campus_services）：' +
    ASSISTANT_SERVICES.map(service => `${service.id}=${service.label}`).join('；');
}

export function isSiteKnowledgeQuestion(question: string): boolean {
  if (question.length > 200 || /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}「」『』“”"`]/u.test(question)) return false;
  const text = question.normalize('NFKC').replace(/[\s？?。！!]/gu, '');
  return /^(?:(?:請問|請|幫我|告訴我|列出|介紹|說明|查詢|看看))*?(?:(?:nuni|Nuni|NUNI|全站|這個網站|這個系統|系統|平台)(?:有|的)?(?:全部|所有)?(?:有哪些|有什麼|哪些|什麼)?(?:功能|服務)(?:有哪些|有什麼)?|(?:你|助理)(?:能|可以)(?:幫我)?(?:做什麼|做哪些事|處理什麼|處理哪些事)|(?:你|助理)(?:有|有哪些|有什麼)(?:功能|工具|能力)|(?:全部|所有)功能)(?:呢|嗎)?$/.test(text);
}

/** Service knowledge is public metadata. This answer makes no personal-data reads. */
export function siteKnowledgeAnswer(profile: AssistantRoleProfileId, schoolId: string): string {
  const groups = new Map<string, string[]>([
    ['可查詢', []], ['可準備操作', []], ['可找到入口', []],
  ]);
  for (const service of ASSISTANT_SERVICES) {
    const capability = getAssistantServiceCapability(service.id);
    const available = capability?.tools.filter(tool => assistantRoleToolAllowed(profile, tool)) ?? [];
    const schoolRead = !['tronclass', 'account'].includes(service.id) || schoolId === 'pu';
    const mode = schoolRead && capability?.modes.includes('prepare') &&
      available.some(tool => tool.startsWith('propose_') && tool !== 'propose_open_page') ? '可準備操作'
      : schoolRead && capability?.modes.includes('read') &&
        available.some(tool => tool.startsWith('get_') || tool.startsWith('list_') && tool !== 'list_campus_services') ? '可查詢'
      : '可找到入口';
    groups.get(mode)!.push(service.label);
  }
  return ['我可以辨識全站的服務，並依目前任務情境使用已接通的查詢與操作工具。',
    ...[...groups].filter(([, labels]) => labels.length).map(([label, labels]) => `${label}：${labels.join('、')}。`),
    '個人資料會使用目前登入帳號的來源；讀不到或權限未開啟時會標示原因。操作確認後會核對回執，再回報完成結果。',
  ].join('\n\n');
}
