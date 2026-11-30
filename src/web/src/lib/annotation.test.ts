import { describe, expect, it, vi } from 'vitest';
import { drawShapes, parseShapes, type Shape } from './annotation';

function fakeContext() {
  const calls: string[] = [];
  const ctx = new Proxy(
    { measureText: (text: string) => ({ width: text.length * 10 }) } as Record<string, unknown>,
    {
      get(target, key: string) {
        if (key in target) return target[key];
        return vi.fn((...args: unknown[]) => calls.push(`${key}(${args.map((a) => (typeof a === 'number' ? Math.round(a) : String(a))).join(',')})`));
      },
      set(target, key: string, value) {
        target[key] = value;
        return true;
      },
    },
  );
  return { ctx: ctx as unknown as CanvasRenderingContext2D, calls };
}

describe('photo annotations', () => {
  it('draws a rectangle between the two corners, whichever way it was dragged', () => {
    const { ctx, calls } = fakeContext();
    drawShapes(ctx, [{ tool: 'rect', color: '#e03131', from: [0.5, 0.5], to: [0.25, 0.1] }], 1000, 800);
    expect(calls).toContain('rect(250,80,250,320)');
    expect(calls).toContain('stroke()');
  });

  it('writes text with an outline and keeps it inside the photo', () => {
    const { ctx, calls } = fakeContext();
    drawShapes(ctx, [{ tool: 'text', color: '#fcc419', at: [0.95, 0.5], text: 'Crack' }], 1000, 800);
    // 5 characters × 10 px wide: moved left so it ends inside the 1000 px photo.
    expect(calls.find((c) => c.startsWith('strokeText('))).toMatch(/^strokeText\(Crack,9\d\d,400\)$/);
    expect(calls.find((c) => c.startsWith('fillText('))).toMatch(/^fillText\(Crack,9\d\d,400\)$/);
    const x = Number(/strokeText\(Crack,(\d+)/.exec(calls.join(' '))?.[1]);
    expect(x + 50).toBeLessThanOrEqual(1000);
  });

  it('reads saved drawings with all five tools and drops unknown shapes', () => {
    const shapes: Shape[] = [
      { tool: 'pen', color: '#e03131', points: [[0, 0], [1, 1]] },
      { tool: 'arrow', color: '#e03131', from: [0, 0], to: [1, 1] },
      { tool: 'circle', color: '#e03131', from: [0, 0], to: [1, 1] },
      { tool: 'rect', color: '#e03131', from: [0, 0], to: [1, 1] },
      { tool: 'text', color: '#e03131', at: [0.5, 0.5], text: 'Scratch' },
    ];
    const json = JSON.stringify({ shapes: [...shapes, { tool: 'star' }] });
    expect(parseShapes(json)).toEqual(shapes);
    expect(parseShapes('not json')).toEqual([]);
  });
});
