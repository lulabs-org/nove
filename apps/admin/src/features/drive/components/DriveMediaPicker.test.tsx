import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DriveMediaPicker } from './DriveMediaPicker';

const mocks = vi.hoisted(() => ({
  listSpaces: vi.fn(),
  listNodes: vi.fn(),
  createPreviewUrl: vi.fn(),
  createFolder: vi.fn(),
  createUploadSession: vi.fn(),
  signParts: vi.fn(),
  completeUpload: vi.fn(),
  abortUpload: vi.fn(),
}));

vi.mock('../api/driveApi', () => ({
  driveApi: {
    ...mocks,
  },
}));

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: Error) => void;
  const promise = new Promise<T>((onResolve, onReject) => {
    resolve = onResolve;
    reject = onReject;
  });
  return { promise, resolve, reject };
}

const folder = (id: string, name: string) => ({
  id,
  spaceId: 'space-1',
  name,
  type: 'FOLDER',
  fileId: null,
});
const image = (id: string, name: string) => ({
  id,
  name,
  type: 'FILE',
  fileId: `file-${id}`,
  contentType: 'image/png',
  fileStatus: 'ACTIVE',
});
const page = (...items: Array<ReturnType<typeof folder> | ReturnType<typeof image>>) => ({
  items,
  nextCursor: null,
});

function stallFolders() {
  const a = deferred<ReturnType<typeof page>>();
  const b = deferred<ReturnType<typeof page>>();
  mocks.listNodes.mockImplementation((_spaceId: string, parentId: string | null) => {
    if (parentId === 'a') return a.promise;
    if (parentId === 'b') return b.promise;
    return Promise.resolve(page(folder('a', '目录A'), folder('b', '目录B')));
  });
  return { a, b };
}

async function openFolder(name: string) {
  const row = (await screen.findByText(name)).closest<HTMLElement>('.project-cover-file-item')!;
  fireEvent.click(within(row).getByRole('button', { name: /打\s*开/ }));
}

async function switchFromAToB() {
  fireEvent.click(screen.getByRole('button', { name: /从云盘选择/ }));
  await openFolder('目录A');
  fireEvent.click(screen.getByRole('button', { name: '组织云盘' }));
  await openFolder('目录B');
  await waitFor(() => expect(mocks.listNodes).toHaveBeenLastCalledWith('space-1', 'b'));
}

const isLoading = () => document.querySelector('.ant-spin-spinning') !== null;

function renderPicker(onChange = vi.fn(), mediaType: 'image' | 'video' | 'document' = 'image') {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={queryClient}>
      <DriveMediaPicker
        orgId="org-1"
        onChange={onChange}
        mediaType={mediaType}
        label={mediaType === 'image' ? '产品图片' : mediaType === 'video' ? '产品视频' : '身份凭证'}
        entityLabel={mediaType === 'document' ? '身份凭证' : '产品'}
      />
    </QueryClientProvider>
  );
  return onChange;
}

