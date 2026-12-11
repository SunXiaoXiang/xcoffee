/** Client-declared MIME → extension (still require magic-byte match). */
export const ALLOWED_IMAGE_MIME: Record<string, string> = {
  'image/jpeg': '.jpg',
  'image/png': '.png',
  'image/webp': '.webp',
};

export type DetectedImageKind = 'jpeg' | 'png' | 'webp';

/**
 * Sniff image kind from file magic bytes. Rejects spoofed Content-Type.
 * JPEG: FF D8 FF…  PNG: 89 50 4E 47…  WebP: RIFF....WEBP
 */
export function detectImageKind(buf: Buffer): DetectedImageKind | null {
  if (buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) {
    return 'jpeg';
  }
  if (
    buf.length >= 8 &&
    buf[0] === 0x89 &&
    buf[1] === 0x50 &&
    buf[2] === 0x4e &&
    buf[3] === 0x47 &&
    buf[4] === 0x0d &&
    buf[5] === 0x0a &&
    buf[6] === 0x1a &&
    buf[7] === 0x0a
  ) {
    return 'png';
  }
  if (
    buf.length >= 12 &&
    buf.toString('ascii', 0, 4) === 'RIFF' &&
    buf.toString('ascii', 8, 12) === 'WEBP'
  ) {
    return 'webp';
  }
  return null;
}

const MIME_TO_KIND: Record<string, DetectedImageKind> = {
  'image/jpeg': 'jpeg',
  'image/png': 'png',
  'image/webp': 'webp',
};

const KIND_TO_EXT: Record<DetectedImageKind, string> = {
  jpeg: '.jpg',
  png: '.png',
  webp: '.webp',
};

export function resolveUploadImageExtension(
  declaredMime: string,
  buf: Buffer,
): { ok: true; ext: string; kind: DetectedImageKind } | { ok: false; error: string } {
  const declaredKind = MIME_TO_KIND[declaredMime];
  if (!declaredKind) {
    return { ok: false, error: '仅支持 JPG/PNG/WebP 图片格式' };
  }
  const sniffed = detectImageKind(buf);
  if (!sniffed) {
    return { ok: false, error: '文件内容不是有效的 JPG/PNG/WebP 图片' };
  }
  if (sniffed !== declaredKind) {
    return { ok: false, error: '声明的图片类型与文件内容不一致' };
  }
  return { ok: true, ext: KIND_TO_EXT[sniffed], kind: sniffed };
}
