import { render, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import type { PersonalImportRecord } from '@campus/shared';
import { PersonalImportSummary } from './PersonalImportSummary';

const imports = vi.hoisted(() => ({ records: [] as PersonalImportRecord[] }));
vi.mock('@/lib/usePersonalImports', () => ({
  usePersonalImportScope: () => ({ scope: 'student-a', loading: false }),
  usePersonalImports: () => ({ records: imports.records, error: null }),
}));

it('shows personal provenance, import time and a return link without turning pending grades into zero', () => {
  imports.records = [{
    id: 'grade-1', title: '個人成績', kind: 'grades', schoolId: 'pu', academicYear: '115', semester: '1',
    credits: 2, grade: '待公布', importedAt: '2026-10-30T04:00:00Z', batchId: 'b1',
    source: { type: 'paste', line: 1, rawText: '' },
  }];
  render(<PersonalImportSummary kind="grades" />);
  expect(screen.getByText(/來源：個人匯入 · 匯入時間/)).toBeTruthy();
  expect(screen.getByText(/待公布/)).toBeTruthy();
  expect(screen.getByRole('link', { name: '個人成績' }).getAttribute('href')).toBe('/import?kind=grades#record-grade-1');
});

it('lists timetable imports with a count and says 學分未填 when credits are missing', () => {
  imports.records = [{
    id: 'table-1', title: '線性代數', kind: 'timetable', schoolId: 'pu', academicYear: '115', semester: '1',
    importedAt: '2026-12-14T04:00:00Z', batchId: 'b2',
    source: { type: 'paste', line: 1, rawText: '' },
  }];
  render(<PersonalImportSummary kind="timetable" />);
  expect(screen.getByRole('region', { name: '自行匯入的課表' }).textContent).toContain('已匯入 1 筆');
  expect(screen.getByText(/學分未填/)).toBeTruthy();
  expect(screen.queryByText(/0 學分/)).toBeNull();
  expect(screen.getByRole('link', { name: '線性代數' }).getAttribute('href'))
    .toBe('/import?kind=timetable#record-table-1');
});
