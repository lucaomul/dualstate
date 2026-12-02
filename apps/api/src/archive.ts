import yauzl from 'yauzl';
import { InputError, MAX_FILE, MAX_FILES, sourcePath } from './git.ts';

export const MAX_ARCHIVE = 8 * 1024 * 1024;

export function readZip(buffer: Buffer): Promise<{ path: string; content: string }[]> {
  return new Promise((resolve, reject) => {
    yauzl.fromBuffer(buffer, { lazyEntries: true, strictFileNames: true }, (error, zip) => {
      if (error || !zip) return reject(new InputError('Invalid ZIP archive'));
      const files: { path: string; content: string }[] = [];
      const names = new Set<string>();
      let total = 0;
      const fail = () => {
        zip.close();
        reject(new InputError('ZIP must contain unique UTF-8 regular files within the import limits'));
      };
      zip.on('error', fail);
      zip.on('end', () => resolve(files));
      zip.on('entry', async (entry: yauzl.Entry) => {
        try {
          const directory = entry.fileName.endsWith('/');
          const path = sourcePath(directory ? entry.fileName.slice(0, -1) : entry.fileName);
          const kind = (entry.externalFileAttributes >>> 16) & 0o170000;
          if (kind && kind !== (directory ? 0o040000 : 0o100000)) return fail();
          if (!directory) {
            if (names.has(path.toLowerCase()) || entry.uncompressedSize > MAX_FILE ||
                (total += entry.uncompressedSize) > MAX_ARCHIVE || files.length >= MAX_FILES) return fail();
            names.add(path.toLowerCase());
            const stream = await new Promise<NodeJS.ReadableStream>((yes, no) => {
              zip.openReadStream(entry, (err, contents) => err || !contents ? no(err) : yes(contents));
            });
            const chunks: Buffer[] = [];
            let size = 0;
            for await (const chunk of stream) {
              size += chunk.length;
              if (size > entry.uncompressedSize || size > MAX_FILE) throw new Error('ZIP entry exceeds declared size');
              chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
            }
            const content = new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks));
            if (content.includes('\0')) return fail();
            files.push({ path, content });
          }
          zip.readEntry();
        } catch { fail(); }
      });
      if (zip.entryCount > 2 * MAX_FILES) return fail();
      zip.readEntry();
    });
  });
}
