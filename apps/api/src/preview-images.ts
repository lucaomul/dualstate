import { imageSize } from 'image-size';
import { posix } from 'node:path';
import { sourcePath } from './git.ts';

export const previewImageBytes = 256 * 1024;
export const previewImageBudget = 768 * 1024;
const formats = { jpg: 'image/jpeg', png: 'image/png', webp: 'image/webp' } as const;

export function assetPath(entry: string, value: string) {
  if (!/^[\w ./-]+$/.test(value) || value.startsWith('//')) return undefined;
  try {
    return sourcePath(value.startsWith('/') ? posix.normalize(value.slice(1)) : posix.join(posix.dirname(entry), value));
  } catch { return undefined; }
}

function staticPng(input: Buffer) {
  for (let offset = 8; offset + 12 <= input.length;) {
    const length = input.readUInt32BE(offset);
    const kind = input.toString('ascii', offset + 4, offset + 8);
    const end = offset + length + 12;
    if (end > input.length || kind === 'acTL') return false;
    if (kind === 'IEND') return length === 0;
    offset = end;
  }
  return false;
}

export function rasterData(path: string, input: Buffer) {
  if (!input.length || input.length > previewImageBytes) return undefined;
  try {
    const { type, width, height } = imageSize(input);
    const extension = posix.extname(path).toLowerCase().replace(/^\.jpeg$/, '.jpg');
    if (!type || !Object.hasOwn(formats, type) || extension !== '.' + type ||
        !width || !height || width * height > 4_000_000) return undefined;
    if (type === 'png' && !staticPng(input)) return undefined;
    if (type === 'webp' && input.toString('ascii', 12, 16) === 'VP8X' && (input[20] & 2)) return undefined;
    return 'data:' + formats[type as keyof typeof formats] + ';base64,' + input.toString('base64');
  } catch { return undefined; }
}
