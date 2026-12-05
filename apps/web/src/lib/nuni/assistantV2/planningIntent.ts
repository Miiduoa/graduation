const planning = /規劃|安排|排寫|幫我排(?!隊)|幫我留(?!言)|留.?(?:一)?小時/;
const declinePrefix = '^(?:(?:我|請|麻煩你?|現在|目前|這次|先|今天|今日|明天|明日|後天|後日|\\d{4}-\\d{2}-\\d{2})\\s*)*(?:不要|不用|不必|無須|不需要|不想|先別|別|不是要)(?:(?:再|繼續|自動|直接|先|現在|你|幫我|替我|為我|代我|幫忙)\\s*)*';
const declined = new RegExp(declinePrefix + '(?:規劃|安排|排寫|排(?!隊)|留.?(?:一)?小時)');
const declinedObject = new RegExp(declinePrefix + '把.{1,80}?(?:規劃|安排|排寫)');
const planScope = '(?:今天|今日|明天|明日|後天|後日|\\d{4}-\\d{2}-\\d{2}|這個|這份|這次|那個|那份|原本|原來|剛才|剛剛)的?';
const declinedNoun = new RegExp(declinePrefix + planScope + '(?:規劃|安排|排程|計畫)');
const stoppedNoun = new RegExp('^(?:我的?)?' + planScope + '(?:規劃|安排|排程|計畫)(?:我)?(?:先)?(?:不要|不用|不必|不需要)(?:了|吧|啦|謝謝|\\s)*$');
const shortStop = /^(?:算了|先不用了?|不用了|先停下?|先停止)(?:[吧啦啊]|謝謝)*$/;
const separators = /[，,；;。！？!?]+|(?:但是|不過|而是)|但(?=我|請|幫|要|還|改|現在|先|查|看)|(?:改成|改為)(?=請|幫我|替我|查|看|規劃|安排|排寫|列出|告訴我)|(?:並且|然後|接著|順便|另外|也)(?=請|幫我|替我|查|看|規劃|安排|排寫|告訴我)|(?=(?:我)?(?:只想|只要|只需要|只需)(?:查|看|列出|告訴我))/;

function explicitDays(clause: string): { kind: 'relative' | 'date'; days: Set<string> } | null {
  if (/[「」『』“”"`]|大後天/.test(clause)) return null;
  const dates = clause.match(/\d{4}-\d{2}-\d{2}/g) || [];
  const relative = clause.match(/今天|今日|明天|明日|後天|後日/g) || [];
  if ((!dates.length && !relative.length) || (dates.length && relative.length)) return null;
  return dates.length ? { kind: 'date', days: new Set(dates) } : {
    kind: 'relative', days: new Set(relative.map(day => /今/.test(day) ? 'today' : /明/.test(day) ? 'tomorrow' : 'after-tomorrow')),
  };
}

function clearlyDifferentDays(left: string, right: string): boolean {
  const before = explicitDays(left), denial = explicitDays(right);
  return !!before && !!denial && before.kind === denial.kind &&
    [...before.days].every(day => !denial.days.has(day));
}

/** Remove only declined planning clauses, retaining other requests and their
 * scopes. A later refusal cancels earlier plans unless their explicit date
 * scopes are disjoint. Ambiguous scope never keeps an earlier affirmative plan.
 * A subsequent renewed request stays active. This never grants write authority.
 */
export function withoutDeclinedPlanning(question: string): string {
  if (question.length > 1000 || /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u.test(question)) return question;
  const clauses = question.split(separators).map(clause => clause.trim()).filter(Boolean);
  let kept: string[] = [];
  let changed = false;
  for (const clause of clauses) {
    const denial = declined.test(clause) || declinedObject.test(clause) || declinedNoun.test(clause) || stoppedNoun.test(clause);
    const stop = shortStop.test(clause) && kept.some(part => planning.test(part));
    if (denial || stop) {
      // A nonempty tail is not proof of a different task: "不用規劃明天作業"
      // also revokes "規劃明天作業". Preserve only demonstrably disjoint dates.
      kept = kept.filter(part => !planning.test(part) || (!stop && clearlyDifferentDays(part, clause)));
      changed = true;
      continue;
    }
    kept.push(clause);
  }
  if (!changed) return question;
  return kept.map(clause => clause
    .replace(/^(?:改成|改為|還是)\s*/, '')
    .replace(/^(?:我)?(?:只想|只要|只需要|只需|僅想|僅需|僅要)(?=查|看|列出|告訴我)/, ''))
    .join('，');
}
