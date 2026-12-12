export type AssistantAssignmentIntent = {
  selector: string;
  body: string;
  supported: boolean;
};

/** The draft is literal user text. It never becomes a model-generation task. */
export function parseAssistantAssignmentIntent(question: string): AssistantAssignmentIntent | null {
  if (typeof question !== 'string' || question.length > 10000) return null;
  const separator = /(?:繳交內容|提交內容|內容|文字)\s*[：:]\s*/u.exec(question);
  const command = (separator ? question.slice(0, separator.index) : question).trim()
    .replace(/[，,。！？?!：:\s]+$/u, '');
  if (/TronClass|玩課雲|學校平台|學校系統/iu.test(command)) return null;
  if (!/繳交|提交|交出|交作業/u.test(command) || !/作業|這份|那份|[「『"]/u.test(command)) return null;
  const body = separator ? question.slice(separator.index + separator[0].length).trim() : '';
  const prefix = command.replace(/^(?:請|麻煩)?(?:幫我|替我|我要|我想要|我想)?/u, '')
    .replace(/^(?:nuni|平台)\s*/iu, '');
  let target = /^(?:繳交|提交|交出)\s*(.*?)$/u.exec(prefix)?.[1];
  target ??= /^(?:把|將)\s*(.*?)\s*(?:繳交|提交|交出)$/u.exec(prefix)?.[1];
  if (prefix === '交作業') target = '作業';
  if (target === undefined) {
    // A mention such as 未交作業 or 要在哪裡繳交 remains a read/follow-up.
    // Only a direct instruction (including an explicitly negated one) belongs here.
    return /^(?:請)?(?:不要|別|不必|不需要|先不|取消|如果|假設|範例|翻譯)/u.test(command)
      ? { selector: '', body, supported: false } : null;
  }
  if (/不要|別|不必|不需要|先不|取消|如果|假設|範例|翻譯/u.test(command))
    return { selector: '', body, supported: false };
  target = target.trim();
  if (/^(?:(?:剛剛|剛才|上面)?(?:這份|那份))?(?:文字)?作業$/u.test(target) ||
      /^(?:剛剛|剛才|上面)?(?:這份|那份)$/u.test(target))
    return { selector: '', body, supported: body.length <= 8000 };
  const quoted = /^(?:文字作業|作業)?(?:「([^「」『』"]{1,240})」|『([^「」『』"]{1,240})』|"([^「」『』"]{1,240})")(?:作業)?$/u.exec(target);
  const selector = quoted?.slice(1).find(value => value !== undefined)?.trim() ?? '';
  return { selector, body, supported: !!selector && body.length <= 8000 };
}
