/**
 * First screen of each primary tab stack. The tab bar uses it for a first visit and to
 * bring a focused tab back home; the top bar uses it to tell a tab home from a screen
 * that a cross-tab jump left at the bottom of another tab's stack.
 */
export function homeScreenForTab(tab: string): string | undefined {
  switch (tab) {
    case 'Today':
      return 'TodayHome';
    case '學習':
      return 'LearnHome';
    case '校園':
      return 'CampusDirectory';
    case '訊息':
      return 'ConnectHome';
    case '我的':
      return 'MeHome';
    case '助理':
      return 'AIChat';
    default:
      return undefined;
  }
}
