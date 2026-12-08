import { readdir, stat } from 'node:fs/promises';
import path from 'node:path';

export async function* sessionFiles(root) {
  const folders = [root];
  while (folders.length) {
    const folder = folders.pop();
    let entries;
    try {
      entries = await readdir(folder, { withFileTypes: true });
    } catch (error) {
      if (['ENOENT', 'ENOTDIR', 'EACCES', 'EPERM'].includes(error.code)) continue;
      throw error;
    }
    for (const entry of entries) {
      const file = path.join(folder, entry.name);
      if (entry.isDirectory()) folders.push(file);
      if (!entry.isFile() || !entry.name.toLowerCase().endsWith('.jsonl')) continue;
      try {
        const { mtimeMs, size } = await stat(file);
        yield { file, mtimeMs, size };
      } catch (error) {
        if (!['ENOENT', 'EACCES', 'EPERM'].includes(error.code)) throw error;
      }
    }
  }
}
