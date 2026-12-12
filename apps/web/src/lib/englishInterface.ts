/**
 * English interface: the site is written in Traditional Chinese, and most
 * screens do not pass their copy through `useWebLanguage`. When English is
 * selected, the visible text and the accessible names are swapped from a
 * zh → en phrase table (`i18n/en.json`). The table is loaded only in English.
 */

export type PhraseTable = Readonly<Record<string, string>>;

const han = /[㐀-鿿]/;
const weekdays: Record<string, string> = {
  日: 'Sunday',
  天: 'Sunday',
  一: 'Monday',
  二: 'Tuesday',
  三: 'Wednesday',
  四: 'Thursday',
  五: 'Friday',
  六: 'Saturday',
};
// Joiners between two known phrases, e.g. 學習與課務.
const glue: Record<string, string> = { 與: 'and', 和: 'and', 及: 'and', 或: 'or', 跟: 'and' };
const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

const punctuation: Array<[RegExp, string]> = [
  [/：/g, ': '],
  [/，/g, ', '],
  [/、/g, ', '],
  [/；/g, '; '],
  [/。/g, '. '],
  [/！/g, '! '],
  [/？/g, '? '],
  [/（/g, ' ('],
  [/）/g, ') '],
  [/「|」|『|』/g, '"'],
  [/・|·/g, ' · '],
  [/…/g, '…'],
];

// Dates, times and counts that are composed in code rather than looked up.
const rules: Array<[RegExp, (...groups: string[]) => string]> = [
  [/(\d{4})\s*年\s*(\d{1,2})\s*月\s*(\d{1,2})\s*日/g, (_, y, m, d) => `${months[Number(m) - 1] ?? m} ${Number(d)}, ${y}`],
  [/(\d{1,2})\s*月\s*(\d{1,2})\s*日/g, (_, m, d) => `${months[Number(m) - 1] ?? m} ${Number(d)}`],
  [/(\d{4})\s*年\s*(\d{1,2})\s*月/g, (_, y, m) => `${months[Number(m) - 1] ?? m} ${y}`],
  [/(?:星期|週|周|禮拜)([日天一二三四五六])/g, (_, d) => weekdays[d] ?? d],
  [/(上午|早上)\s*(\d{1,2}:\d{2})/g, (_, __, t) => `${t} AM`],
  [/(下午|晚上)\s*(\d{1,2}:\d{2})/g, (_, __, t) => `${t} PM`],
  [/(\d+)\s*分鐘/g, (_, n) => `${n} min`],
  [/(\d+)\s*小時/g, (_, n) => `${n} hr`],
  [/(\d+)\s*秒/g, (_, n) => `${n} sec`],
  [/(\d+)\s*天/g, (_, n) => `${n} ${n === '1' ? 'day' : 'days'}`],
  [/(\d+)\s*週/g, (_, n) => `${n} ${n === '1' ? 'week' : 'weeks'}`],
  [/(\d+)\s*個月/g, (_, n) => `${n} ${n === '1' ? 'month' : 'months'}`],
  [/(\d+)\s*學分/g, (_, n) => `${n} ${n === '1' ? 'credit' : 'credits'}`],
  [/(\d+)\s*(?:項|件|個|筆|則|門|堂|份|次)/g, (_, n) => `${n} `],
  [/(\d+)\s*人/g, (_, n) => `${n} ${n === '1' ? 'person' : 'people'}`],
  [/(\d+(?:\.\d+)?)\s*元/g, (_, n) => `NT$${n}`],
  [/(\d+(?:\.\d+)?)\s*公尺/g, (_, n) => `${n} m`],
  [/(\d+(?:\.\d+)?)\s*公里/g, (_, n) => `${n} km`],
  [/第\s*(\d+)\s*節/g, (_, n) => `Period ${n}`],
  [/第\s*(\d+)\s*週/g, (_, n) => `Week ${n}`],
  [/第\s*(\d+)\s*頁/g, (_, n) => `Page ${n}`],
  [/(\d+)\s*年級/g, (_, n) => `Year ${n}`],
];

export type EnglishTranslator = {
  (text: string): string;
  /** Longest table key that may appear inside a composed string. */
  readonly maxPart: number;
};

/** Builds a cached translator for one phrase table. */
export function createEnglishTranslator(table: PhraseTable): EnglishTranslator {
  const cache = new Map<string, string>();
  let maxPart = 0;
  for (const key of Object.keys(table)) {
    if (key.length <= 40 && key.length > maxPart) maxPart = key.length;
  }

  const exact = (value: string) => {
    const hit = table[value];
    return typeof hit === 'string' && hit ? hit : undefined;
  };

  function composed(text: string): string {
    let value = text;
    for (const [pattern, replace] of rules) value = value.replace(pattern, replace as never);
    if (!han.test(value)) return tidy(value);
    // Greedy longest match of known phrases inside a string built from parts.
    let out = '';
    let index = 0;
    let lastWasPhrase = false;
    while (index < value.length) {
      if (!han.test(value[index]!)) {
        out += value[index];
        index += 1;
        lastWasPhrase = false;
        continue;
      }
      let matched = '';
      const limit = Math.min(maxPart, value.length - index);
      for (let length = limit; length >= 2; length -= 1) {
        const part = value.slice(index, index + length);
        const hit = exact(part);
        if (hit) {
          matched = hit;
          index += length;
          break;
        }
      }
      if (!matched && glue[value[index]!] && lastWasPhrase) {
        out += ` ${glue[value[index]!]}`;
        index += 1;
        lastWasPhrase = false;
        continue;
      }
      if (matched) {
        if (lastWasPhrase || /[\w)\]]$/.test(out)) out += ' ';
        out += matched;
        lastWasPhrase = true;
      } else {
        out += value[index];
        index += 1;
        lastWasPhrase = false;
      }
    }
    // Half-translated text reads worse than the original: keep Chinese then.
    return han.test(out) ? text : tidy(out);
  }

  const translate = ((text: string) => {
    if (!han.test(text)) return text;
    const cached = cache.get(text);
    if (cached !== undefined) return cached;
    const trimmed = text.trim();
    const lead = text.slice(0, text.indexOf(trimmed));
    const tail = text.slice(lead.length + trimmed.length);
    const result = lead + (exact(trimmed) ?? composed(trimmed)) + tail;
    if (cache.size > 20000) cache.clear();
    cache.set(text, result);
    return result;
  }) as EnglishTranslator;
  Object.defineProperty(translate, 'maxPart', { value: maxPart });
  return translate;
}

function tidy(value: string): string {
  let out = value;
  for (const [pattern, replace] of punctuation) out = out.replace(pattern, replace);
  return out
    .replace(/\s+([,.;:!?)])/g, '$1')
    .replace(/\(\s+/g, '(')
    .replace(/ {2,}/g, ' ')
    .trim();
}

export function hasChinese(text: string | null | undefined): boolean {
  return !!text && han.test(text);
}
