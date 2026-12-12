import { primaryNavigationAction } from '../app/primaryNavigation';

test.each([
  ['助理', '校園', 'MapV2'],
  ['我的', '訊息', 'PostCompose'],
])('舊 %s 導覽會在 %s 主分頁繼續原畫面與參數', (name, screen, destination) => {
  const params = { screen: destination, params: { id: 'draft' }, initial: false };
  const action = {
    type: 'NAVIGATE',
    source: 'today',
    payload: { name, params: { screen, params, pop: true } },
  };
  const result = primaryNavigationAction(action);
  expect(result).toEqual({ type: 'NAVIGATE', source: 'today', payload: { name: screen, params } });
  expect(primaryNavigationAction(result)).toBe(result);
  expect(action.payload.params.params.params.id).toBe('draft');
});

test.each([
  ['助理', 'AIChat'],
  ['我的', 'Settings'],
  ['Today', '校園'],
  ['我的', '校園'],
  ['PublicMe', '訊息'],
])('不改寫 %s 的 %s 路由', (name, screen) => {
  const action = { type: 'NAVIGATE', payload: { name, params: { screen } } };
  expect(primaryNavigationAction(action)).toBe(action);
});
