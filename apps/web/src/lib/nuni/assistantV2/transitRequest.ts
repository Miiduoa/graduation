import { hasCampusNext, normalizeTransitRouteName } from '../../transit';
import type { Obj } from './contracts';

// Conjunctions inside a place name (和平路) are valid. A conjunction followed
// by another task or owned data is a separate clause, never a destination.
const followupTask = /(?:和|與|並|也|還要)(?:(?:也|再)?(?:幫我|替我|請|查|看|找|安排|新增|刪除|提交|繳|交|讀取|提醒|告訴)|(?:我(?:的)?|個人|使用者|學校的)?(?:作業|課表|行程|學號|姓名|年級|班級|身分|身份|成績|學分|公告|通知|資料|教材|訂單|課程))/;

/** Only a complete transit clause is consumed. Other tasks and unsupported
 * origins stay on the conversational path instead of becoming a campus trip. */
export function parseAssistantTransitRequest(question: string, schoolId: string): Obj | null {
  const original = question.normalize('NFKC').trim().replace(/[。！？!?]+$/, '');
  if (!original || original.length > 180 || /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}，,；;、]/u.test(original) ||
      /不要|不用|不必|別查|假設|例如|翻譯|明天|後天|昨天|前天|下週|下周|每天|每日|每週|每周|自動/.test(original)) return null;
  const prefix = /^(?:(?:請問|請|麻煩|幫我|替我|我想|我要|我|想|要|查詢|查一下|查|查看|看一下|看看|看|找一下|找)\s*)+/;
  let text = original.replace(prefix, '').trim();
  const origin = text.match(/^(?:從|由)(靜宜大學|靜宜|學校|校門口|校園)(?:出發)?/);
  if (origin) {
    if (/靜宜/.test(origin[1]) && schoolId !== 'pu') return null;
    text = text.slice(origin[0].length).trim();
  } else if (/^(?:從|由)/.test(text)) return null;

  if (schoolId === 'pu' && !/^(?:公車|巴士)到站(?:資訊|資料|時間)?(?:嗎|呢)?$/.test(text)) {
    const destination = text.match(/^(?:搭乘|搭|坐)?(?:公車|巴士)(?:去|到|前往|往|回)(.{2,40}?)(?:要?怎麼搭|要?怎麼去|路線|可以嗎|嗎|呢)?$/)?.[1] ??
      text.match(/^(?:去|到|前往|往|回)(.{2,40}?)(?:的?(?:公車|巴士)(?:路線|怎麼搭)?|(?:要|可以|能)?(?:搭|坐)(?:哪班|哪路|哪一班|什麼|哪個)(?:公車|巴士)|(?:要)?(?:怎麼|如何)(?:搭|坐)(?:公車|巴士))(?:嗎|呢)?$/)?.[1];
    if (destination && !/要怎麼|如何|[?？]/.test(destination) &&
        !/還有|順便|另外|以及|並且|然後|接著|同時/.test(destination) && !followupTask.test(destination.replace(/\s+/g, '')))
      return { action: 'direct', destination: destination.trim() };
  }

  text = text.replace(/^(?:(?:現在|目前|今天|校園|學校|校門口|我們學校|靜宜大學|靜宜)(?:附近|的)?\s*)+/, '');
  text = text.replace(/\s+/g, '');
  if (/靜宜/.test(original) && schoolId !== 'pu') return null;
  const route = normalizeTransitRouteName(text.match(/^(?:公車|巴士)?\s*([\p{L}]?\d{1,4}(?:[A-Za-z]|區\d?|副|繞|延|快|支|左|右)?)(?:路)?(?:公車|巴士)?(?:的)?(?:到站(?:時間|資訊)?|(?:還要|還有|大概|要)?(?:多久|幾分鐘|何時|什麼時候)(?:會|才會|才)?(?:到站|到|來)?|來了沒|到了沒)(?:了|嗎|呢)?$/u)?.[1]);
  if (route) return { action: hasCampusNext(schoolId) ? 'campus-next' : 'campus', route };
  if (/^(?:公車站牌|公車站點|公車站名|公車站)(?:清單|有哪些|有什麼|在哪裡|資訊|資料|嗎|呢)?$/.test(text))
    return { action: 'campus' };
  if (/^(?:公車|交通|公車交通|巴士|公車到站|到站)(?:的)?(?:到站(?:時間|資訊)?|資訊|資料|班次|(?:還要|還有|大概|要)?(?:多久|幾分鐘|何時|什麼時候)(?:會|才會|才)?(?:到站|到|來)?|來了沒|到了沒)?(?:了|嗎|呢|一下)?$/.test(text) ||
      /^(?:有哪些|有什麼|哪幾班)(?:公車|巴士)$/.test(text))
    return { action: hasCampusNext(schoolId) ? 'campus-next' : 'campus' };
  return null;
}
