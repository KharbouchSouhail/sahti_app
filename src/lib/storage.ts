import { randomUUID } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { del, get, put } from '@vercel/blob';
import { ApiError } from '@/lib/api';

/** Limite des pièces jointes : 4 Mo. */
export const MAX_FILE_BYTES = 4 * 1024 * 1024;
export const ALLOWED_MIME = ['application/pdf', 'image/jpeg', 'image/png'] as const;

const EXT_BY_MIME: Record<string, string> = {
  'application/pdf': '.pdf',
  'image/jpeg': '.jpg',
  'image/png': '.png',
};

/** Préfixe stocké en base pour distinguer un blob Vercel d'un fichier local. */
const BLOB_PREFIX = 'blob://';

export type SavedUpload = {
  storagePath: string;
  fileName: string;
  mimeType: string;
  sizeBytes: number;
};

/**
 * Abstraction de stockage des pièces jointes.
 * - local (défaut) : système de fichiers `uploads/`, adapté au dev.
 * - Vercel Blob : activé par `BLOB_READ_WRITE_TOKEN`, adapté au serverless.
 * Les fichiers restent servis par `/api/files/:id` (contrôle d'accès applicatif).
 */
export interface StorageService {
  save(file: File): Promise<SavedUpload>;
  read(storagePath: string): Promise<Buffer>;
  delete(storagePath: string): Promise<void>;
}

export function uploadRoot() {
  return path.join(process.cwd(), 'uploads');
}

export function sanitizeFileName(name: string) {
  const base = path.basename(name).replace(/[^\p{L}\p{N}._-]+/gu, '_');
  return base.slice(0, 120) || 'document';
}

function buildPath(file: File, folder: string, prefix = '') {
  const name = `${randomUUID()}${EXT_BY_MIME[file.type] ?? '.bin'}`;
  return { name, pathname: `${prefix}${folder}/${name}` };
}

function currentFolder() {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
}

function assertFile(file: File) {
  if (!ALLOWED_MIME.includes(file.type as (typeof ALLOWED_MIME)[number])) {
    throw new ApiError('FILE_TYPE', 415);
  }
  if (file.size <= 0) {
    throw new ApiError('FILE_TYPE', 415);
  }
  if (file.size > MAX_FILE_BYTES) {
    throw new ApiError('FILE_TOO_LARGE', 413);
  }
}

class LocalStorageService implements StorageService {
  async save(file: File): Promise<SavedUpload> {
    assertFile(file);
    const folder = currentFolder();
    const dir = path.join(uploadRoot(), folder);
    await fs.mkdir(dir, { recursive: true });

    const { name, pathname } = buildPath(file, folder);
    const buffer = Buffer.from(await file.arrayBuffer());
    await fs.writeFile(path.join(uploadRoot(), pathname), buffer);

    return {
      storagePath: pathname,
      fileName: sanitizeFileName(file.name),
      mimeType: file.type,
      sizeBytes: buffer.length,
    };
  }

  async read(storagePath: string): Promise<Buffer> {
    return fs.readFile(resolveStoragePath(storagePath));
  }

  async delete(storagePath: string): Promise<void> {
    try {
      await fs.unlink(resolveStoragePath(storagePath));
    } catch {
      // fichier déjà absent : rien à faire
    }
  }
}

class VercelBlobStorageService implements StorageService {
  async save(file: File): Promise<SavedUpload> {
    assertFile(file);
    const { pathname } = buildPath(file, currentFolder(), 'attachments/');
    const buffer = Buffer.from(await file.arrayBuffer());
    const blob = await put(pathname, buffer, {
      access: 'private',
      contentType: file.type,
      addRandomSuffix: false,
      token: process.env.BLOB_READ_WRITE_TOKEN,
    });

    return {
      storagePath: `${BLOB_PREFIX}${blob.pathname}`,
      fileName: sanitizeFileName(file.name),
      mimeType: file.type,
      sizeBytes: buffer.length,
    };
  }

  async read(storagePath: string): Promise<Buffer> {
    const blob = await get(storagePath.slice(BLOB_PREFIX.length), {
      access: 'private',
      token: process.env.BLOB_READ_WRITE_TOKEN,
    });
    if (!blob) throw new ApiError('NOT_FOUND', 404);
    return Buffer.from(await new Response(blob.stream).arrayBuffer());
  }

  async delete(storagePath: string): Promise<void> {
    try {
      await del(storagePath.slice(BLOB_PREFIX.length), {
        token: process.env.BLOB_READ_WRITE_TOKEN,
      });
    } catch {
      // blob déjà absent : rien à faire
    }
  }
}

/** Service actif : Blob si configuré, sinon stockage local. */
export const storage: StorageService = process.env.BLOB_READ_WRITE_TOKEN
  ? new VercelBlobStorageService()
  : new LocalStorageService();

export function saveUpload(file: File) {
  return storage.save(file);
}

export function readUpload(storagePath: string) {
  // Les anciens fichiers locaux restent lisibles même si Blob est activé.
  if (storagePath.startsWith(BLOB_PREFIX)) return storage.read(storagePath);
  return new LocalStorageService().read(storagePath);
}

export function deleteUpload(storagePath: string) {
  if (storagePath.startsWith(BLOB_PREFIX)) return storage.delete(storagePath);
  return new LocalStorageService().delete(storagePath);
}

export function resolveStoragePath(storagePath: string) {
  const root = path.resolve(uploadRoot());
  const full = path.resolve(root, storagePath);
  if (!full.startsWith(root + path.sep)) {
    throw new ApiError('NOT_FOUND', 404);
  }
  return full;
}
