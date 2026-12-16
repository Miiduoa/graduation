export function isFoodBudgetTransitQuestion(question: string): boolean {
  const budget = /[0-9]+[ ]*元[ ]*(內|以內|以下|不超過)/.test(question);
  const transit = /(公車|巴士)/.test(question);
  const choice = /(吃|餐|買|選擇|有什麼|推薦)/.test(question);
  const write = /(下單|付款|訂餐|幫我訂|預約|取消訂單|結帳)/.test(question);
  return budget && transit && choice && !write;
}
