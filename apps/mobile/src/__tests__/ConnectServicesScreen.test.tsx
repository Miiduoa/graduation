import React from 'react';
import { fireEvent, render } from '@testing-library/react-native';

const mockOpenPublicSocial = jest.fn();
jest.mock('../screens/social/PublicSocialFeed', () => ({
  __esModule: true,
  openPublicSocial: () => mockOpenPublicSocial(),
}));

import { ConnectServicesScreen } from '../screens/ConnectServicesScreen';

test('社群服務列出動態與社群服務入口，只顯示名稱', () => {
  const navigate = jest.fn();
  const view = render(
    <ConnectServicesScreen
      navigation={{
        navigate,
        getState: () => ({
          routeNames: ['ConnectHome', 'ConnectServices', 'CampusSocialScreen', 'FriendsManage', 'Clubs', 'Dms'],
        }),
      }}
    />,
  );
  expect(view.getByRole('header', { name: '動態' })).toBeTruthy();
  expect(view.getByRole('header', { name: '社群服務' })).toBeTruthy();
  const press = (name: string) => fireEvent.press(view.getByRole('button', { name: new RegExp(`^${name}`) }));
  press('動態與收藏');
  expect(navigate).toHaveBeenLastCalledWith('CampusSocialScreen', undefined);
  press('限時與打卡');
  expect(navigate).toHaveBeenLastCalledWith('CampusSocialScreen', { initialTab: 'realtime' });
  press('追蹤的動態');
  expect(navigate).toHaveBeenLastCalledWith('ConnectHome', { tab: 'following' });
  press('校園看板');
  expect(navigate).toHaveBeenLastCalledWith('CampusSocialScreen', { initialTab: 'boards' });
  press('學習夥伴');
  expect(navigate).toHaveBeenLastCalledWith('CampusSocialScreen', { initialTab: 'buddy' });
  press('朋友');
  expect(navigate).toHaveBeenLastCalledWith('FriendsManage', undefined);
  press('我的社團');
  expect(navigate).toHaveBeenLastCalledWith('Clubs', undefined);
  press('私訊');
  expect(navigate).toHaveBeenLastCalledWith('Dms', undefined);
  press('跨校公開交流');
  expect(mockOpenPublicSocial).toHaveBeenCalledTimes(1);
  expect(view.queryByText(/\d+ 則|\d+ 項/)).toBeNull();
});
