import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import Form from 'antd/es/form';
import message from 'antd/es/message';
import Modal from 'antd/es/modal';
import { useState } from 'react';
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
  trash: vi.fn(),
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

const folder = (id: string, name: string) => ({ id, name, type: 'FOLDER', fileId: null });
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
      await waitFor(() => expect(isLoading()).toBe(false));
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

  it('does not keep the previous folder on screen when loading fails', async () => {
    const { b } = stallFolders();
    renderPicker();
    fireEvent.click(screen.getByRole('button', { name: /从云盘选择/ }));
    await openFolder('目录B');

    await act(async () => b.reject(new Error('network')));

    await waitFor(() => expect(isLoading()).toBe(false));
    expect(screen.queryByText('目录A')).not.toBeInTheDocument();
  });
});

type UploadedNode = { id: string; fileId: string; fileStatus: string };
const uploadedNode = (id: string): UploadedNode => ({
  id: `node-${id}`,
  fileId: id,
  fileStatus: 'ACTIVE',
});

// One form instance edits every record, as on the product and project pages. The form is not
// reset on close, because that remounts the picker and would hide a missing cancellation.
function RecordEditor() {
  const [form] = Form.useForm<{ image?: string }>();
  const [open, setOpen] = useState(false);
  const image = Form.useWatch('image', form);
  const edit = (id: string) => {
    form.setFieldsValue({ image: `drive://file/original-${id}` });
    setOpen(true);
  };
  return (
    <>
      <button onClick={() => edit('A')}>编辑A</button>
      <button onClick={() => edit('B')}>编辑B</button>
      <button onClick={() => setOpen(false)}>关闭编辑</button>
      <output>{image}</output>
      <Modal open={open} footer={null} forceRender destroyOnHidden>
        <Form form={form}>
          <Form.Item name="image">
            <DriveMediaPicker orgId="org-1" label="产品图片" entityLabel="产品" />
          </Form.Item>
        </Form>
      </Modal>
    </>
  );
}

function renderEditor() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={queryClient}>
      <RecordEditor />
    </QueryClientProvider>
  );
}

const currentImage = () => document.querySelector('output')!.textContent;

async function startUpload() {
  fireEvent.click(screen.getByRole('button', { name: /上传到云盘/ }));
  await screen.findByText('当前目录没有图片');
  await waitFor(() => expect(isLoading()).toBe(false));
  const file = new File(['abc'], 'cover.png', { type: 'image/png' });
  Object.defineProperty(file, 'arrayBuffer', { value: async () => new ArrayBuffer(3) });
  fireEvent.change(document.querySelector('input[type="file"]')!, { target: { files: [file] } });
}

function closePicker() {
  const dialog = screen.getByText('选择产品图片').closest<HTMLElement>('.ant-modal')!;
  fireEvent.click(within(dialog).getByRole('button', { name: /close|关闭/i }));
}

describe('Closing the media picker during an upload', () => {
  const success = vi.spyOn(message, 'success');
  const error = vi.spyOn(message, 'error');

  beforeEach(() => {
    vi.clearAllMocks();
    mocks.listSpaces.mockResolvedValue([
      { id: 'space-1', name: '组织云盘', type: 'ORG', orgId: 'org-1' },
    ]);
    mocks.listNodes.mockResolvedValue(page());
    mocks.createPreviewUrl.mockResolvedValue({ url: 'https://preview.test', expiresInSeconds: 60 });
    mocks.createFolder.mockResolvedValue({ id: 'folder-1' });
    mocks.createUploadSession.mockResolvedValue({ id: 'session-1', recommendedPartSizeBytes: 16 });
    mocks.signParts.mockResolvedValue({
      parts: [{ partNumber: 1, url: 'https://upload.test/part' }],
    });
    mocks.abortUpload.mockResolvedValue(undefined);
    mocks.trash.mockResolvedValue(undefined);
    vi.stubGlobal('matchMedia', () => ({
      matches: false,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    }));
    vi.stubGlobal('crypto', { subtle: { digest: async () => new ArrayBuffer(32) } });
    vi.stubGlobal('fetch', async () => ({ ok: true, headers: new Headers({ etag: 'etag' }) }));
  });
  afterEach(() => vi.unstubAllGlobals());

  it('does not fill the uploaded file into the record edited next', async () => {
    const complete = deferred<UploadedNode>();
    mocks.completeUpload.mockReturnValue(complete.promise);
    renderEditor();

    fireEvent.click(screen.getByText('编辑A'));
    await startUpload();
    await waitFor(() => expect(mocks.completeUpload).toHaveBeenCalled());
    closePicker();
    fireEvent.click(screen.getByText('关闭编辑'));
    fireEvent.click(screen.getByText('编辑B'));
    await act(async () => complete.resolve(uploadedNode('new-A')));

    await waitFor(() => expect(mocks.trash).toHaveBeenCalledWith('node-new-A'));
    expect(currentImage()).toBe('drive://file/original-B');
    expect(success).not.toHaveBeenCalled();
    expect(error).not.toHaveBeenCalled();
  });

  it('aborts the session without an error message while parts are uploading', async () => {
    const fetchPart = vi.fn(
      (_url: string, { signal }: RequestInit) =>
        new Promise((_resolve, reject) => {
          signal!.addEventListener('abort', () => reject(signal!.reason as Error));
        })
    );
    vi.stubGlobal('fetch', fetchPart);
    renderEditor();

    fireEvent.click(screen.getByText('编辑A'));
    await startUpload();
    await waitFor(() => expect(fetchPart).toHaveBeenCalled());
    closePicker();

    await waitFor(() => expect(mocks.abortUpload).toHaveBeenCalledWith('session-1'));
    expect(mocks.completeUpload).not.toHaveBeenCalled();
    expect(currentImage()).toBe('drive://file/original-A');
    expect(error).not.toHaveBeenCalled();
  });

  it('discards the upload when the picker unmounts', async () => {
    const complete = deferred<UploadedNode>();
    mocks.completeUpload.mockReturnValue(complete.promise);
    const { unmount } = renderEditor();

    fireEvent.click(screen.getByText('编辑A'));
    await startUpload();
    await waitFor(() => expect(mocks.completeUpload).toHaveBeenCalled());
    unmount();
    await act(async () => complete.resolve(uploadedNode('new-A')));

    await waitFor(() => expect(mocks.trash).toHaveBeenCalledWith('node-new-A'));
    expect(success).not.toHaveBeenCalled();
  });

  it('keeps a new upload running when the cancelled one finishes', async () => {
    const first = deferred<UploadedNode>();
    const second = deferred<UploadedNode>();
    mocks.completeUpload.mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise);
    renderEditor();

    fireEvent.click(screen.getByText('编辑A'));
    await startUpload();
    await waitFor(() => expect(mocks.completeUpload).toHaveBeenCalledTimes(1));
    closePicker();
    await waitFor(() => expect(screen.queryByText('选择产品图片')).not.toBeInTheDocument());
    await startUpload();
    await waitFor(() => expect(mocks.completeUpload).toHaveBeenCalledTimes(2));

    await act(async () => first.resolve(uploadedNode('old')));
    await waitFor(() => expect(mocks.trash).toHaveBeenCalledWith('node-old'));
    expect(currentImage()).toBe('drive://file/original-A');
    expect(document.querySelector('.ant-upload .ant-btn-loading')).not.toBeNull();

    await act(async () => second.resolve(uploadedNode('new')));
    await waitFor(() => expect(currentImage()).toBe('drive://file/new'));
    expect(mocks.trash).toHaveBeenCalledTimes(1);
  });
});
