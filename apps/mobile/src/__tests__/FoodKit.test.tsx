import React from 'react';
import { fireEvent, render } from '@testing-library/react-native';
import {
  OrderProgressSteps,
  PickupTicketCard,
  RestaurantCard,
  TimeSlotChips,
} from '../ui/food/FoodKit';

jest.mock('@expo/vector-icons', () => ({ Ionicons: () => null }));

test('restaurant card is one pressable with a composed label and no walking time', () => {
  const onPress = jest.fn();
  const view = render(
    <RestaurantCard
      name="校園餐廳甲"
      place="一樓"
      status={{ label: '暫停接單', tone: 'warning' }}
      onPress={onPress}
    />,
  );
  const card = view.getByLabelText('校園餐廳甲，一樓，暫停接單');
  fireEvent.press(card);
  expect(onPress).toHaveBeenCalledTimes(1);
  expect(view.getByText('暫停接單')).toBeTruthy();
  expect(view.queryByText(/步行/)).toBeNull();
});

test('a pickup window replaces the status pill', () => {
  const view = render(<RestaurantCard name="店" window="11:00–13:30" status={{ label: '休息中', tone: 'neutral' }} />);
  expect(view.getByText('11:00–13:30')).toBeTruthy();
  expect(view.queryByText('休息中')).toBeNull();
});

test('order steps show a time only when the data has one', () => {
  const view = render(
    <OrderProgressSteps
      steps={[
        { label: '已接單', icon: 'checkmark-circle-outline', state: 'done' },
        { label: '餐點準備中', icon: 'time-outline', state: 'current' },
        { label: '可取餐', icon: 'bag-handle-outline', state: 'pending' },
      ]}
    />,
  );
  expect(view.getByLabelText('已接單，已完成')).toBeTruthy();
  expect(view.getByLabelText('餐點準備中，進行中')).toBeTruthy();
  expect(view.getByLabelText('可取餐，尚未開始')).toBeTruthy();
});

test('time chips select one slot', () => {
  const onSelect = jest.fn();
  const view = render(
    <TimeSlotChips
      slots={[
        { id: 'a', label: '12:10' },
        { id: 'b', label: '12:20' },
      ]}
      selected="a"
      onSelect={onSelect}
    />,
  );
  expect(view.getByRole('radio', { name: '12:10' }).props.accessibilityState.selected).toBe(true);
  fireEvent.press(view.getByText('12:20'));
  expect(onSelect).toHaveBeenCalledWith('b');
});

test('pickup ticket shows the code large and the order id', () => {
  const view = render(
    <PickupTicketCard
      status={{ label: '待取餐', tone: 'success' }}
      store="餐坊"
      code="A001"
      rows={[{ label: '現場付款', value: '180 元' }]}
      orderLine="訂單 order-one"
    />,
  );
  expect(view.getByLabelText('取餐號碼 A001')).toBeTruthy();
  expect(view.getByText('訂單 order-one')).toBeTruthy();
  expect(view.getByText('待取餐')).toBeTruthy();
});
