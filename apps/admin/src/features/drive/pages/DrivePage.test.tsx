import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { DriveNode, DriveNodePage } from '../model/types';
import { DrivePage } from './DrivePage';

const mocks = vi.hoisted(() => ({
  listSpaces: vi.fn(),
  listNodes: vi.fn(),
  listTrash: vi.fn(),
  createFolder: vi.fn(),
}));

vi.mock('../api/driveApi', () => ({ driveApi: mocks }));

vi.mock('../../../app/guards/Perm', () => ({
  Perm: ({ children }: { children: ReactNode }) => children,
}));

vi.mock('../../../shared/hooks/useAuth', () => ({
  useAuth: () => ({ checkPermission: () => true }),
}));

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => (resolve = done));
  return { promise, resolve };
}

function node(id: string, name: string, type: DriveNode['type'] = 'FILE'): DriveNode {
  return {
    id,
    spaceId: 'space-org',
    parentId: null,
    type,
    name,
    inheritAcl: true,
    fileId: type === 'FILE' ? `file-${id}` : null,
    contentType: null,
    sizeBytes: null,
    fileStatus: type === 'FILE' ? 'ACTIVE' : null,
    createdAt: '2026-12-01T00:00:00.000Z',
    updatedAt: '2026-12-01T00:00:00.000Z',
  };
}

const page = (...items: DriveNode[]): DriveNodePage => ({ items, nextCursor: null });

const ROOT = page(node('f-a', '项目资料', 'FOLDER'), node('f-b', '财务报表', 'FOLDER'));
const PROJECT = page(node('a-1', '项目计划书.docx'), node('a-2', '需求评审纪要.pdf'));
const FINANCE = page(node('b-1', '2026年11月收入.xlsx'), node('b-2', '2026年11月成本.xlsx'));
const TRASH = { items: [node('t-1', '旧版报价单.xlsx')] };

/** Makes the "项目资料" folder hang until the test resolves it. */
function stallProjectFolder() {
  const project = deferred<DriveNodePage>();
  mocks.listNodes.mockImplementation((_spaceId: string, parentId: string | null) => {
    if (parentId === 'f-a') return project.promise;
    if (parentId === 'f-b') return Promise.resolve(FINANCE);
    return Promise.resolve(ROOT);
  });
  return project;
}

function projectRequestSignal(): AbortSignal {
  const call = mocks.listNodes.mock.calls.find(([, parentId]) => parentId === 'f-a');
  return call?.[3] as AbortSignal;
}

function renderPage() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={queryClient}>
      <DrivePage />
    </QueryClientProvider>
  );
}

const openFolder = async (name: string) => fireEvent.click(await screen.findByTitle(name));

describe('DrivePage', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubGlobal(
      'ResizeObserver',
      class {
        observe() {}
        unobserve() {}
        disconnect() {}
      }
    );
    vi.stubGlobal(
      'matchMedia',
      vi.fn().mockImplementation((query: string) => ({
        matches: false,
        media: query,
        onchange: null,
        addListener: vi.fn(),
        removeListener: vi.fn(),
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
        dispatchEvent: vi.fn(),
      }))
    );
    mocks.listSpaces.mockResolvedValue([
      { id: 'space-org', name: '组织云盘', type: 'ORG', orgId: 'org-1' },
    ]);
    mocks.listTrash.mockResolvedValue(TRASH);
    mocks.createFolder.mockResolvedValue(node('new', '新目录', 'FOLDER'));
  });

  afterEach(() => vi.unstubAllGlobals());

  it('keeps the folder on screen when an earlier folder request answers late', async () => {
    const project = stallProjectFolder();
    renderPage();

    await openFolder('项目资料');
    fireEvent.click(screen.getByText('根目录'));
    await openFolder('财务报表');
    expect(await screen.findByText('2026年11月收入.xlsx')).toBeInTheDocument();

    await act(async () => project.resolve(PROJECT));

    expect(screen.queryByText('项目计划书.docx')).not.toBeInTheDocument();
    expect(screen.getByText('2026年11月收入.xlsx')).toBeInTheDocument();
    expect(projectRequestSignal().aborted).toBe(true);

    fireEvent.click(screen.getByRole('button', { name: /新建文件夹/ }));
    fireEvent.change(await screen.findByPlaceholderText('文件夹名称'), {
      target: { value: '新目录' },
    });
    const dialog = screen.getByRole('dialog');
    fireEvent.click(within(dialog).getByRole('button', { name: /确\s*定|OK/ }));

    await waitFor(() =>
      expect(mocks.createFolder).toHaveBeenCalledWith('space-org', 'f-b', '新目录')
    );
    await waitFor(() =>
      expect(mocks.listNodes.mock.calls.filter(([, parentId]) => parentId === 'f-b')).toHaveLength(
        2
      )
    );
  });

  it('keeps the trash on screen when a folder request answers late', async () => {
    const project = stallProjectFolder();
    renderPage();

    await openFolder('项目资料');
    fireEvent.click(screen.getByRole('button', { name: /回收站/ }));
    expect(await screen.findByText('旧版报价单.xlsx')).toBeInTheDocument();

    await act(async () => project.resolve(PROJECT));

    expect(screen.queryByText('项目计划书.docx')).not.toBeInTheDocument();
    expect(screen.getByText('旧版报价单.xlsx')).toBeInTheDocument();
    expect(screen.getByText('1 个项目')).toBeInTheDocument();
    expect(screen.getAllByRole('button', { name: /永久清理/ })).toHaveLength(1);
  });

  it('does not show the previous view while the next one loads', async () => {
    const project = stallProjectFolder();
    renderPage();

    await openFolder('项目资料');

    expect(screen.queryByTitle('财务报表')).not.toBeInTheDocument();
    expect(screen.getByText('0 个项目')).toBeInTheDocument();

    await act(async () => project.resolve(PROJECT));
    expect(await screen.findByText('项目计划书.docx')).toBeInTheDocument();
  });

  it('opens a newly selected space at its root, outside the trash', async () => {
    mocks.listSpaces.mockResolvedValue([
      { id: 'space-org', name: '组织云盘', type: 'ORG', orgId: 'org-1' },
      { id: 'space-me', name: '个人云盘', type: 'PERSONAL', orgId: null },
    ]);
    mocks.listNodes.mockImplementation((spaceId: string, parentId: string | null) => {
      if (spaceId === 'space-me') return Promise.resolve(page(node('p-1', '个人笔记.md')));
      return Promise.resolve(parentId === 'f-a' ? PROJECT : ROOT);
    });
    renderPage();

    await openFolder('项目资料');
    expect(await screen.findByText('项目计划书.docx')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /回收站/ }));
    expect(await screen.findByText('旧版报价单.xlsx')).toBeInTheDocument();

    fireEvent.mouseDown(screen.getByRole('combobox', { name: '选择云盘空间' }));
    fireEvent.click(await screen.findByTitle('个人云盘'));

    expect(await screen.findByText('个人笔记.md')).toBeInTheDocument();
    expect(mocks.listNodes).toHaveBeenLastCalledWith(
      'space-me',
      null,
      undefined,
      expect.any(AbortSignal)
    );
    expect(screen.getByText('文件列表')).toBeInTheDocument();
    expect(screen.queryByText('项目资料')).not.toBeInTheDocument();
  });
});
