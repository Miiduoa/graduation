'use client';
import { useEffect, useRef, useState } from 'react';
type Props = { onCode: (code: string) => void; mode: 'club' | 'general'; onPaste?: () => void };
export function QrCameraScanner({ onCode, mode, onPaste }: Props) {
  const club = mode === 'club';
  const [running, setRunning] = useState(false),
    [error, setError] = useState('');
  const [preparing, setPreparing] = useState(false);
  const [pending, setPending] = useState<string | null>(null);
  const [ready, setReady] = useState(false);
  const [reloadNeeded, setReloadNeeded] = useState(false);
  const video = useRef<HTMLVideoElement>(null),
    callback = useRef(onCode);
  useEffect(() => {
    callback.current = onCode;
  }, [onCode]);
  useEffect(() => {
    if (!running) return;
    let cancelled = false,
      stream: MediaStream | undefined,
      frame = 0;
    function stop() {
      if (cancelled) return;
      cancelled = true;
      if (frame) cancelAnimationFrame(frame);
      stream?.getTracks().forEach((track) => track.stop());
      if (video.current) video.current.srcObject = null;
    }
    const hide = () => {
      if (document.hidden) {
        stop();
        setRunning(false);
      }
    };
    function leavePage() {
      stop();
      setRunning(false);
    }
    window.addEventListener('pagehide', leavePage);
    document.addEventListener('visibilitychange', hide);
    void (async () => {
      try {
        const media = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: 'environment' },
          audio: false,
        });
        if (cancelled) {
          media.getTracks().forEach((track) => track.stop());
          return;
        }
        stream = media;
        if (!video.current) {
          stop();
          return;
        }
        video.current.srcObject = media;
        await video.current.play();
        const { default: decode } = await import('jsqr');
        if (cancelled) return;
        const canvas = document.createElement('canvas'),
          context = canvas.getContext('2d', { willReadFrequently: true });
        if (!context) throw new Error('camera');
        setReady(true);
        let last = 0;
        const scan = (time: number) => {
          if (cancelled) return;
          const element = video.current;
          try {
            if (element && element.readyState >= 2 && element.videoWidth && time - last >= 150) {
              last = time;
              const scale = Math.min(1, 640 / element.videoWidth);
              canvas.width = Math.round(element.videoWidth * scale);
              canvas.height = Math.round(element.videoHeight * scale);
              context.drawImage(element, 0, 0, canvas.width, canvas.height);
              const pixels = context.getImageData(0, 0, canvas.width, canvas.height),
                code = decode(pixels.data, pixels.width, pixels.height);
              if (code?.data && (!club || code.data.startsWith('nuni-club:'))) {
                stop();
                setRunning(false);
                if (club) callback.current(code.data);
                else setPending(code.data);
                return;
              }
            }
            frame = requestAnimationFrame(scan);
          } catch {
            stop();
            setRunning(false);
            setError(club ? '無法讀取相機，請改輸入後四碼。' : '無法讀取相機，請貼上 QR 碼內容。');
          }
        };
        frame = requestAnimationFrame(scan);
      } catch (problem) {
        if (!cancelled) {
          stop();
          setRunning(false);
          setError(
            club
              ? '無法開啟相機，請改輸入後四碼。'
              : problem instanceof Error && problem.name === 'NotAllowedError'
                ? '無法使用相機。請確認瀏覽器的相機權限，或貼上 QR 碼內容。'
                : '無法啟動相機。你仍可以貼上 QR 碼內容。',
          );
        }
      }
    })();
    return () => {
      stop();
      window.removeEventListener('pagehide', leavePage);
      document.removeEventListener('visibilitychange', hide);
    };
  }, [running, club]);
  function start() {
    setError('');
    setReady(false);
    setReloadNeeded(false);
    setPreparing(false);
    const policy = (
      document as Document & { featurePolicy?: { allowsFeature: (feature: string) => boolean } }
    ).featurePolicy;
    const entry = performance.getEntriesByType?.('navigation')[0];
    if (
      !club &&
      entry &&
      new URL(entry.name).pathname !== location.pathname &&
      policy?.allowsFeature('camera') === false
    ) {
      setReloadNeeded(true);
      return;
    }
    setRunning(true);
  }
  function paste() {
    setPreparing(false);
    setPending(null);
    setError('');
    onPaste?.();
  }
  if (preparing)
    return (
      <div>
        <h2>準備使用相機</h2>
        <p>允許相機權限後，就能掃描 QR 碼。</p>
        <button className="btn" onClick={start}>
          允許後開始掃描
        </button>
        <button className="btn" onClick={paste}>
          改用貼上
        </button>
      </div>
    );
  if (pending !== null)
    return (
      <div>
        <p role="status">已讀取 QR 碼</p>
        <button
          className="btn"
          onClick={() => {
            callback.current(pending);
            setPending(null);
          }}
        >
          確認掃描內容
        </button>
        <button className="btn" onClick={paste}>
          關閉相機
        </button>
      </div>
    );
  return (
    <div>
      <button
        className="btn"
        onClick={() => {
          if (running) {
            setRunning(false);
            return;
          }
          if (club || error) start();
          else setPreparing(true);
        }}
      >
        {running
          ? club
            ? '停止相機'
            : '關閉相機'
          : club
            ? '相機掃描 QR'
            : error
              ? '重新開啟相機'
              : '開啟相機掃描'}
      </button>
      {!club && error && (
        <button className="btn" onClick={paste}>
          貼上 QR 碼內容
        </button>
      )}
      {!club && running && <p role="status">{ready ? '將 QR 碼置於框內' : '正在啟動相機…'}</p>}
      {running && (
        <video
          ref={video}
          playsInline
          muted
          style={{ maxWidth: '100%' }}
          aria-label={club ? '簽到掃描相機' : 'QR 碼相機預覽'}
        />
      )}
      {error && <p role="alert">{error}</p>}
      {reloadNeeded && (
        <button className="btn" onClick={() => window.location.reload()}>
          重新載入此頁以使用相機
        </button>
      )}
    </div>
  );
}
