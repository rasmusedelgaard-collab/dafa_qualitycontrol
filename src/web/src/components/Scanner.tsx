import { useEffect, useRef, useState } from 'react';
import { Modal } from './Modal';

interface DetectedBarcode {
  rawValue: string;
}
interface BarcodeDetectorLike {
  detect(source: CanvasImageSource): Promise<DetectedBarcode[]>;
}
declare global {
  interface Window {
    BarcodeDetector?: new (options?: { formats?: string[] }) => BarcodeDetectorLike;
  }
}

/**
 * Camera barcode / QR scanner. Uses the browser's BarcodeDetector where there is one (Chrome,
 * Android) and the ZXing library elsewhere (iPhone Safari), loaded only when the scanner opens.
 */
export function Scanner({ title, help, unsupported, onResult, onClose }: { title: string; help: string; unsupported: string; onResult: (code: string) => void; onClose: () => void }) {
  const video = useRef<HTMLVideoElement>(null);
  const [error, setError] = useState<string | null>(null);
  const done = useRef(false);

  useEffect(() => {
    let stream: MediaStream | null = null;
    let stopZxing: (() => void) | null = null;
    let timer = 0;
    let cancelled = false;
    const finish = (code: string) => {
      if (done.current || !code.trim()) return;
      done.current = true;
      onResult(code.trim());
    };

    async function start() {
      if (!navigator.mediaDevices?.getUserMedia) {
        setError(unsupported);
        return;
      }
      try {
        if (window.BarcodeDetector) {
          stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: 'environment' } }, audio: false });
          if (cancelled || !video.current) return;
          video.current.srcObject = stream;
          await video.current.play();
          const detector = new window.BarcodeDetector({ formats: ['qr_code', 'code_128', 'code_39', 'ean_13', 'ean_8', 'data_matrix', 'itf', 'upc_a'] });
          const tick = async () => {
            if (cancelled || done.current || !video.current) return;
            try {
              const codes = await detector.detect(video.current);
              if (codes[0]) finish(codes[0].rawValue);
            } catch {
              /* frame not ready */
            }
            timer = window.setTimeout(() => void tick(), 250);
          };
          void tick();
        } else {
          const { BrowserMultiFormatReader } = await import('@zxing/browser');
          if (cancelled || !video.current) return;
          const reader = new BrowserMultiFormatReader();
          const controls = await reader.decodeFromConstraints({ video: { facingMode: { ideal: 'environment' } }, audio: false }, video.current, (result) => {
            if (result) finish(result.getText());
          });
          stopZxing = () => controls.stop();
        }
      } catch {
        setError(unsupported);
      }
    }
    void start();
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
      stopZxing?.();
      stream?.getTracks().forEach((t) => t.stop());
    };
  }, [onResult, unsupported]);

  return (
    <Modal title={title} onClose={onClose}>
      {error ? (
        <p className="field__error">{error}</p>
      ) : (
        <>
          <video ref={video} className="scanner__video" muted playsInline />
          <p className="muted">{help}</p>
        </>
      )}
    </Modal>
  );
}
