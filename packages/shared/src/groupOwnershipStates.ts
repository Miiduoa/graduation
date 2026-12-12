/**
 * 群組擁有權轉讓的結果分類（Figma R606–R611）。
 * - ineligible：伺服器明確拒絕接任人（已不是有效成員、帳號不存在、訪客、已是擁有者），要重新選擇成員。
 * - unknown：送出後沒有拿到可信的回條（逾時、連線中斷、回條不完整、角色尚未反映），
 *   不能當成成功或失敗；以同一個操作代碼再確認一次。
 * - failed：其他明確的拒絕（沒有權限、群組狀態不允許）。
 */
export type GroupOwnershipFailureKind = 'ineligible' | 'unknown' | 'failed';

export function classifyGroupOwnershipFailure(message: string): GroupOwnershipFailureKind {
  const text = message.trim();
  if (/^接收對象/.test(text)) return 'ineligible';
  if (
    !text ||
    /未能確認轉讓結果|尚未反映|無法確認你的成員狀態|轉讓已送出|abort|fetch|network|timeout|逾時|連線/i.test(text)
  )
    return 'unknown';
  return 'failed';
}

export const GROUP_OWNERSHIP_COPY = {
  pickTitle: '選擇群組接任人',
  searchLabel: '搜尋成員',
  emptyTitle: '沒有可接任的成員',
  emptyMessage: '目前沒有其他有效群組成員可以接任。',
  noMatchTitle: '沒有符合搜尋的成員',
  confirmTitle: '確認轉讓群組擁有權',
  confirmChecked: '已確認接任人與轉讓結果',
  confirmAction: '確認轉讓',
  doneTitle: '群組擁有權已轉讓',
  unknownTitle: '確認原轉讓結果',
  unknownStatus: '結果尚未確認',
  unknownAction: '確認原操作結果',
  ineligibleTitle: '群組轉讓未完成',
  ineligibleStatus: '接任人已不是有效成員',
  failedTitle: '群組轉讓未完成',
  backToList: '返回名單',
  backToGroup: '返回群組',
  rechoose: '重新選擇成員',
  clearFilter: '清除篩選',
} as const;

export function groupOwnershipRoleAfter(recipient: string): string {
  return `${recipient}成為唯一擁有者，你改為一般成員`;
}
