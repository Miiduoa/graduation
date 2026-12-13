import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';

const mockLoad = jest.fn();
jest.mock('../services/academicInsightsEngine', () => ({
  loadAcademicInsights: () => mockLoad(),
}));
jest.mock('../services/gamificationEngine', () => ({
  earnXP: jest.fn(() => Promise.resolve()),
}));
jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));

jest.mock('../state/theme', () => ({ useThemeMode: () => ({ mode: 'light' }) }));

import { AcademicInsightsScreen } from '../screens/AcademicInsightsScreen';

describe('AcademicInsightsScreen states', () => {
  beforeEach(() => mockLoad.mockReset());

  it('shows empty state when there are no grades to analyse', async () => {
    mockLoad.mockResolvedValue({ kind: 'empty' });
    render(<AcademicInsightsScreen />);
    expect(await screen.findByText('尚無可分析的成績')).toBeTruthy();
    expect(screen.queryByText('這次分析未完成')).toBeNull();
    expect(screen.queryByText(/AI/)).toBeNull();
  });

  it('shows a distinct failure state and retries', async () => {
    mockLoad.mockResolvedValueOnce({ kind: 'error' }).mockResolvedValueOnce({ kind: 'empty' });
    render(<AcademicInsightsScreen />);
    expect(await screen.findByTestId('insights-error')).toBeTruthy();
    expect(screen.getByText('這次分析未完成')).toBeTruthy();
    expect(screen.queryByText('尚無可分析的成績')).toBeNull();
    fireEvent.press(screen.getByText('重新分析'));
    await waitFor(() => expect(mockLoad).toHaveBeenCalledTimes(2));
    expect(await screen.findByText('尚無可分析的成績')).toBeTruthy();
  });

  it('treats a thrown load as failure, not as empty', async () => {
    mockLoad.mockRejectedValue(new Error('network'));
    render(<AcademicInsightsScreen />);
    expect(await screen.findByTestId('insights-error')).toBeTruthy();
  });
});
