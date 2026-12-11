import { randomUUID } from 'node:crypto';
import { mkdir, readFile as readFromDisk, unlink, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { env } from '../config/env.js';

/**
 * Private file storage for uploaded PDFs (a local directory for the MVP).
 *
 * Files are addressed only by generated keys (`<uuid>.pdf`), never by user-supplied names, so a
 * client can't choose where a file lands (no path traversal) or overwrite another file. Keys and
 * paths are internal: they are never sent to clients.
 */

const STORAGE_KEY_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.pdf$/;

/** Absolute path of a stored file. Rejects anything that isn't a generated key. */
export function resolveStoragePath(storageKey: string): string {
  if (!STORAGE_KEY_PATTERN.test(storageKey)) {
    throw new Error('Invalid storage key');
  }
  return path.join(env.STORAGE_DIR, storageKey);
}

/** Writes a new file under a fresh key and returns the key. */
export async function saveFile(contents: Buffer): Promise<string> {
  const storageKey = `${randomUUID()}.pdf`;
  const filePath = resolveStoragePath(storageKey);
  await mkdir(env.STORAGE_DIR, { recursive: true });
  try {
    // 'wx' fails rather than overwrite if the key already exists; 0o600 keeps it owner-only.
    await writeFile(filePath, contents, { flag: 'wx', mode: 0o600 });
  } catch (err) {
    // Don't leave a partially written file behind.
    await deleteFile(storageKey).catch(() => undefined);
    throw err;
  }
  return storageKey;
}

export async function readFile(storageKey: string): Promise<Buffer> {
  return readFromDisk(resolveStoragePath(storageKey));
}

/** Deletes a stored file. Succeeds if it is already gone, so retries are safe. */
export async function deleteFile(storageKey: string): Promise<void> {
  try {
    await unlink(resolveStoragePath(storageKey));
  } catch (err) {
    if (isErrnoException(err) && err.code === 'ENOENT') return;
    throw err;
  }
}

function isErrnoException(err: unknown): err is NodeJS.ErrnoException {
  return err instanceof Error && 'code' in err;
}