describe('Product media picker', () => {
  afterEach(() => vi.unstubAllGlobals());
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.listSpaces.mockResolvedValue([
      { id: 'space-1', name: '组织云盘', type: 'ORG', orgId: 'org-1' },
    ]);
    mocks.listNodes.mockResolvedValue({
      items: [
        {
          id: 'node-1',
          spaceId: 'space-1',
          parentId: null,
          type: 'FILE',
          name: 'cover.png',
          inheritAcl: true,
          fileId: 'file-1',
          contentType: 'image/png',
          sizeBytes: '1024',
          fileStatus: 'ACTIVE',
          createdAt: '2026-09-12T00:00:00.000Z',
          updatedAt: '2026-09-12T00:00:00.000Z',
        },
      ],
      nextCursor: null,
    });
  });

  it('stores a cloud drive reference after selecting an image', async () => {
    const onChange = renderPicker();

    fireEvent.click(screen.getByRole('button', { name: /从云盘选择/ }));
    expect(await screen.findByText('cover.png')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '选择' }));

    await waitFor(() => expect(onChange).toHaveBeenCalledWith('drive://file/file-1'));
  });
  it('filters videos separately from images and folders', async () => {
    mocks.listNodes.mockResolvedValue({
      items: [
        {
          id: 'video-node',
          type: 'FILE',
          fileId: 'video-file',
          name: 'demo.mp4',
          contentType: 'video/mp4',
          fileStatus: 'ACTIVE',
        },
        {
          id: 'image-node',
          type: 'FILE',
          fileId: 'image-file',
          name: 'cover.png',
          contentType: 'image/png',
          fileStatus: 'ACTIVE',
        },
      ],
    });
    const onChange = renderPicker(vi.fn(), 'video');
    fireEvent.click(screen.getByRole('button', { name: /从云盘选择/ }));
    expect(await screen.findByText('demo.mp4')).toBeInTheDocument();
    expect(screen.queryByText('cover.png')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '选择' }));
    await waitFor(() => expect(onChange).toHaveBeenCalledWith('drive://file/video-file'));
  });
  it('allows image and PDF evidence files for identity documents', async () => {
    mocks.listNodes.mockResolvedValue({
      items: [
        {
          id: 'image-node',
          type: 'FILE',
          fileId: 'image-file',
          name: 'front.png',
          contentType: 'image/png',
        },
        {
          id: 'pdf-node',
          type: 'FILE',
          fileId: 'pdf-file',
          name: 'passport.pdf',
          contentType: 'application/pdf',
        },
        {
          id: 'video-node',
          type: 'FILE',
          fileId: 'video-file',
          name: 'clip.mp4',
          contentType: 'video/mp4',
        },
      ],
      nextCursor: null,
    });
    renderPicker(vi.fn(), 'document');
    fireEvent.click(screen.getByRole('button', { name: /从云盘选择/ }));
    expect(await screen.findByText('front.png')).toBeInTheDocument();
    expect(screen.getByText('passport.pdf')).toBeInTheDocument();
    expect(screen.queryByText('clip.mp4')).not.toBeInTheDocument();
  });
  it.each(['image', 'video'] as const)(
    'uploads %s into the matching product folder',
    async (mediaType) => {
      mocks.listNodes.mockResolvedValue({ items: [], nextCursor: null });
      mocks.createFolder.mockResolvedValue({ id: 'folder-1' });
      mocks.createUploadSession.mockResolvedValue({
        id: 'session-1',
        recommendedPartSizeBytes: 16,
      });
      mocks.signParts.mockResolvedValue({
        parts: [{ partNumber: 1, url: 'https://upload.test/part' }],
      });
      mocks.completeUpload.mockResolvedValue({ fileId: 'uploaded', fileStatus: 'ACTIVE' });
      vi.stubGlobal('crypto', {
        subtle: { digest: vi.fn().mockResolvedValue(new Uint8Array(32).buffer) },
      });
      vi.stubGlobal(
        'fetch',
        vi.fn().mockResolvedValue({ ok: true, headers: new Headers({ etag: 'part-etag' }) })
      );
      const onChange = renderPicker(vi.fn(), mediaType);
      fireEvent.click(screen.getByRole('button', { name: /上传到云盘/ }));
      await screen.findByText('当前目录没有' + (mediaType === 'image' ? '图片' : '视频'));
      const file = new File(['abc'], mediaType === 'image' ? 'cover.png' : 'demo.mp4', {
        type: mediaType === 'image' ? 'image/png' : 'video/mp4',
      });
      Object.defineProperty(file, 'arrayBuffer', {
        value: async () => new Uint8Array([1, 2, 3]).buffer,
      });
      fireEvent.change(document.querySelector('input[type="file"]')!, {
        target: { files: [file] },
      });
      await waitFor(() => expect(onChange).toHaveBeenCalledWith('drive://file/uploaded'));
      expect(mocks.createFolder).toHaveBeenCalledWith(
        'space-1',
        null,
        mediaType === 'image' ? '产品图片' : '产品视频'
      );
      expect(mocks.createUploadSession).toHaveBeenCalledWith(
        'space-1',
        'folder-1',
        file,
        expect.any(String)
      );
      expect(mocks.completeUpload).toHaveBeenCalledWith('session-1', [
        { number: 1, etag: 'part-etag' },
      ]);
    }
  );

  it('keeps the current folder when an earlier folder request answers late', async () => {
    const { a, b } = stallFolders();
    const onChange = renderPicker();
    await switchFromAToB();

    await act(async () => b.resolve(page(image('b-1', 'b.png'))));
    expect(await screen.findByText('b.png')).toBeInTheDocument();
    await act(async () => a.resolve(page(image('a-1', 'a.png'))));

    expect(screen.queryByText('a.png')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '选择' }));
    expect(onChange).toHaveBeenCalledWith('drive://file/file-b-1');
  });

  it('keeps loading the current folder when an earlier request finishes first', async () => {
    const { a, b } = stallFolders();
    renderPicker();
    await switchFromAToB();

    await act(async () => a.resolve(page(image('a-1', 'a.png'))));

    expect(screen.queryByText('a.png')).not.toBeInTheDocument();
    expect(isLoading()).toBe(true);

    await act(async () => b.resolve(page(image('b-1', 'b.png'))));
    expect(await screen.findByText('b.png')).toBeInTheDocument();
    await waitFor(() => expect(isLoading()).toBe(false));
  });

  it('shows a retryable error instead of the previous folder when loading fails', async () => {
    const { b } = stallFolders();
    renderPicker();
    fireEvent.click(screen.getByRole('button', { name: /从云盘选择/ }));
    await openFolder('目录B');

    await act(async () => b.reject(new Error('network')));

    expect(await screen.findByText('读取云盘目录失败')).toBeInTheDocument();
    expect(screen.queryByText('目录A')).not.toBeInTheDocument();
    expect(screen.queryByText('当前目录没有图片')).not.toBeInTheDocument();

    mocks.listNodes.mockResolvedValue(page(image('b-1', 'b.png')));
    fireEvent.click(screen.getByRole('button', { name: /重\s*试/ }));
    expect(await screen.findByText('b.png')).toBeInTheDocument();
    expect(screen.queryByText('读取云盘目录失败')).not.toBeInTheDocument();
  });

  it('does not report a missing drive when the space list fails to load', async () => {
    mocks.listSpaces.mockRejectedValueOnce(new Error('network'));
    renderPicker();
    fireEvent.click(screen.getByRole('button', { name: /从云盘选择/ }));

    expect(await screen.findByText('读取组织云盘失败')).toBeInTheDocument();
    expect(screen.queryByText('当前组织没有可用的云盘空间')).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /重\s*试/ }));
    expect(await screen.findByText('cover.png')).toBeInTheDocument();
  });

  it('returns to the root when the opened space is no longer available', async () => {
    const { a } = stallFolders();
    a.resolve(page(image('a-1', 'a.png')));
    renderPicker();
    fireEvent.click(screen.getByRole('button', { name: /从云盘选择/ }));
    await openFolder('目录A');
    expect(await screen.findByText('a.png')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));

    mocks.listSpaces.mockResolvedValue([
      { id: 'space-2', name: '新组织云盘', type: 'ORG', orgId: 'org-1' },
    ]);
    fireEvent.click(screen.getByRole('button', { name: /从云盘选择/ }));

    await waitFor(() => expect(mocks.listNodes).toHaveBeenLastCalledWith('space-2', null));
    expect(mocks.listNodes).not.toHaveBeenCalledWith('space-2', 'a');
    expect(screen.queryByRole('button', { name: '目录A' })).not.toBeInTheDocument();
  });
});
