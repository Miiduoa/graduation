import React from 'react';
import { Text } from 'react-native';
import { act, render, waitFor } from '@testing-library/react-native';
import { usePrivateMedia } from '../../services/usePrivateMedia';
import { resolvePrivateMedia } from '../../services/privateFiles';
import { cachePrivateBlob } from '../../services/privateFileCache';
jest.mock('../../services/privateFiles', () => ({
  isPrivateFileObjectPath: jest.requireActual('@campus/shared/src/privateFileMedia')
    .isPrivateFileObjectPath,
  resolvePrivateMedia: jest.fn(),
}));
jest.mock('../../services/privateFileCache', () => ({ cachePrivateBlob: jest.fn() }));
function Media({ value }: { value: string }) {
  const url = usePrivateMedia(value);
  return <Text>{url || '佔位'}</Text>;
}
beforeEach(() => jest.clearAllMocks());
test('old HTTPS images remain usable', () => {
  const view = render(<Media value="https://example.com/image" />);
  expect(view.getByText('https://example.com/image')).toBeTruthy();
  expect(resolvePrivateMedia).not.toHaveBeenCalled();
});
test('private images and videos are cached before playback and removed on close', async () => {
  const dispose = jest.fn(async () => {});
  jest.mocked(resolvePrivateMedia).mockResolvedValue(new Blob(['video'], { type: 'video/mp4' }));
  jest.mocked(cachePrivateBlob).mockResolvedValue({ uri: 'file:///cache/media.mp4', dispose });
  const view = render(<Media value="schools/pu/stories/s/video" />);
  await waitFor(() => expect(view.getByText('file:///cache/media.mp4')).toBeTruthy());
  view.unmount();
  expect(dispose).toHaveBeenCalledTimes(1);
});
test('unavailable private files show a placeholder', async () => {
  jest.mocked(resolvePrivateMedia).mockResolvedValue(null);
  const view = render(<Media value="schools/pu/stories/s/image" />);
  await waitFor(() => expect(resolvePrivateMedia).toHaveBeenCalled());
  expect(view.getByText('佔位')).toBeTruthy();
});


test('does not reuse a disposed cache URI when switching A to B to A', async () => {
  const a = 'groups/a/cover.png';
  const b = 'groups/b/cover.png';
  const dispose = jest.fn(async () => {});
  let finishB!: (media: Blob) => void;
  let finishA!: (media: null) => void;
  jest.mocked(resolvePrivateMedia)
    .mockResolvedValueOnce(new Blob(['A'], { type: 'image/png' }))
    .mockReturnValueOnce(new Promise(resolve => { finishB = resolve; }))
    .mockReturnValueOnce(new Promise(resolve => { finishA = resolve; }));
  jest.mocked(cachePrivateBlob).mockResolvedValueOnce({ uri: 'file:///cache/old-a.png', dispose });
  const view = render(<Media value={a} />);
  await waitFor(() => expect(view.getByText('file:///cache/old-a.png')).toBeTruthy());
  view.rerender(<Media value={b} />);
  expect(dispose).toHaveBeenCalledTimes(1);
  view.rerender(<Media value={a} />);
  expect(view.getByText('佔位')).toBeTruthy();
  await act(async () => { finishB(new Blob(['B'])); });
  expect(cachePrivateBlob).toHaveBeenCalledTimes(1);
  expect(view.getByText('佔位')).toBeTruthy();
  await act(async () => { finishA(null); });
  expect(view.getByText('佔位')).toBeTruthy();
  view.unmount();
  expect(dispose).toHaveBeenCalledTimes(1);
});

test('aborts only stale requests during A to B to A and on unmount', async () => {
  const a = 'groups/a/cover.png';
  const b = 'groups/b/cover.png';
  const requests: { signal: AbortSignal | undefined; finish: (media: Blob | null) => void }[] = [];
  jest.mocked(resolvePrivateMedia).mockImplementation((_path, signal) =>
    new Promise(resolve => { requests.push({ signal, finish: resolve }); }));
  const view = render(<Media value={a} />);
  await waitFor(() => expect(requests).toHaveLength(1));
  expect(requests[0].signal?.aborted).toBe(false);
  view.rerender(<Media value={b} />);
  await waitFor(() => expect(requests).toHaveLength(2));
  expect(requests[0].signal?.aborted).toBe(true);
  expect(requests[1].signal?.aborted).toBe(false);
  view.rerender(<Media value={a} />);
  await waitFor(() => expect(requests).toHaveLength(3));
  expect(requests[1].signal?.aborted).toBe(true);
  expect(requests[2].signal?.aborted).toBe(false);
  expect(new Set(requests.map(r => r.signal)).size).toBe(3);
  await act(async () => { requests[0].finish(new Blob(['stale A'])); requests[1].finish(new Blob(['stale B'])); });
  expect(cachePrivateBlob).not.toHaveBeenCalled();
  expect(view.getByText('佔位')).toBeTruthy();
  view.unmount();
  expect(requests[2].signal?.aborted).toBe(true);
  await act(async () => { requests[2].finish(new Blob(['late A'])); });
  expect(cachePrivateBlob).not.toHaveBeenCalled();
});

test('same value keeps the active request; switching to an HTTPS URL aborts it', async () => {
  const a = 'groups/a/cover.png';
  const url = 'https://example.com/image';
  let finish!: (media: Blob) => void;
  jest.mocked(resolvePrivateMedia).mockReturnValueOnce(new Promise(resolve => { finish = resolve; }));
  const view = render(<Media value={a} />);
  await waitFor(() => expect(resolvePrivateMedia).toHaveBeenCalledTimes(1));
  const signal = jest.mocked(resolvePrivateMedia).mock.calls[0][1];
  expect(signal?.aborted).toBe(false);
  view.rerender(<Media value={a} />);
  expect(resolvePrivateMedia).toHaveBeenCalledTimes(1);
  expect(signal?.aborted).toBe(false);
  view.rerender(<Media value={url} />);
  expect(signal?.aborted).toBe(true);
  expect(view.getByText(url)).toBeTruthy();
  await act(async () => { finish(new Blob(['stale'])); });
  expect(cachePrivateBlob).not.toHaveBeenCalled();
  expect(view.getByText(url)).toBeTruthy();
  view.unmount();
});
