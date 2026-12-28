// Browser-side storage of ciphertext in Supabase Storage.
//
// Supabase's free plan refuses objects over 50 MB, so larger ciphertext is
// stored in parts. files.storage_path records which layout was used:
//   "<owner uuid>/<timestamp>-<name>"        one object at that path
//   "<owner uuid>/chunked/<uuid>-<n parts>"  objects at "<path>/0", "<path>/1"...
// Parts are slices of a single AES-GCM ciphertext, so a missing, altered or
// reordered part makes decryption fail rather than yield a damaged file.
import { getSupabaseClient } from "@/lib/supabase";

const BUCKET = "encrypted-files";
const CONTENT_TYPE = "application/octet-stream";
const PART_SIZE = 45 * 1024 * 1024;

export const MAX_FILE_SIZE_MB = 100;
export const MAX_FILE_SIZE = MAX_FILE_SIZE_MB * 1024 * 1024;

// Keep in step with private.can_read_shared_object() in supabase/migrations.
// One digit caps the parts a crafted record can make someone download.
const CHUNKED_PATH = /^[0-9a-f-]{36}\/chunked\/[0-9a-f-]{36}-([2-9])$/;

function objectPaths(storagePath: string): string[] {
  const match = storagePath.match(CHUNKED_PATH);
  if (!match) return [storagePath];
  return Array.from(
    { length: Number(match[1]) },
    (_, i) => `${storagePath}/${i}`
  );
}

// Returns the storage_path to save with the file.
export async function uploadCiphertext(
  ciphertext: ArrayBuffer,
  userId: string,
  fileName: string
): Promise<string> {
  const count = Math.ceil(ciphertext.byteLength / PART_SIZE);
  const storagePath =
    count > 1
      ? `${userId}/chunked/${crypto.randomUUID()}-${count}`
      : `${userId}/${Date.now()}-${fileName}`;
  const bucket = getSupabaseClient().storage.from(BUCKET);

  // One at a time, so a slow connection isn't split between parts.
  for (const [i, path] of objectPaths(storagePath).entries()) {
    const part = new Blob([
      new Uint8Array(
        ciphertext,
        i * PART_SIZE,
        Math.min(PART_SIZE, ciphertext.byteLength - i * PART_SIZE)
      ),
    ]);
    const { error } = await bucket.upload(path, part, {
      contentType: CONTENT_TYPE,
    });
    if (error) {
      if (i > 0) await cleanUpUpload(storagePath);
      throw error;
    }
  }
  return storagePath;
}

export async function downloadCiphertext(
  storagePath: string
): Promise<ArrayBuffer> {
  const bucket = getSupabaseClient().storage.from(BUCKET);
  const parts: Blob[] = [];
  for (const path of objectPaths(storagePath)) {
    const { data, error } = await bucket.download(path);
    if (error) throw error;
    parts.push(data);
  }
  return new Blob(parts).arrayBuffer();
}

export async function deleteCiphertext(storagePath: string): Promise<void> {
  const { error } = await getSupabaseClient()
    .storage.from(BUCKET)
    .remove(objectPaths(storagePath));
  if (error) throw error;
}

// Best effort: after a failed upload, the original error is what matters.
export async function cleanUpUpload(storagePath: string): Promise<void> {
  try {
    await deleteCiphertext(storagePath);
  } catch (err) {
    console.error("Upload cleanup error:", err);
  }
}
