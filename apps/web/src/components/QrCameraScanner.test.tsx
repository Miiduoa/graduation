import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import QRCode from 'qrcode';
import { afterEach, expect, it, vi } from 'vitest';
import { QrCameraScanner } from './QrCameraScanner';

const click = (name: string) => fireEvent.click(screen.getByRole('button', { name }));
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function qrFrame(value: string) {
  const { modules } = QRCode.create(value);
  const width = (modules.size + 8) * 4;
  const data = new Uint8ClampedArray(width * width * 4).fill(255);
  for (let row = 0; row < modules.size; row++) {
    for (let col = 0; col < modules.size; col++) {
      if (!modules.get(row, col)) continue;
      for (let y = 0; y < 4; y++) {
        for (let x = 0; x < 4; x++) {
          const index = (((row + 4) * 4 + y) * width + (col + 4) * 4 + x) * 4;
          data.fill(0, index, index + 3);
        }
      }
    }
  }
  return { width, height: width, data };
}

it.each(['general', 'club'] as const)(
  'decodes real QR pixels and stops its stream (%s)',
  async (mode) => {
    const stop = vi.fn();
    const media = { getUserMedia: vi.fn().mockResolvedValue({ getTracks: () => [{ stop }] }) };
    vi.stubGlobal('navigator', Object.assign(Object.create(navigator), { mediaDevices: media }));
    vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue();
    let frame = qrFrame('https://example.org/course');
    const drawImage = vi.fn();
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(
      () => ({ drawImage, getImageData: () => frame }) as never,
    );
    const queue: FrameRequestCallback[] = [];
    vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => {
      queue.push(callback);
      return queue.length;
    });
    vi.stubGlobal('cancelAnimationFrame', vi.fn());
    const read = vi.fn();
    const view = render(<QrCameraScanner mode={mode} onCode={read} />);
    click(mode === 'general' ? '開啟相機掃描' : '相機掃描 QR');
    if (mode === 'general') click('允許後開始掃描');
    await waitFor(() => expect(queue).toHaveLength(1));
    const video = view.container.querySelector('video')!;
    Object.defineProperties(video, {
      readyState: { value: 2 },
      videoWidth: { value: frame.width },
      videoHeight: { value: frame.height },
    });
    act(() => queue.shift()!(200));
    if (mode === 'club') {
      expect(read).not.toHaveBeenCalled();
      expect(stop).not.toHaveBeenCalled();
      frame = qrFrame('nuni-club:invitation');
      act(() => queue.shift()!(400));
      expect(read).toHaveBeenCalledExactlyOnceWith('nuni-club:invitation');
    } else {
      expect(read).not.toHaveBeenCalled();
      expect(document.body.textContent).not.toContain('https://example.org');
      click('確認掃描內容');
      expect(read).toHaveBeenCalledExactlyOnceWith('https://example.org/course');
    }
    expect(stop).toHaveBeenCalledTimes(1);
  },
);

it('releases a stream acquired after the scanner leaves without exposing a result', async () => {
  let acquire!: (value: unknown) => void;
  const stop = vi.fn(),
    read = vi.fn();
  const media = {
    getUserMedia: () =>
      new Promise((resolve) => {
        acquire = resolve;
      }),
  };
  vi.stubGlobal('navigator', Object.assign(Object.create(navigator), { mediaDevices: media }));
  const view = render(<QrCameraScanner mode="general" onCode={read} />);
  click('開啟相機掃描');
  click('允許後開始掃描');
  view.unmount();
  await act(async () => acquire({ getTracks: () => [{ stop }] }));
  expect(stop).toHaveBeenCalledOnce();
  expect(read).not.toHaveBeenCalled();
});
