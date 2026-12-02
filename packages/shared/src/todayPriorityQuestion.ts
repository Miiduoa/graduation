/** A standalone request for today's campus priorities can use the scoped readers directly. */
export function isTodayPriorityQuestion(question: string): boolean {
  if (question.length > 160 || /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u.test(question)) return false;
  const text = question.normalize('NFKC').trim().replace(/[?。!]$/, '').trimEnd();
  const when = /^(?:請問)?我?(?:今天|今日|現在)我?/u;
  if (!when.test(text)) return false;
  const request = text.replace(when, '');
  return /^(?:應該|該|要)?(?:優先|先)?(?:做|處理)(?:什麼|哪件事)(?:呢)?$/u.test(request) ||
    /^(?:有什麼|有哪些)(?:事(?:情)?)?(?:需要|要|該)(?:先)?(?:注意|處理)(?:的(?:事(?:情)?)?)?(?:嗎|呢)?$/u.test(request) ||
    /^(?:有沒有|有)(?:什麼)?(?:急事|要緊的事(?:情)?)(?:嗎|呢)?$/u.test(request);
}
