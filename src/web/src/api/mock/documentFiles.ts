// Small generated files for the mock's demo documents (like Seed/DemoFiles.cs): a text PDF with a
// page per line group, and a plain PNG. Both as data URLs so the demo can open and download them.

const latin1 = (s: string) => s.replace(/[^\x20-\x7e\n]/g, (c) => ({ '°': 'deg', '±': '+/-', '–': '-' })[c] ?? '?');

const base64 = (text: string): string => btoa(text);

/** The PDF text itself (one A4 page per entry of `pages`). */
export function demoPdfText(heading: string, pages: string[][]): string {
  const esc = (s: string) => latin1(s).replace(/\\/g, '\\\\').replace(/\(/g, '\\(').replace(/\)/g, '\\)');
  const objects: string[] = [];
  const count = pages.length;
  objects.push('<< /Type /Catalog /Pages 2 0 R >>');
  objects.push(`<< /Type /Pages /Kids [${pages.map((_, i) => `${4 + i * 2} 0 R`).join(' ')}] /Count ${count} >>`);
  objects.push('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>');
  pages.forEach((lines, i) => {
    let text = `BT /F1 18 Tf 56 780 Td (${esc(heading)}) Tj ET\nBT /F1 10 Tf 56 760 Td (${esc(`Page ${i + 1} of ${count}`)}) Tj ET\n`;
    let y = 720;
    for (const line of lines) {
      text += `BT /F1 12 Tf 56 ${y} Td (${esc(line)}) Tj ET\n`;
      y -= 22;
    }
    text += '0.85 0.88 0.92 rg 56 380 480 200 re f\n';
    objects.push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 3 0 R >> >> /Contents ${5 + i * 2} 0 R >>`);
    objects.push(`<< /Length ${text.length} >>\nstream\n${text}endstream`);
  });
  let pdf = '%PDF-1.4\n';
  const offsets: number[] = [];
  objects.forEach((o, i) => {
    offsets.push(pdf.length);
    pdf += `${i + 1} 0 obj\n${o}\nendobj\n`;
  });
  const xref = pdf.length;
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (const o of offsets) pdf += `${String(o).padStart(10, '0')} 00000 n \n`;
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return pdf;
}

export function demoPdf(heading: string, pages: string[][]): { dataUrl: string; size: number; pages: number } {
  const text = demoPdfText(heading, pages);
  return { dataUrl: `data:application/pdf;base64,${base64(text)}`, size: text.length, pages: pages.length };
}

const CRC_TABLE = (() => {
  const t: number[] = [];
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t.push(c >>> 0);
  }
  return t;
})();

function crc32(bytes: number[]): number {
  let c = 0xffffffff;
  for (const b of bytes) c = (CRC_TABLE[(c ^ b) & 0xff] ?? 0) ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

const int32 = (v: number) => [(v >>> 24) & 255, (v >>> 16) & 255, (v >>> 8) & 255, v & 255];

/** A plain PNG (stored, uncompressed deflate) with a darker band, so it reads as a picture. */
export function demoPng(width: number, height: number, colour: [number, number, number]): { dataUrl: string; size: number } {
  const raw: number[] = [];
  for (let y = 0; y < height; y++) {
    raw.push(0);
    const band = y > height / 3 && y < (height * 2) / 3;
    for (let x = 0; x < width; x++) {
      const spot = band && x > width / 4 && x < (width * 3) / 4;
      for (const c of colour) raw.push(spot ? c >> 1 : c);
    }
  }
  const z: number[] = [0x78, 0x01];
  for (let at = 0; at < raw.length; at += 65535) {
    const block = raw.slice(at, at + 65535);
    const last = at + 65535 >= raw.length ? 1 : 0;
    z.push(last, block.length & 255, block.length >> 8, ~block.length & 255, (~block.length >> 8) & 255, ...block);
  }
  let a = 1;
  let b = 0;
  for (const v of raw) {
    a = (a + v) % 65521;
    b = (b + a) % 65521;
  }
  z.push(...int32(((b << 16) | a) >>> 0));
  const out: number[] = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
  const chunk = (type: string, data: number[]) => {
    const t = [...type].map((c) => c.charCodeAt(0));
    out.push(...int32(data.length), ...t, ...data, ...int32(crc32([...t, ...data])));
  };
  chunk('IHDR', [...int32(width), ...int32(height), 8, 2, 0, 0, 0]);
  chunk('IDAT', z);
  chunk('IEND', []);
  let s = '';
  for (const v of out) s += String.fromCharCode(v);
  return { dataUrl: `data:image/png;base64,${base64(s)}`, size: out.length };
}
