import { useEffect, useRef, useState, type PointerEvent } from 'react';
import { Button } from './Button';
import { Field, TextInput } from './Field';
import { Modal } from './Modal';
import { Segmented } from './Segmented';
import { drawShapes, MAX_LABEL_LENGTH, parseShapes, type Colour, type Point, type Shape } from '../lib/annotation';

type Tool = 'pen' | 'arrow' | 'circle' | 'rect' | 'text';

export interface PhotoAnnotatorLabels {
  title: string;
  pen: string;
  arrow: string;
  circle: string;
  rect: string;
  text: string;
  /** Label of the field with the words to place; the hint says to tap the photo. */
  textLabel: string;
  textHint: string;
  red: string;
  yellow: string;
  colour: string;
  undo: string;
  clear: string;
  save: string;
  cancel: string;
}

/**
 * Draw on a photo (circle, rectangle, arrow, pen, text). Saves the drawing as JSON (so it can be changed later)
 * and as a flattened JPEG for reports. The original photo is never changed.
 */
export function PhotoAnnotator({ src, initial, labels, saving, onSave, onClose }: { src: string; initial: string | null; labels: PhotoAnnotatorLabels; saving?: boolean; onSave: (image: Blob | null, json: string | null) => void; onClose: () => void }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const image = useRef<HTMLImageElement | null>(null);
  const [shapes, setShapes] = useState<Shape[]>(() => parseShapes(initial));
  const [draft, setDraft] = useState<Shape | null>(null);
  const [tool, setTool] = useState<Tool>('circle');
  const [color, setColor] = useState<Colour>('#e03131');
  const [loaded, setLoaded] = useState(false);
  const [label, setLabel] = useState('');
  const labelInput = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const img = new Image();
    img.onload = () => {
      image.current = img;
      const c = canvas.current;
      if (c) {
        const scale = Math.min(1, 1600 / Math.max(img.naturalWidth, img.naturalHeight));
        c.width = Math.round(img.naturalWidth * scale);
        c.height = Math.round(img.naturalHeight * scale);
      }
      setLoaded(true);
    };
    img.src = src;
  }, [src]);

  useEffect(() => {
    const c = canvas.current;
    const ctx = c?.getContext('2d');
    if (!c || !ctx || !image.current) return;
    ctx.drawImage(image.current, 0, 0, c.width, c.height);
    drawShapes(ctx, draft ? [...shapes, draft] : shapes, c.width, c.height);
  }, [shapes, draft, loaded]);

  const at = (e: PointerEvent<HTMLCanvasElement>): Point => {
    const r = e.currentTarget.getBoundingClientRect();
    return [Math.min(1, Math.max(0, (e.clientX - r.left) / r.width)), Math.min(1, Math.max(0, (e.clientY - r.top) / r.height))];
  };
  const down = (e: PointerEvent<HTMLCanvasElement>) => {
    const p = at(e);
    if (tool === 'text') {
      // A tap places the words from the field; without words the field gets the focus.
      const words = label.trim();
      if (words) setShapes((s) => [...s, { tool: 'text', color, at: p, text: words.slice(0, MAX_LABEL_LENGTH) }]);
      else labelInput.current?.focus();
      return;
    }
    e.currentTarget.setPointerCapture(e.pointerId);
    setDraft(tool === 'pen' ? { tool, color, points: [p] } : { tool, color, from: p, to: p });
  };
  const move = (e: PointerEvent<HTMLCanvasElement>) => {
    if (!draft) return;
    const p = at(e);
    if (draft.tool === 'pen') setDraft({ ...draft, points: [...draft.points, p] });
    else if (draft.tool !== 'text') setDraft({ ...draft, to: p });
  };
  const up = () => {
    if (draft) setShapes((s) => [...s, draft]);
    setDraft(null);
  };
  const save = () => {
    const c = canvas.current;
    if (shapes.length === 0 || !c) {
      onSave(null, null);
      return;
    }
    c.toBlob((blob) => onSave(blob, JSON.stringify({ shapes })), 'image/jpeg', 0.85);
  };

  return (
    <Modal
      wide
      title={labels.title}
      onClose={onClose}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            {labels.cancel}
          </Button>
          <Button icon="check" loading={saving} disabled={!loaded} onClick={save}>
            {labels.save}
          </Button>
        </>
      }
    >
      <div className="annotator__tools">
        <Segmented<Tool>
          size="sm"
          ariaLabel={labels.title}
          options={[
            { value: 'circle', label: labels.circle },
            { value: 'rect', label: labels.rect },
            { value: 'arrow', label: labels.arrow },
            { value: 'pen', label: labels.pen },
            { value: 'text', label: labels.text },
          ]}
          value={tool}
          onChange={setTool}
        />
        <Segmented<Colour>
          size="sm"
          ariaLabel={labels.colour}
          options={[
            { value: '#e03131', label: labels.red },
            { value: '#fcc419', label: labels.yellow },
          ]}
          value={color}
          onChange={setColor}
        />
        <Button variant="ghost" size="sm" disabled={shapes.length === 0} onClick={() => setShapes((s) => s.slice(0, -1))}>
          {labels.undo}
        </Button>
        <Button variant="ghost" size="sm" disabled={shapes.length === 0} onClick={() => setShapes([])}>
          {labels.clear}
        </Button>
      </div>
      {tool === 'text' ? (
        <Field className="annotator__text" label={labels.textLabel} hint={labels.textHint}>
          {(p) => <TextInput {...p} ref={labelInput} maxLength={MAX_LABEL_LENGTH} value={label} onChange={(e) => setLabel(e.target.value)} />}
        </Field>
      ) : null}
      <canvas ref={canvas} className="annotator__canvas" onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up} />
    </Modal>
  );
}
