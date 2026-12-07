import { Alert } from 'react-native';
import { openTronClassWorkspace, tronClassWorkspaceTarget } from '../navigation/tronClassLinks';

const crossTab = (params?: object) => [
  '學習',
  { screen: 'TronClassWorkspace', params, initial: true },
];

describe('openTronClassWorkspace', () => {
  it('opens the linked homework in the learning tab from another tab', () => {
    const navigation = { navigate: jest.fn(), getState: () => ({ routeNames: ['TodayHome'] }) };
    expect(openTronClassWorkspace(navigation, { courseId: 10, homeworkId: 20 })).toBe(true);
    expect(navigation.navigate).toHaveBeenCalledWith(...crossTab({ courseId: 10, homeworkId: 20 }));
  });

  it('passes the params directly when the workspace is in the current stack', () => {
    const navigation = { navigate: jest.fn(), getState: () => ({ routeNames: ['LearnHome', 'TronClassWorkspace'] }) };
    openTronClassWorkspace(navigation, { courseId: 10 });
    expect(navigation.navigate).toHaveBeenCalledWith('TronClassWorkspace', { courseId: 10 });
  });

  it.each([
    ['no target', undefined],
    ['an invalid course', { courseId: 0, homeworkId: 20 }],
    ['an invalid homework', { courseId: 10, homeworkId: 1.5 }],
  ])('opens the workspace front page for %s', (_label, target) => {
    const navigation = { navigate: jest.fn() };
    openTronClassWorkspace(navigation, target);
    expect(navigation.navigate).toHaveBeenCalledWith(...crossTab(undefined));
  });

  it('explains when the workspace cannot be opened', () => {
    const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
    expect(openTronClassWorkspace(null, { courseId: 10, homeworkId: 20 })).toBe(false);
    expect(alert).toHaveBeenCalledWith('無法開啟', '「玩課雲課務」目前無法開啟，請返回後再試一次。');
    alert.mockRestore();
  });
});

describe('tronClassWorkspaceTarget', () => {
  it('keeps positive safe integer ids only', () => {
    expect(tronClassWorkspaceTarget({ courseId: 10, homeworkId: 20 })).toEqual({ courseId: 10, homeworkId: 20 });
    expect(tronClassWorkspaceTarget({ courseId: 10 })).toEqual({ courseId: 10 });
    for (const params of [
      undefined,
      null,
      {},
      { homeworkId: 20 },
      { courseId: '10', homeworkId: 20 },
      { courseId: 10, homeworkId: '20' },
      { courseId: -1 },
      { courseId: Number.NaN },
      { courseId: Number.MAX_SAFE_INTEGER + 1 },
      { courseId: 10, homeworkId: 0 },
      { courseId: 10, homeworkId: null },
    ]) {
      expect(tronClassWorkspaceTarget(params)).toBeNull();
    }
  });
});
