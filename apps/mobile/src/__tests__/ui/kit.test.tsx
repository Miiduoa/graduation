import React from 'react';
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { Text } from 'react-native';
import {
  ActionButton,
  ActionFooter,
  EntryGroup,
  EntryRow,
  FieldInput,
  FieldPicker,
  FieldTextarea,
  NextActionCard,
  PageTitle,
  SectionHeading,
  SegmentedTabs,
  StatePanel,
  StatusPill,
  SummaryCard,
  SummaryRow,
  TaskCard,
  TimelineRow,
  kitSize,
} from '../../ui/kit';
import { applyTheme, clearSchoolTheme, createDarkTheme, createLightTheme } from '../../ui/theme';
import { STATUS_PILL_SPEC } from '@campus/shared/src/statusPill';

jest.mock('@expo/vector-icons', () => ({ Ionicons: () => null }));

beforeEach(() => {
  clearSchoolTheme();
  applyTheme('light');
});
afterEach(() => act(() => applyTheme('light')));

function flat(style: unknown): Record<string, unknown> {
  const list = Array.isArray(style) ? style.flat(Infinity) : [style];
  return Object.assign({}, ...list.filter(Boolean));
}

describe('ActionButton', () => {
  test('is 52px and maps Figma variants to theme colours', () => {
    const light = createLightTheme();
    render(<ActionButton label="預覽並送出" onPress={() => {}} />);
    const button = screen.getByRole('button', { name: '預覽並送出' });
    const style = flat(button.props.style);
    expect(style.minHeight).toBe(kitSize.button);
    expect(style.backgroundColor).toBe(light.colors.accent);
  });

  test('secondary uses the soft green fill and ghost the white surface', () => {
    const light = createLightTheme();
    render(
      <>
        <ActionButton variant="secondary" label="安排準備時間" onPress={() => {}} />
        <ActionButton variant="ghost" label="取消" onPress={() => {}} />
        <ActionButton variant="danger" label="確認撤回" onPress={() => {}} />
      </>,
    );
    expect(
      flat(screen.getByRole('button', { name: '安排準備時間' }).props.style).backgroundColor,
    ).toBe(light.colors.accentSoft);
    expect(flat(screen.getByRole('button', { name: '取消' }).props.style).backgroundColor).toBe(
      light.colors.surface,
    );
    expect(flat(screen.getByRole('button', { name: '確認撤回' }).props.style).backgroundColor).toBe(
      light.colors.dangerSoft,
    );
  });

  test('disabled and loading buttons announce their state', () => {
    const onPress = jest.fn();
    render(
      <>
        <ActionButton label="送出" disabled onPress={onPress} />
        <ActionButton label="儲存" loading onPress={onPress} />
      </>,
    );
    expect(screen.getByRole('button', { name: '送出' }).props.accessibilityState.disabled).toBe(
      true,
    );
    expect(onPress).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: '儲存' }).props.accessibilityState).toMatchObject({
      busy: true,
      disabled: true,
    });
  });

  test('follows the dark theme', () => {
    act(() => applyTheme('dark'));
    render(<ActionButton label="登入" onPress={() => {}} />);
    expect(flat(screen.getByRole('button', { name: '登入' }).props.style).backgroundColor).toBe(
      createDarkTheme().colors.accent,
    );
  });
});

