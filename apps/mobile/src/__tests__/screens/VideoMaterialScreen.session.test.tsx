import React from 'react';
import { act, fireEvent, render, waitFor } from '@testing-library/react-native';
import VideoMaterialScreen from '../../screens/VideoMaterialScreen';
import { onMaterialRead } from '../../services/companionHooks';

jest.mock('expo-av', () => {
  const React = require('react');
  const { View } = require('react-native');
  return {
    Video: (props: object) => React.createElement(View, { ...props, testID: 'mock-video' }),
    ResizeMode: { CONTAIN: 'contain' },
  };
});

jest.mock('../../services/companionHooks', () => ({
  onMaterialRead: jest.fn(),
}));

const url = 'https://example.com/material.mp4';
const params = (materialId: string, title = materialId) => ({
  url,
  title,
  materialId,
  courseName: 'Course',
});

describe('VideoMaterialScreen playback session', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('preserves progress for metadata updates and resets it when the material changes', async () => {
    const view = render(<VideoMaterialScreen route={{ params: params('first') }} />);
    const status = (positionMillis: number) => {
      fireEvent(view.getByTestId('mock-video'), 'playbackStatusUpdate', {
        isLoaded: true,
        positionMillis,
        durationMillis: 100000,
      });
    };
    fireEvent(view.getByTestId('mock-video'), 'load', { durationMillis: 100000 });
    status(50000);
    expect(view.getByText('進度 50%')).toBeTruthy();

    view.rerender(<VideoMaterialScreen route={{ params: params('first', 'Updated title') }} />);
    expect(view.getByText('進度 50%')).toBeTruthy();

    status(89000);
    expect(view.getByText('進度 89%')).toBeTruthy();
    expect(onMaterialRead).not.toHaveBeenCalled();
    status(90000);
    expect(view.getByText('進度 90%')).toBeTruthy();
    await waitFor(() => expect(onMaterialRead).toHaveBeenCalledTimes(1));
    expect(onMaterialRead).toHaveBeenCalledWith({ materialId: 'first' });
    expect(view.getByText('已達觀看門檻')).toBeTruthy();
    status(100000);
    expect(onMaterialRead).toHaveBeenCalledTimes(1);
    const staleStatus = view.getByTestId('mock-video').props.onPlaybackStatusUpdate;

    // Same URL, different material: the old completion and native callbacks must not leak.
    view.rerender(<VideoMaterialScreen route={{ params: params('second') }} />);
    expect(view.getByText('進度 0%')).toBeTruthy();
    expect(view.queryByText('已達觀看門檻')).toBeNull();
    await act(async () => {
      staleStatus({ isLoaded: true, positionMillis: 100000, durationMillis: 100000 });
    });
    expect(view.getByText('進度 0%')).toBeTruthy();
    expect(onMaterialRead).toHaveBeenCalledTimes(1);

    fireEvent(view.getByTestId('mock-video'), 'load', { durationMillis: 100000 });
    status(90000);
    await waitFor(() => expect(onMaterialRead).toHaveBeenCalledTimes(2));
    expect(onMaterialRead).toHaveBeenLastCalledWith({ materialId: 'second' });
  });

  it('does not report an abandoned incomplete session when a delayed native callback arrives', async () => {
    const view = render(<VideoMaterialScreen route={{ params: params('first') }} />);
    fireEvent(view.getByTestId('mock-video'), 'load', { durationMillis: 100000 });
    fireEvent(view.getByTestId('mock-video'), 'playbackStatusUpdate', {
      isLoaded: true, positionMillis: 50000, durationMillis: 100000,
    });
    expect(view.getByText('進度 50%')).toBeTruthy();
    const staleStatus = view.getByTestId('mock-video').props.onPlaybackStatusUpdate;
    view.rerender(<VideoMaterialScreen route={{ params: params('second') }} />);
    await act(async () => {
      staleStatus({ isLoaded: true, positionMillis: 100000, durationMillis: 100000 });
    });
    expect(view.getByText('進度 0%')).toBeTruthy();
    expect(view.queryByText('已達觀看門檻')).toBeNull();
    expect(onMaterialRead).not.toHaveBeenCalled();
  });

  it('replaces a failed native player with the existing viewer fallback without exposing error details', () => {
    const view = render(<VideoMaterialScreen route={{ params: params('first') }} />);
    fireEvent(view.getByTestId('mock-video'), 'error', 'private native error details');
    expect(view.queryByTestId('mock-video')).toBeNull();
    expect(view.getByText('影片無法播放')).toBeTruthy();
    expect(view.getByLabelText('用一般檢視器開啟')).toBeTruthy();
    expect(view.queryByText('private native error details')).toBeNull();
    expect(onMaterialRead).not.toHaveBeenCalled();
  });

  it('falls back on a fatal unloaded status without exposing native error details', () => {
    const view = render(<VideoMaterialScreen route={{ params: params('first') }} />);
    const video = view.getByTestId('mock-video');
    fireEvent(video, 'playbackStatusUpdate', { isLoaded: false });
    expect(view.getByTestId('mock-video')).toBeTruthy();
    expect(view.getByTestId('video-loading-indicator')).toBeTruthy();

    fireEvent(video, 'playbackStatusUpdate', {
      isLoaded: false,
      error: 'private native error details',
    });
    expect(view.queryByTestId('mock-video')).toBeNull();
    expect(view.getByText('影片無法播放')).toBeTruthy();
    expect(view.getByLabelText('用一般檢視器開啟')).toBeTruthy();
    expect(view.queryByText('private native error details')).toBeNull();
    expect(onMaterialRead).not.toHaveBeenCalled();

    view.rerender(<VideoMaterialScreen route={{ params: params('second') }} />);
    expect(view.getByTestId('mock-video')).toBeTruthy();
    expect(view.queryByText('影片無法播放')).toBeNull();
  });

  it('keeps loading on an explicitly unloaded load event until playback is confirmed', () => {
    const view = render(<VideoMaterialScreen route={{ params: params('first') }} />);
    const video = view.getByTestId('mock-video');
    fireEvent(video, 'load', { isLoaded: false });
    expect(view.getByTestId('video-loading-indicator')).toBeTruthy();
    expect(onMaterialRead).not.toHaveBeenCalled();

    fireEvent(video, 'playbackStatusUpdate', {
      isLoaded: true, positionMillis: 25000, durationMillis: 100000,
    });
    expect(view.queryByTestId('video-loading-indicator')).toBeNull();
    expect(view.getByText('進度 25%')).toBeTruthy();
    fireEvent(video, 'load', { isLoaded: false });
    expect(view.getByText('進度 25%')).toBeTruthy();
    expect(view.queryByTestId('video-loading-indicator')).toBeNull();
    expect(onMaterialRead).not.toHaveBeenCalled();
  });

  it('falls back on a fatal unloaded load event without exposing native error details', () => {
    const view = render(<VideoMaterialScreen route={{ params: params('first') }} />);
    fireEvent(view.getByTestId('mock-video'), 'load', {
      isLoaded: false, error: 'private native error details',
    });
    expect(view.queryByTestId('mock-video')).toBeNull();
    expect(view.getByText('影片無法播放')).toBeTruthy();
    expect(view.getByLabelText('用一般檢視器開啟')).toBeTruthy();
    expect(view.queryByText('private native error details')).toBeNull();
    expect(onMaterialRead).not.toHaveBeenCalled();

    view.rerender(<VideoMaterialScreen route={{ params: params('second') }} />);
    expect(view.getByTestId('mock-video')).toBeTruthy();
    expect(view.getByTestId('video-loading-indicator')).toBeTruthy();
  });

  it('isolates native playback failures and delayed error callbacks by material session', () => {
    const view = render(<VideoMaterialScreen route={{ params: params('first') }} />);
    const staleError = view.getByTestId('mock-video').props.onError;
    fireEvent(view.getByTestId('mock-video'), 'load', { durationMillis: 100000 });
    fireEvent(view.getByTestId('mock-video'), 'playbackStatusUpdate', {
      isLoaded: true, positionMillis: 25000, durationMillis: 100000,
    });
    fireEvent(view.getByTestId('mock-video'), 'error', 'network error');
    expect(view.queryByTestId('mock-video')).toBeNull();
    expect(onMaterialRead).not.toHaveBeenCalled();

    view.rerender(<VideoMaterialScreen route={{ params: params('second') }} />);
    expect(view.getByText('進度 0%')).toBeTruthy();
    act(() => staleError('delayed error'));
    expect(view.getByTestId('mock-video')).toBeTruthy();
    expect(view.queryByText('影片無法播放')).toBeNull();
    expect(onMaterialRead).not.toHaveBeenCalled();
  });

  it('preserves known status timing when a late load event has no positive duration', () => {
    const view = render(<VideoMaterialScreen route={{ params: { ...params('first'), durationSeconds: 50 } }} />);
    fireEvent(view.getByTestId('mock-video'), 'playbackStatusUpdate', {
      isLoaded: true, positionMillis: 50000, durationMillis: 100000,
    });
    expect(view.getByText('進度 50%')).toBeTruthy();
    for (const durationMillis of [undefined, 0, NaN, Infinity, -1]) {
      fireEvent(view.getByTestId('mock-video'), 'load', { durationMillis });
      expect(view.getByText('進度 50%')).toBeTruthy();
    }
    expect(onMaterialRead).not.toHaveBeenCalled();
  });

  it('uses expected duration for a zero-duration load until valid native timing arrives', () => {
    const view = render(<VideoMaterialScreen route={{ params: { ...params('first'), durationSeconds: 100 } }} />);
    fireEvent(view.getByTestId('mock-video'), 'load', { durationMillis: 0 });
    fireEvent(view.getByTestId('mock-video'), 'playbackStatusUpdate', {
      isLoaded: true, positionMillis: 25000,
    });
    expect(view.getByText('進度 25%')).toBeTruthy();
    fireEvent(view.getByTestId('mock-video'), 'load', { durationMillis: 50000 });
    expect(view.getByText('進度 50%')).toBeTruthy();
    expect(onMaterialRead).not.toHaveBeenCalled();
  });

  it('uses the material estimate when loaded status arrives without an onLoad event', () => {
    const view = render(<VideoMaterialScreen route={{ params: { ...params('first'), durationSeconds: 100 } }} />);
    const status = (value: object) =>
      fireEvent(view.getByTestId('mock-video'), 'playbackStatusUpdate', value);
    status({ isLoaded: true, positionMillis: 25000 });
    expect(view.queryByTestId('video-loading-indicator')).toBeNull();
    expect(view.getByText('進度 25%')).toBeTruthy();
    status({ isLoaded: true, positionMillis: 25000, durationMillis: 50000 });
    expect(view.getByText('進度 50%')).toBeTruthy();
    status({ isLoaded: true, positionMillis: 25000, durationMillis: 0 });
    expect(view.getByText('進度 50%')).toBeTruthy();
    expect(onMaterialRead).not.toHaveBeenCalled();
  });

  it('never reports completion from an estimate before native duration is confirmed', async () => {
    const view = render(<VideoMaterialScreen route={{ params: { ...params('first'), durationSeconds: 10 } }} />);
    const status = (value: object) =>
      fireEvent(view.getByTestId('mock-video'), 'playbackStatusUpdate', { isLoaded: true, ...value });

    await act(async () => {
      status({ positionMillis: 10000 });
    });
    expect(view.getByText('進度 100%')).toBeTruthy();
    expect(view.queryByText('已達觀看門檻')).toBeNull();
    expect(onMaterialRead).not.toHaveBeenCalled();

    status({ positionMillis: 10000, durationMillis: 100000 });
    expect(view.getByText('進度 10%')).toBeTruthy();
    expect(onMaterialRead).not.toHaveBeenCalled();

    status({ positionMillis: 90000, durationMillis: 0 });
    await waitFor(() => expect(onMaterialRead).toHaveBeenCalledTimes(1));
    expect(onMaterialRead).toHaveBeenCalledWith({ materialId: 'first' });
    expect(view.getByText('已達觀看門檻')).toBeTruthy();
  });

  it('does not send unmeasured study minutes when seeking near the end', async () => {
    const view = render(<VideoMaterialScreen route={{ params: params('first') }} />);
    const video = view.getByTestId('mock-video');
    fireEvent(video, 'playbackStatusUpdate', {
      isLoaded: true, positionMillis: 0, durationMillis: 6000000,
    });
    fireEvent(video, 'playbackStatusUpdate', {
      isLoaded: true, positionMillis: 5400000, durationMillis: 6000000,
    });
    await waitFor(() => expect(onMaterialRead).toHaveBeenCalledTimes(1));
    expect(onMaterialRead).toHaveBeenCalledWith({ materialId: 'first' });
    expect(jest.mocked(onMaterialRead).mock.calls[0]?.[0]).not.toHaveProperty('minutes');
    expect(view.getByText('進度 90%')).toBeTruthy();
  });

  it('shows the playback threshold without claiming persistence when the signal fails', async () => {
    jest.mocked(onMaterialRead).mockImplementationOnce(() => {
      throw new Error('signal unavailable');
    });
    const view = render(<VideoMaterialScreen route={{ params: params('first') }} />);
    await act(async () => {
      fireEvent(view.getByTestId('mock-video'), 'playbackStatusUpdate', {
        isLoaded: true, positionMillis: 90000, durationMillis: 100000,
      });
    });
    expect(onMaterialRead).toHaveBeenCalledTimes(1);
    expect(view.getByText('已達觀看門檻')).toBeTruthy();
    expect(view.queryByText('已記錄完成')).toBeNull();
    fireEvent(view.getByTestId('mock-video'), 'playbackStatusUpdate', {
      isLoaded: true, positionMillis: 100000, durationMillis: 100000,
    });
    expect(onMaterialRead).toHaveBeenCalledTimes(1);
  });

  it('dismisses the initial loading indicator on a loaded status without waiting for onLoad', () => {
    const view = render(<VideoMaterialScreen route={{ params: params('first') }} />);
    const status = (value: object) =>
      fireEvent(view.getByTestId('mock-video'), 'playbackStatusUpdate', value);

    expect(view.getByTestId('video-loading-indicator')).toBeTruthy();
    status({ isLoaded: false });
    expect(view.getByTestId('video-loading-indicator')).toBeTruthy();

    status({ isLoaded: true, positionMillis: 25000, durationMillis: 100000 });
    expect(view.queryByTestId('video-loading-indicator')).toBeNull();
    expect(view.getByText('進度 25%')).toBeTruthy();
    status({ isLoaded: false });
    expect(view.queryByTestId('video-loading-indicator')).toBeNull();
    expect(onMaterialRead).not.toHaveBeenCalled();

    view.rerender(<VideoMaterialScreen route={{ params: params('second') }} />);
    expect(view.getByTestId('video-loading-indicator')).toBeTruthy();
    fireEvent(view.getByTestId('mock-video'), 'load', { durationMillis: 100000 });
    expect(view.queryByTestId('video-loading-indicator')).toBeNull();
  });

  it('ignores invalid or missing timing after valid playback progress', () => {
    const view = render(<VideoMaterialScreen route={{ params: params('first') }} />);
    fireEvent(view.getByTestId('mock-video'), 'load', { durationMillis: 100000 });
    fireEvent(view.getByTestId('mock-video'), 'playbackStatusUpdate', {
      isLoaded: true, positionMillis: 25000, durationMillis: 100000,
    });
    for (const timing of [
      { positionMillis: Infinity, durationMillis: NaN },
      { positionMillis: -1, durationMillis: -1 },
      { durationMillis: 0 },
    ]) {
      fireEvent(view.getByTestId('mock-video'), 'playbackStatusUpdate', {
        isLoaded: true, ...timing,
      });
      expect(view.getByText('進度 25%')).toBeTruthy();
    }
    expect(view.queryByText('已達觀看門檻')).toBeNull();
    expect(onMaterialRead).not.toHaveBeenCalled();
  });
});
