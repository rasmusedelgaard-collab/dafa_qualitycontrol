// Photo annotations: shapes in 0–1 coordinates of the photo, saved as JSON.
export type Point = [number, number];
export type Colour = '#e03131' | '#fcc419';
export type Shape =
  | { tool: 'pen'; color: Colour; points: Point[] }
  | { tool: 'arrow' | 'circle' | 'rect'; color: Colour; from: Point; to: Point }
  | { tool: 'text'; color: Colour; at: Point; text: string };

/** Longest text label on a photo. */
export const MAX_LABEL_LENGTH = 60;

/** Parses a saved drawing; unknown content gives an empty drawing, unknown shapes are left out. */
export function parseShapes(json: string | null | undefined): Shape[] {
  if (!json) return [];
  try {
    const value = JSON.parse(json) as { shapes?: Shape[] };
    return Array.isArray(value.shapes) ? value.shapes.filter((s) => s && ['pen', 'arrow', 'circle', 'rect', 'text'].includes(s.tool)) : [];
  } catch {
    return [];
  }
}

/** Draws the shapes on a canvas that already shows the photo; coordinates are 0–1 of the photo. */
export function drawShapes(ctx: CanvasRenderingContext2D, shapes: Shape[], width: number, height: number) {
  const line = Math.max(3, Math.round(Math.max(width, height) * 0.006));
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  for (const s of shapes) {
    ctx.strokeStyle = s.color;
    ctx.fillStyle = s.color;
    ctx.lineWidth = line;
    ctx.beginPath();
    if (s.tool === 'pen') {
      s.points.forEach(([x, y], n) => (n === 0 ? ctx.moveTo(x * width, y * height) : ctx.lineTo(x * width, y * height)));
      ctx.stroke();
    } else if (s.tool === 'circle') {
      const cx = ((s.from[0] + s.to[0]) / 2) * width;
      const cy = ((s.from[1] + s.to[1]) / 2) * height;
      ctx.ellipse(cx, cy, (Math.abs(s.to[0] - s.from[0]) / 2) * width, (Math.abs(s.to[1] - s.from[1]) / 2) * height, 0, 0, Math.PI * 2);
      ctx.stroke();
    } else if (s.tool === 'rect') {
      const x = Math.min(s.from[0], s.to[0]) * width;
      const y = Math.min(s.from[1], s.to[1]) * height;
      ctx.rect(x, y, Math.abs(s.to[0] - s.from[0]) * width, Math.abs(s.to[1] - s.from[1]) * height);
      ctx.stroke();
    } else if (s.tool === 'text') {
      // Bold text with a dark outline, so it reads on light and dark parts of the photo.
      const size = Math.max(16, Math.round(Math.max(width, height) * 0.035));
      ctx.font = `bold ${size}px sans-serif`;
      ctx.textBaseline = 'middle';
      const text = s.text.slice(0, MAX_LABEL_LENGTH);
      const x = Math.min(s.at[0] * width, Math.max(0, width - ctx.measureText(text).width - line));
      const y = s.at[1] * height;
      ctx.lineWidth = Math.max(3, Math.round(size / 6));
      ctx.strokeStyle = '#000000';
      ctx.strokeText(text, x, y);
      ctx.fillText(text, x, y);
    } else {
      const [x1, y1, x2, y2] = [s.from[0] * width, s.from[1] * height, s.to[0] * width, s.to[1] * height];
      ctx.moveTo(x1, y1);
      ctx.lineTo(x2, y2);
      ctx.stroke();
      const angle = Math.atan2(y2 - y1, x2 - x1);
      const head = line * 5;
      ctx.beginPath();
      ctx.moveTo(x2, y2);
      ctx.lineTo(x2 - head * Math.cos(angle - Math.PI / 6), y2 - head * Math.sin(angle - Math.PI / 6));
      ctx.lineTo(x2 - head * Math.cos(angle + Math.PI / 6), y2 - head * Math.sin(angle + Math.PI / 6));
      ctx.closePath();
      ctx.fill();
    }
  }
}