describe('EntryRow', () => {
  test('shows only the name; conditions go to the accessibility hint', () => {
    const onPress = jest.fn();
    render(
      <EntryRow
        icon="settings-outline"
        name="設定"
        accessibilityHint="需要先登入學校帳號"
        onPress={onPress}
      />,
    );
    const row = screen.getByRole('button', { name: '設定' });
    expect(row.props.accessibilityHint).toBe('需要先登入學校帳號');
    expect(flat(row.props.style).minHeight).toBe(kitSize.entryRow);
    expect(screen.queryByText('需要先登入學校帳號')).toBeNull();
    fireEvent.press(row);
    expect(onPress).toHaveBeenCalledTimes(1);
  });

  test('selected rows report selection and use the soft fill', () => {
    render(<EntryRow name="個人空間" selected onPress={() => {}} />);
    const row = screen.getByRole('button', { name: '個人空間' });
    expect(row.props.accessibilityState.selected).toBe(true);
    expect(flat(row.props.style).backgroundColor).toBe(createLightTheme().colors.accentSoft);
  });

  test('EntryGroup draws dividers between rows only', () => {
    render(
      <EntryGroup>
        <EntryRow name="通知設定" onPress={() => {}} />
        <EntryRow name="需要協助" onPress={() => {}} />
      </EntryGroup>,
    );
    expect(flat(screen.getByRole('button', { name: '通知設定' }).props.style).borderTopWidth).toBe(
      0,
    );
    expect(
      flat(screen.getByRole('button', { name: '需要協助' }).props.style).borderTopWidth,
    ).toBeGreaterThan(0);
  });
});

describe('StatusPill', () => {
  test('shows text for every lifecycle status', () => {
    for (const status of Object.keys(STATUS_PILL_SPEC) as (keyof typeof STATUS_PILL_SPEC)[]) {
      const { unmount } = render(<StatusPill status={status} />);
      expect(screen.getByText(STATUS_PILL_SPEC[status].label)).toBeTruthy();
      unmount();
    }
  });

  test('an unconfirmed result never reads as done', () => {
    expect(STATUS_PILL_SPEC.unknown.tone).not.toBe('success');
    render(<StatusPill status="unknown" />);
    expect(screen.queryByText('已完成')).toBeNull();
  });

  test('custom label keeps the status tone', () => {
    render(<StatusPill status="pending" label="待繳交" />);
    const pill = screen.getByLabelText('待繳交');
    expect(flat(pill.props.style).backgroundColor).toBe(createLightTheme().colors.warningSoft);
  });
});

describe('Summary and fields', () => {
  test('SummaryRow reads label and value together', () => {
    render(<SummaryRow label="狀態" value="尚未送出" />);
    expect(screen.getByLabelText('狀態：尚未送出')).toBeTruthy();
  });

  test('SummaryCard renders heading and rows', () => {
    render(
      <SummaryCard
        title="驗證選項"
        rows={[
          { label: '身分碼效期', value: '60 秒' },
          { label: 'NFC', value: '尚未確認裝置支援' },
        ]}
      />,
    );
    expect(screen.getByRole('header', { name: '驗證選項' })).toBeTruthy();
    expect(screen.getByLabelText('身分碼效期：60 秒')).toBeTruthy();
  });

  test('FieldInput shows an inline error and toggles secure text', () => {
    render(<FieldInput label="密碼" secure value="x" error="密碼錯誤" onChangeText={() => {}} />);
    expect(screen.getByRole('alert')).toHaveTextContent('密碼錯誤');
    const input = screen.getByLabelText('密碼');
    expect(input.props.secureTextEntry).toBe(true);
    fireEvent.press(screen.getByRole('button', { name: '顯示密碼' }));
    expect(screen.getByLabelText('密碼').props.secureTextEntry).toBe(false);
  });

  test('FieldTextarea is multi-line and FieldPicker opens its chooser', () => {
    const onPress = jest.fn();
    render(
      <>
        <FieldTextarea label="作業內容" placeholder="請輸入內容" />
        <FieldPicker label="學校" value="靜宜大學" onPress={onPress} />
      </>,
    );
    expect(screen.getByLabelText('作業內容').props.multiline).toBe(true);
    fireEvent.press(screen.getByRole('button', { name: '學校：靜宜大學' }));
    expect(onPress).toHaveBeenCalled();
  });

  test('FieldPicker without onPress is read-only', () => {
    render(<FieldPicker label="學校" value="靜宜大學" />);
    expect(screen.queryByRole('button', { name: '學校：靜宜大學' })).toBeNull();
  });
});

