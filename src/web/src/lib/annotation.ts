// Photo annotations: shapes in 0–1 coordinates of the photo, saved as JSON.
export type Point = [number, number];
export type Colour = '#e03131' | '#fcc419';
export type Shape = { tool: 'pen'; color: Colour; points: Point[] } | { tool: 'arrow' | 'circle'; color: Colour; from: Point; to: Point };

/** Parses a saved drawing; unknown content gives an empty drawing. */
export function parseShapes(json: string | null | undefined): Shape[] {
  if (!json) return [];
  try {
    const value = JSON.parse(json) as { shapes?: Shape[] };
    return Array.isArray(value.shapes) ? value.shapes : [];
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

