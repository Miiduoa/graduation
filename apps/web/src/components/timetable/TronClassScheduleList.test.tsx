import { render, screen } from '@testing-library/react';
import { expect, it } from 'vitest';
import { TronClassScheduleList } from './TronClassScheduleList';

it('opens the same school course inside nuni while preserving the supplied time text', () => {
  render(<TronClassScheduleList courses={[
    { id: 12, name: '資料庫', code: 'DB', teachers: [], semester: '115-1', status: 'ongoing', courseRole: 'student',
      schedule: '星期二 10:00–12:00', href: 'https://tronclass.pu.edu.tw/course/12/content' },
    { id: 13, name: '專題', code: 'P', teachers: [], semester: '115-1', status: 'ongoing', courseRole: 'student', href: '' },
  ]} />);
  expect(screen.getByRole('link', { name: '資料庫' }).getAttribute('href')).toBe('/classroom/school/12?campus=pu');
  expect(screen.getByText('星期二 10:00–12:00')).toBeTruthy();
  expect(screen.getByText('校方未提供上課時間')).toBeTruthy();
});
