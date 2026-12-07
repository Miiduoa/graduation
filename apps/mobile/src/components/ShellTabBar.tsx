/**
 * 學校殼層與公開殼層共用的分頁列：同樣的名稱、圖示與順序。
 * 實作在 app/CampusTabBar（介面 v2 的分頁列：選取指示、觸覺回饋、分頁列不覆蓋畫面）。
 * `shellTabOf` 把導覽 route key 換成學校殼層的分頁 key（公開殼層的 route key 不同，見 app/publicShell）。
 * 未讀徽章只在「交流」顯示，數字由呼叫端提供；公開殼層不讀任何學校訊息。
 */
export { CampusTabBarView as ShellTabBar } from '../app/CampusTabBar';
export type { CampusTabItem as ShellTab } from '../app/CampusTabBar';
