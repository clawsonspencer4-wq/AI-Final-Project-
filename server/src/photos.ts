import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { put } from "@vercel/blob";

/**
 * Where listing photos are kept. On Vercel the disk is thrown away, so photos
 * go to Vercel Blob. Tests (and a laptop without a Blob token) use a folder.
 */
export interface PhotoStore {
  /** Saves a photo and returns the address the browser loads it from. */
  save(data: Buffer, filename: string, contentType: string): Promise<string>;
}

/** Saves photos in a folder that the app serves at /uploads. */
export class DiskPhotoStore implements PhotoStore {
  constructor(readonly dir: string) {}

  async save(data: Buffer, filename: string): Promise<string> {
    await mkdir(this.dir, { recursive: true });
    await writeFile(path.join(this.dir, filename), data);
    return `/uploads/${filename}`;
  }
}

/** Saves photos in Vercel Blob. Reads BLOB_READ_WRITE_TOKEN from the environment. */
export class BlobPhotoStore implements PhotoStore {
  async save(data: Buffer, filename: string, contentType: string): Promise<string> {
    const blob = await put(`listings/${filename}`, data, {
      access: "public",
      contentType,
      addRandomSuffix: false,
      allowOverwrite: true,
    });
    return blob.url;
  }
}

/** Blob when its token is set (on Vercel, and on a laptop after `vercel env pull`), else a folder. */
export function photoStoreFromEnv(uploadDir: string): PhotoStore {
  return process.env.BLOB_READ_WRITE_TOKEN ? new BlobPhotoStore() : new DiskPhotoStore(uploadDir);
}
