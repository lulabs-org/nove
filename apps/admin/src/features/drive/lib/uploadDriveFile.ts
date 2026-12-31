import { driveApi } from '../api/driveApi';
import type { DriveNode } from '../model/types';

const PART_SIZE = 16 * 1024 * 1024;

export interface UploadDriveFileOptions {
  spaceId: string;
  parentId: string | null;
  file: File;
  signal?: AbortSignal;
}

async function calculateSha256(file: File): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', await file.arrayBuffer());
  return Array.from(new Uint8Array(digest), (value) => value.toString(16).padStart(2, '0')).join(
    ''
  );
}

/**
 * Uploads a file to the drive. Once `signal` is aborted the returned promise always rejects,
 * and whatever was already uploaded is cleaned up on a best-effort basis.
 */
export async function uploadDriveFile({
  spaceId,
  parentId,
  file,
  signal,
}: UploadDriveFileOptions): Promise<DriveNode> {
  signal?.throwIfAborted();
  const checksum = await calculateSha256(file);
  signal?.throwIfAborted();
  const session = await driveApi.createUploadSession(spaceId, parentId, file, checksum);

  let node: DriveNode;
  try {
    signal?.throwIfAborted();
    const partSize = session.recommendedPartSizeBytes || PART_SIZE;
    const partNumbers = Array.from(
      { length: Math.ceil(file.size / partSize) },
      (_, index) => index + 1
    );
    const signed = await driveApi.signParts(session.id, partNumbers);
    const completed: Array<{ number: number; etag: string }> = [];

    for (const part of signed.parts) {
      signal?.throwIfAborted();
      const start = (part.partNumber - 1) * partSize;
      const response = await fetch(part.url, {
        method: 'PUT',
        body: file.slice(start, Math.min(file.size, start + partSize)),
        signal,
      });
      if (!response.ok) throw new Error(`分片 ${part.partNumber} 上传失败`);
      const etag = response.headers.get('etag');
      if (!etag) throw new Error('OSS CORS 必须暴露 ETag 响应头');
      completed.push({ number: part.partNumber, etag });
    }

    signal?.throwIfAborted();
    node = await driveApi.completeUpload(session.id, completed);
  } catch (error) {
    await driveApi.abortUpload(session.id).catch(() => undefined);
    throw error;
  }

  // The server may still create the file if the session is aborted while it is completing,
  // so a cancellation in that window waits for the file and moves it to the trash instead.
  if (signal?.aborted) {
    await driveApi.trash(node.id).catch(() => undefined);
    signal.throwIfAborted();
  }
  return node;
}
