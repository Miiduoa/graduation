import { getTabsForRole } from '../services/permissions';
import { barKeyForRoute, primaryTabsForRole } from '../app/primaryTabs';

const ROLES = ['student', 'teacher', 'ta', 'staff', 'department_head', 'admin', 'vendor', 'guest'] as const;

test.each(ROLES)('%s 的分頁列只有 今天｜nuni｜我，nuni 在中間', (role) => {
  const { bar } = primaryTabsForRole(getTabsForRole(role));
  expect(bar.map((tab) => tab.key)).toEqual(['Today', 'Nuni', '我的']);
  expect(bar.map((tab) => tab.label)).toEqual(['今天', 'nuni', '我']);
  // nuni 用存在感標記，不用一般圖示
  expect(bar[1].icon).toBeNull();
});

test.each(ROLES)('%s 原本能去的入口都收進「我」的應用，沿用既有 route key', (role) => {
  const { bar, apps } = primaryTabsForRole(getTabsForRole(role));
  expect(apps.map((tab) => tab.key)).toEqual(['校園', '學習', '訊息']);
  expect(apps.map((tab) => tab.label)).toEqual([
    '探索',
    role === 'vendor' ? '店家' : '課務',
    '交流',
  ]);
  // 分頁列與應用清單合起來仍涵蓋每一個既有分頁 route。
  expect([...bar, ...apps].map((tab) => tab.key).sort()).toEqual(
    ['Nuni', 'Today', '校園', '學習', '訊息', '我的'].sort(),
  );
});

test('位於收進「我」的應用時，分頁列以「我」標示目前位置', () => {
  const tabs = primaryTabsForRole(getTabsForRole('student'));
  expect(barKeyForRoute('Nuni', tabs)).toBe('Nuni');
  expect(barKeyForRoute('Today', tabs)).toBe('Today');
  expect(barKeyForRoute('我的', tabs)).toBe('我的');
  expect(barKeyForRoute('學習', tabs)).toBe('我的');
  expect(barKeyForRoute('校園', tabs)).toBe('我的');
  expect(barKeyForRoute('訊息', tabs)).toBe('我的');
  expect(barKeyForRoute('Unknown', tabs)).toBeNull();
});