describe('layout blocks', () => {
  test('PageTitle and SectionHeading expose headers and the text action', () => {
    const onAction = jest.fn();
    render(
      <>
        <PageTitle title="行事曆" />
        <SectionHeading title="接下來" actionLabel="看課表" onAction={onAction} />
      </>,
    );
    expect(screen.getByRole('header', { name: '行事曆' })).toBeTruthy();
    fireEvent.press(screen.getByRole('button', { name: '接下來，看課表' }));
    expect(onAction).toHaveBeenCalled();
  });

  test('NextActionCard uses the brand fill and an inverse button named after the task', () => {
    const onAction = jest.fn();
    render(
      <NextActionCard
        testID="hero"
        title="期末專題報告"
        meta="今晚 23:59 截止"
        actionLabel="開始準備"
        onAction={onAction}
      />,
    );
    expect(flat(screen.getByTestId('hero').props.style).backgroundColor).toBe(
      createLightTheme().colors.accent,
    );
    const button = screen.getByRole('button', { name: '開始準備：期末專題報告' });
    expect(flat(button.props.style).backgroundColor).toBe(createLightTheme().colors.onAccent);
    fireEvent.press(button);
    expect(onAction).toHaveBeenCalled();
  });

  test('ActionFooter renders its actions', () => {
    render(
      <ActionFooter>
        <ActionButton label="預覽並送出" onPress={() => {}} />
      </ActionFooter>,
    );
    expect(flat(screen.getByTestId('action-footer').props.style).minHeight).toBe(kitSize.footer);
    expect(screen.getByRole('button', { name: '預覽並送出' })).toBeTruthy();
  });

  test('SegmentedTabs selects only on change', () => {
    const onSelect = jest.fn();
    render(
      <SegmentedTabs
        accessibilityLabel="作業狀態"
        tabs={[
          { id: 'todo', label: '待完成' },
          { id: 'done', label: '已繳交' },
        ]}
        selected="todo"
        onSelect={onSelect}
      />,
    );
    fireEvent.press(screen.getByRole('tab', { name: '待完成' }));
    expect(onSelect).not.toHaveBeenCalled();
    fireEvent.press(screen.getByRole('tab', { name: '已繳交' }));
    expect(onSelect).toHaveBeenCalledWith('done');
    expect(screen.getByRole('tab', { name: '待完成' }).props.accessibilityState.selected).toBe(
      true,
    );
  });

  test('StatePanel keeps loading, error and unavailable distinct', () => {
    const onRetry = jest.fn();
    const { rerender } = render(<StatePanel kind="loading" title="正在讀取行程…" />);
    expect(screen.getByLabelText('正在讀取行程…').props.accessibilityState.busy).toBe(true);
    rerender(
      <StatePanel
        testID="state"
        kind="error"
        title="成績讀取失敗"
        rows={[{ label: '狀態', value: '連線逾時' }]}
        primaryAction={{ label: '重新讀取', onPress: onRetry }}
      />,
    );
    expect(screen.getByTestId('state').props.accessibilityRole).toBe('alert');
    fireEvent.press(screen.getByRole('button', { name: '重新讀取' }));
    expect(onRetry).toHaveBeenCalled();
    rerender(<StatePanel testID="state" kind="unavailable" title="輔導員服務尚未啟用" />);
    expect(screen.getByTestId('state').props.accessibilityRole).toBeUndefined();
    expect(screen.getByRole('header', { name: '輔導員服務尚未啟用' })).toBeTruthy();
  });

  test('TaskCard and TimelineRow compose accessible names from their data', () => {
    render(
      <>
        <TaskCard
          title="期末專題報告"
          meta="資料庫系統・今天 23:59 截止"
          status={<Text>待繳交</Text>}
          onPress={() => {}}
        />
        <TimelineRow time="10:10" title="資料庫系統" meta="主顧樓 306" onPress={() => {}} />
      </>,
    );
    expect(
      screen.getByRole('button', { name: '期末專題報告，資料庫系統・今天 23:59 截止' }),
    ).toBeTruthy();
    expect(screen.getByRole('button', { name: '10:10，資料庫系統，主顧樓 306' })).toBeTruthy();
  });
});
