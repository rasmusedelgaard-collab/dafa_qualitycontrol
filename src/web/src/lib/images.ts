/**
 * Shrinks a camera photo before upload: longest side at most `maxSide` px, JPEG. Phone photos
 * are 3–8 MB; this keeps them around 300 KB, which matters on a weak connection in a warehouse.
 * Falls back to the original file when the browser cannot decode it (e.g. HEIC on desktop).
 */
export async function compressImage(file: Blob, maxSide = 1600, quality = 0.82): Promise<Blob> {
  if (typeof createImageBitmap !== 'function' || typeof document === 'undefined') return file;
  try {
    const bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' });
    const scale = Math.min(1, maxSide / Math.max(bitmap.width, bitmap.height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(bitmap.width * scale);
    canvas.height = Math.round(bitmap.height * scale);
    const ctx = canvas.getContext('2d');
    if (!ctx) return file;
    ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    bitmap.close();
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/jpeg', quality));
    return blob && blob.size < file.size ? blob : file;
  } catch {
    return file;
  }
}

/** When the photo was taken as far as the browser knows (a fresh camera photo: now). */
export function takenAt(file: File): string {
  const t = file.lastModified;
  return new Date(Number.isFinite(t) && t > 0 ? t : Date.now()).toISOString();
}
