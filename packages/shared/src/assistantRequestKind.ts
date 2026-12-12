/**
 * Whether a typed request only reads information or asks nuni to change
 * something. A "read" may be sent as soon as it is typed; a "write" opens the
 * assistant with the draft so the person can review it before sending.
 *
 * This is a presentation decision only. Every change the assistant proposes is
 * still shown as a confirmation card and is never executed by sending a
 * question, so a misclassification costs one extra click, never a silent write.
 * Measured against evals/assistant/cases.json.
 */
export type AssistantRequestKind = 'read' | 'write';

/** Verbs that are a request to change state on their own ("報修", "取消訂單"). */
const ACTION = new RegExp(
  [
    '預約|預訂|訂位|訂餐|訂購|下單|點餐|點一[份杯碗個盒]|續借|還書|歸還|請假|報修|取消|刪除|移除|報名',
    '送出|提交|繳交|排進|排入|排到|加到行事曆|加入行事曆|加進行事曆|提醒我|設定提醒|簽到|退選|加選',
    '請.{0,8}[病事公喪產婚]假',
    // Describing a broken fixture in one's room is a repair request.
    '(?:宿舍|房間|寢室|冷氣|空調|馬桶|水龍頭|燈|門鎖|熱水).{0,8}(?:壞了|壞掉|故障|漏水|不亮|不冷|不熱|堵住|塞住|打不開)',
    '\\b(?:book|reserve|order|cancel|borrow|renew|register|sign me up|submit|remind me|delete)\\b',
  ].join('|'),
  'i',
);
/** Short verbs that only read as a command right after a direct request ("幫我借…"). */
const DIRECTED_ACTION =
  /(?:幫我|替我|幫忙|麻煩你?|我要|我想要?|給我|請)(?:[把在跟向][^，。,.？?]{1,16}?)?(?:訂|點(?![開進])|借|還|買|搶|寄|傳|發|交|繳|改|換|排|加(?!油)|建立|新增|安排|設定|上傳|匯入|修改|更改|回覆|發布)/;
/** A request that starts with the action itself ("取消我的預約", "匯入課表"). */
const LEADING_ACTION =
  /^(?:請)?(?:取消|刪除|移除|預約|預訂|報名|續借|退選|加選|提交|送出|繳交|匯入(?![的紀成])|新增(?![的了])|建立|上傳|發布|把[^，。,.？?]{1,24}?(?:加到|加入|加進|排進|排入|改成|改到|刪除|取消))|^(?:book|reserve|order|cancel|borrow|renew|submit|remind me|delete)\b/i;
const IMPERATIVE = /幫我|替我|幫忙|麻煩你?|我要|我想要?|給我|請幫|直接|\b(?:for me|please)\b/i;
/** Asking about something that already happened, or about its state. */
const STATUS = /進度|狀態|紀錄|記錄|結果|通過了|成功了|好了沒|了嗎|了沒|\b(?:status|did|was|has)\b/i;
/** Deadline words ask a question unless the sentence is a direct request ("續借快到期的書"). */
const DEADLINE = /到期|期限|截止|多久/;
/** Looking at one's own records ("我的預約有哪些"). */
const OWN_RECORDS = /我的.{0,4}(?:預約|訂單|報名|請假|報修|借閱|申請)/;
/** Asking how something works or where to find it. */
const HOW_TO =
  /怎麼|怎樣|如何|在哪|哪裡|哪個|流程|步驟|規定|辦法|須知|要準備|需要什麼|可以.{0,8}嗎|能不能|(?:時間|日期|時段|方式|資格|費用|條件|地點|規則|說明)[？?。!！\s]*$|^(?:how|where|when|what|which)\b/i;
const INTERROGATIVE = /哪些|多少|幾[點號個天堂次]|什麼|有沒有|是否|嗎|呢|[?？]/;

export function assistantRequestKind(text: string): AssistantRequestKind {
  const request = String(text ?? '').trim().slice(0, 1000);
  if (!request) return 'read';
  const leading = LEADING_ACTION.test(request);
  if (!leading && !ACTION.test(request) && !DIRECTED_ACTION.test(request)) return 'read';
  if (STATUS.test(request)) return 'read';
  if (IMPERATIVE.test(request)) return 'write';
  if (DEADLINE.test(request) || HOW_TO.test(request) || INTERROGATIVE.test(request)) return 'read';
  if (!leading && OWN_RECORDS.test(request)) return 'read';
  return 'write';
}
