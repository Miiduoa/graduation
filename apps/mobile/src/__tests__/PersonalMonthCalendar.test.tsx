import React from 'react';
import { fireEvent, render } from '@testing-library/react-native';
import type { PersonalImportRecord } from '@campus/shared';
import { PersonalMonthCalendar } from '../screens/PersonalMonthCalendar';

it('月格只標示日期與行程數，不在格內顯示行程標題或「還有 N 筆」', () => {
  const records: PersonalImportRecord[] = Array.from({ length: 3 }, (_, i) => ({
    id: String(i),
    kind: 'events',
    title: i === 0 ? '跨月活動的完整長名稱應可透過輔助科技閱讀' : `合成${i}`,
    schoolId: 'pu',
    academicYear: '',
    semester: '',
    date: '2024-02-29',
    endDate: '2024-03-02',
    allDay: true,
    batchId: 'test',
    importedAt: '2024-01-01T00:00:00Z',
    source: { type: 'paste', line: 1, rawText: '' },
  }));
  const onDate = jest.fn();
  const view = render(
    <PersonalMonthCalendar
      month="2024-03"
      records={records}
      selectedDate="2024-03-01"
      today="2024-03-05"
      onDate={onDate}
    />,
  );
  expect(view.queryByText(records[0].title)).toBeNull();
  expect(view.queryByText(/還有 \d+ 筆/)).toBeNull();
  const first = view.getByLabelText('3 月 1 日，3 筆行程');
  expect(first.props.accessibilityState?.selected).toBe(true);
  expect(view.getByLabelText('3 月 5 日，0 筆行程')).toBeTruthy();
  fireEvent.press(view.getByLabelText('3 月 5 日，0 筆行程'));
  expect(onDate).toHaveBeenCalledWith('2024-03-05');
  for (const day of ['日', '一', '二', '三', '四', '五', '六']) {
    expect(view.getByText(day, { includeHiddenElements: true })).toBeTruthy();
  }
});
