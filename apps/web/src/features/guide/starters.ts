/** First questions offered to a visitor; each one has a real answer without an account. */
export const GUIDE_STARTERS = [
  '現在哪裡有東西吃',
  '圖書館怎麼走',
  '下一班公車',
  '今天有什麼課',
] as const;

const englishStarters: Record<string, string> = {
  '100 元以內吃什麼': 'What can I eat for under NT$100?',
  哪裡有咖啡: 'Where can I get coffee?',
  圖書館開到幾點: 'When does the library close?',
  哪裡可以影印: 'Where can I make photocopies?',
  怎麼去沙鹿車站: 'How do I get to Shalu Station?',
  怎麼去台中車站: 'How do I get to Taichung Station?',
  體育館在哪: 'Where is the gym?',
  哪裡可以停車: 'Where can I park?',
  明天有什麼課: 'What classes do I have tomorrow?',
  下一堂課在哪: 'Where is my next class?',
  現在哪裡有東西吃: 'Where can I eat now?',
  圖書館怎麼走: 'How do I get to the library?',
  下一班公車: 'When is the next bus?',
  今天有什麼課: 'What classes do I have today?',
};

export function guideStarterText(text: string, t: (zh: string, en: string) => string) {
  return t(text, englishStarters[text] ?? text);
}

/** Keep translated quick questions matched to the same campus data lookup. */
export function guideLookupQuestion(question: string) {
  return (
    Object.entries(englishStarters).find(([, english]) => english === question)?.[0] ?? question
  );
}
