import { useEffect, useRef, useState, type PointerEvent } from 'react';
import { Button } from './Button';
import { Field, TextInput } from './Field';
import { Modal } from './Modal';

export interface SignaturePadLabels {
  title: string;
  help: string;
  name: string;
  clear: string;
  save: string;
  cancel: string;
}

/** Sign with a finger or the mouse; returns a PNG data URL and the signer's name. */
export function SignaturePad({ defaultName, labels, saving, onSave, onClose }: { defaultName: string; labels: SignaturePadLabels; saving?: boolean; onSave: (dataUrl: string, name: string) => void; onClose: () => void }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const last = useRef<[number, number] | null>(null);
  const [drawn, setDrawn] = useState(false);
  const [name, setName] = useState(defaultName);

  useEffect(() => {
    const c = canvas.current;
    if (!c) return;
    c.width = 900;
    c.height = 300;
    const ctx = c.getContext('2d');
    if (!ctx) return;
    ctx.lineWidth = 4;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.strokeStyle = '#1d2733';
  }, []);

  const at = (e: PointerEvent<HTMLCanvasElement>): [number, number] => {
    const r = e.currentTarget.getBoundingClientRect();
    return [((e.clientX - r.left) / r.width) * e.currentTarget.width, ((e.clientY - r.top) / r.height) * e.currentTarget.height];
  };
  const down = (e: PointerEvent<HTMLCanvasElement>) => {
    e.currentTarget.setPointerCapture(e.pointerId);
    last.current = at(e);
  };
  const move = (e: PointerEvent<HTMLCanvasElement>) => {
    const ctx = canvas.current?.getContext('2d');
    if (!last.current || !ctx) return;
    const p = at(e);
    ctx.beginPath();
    ctx.moveTo(...last.current);
    ctx.lineTo(...p);
    ctx.stroke();
    last.current = p;
    setDrawn(true);
  };
  const up = () => {
    last.current = null;
  };
  const clear = () => {
    const c = canvas.current;
    c?.getContext('2d')?.clearRect(0, 0, c.width, c.height);
    setDrawn(false);
  };

  return (
    <Modal
      title={labels.title}
      onClose={onClose}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            {labels.cancel}
          </Button>
          <Button icon="check" disabled={!drawn || !name.trim()} loading={saving} onClick={() => canvas.current && onSave(canvas.current.toDataURL('image/png'), name.trim())}>
            {labels.save}
          </Button>
        </>
      }
    >
      <p className="muted">{labels.help}</p>
      <div className="signature-pad">
        <canvas ref={canvas} aria-label={labels.help} className="signature-pad__canvas" onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up} />
        <Button variant="ghost" size="sm" disabled={!drawn} onClick={clear}>
          {labels.clear}
        </Button>
      </div>
      <Field label={labels.name}>{(p) => <TextInput {...p} value={name} onChange={(e) => setName(e.target.value)} />}</Field>
    </Modal>
  );
}
