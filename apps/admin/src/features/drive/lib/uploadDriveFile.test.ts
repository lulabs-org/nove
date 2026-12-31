import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { uploadDriveFile } from './uploadDriveFile';

const mocks = vi.hoisted(() => ({
  createUploadSession: vi.fn(),
  signParts: vi.fn(),
  completeUpload: vi.fn(),
  abortUpload: vi.fn(),
  trash: vi.fn(),
}));

vi.mock('../api/driveApi', () => ({ driveApi: mocks }));

const uploaded = { id: 'node-1', fileId: 'file-1', fileStatus: 'ACTIVE' };
const fetchPart = vi.fn();

function upload(signal?: AbortSignal) {
  const file = new File(['abcd'], 'cover.png', { type: 'image/png' });
  Object.defineProperty(file, 'arrayBuffer', { value: async () => new ArrayBuffer(4) });
  return uploadDriveFile({ spaceId: 'space-1', parentId: 'folder-1', file, signal });
}

describe('uploadDriveFile', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mocks.createUploadSession.mockResolvedValue({ id: 'session-1', recommendedPartSizeBytes: 2 });
    mocks.signParts.mockResolvedValue({
      parts: [
        { partNumber: 1, url: 'https://upload.test/1' },
        { partNumber: 2, url: 'https://upload.test/2' },
      ],
    });
    mocks.completeUpload.mockResolvedValue(uploaded);
    mocks.abortUpload.mockResolvedValue(undefined);
    mocks.trash.mockResolvedValue(undefined);
    fetchPart.mockImplementation(async (url: string) => ({
      ok: true,
      headers: new Headers({ etag: `etag-${url.at(-1)}` }),
    }));
    vi.stubGlobal('fetch', fetchPart);
    vi.stubGlobal('crypto', { subtle: { digest: async () => new ArrayBuffer(32) } });
  });
  afterEach(() => vi.unstubAllGlobals());

  it('uploads every part and returns the created node', async () => {
    await expect(upload()).resolves.toBe(uploaded);

    expect(mocks.completeUpload).toHaveBeenCalledWith('session-1', [
      { number: 1, etag: 'etag-1' },
      { number: 2, etag: 'etag-2' },
    ]);
    expect(mocks.abortUpload).not.toHaveBeenCalled();
    expect(mocks.trash).not.toHaveBeenCalled();
  });

  it('aborts the session and reports the original error when a part fails', async () => {
    fetchPart.mockResolvedValue({ ok: false });
    mocks.abortUpload.mockRejectedValue(new Error('abort failed'));

    await expect(upload()).rejects.toThrow('分片 1 上传失败');
    expect(mocks.abortUpload).toHaveBeenCalledWith('session-1');
  });

  it('does not create a session when it is already cancelled', async () => {
    await expect(upload(AbortSignal.abort())).rejects.toMatchObject({ name: 'AbortError' });
    expect(mocks.createUploadSession).not.toHaveBeenCalled();
  });

  it('aborts a session that was created after the cancellation', async () => {
    const controller = new AbortController();
    mocks.createUploadSession.mockImplementation(async () => {
      controller.abort();
      return { id: 'session-1' };
    });

    await expect(upload(controller.signal)).rejects.toMatchObject({ name: 'AbortError' });
    expect(mocks.abortUpload).toHaveBeenCalledWith('session-1');
    expect(mocks.signParts).not.toHaveBeenCalled();
  });

  it('stops the running part and aborts the session when cancelled', async () => {
    const controller = new AbortController();
    fetchPart.mockImplementation(
      (_url: string, { signal }: { signal: AbortSignal }) =>
        new Promise((_resolve, reject) => {
          signal.addEventListener('abort', () => reject(signal.reason));
        })
    );
    const result = expect(upload(controller.signal)).rejects.toMatchObject({ name: 'AbortError' });
    await vi.waitFor(() => expect(fetchPart).toHaveBeenCalledTimes(1));

    controller.abort();

    await result;
    expect(fetchPart).toHaveBeenCalledTimes(1);
    expect(mocks.abortUpload).toHaveBeenCalledWith('session-1');
    expect(mocks.completeUpload).not.toHaveBeenCalled();
  });

  it.each([
    ['succeeds', () => Promise.resolve()],
    ['fails', () => Promise.reject(new Error('forbidden'))],
  ])('still rejects as cancelled when trashing the completed file %s', async (_result, trash) => {
    const controller = new AbortController();
    mocks.trash.mockImplementation(trash);
    mocks.completeUpload.mockImplementation(async () => {
      controller.abort();
      return uploaded;
    });

    await expect(upload(controller.signal)).rejects.toMatchObject({ name: 'AbortError' });
    expect(mocks.trash).toHaveBeenCalledWith('node-1');
    expect(mocks.abortUpload).not.toHaveBeenCalled();
  });
});
