import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import fs from 'node:fs/promises';

export interface FileChecksums {
  md5: string;
  sha256: string;
  size: number;
}

export async function computeFileChecksums(filePath: string): Promise<FileChecksums> {
  const stat = await fs.stat(filePath);
  const md5 = createHash('md5');
  const sha256 = createHash('sha256');

  await new Promise<void>((resolve, reject) => {
    const stream = createReadStream(filePath);
    stream.on('data', (chunk: Buffer | string) => {
      const buf = typeof chunk === 'string' ? Buffer.from(chunk) : chunk;
      md5.update(buf);
      sha256.update(buf);
    });
    stream.on('end', () => resolve());
    stream.on('error', reject);
  });

  return {
    md5: md5.digest('hex'),
    sha256: sha256.digest('hex'),
    size: stat.size,
  };
}
