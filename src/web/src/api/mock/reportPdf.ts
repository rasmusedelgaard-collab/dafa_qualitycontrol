// A tiny, valid one-page PDF built by hand for demo mode: the real report is rendered by the
// server (PDFsharp-MigraDoc), which demo mode does not have.

/** PDF string literal: ASCII only, with \, ( and ) escaped. */
function pdfText(value: string): string {
  return value
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^\x20-\x7e]/g, '?')
    .replace(/[\\()]/g, (c) => `\\${c}`);
}

/** One A4 page with a title and lines of text in Helvetica. */
export function placeholderPdf(title: string, lines: string[]): Blob {
  const body = [`BT /F1 18 Tf 56 770 Td (${pdfText(title)}) Tj ET`, ...lines.map((line, n) => `BT /F1 11 Tf 56 ${736 - n * 18} Td (${pdfText(line)}) Tj ET`)].join('\n');
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>',
    `<< /Length ${body.length} >>\nstream\n${body}\nendstream`,
  ];
  // Everything is ASCII, so string length equals byte length and the xref offsets are exact.
  let pdf = '%PDF-1.4\n';
  const offsets: number[] = [];
  objects.forEach((object, n) => {
    offsets.push(pdf.length);
    pdf += `${n + 1} 0 obj\n${object}\nendobj\n`;
  });
  const xref = pdf.length;
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (const offset of offsets) pdf += `${String(offset).padStart(10, '0')} 00000 n \n`;
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return new Blob([pdf], { type: 'application/pdf' });
}
