import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { DriveDetailModal, type DriveDetailModalProps } from './DriveDetailModal';
import type { DriveNode, DriveSpace } from '../model/types';

const mocks = vi.hoisted(() => ({
  listAudit: vi.fn(),
  getFile: vi.fn(),
  listBindings: vi.fn(),
}));

vi.mock('../api/driveApi', () => ({
  driveApi: {
    listAudit: mocks.listAudit,
    getFile: mocks.getFile,
    listBindings: mocks.listBindings,
  },
}));

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((onResolve) => {
    resolve = onResolve;
  });
  return { promise, resolve };
}

const fileDetail = (id: string, version: number, checksumSha256: string) => ({
  id,
  version: {
    version,
    contentType: 'application/pdf',
    sizeBytes: '1024',
    checksumSha256,
    status: 'ACTIVE',
  },
});

function renderModal(props: DriveDetailModalProps) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const ui = (next: DriveDetailModalProps) => (
    <QueryClientProvider client={queryClient}>
      <DriveDetailModal {...next} />
    </QueryClientProvider>
  );
  const view = render(ui(props));
  return {
    show: (node: DriveNode | null) => view.rerender(ui({ ...props, node, open: Boolean(node) })),
  };
}

describe('DriveDetailModal', () => {
  const mockFolderNode: DriveNode = {
    id: 'node-folder-1',
    spaceId: 'space-1',
    parentId: null,
    type: 'FOLDER',
    name: 'test-folder',
    inheritAcl: true,
    fileId: null,
    contentType: null,
    sizeBytes: null,
    fileStatus: null,
    createdAt: '2026-09-09T00:48:08Z',
    updatedAt: '2026-09-09T00:48:08Z',
  };

  const mockFileNode: DriveNode = {
    id: 'node-file-1',
    spaceId: 'space-1',
    parentId: 'node-folder-1',
    type: 'FILE',
    name: 'meeting-record.m4a',
    inheritAcl: false,
    fileId: 'file-record-1',
    contentType: 'audio/mp4',
    sizeBytes: '10485760',
    fileStatus: 'ACTIVE',
    createdAt: '2026-09-09T01:00:00Z',
    updatedAt: '2026-09-09T01:05:00Z',
  };

  const mockSpace: DriveSpace = {
    id: 'space-1',
    name: '研发团队公共空间',
    type: 'ORG',
    orgId: 'org-1',
  };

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
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
        addListener: vi.fn(),
        removeListener: vi.fn(),
        dispatchEvent: vi.fn(),
      }))
    );
    // userEvent.setup() leaves a getter-only clipboard behind, so plain assignment throws.
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText: vi.fn().mockResolvedValue(undefined) },
    });
  });

  it('renders folder details and basic attributes properly', async () => {
    mocks.listAudit.mockResolvedValue([
      {
        id: 'audit-1',
        action: 'CREATE_FOLDER',
        createdAt: '2026-09-09T00:48:08Z',
        actor: { username: 'test_user', email: 'test@example.com' },
      },
    ]);

    renderModal({ node: mockFolderNode, space: mockSpace, path: [], open: true, onClose: vi.fn() });

    // Title and type
    expect(screen.getByRole('heading', { name: 'test-folder' })).toBeInTheDocument();
    expect(screen.getAllByText('研发团队公共空间').length).toBeGreaterThanOrEqual(1);
    expect(screen.getByText('node-folder-1')).toBeInTheDocument();
    expect(screen.getByText('继承空间权限')).toBeInTheDocument();

    await waitFor(() => {
      expect(mocks.listAudit).toHaveBeenCalledWith('node-folder-1');
    });
  });

  it('renders file details including version, size, SHA-256 and action buttons', async () => {
    mocks.listAudit.mockResolvedValue([]);
    mocks.getFile.mockResolvedValue({
      id: 'file-record-1',
      version: {
        id: 'ver-1',
        version: 1,
        contentType: 'audio/mp4',
        sizeBytes: '10485760',
        checksumSha256: 'abc123def4567890abcdef1234567890abcdef1234567890abcdef1234567890',
        status: 'ACTIVE',
      },
    });
    mocks.listBindings.mockResolvedValue([
      {
        id: 'binding-1',
        targetType: 'MINUTE',
        targetId: 'minute-999',
        purpose: 'RECORDING',
        active: true,
      },
    ]);

    const handleDownload = vi.fn();
    const handlePermissions = vi.fn();

    renderModal({
      node: mockFileNode,
      space: mockSpace,
      path: [mockFolderNode],
      open: true,
      onClose: vi.fn(),
      onDownload: handleDownload,
      onOpenPermissions: handlePermissions,
    });

    expect(screen.getByRole('heading', { name: 'meeting-record.m4a' })).toBeInTheDocument();

    await waitFor(() => {
      expect(mocks.getFile).toHaveBeenCalledWith('file-record-1');
      expect(mocks.listBindings).toHaveBeenCalledWith('file-record-1');
    });

    // Verify SHA-256 is displayed
    expect(
      await screen.findByText('abc123def4567890abcdef1234567890abcdef1234567890abcdef1234567890')
    ).toBeInTheDocument();

    // Verify download button is rendered and clickable
    const downloadBtn = screen.getByRole('button', { name: /下载文件/i });
    expect(downloadBtn).toBeInTheDocument();
    fireEvent.click(downloadBtn);
    expect(handleDownload).toHaveBeenCalledWith(mockFileNode);

    // Verify permissions button
    const permBtn = screen.getByRole('button', { name: /管理权限/i });
    expect(permBtn).toBeInTheDocument();
    fireEvent.click(permBtn);
    expect(handlePermissions).toHaveBeenCalledWith(mockFileNode);
  });

  it('switches tabs to display business bindings and audit timeline', async () => {
    const user = userEvent.setup();

    mocks.listAudit.mockResolvedValue([
      {
        id: 'audit-1',
        action: 'CREATE_FOLDER',
        createdAt: '2026-09-09T00:48:08Z',
        actor: { username: 'creator_admin', email: 'admin@nove.ai' },
      },
    ]);
    mocks.getFile.mockResolvedValue({
      id: 'file-record-1',
      version: {
        version: 1,
        contentType: 'audio/mp4',
        sizeBytes: '10485760',
        checksumSha256: null,
        status: 'ACTIVE',
      },
    });
    mocks.listBindings.mockResolvedValue([
      {
        id: 'bind-1',
        targetType: 'MINUTE',
        targetId: 'minute-8888',
        purpose: 'RECORDING',
        active: true,
      },
    ]);

    renderModal({ node: mockFileNode, space: mockSpace, open: true, onClose: vi.fn() });

    await waitFor(() => {
      expect(mocks.listBindings).toHaveBeenCalled();
    });

    // Switch to Bindings tab
    const bindingsTab = screen.getByRole('tab', { name: /业务关联/i });
    await user.click(bindingsTab);
    expect(screen.getByText('会议纪要')).toBeInTheDocument();
    expect(screen.getByText('会议原声录音')).toBeInTheDocument();
    expect(screen.getByText('minute-8888')).toBeInTheDocument();

    // Switch to Audit tab
    const auditTab = screen.getByRole('tab', { name: /审计记录/i });
    await user.click(auditTab);
    expect(screen.getByText('创建文件夹')).toBeInTheDocument();
    expect(screen.getByText('creator_admin')).toBeInTheDocument();
  });

  const nodeA: DriveNode = { ...mockFileNode, id: 'node-a', name: '合同-A.pdf', fileId: 'file-a' };
  const nodeB: DriveNode = {
    ...mockFileNode,
    id: 'node-b',
    name: '报价单-B.pdf',
    fileId: 'file-b',
  };

  function switchFromAToB() {
    const a = deferred<ReturnType<typeof fileDetail>>();
    const b = deferred<ReturnType<typeof fileDetail>>();
    mocks.listAudit.mockResolvedValue([]);
    mocks.getFile.mockImplementation((fileId: string) =>
      fileId === 'file-a' ? a.promise : b.promise
    );
    mocks.listBindings.mockImplementation(async (fileId: string) =>
      fileId === 'file-a'
        ? [
            {
              id: 'binding-a',
              targetType: 'MINUTE',
              targetId: 'minute-a',
              purpose: 'RECORDING',
              active: true,
            },
          ]
        : []
    );
    const { show } = renderModal({ node: nodeA, space: mockSpace, open: true, onClose: vi.fn() });
    show(null);
    show(nodeB);
    return { a, b };
  }

  const isLoading = () => document.querySelector('.ant-spin-spinning') !== null;

  it('keeps the current file details when an earlier request answers late', async () => {
    const { a, b } = switchFromAToB();

    await act(async () => b.resolve(fileDetail('file-b', 1, 'sha-of-b')));
    expect(await screen.findByText('sha-of-b')).toBeInTheDocument();
    await act(async () => a.resolve(fileDetail('file-a', 7, 'sha-of-a')));

    expect(screen.getByRole('heading', { name: '报价单-B.pdf' })).toBeInTheDocument();
    expect(screen.getByText('sha-of-b')).toBeInTheDocument();
    expect(screen.getByText('v1 (最新)')).toBeInTheDocument();
    expect(screen.queryByText('sha-of-a')).not.toBeInTheDocument();
    expect(document.querySelector('.drive-detail-tab-badge')).toBeNull();
  });

  it('keeps loading the current file when an earlier request finishes first', async () => {
    const { a, b } = switchFromAToB();

    await act(async () => a.resolve(fileDetail('file-a', 7, 'sha-of-a')));
    expect(screen.queryByText('sha-of-a')).not.toBeInTheDocument();
    expect(isLoading()).toBe(true);

    await act(async () => b.resolve(fileDetail('file-b', 1, 'sha-of-b')));
    expect(await screen.findByText('sha-of-b')).toBeInTheDocument();
    await waitFor(() => expect(isLoading()).toBe(false));
  });

  it('shows an error with a retry when details fail to load', async () => {
    const user = userEvent.setup();
    mocks.listAudit.mockRejectedValueOnce(new Error('network')).mockResolvedValue([]);
    mocks.getFile.mockResolvedValue(fileDetail('file-b', 1, 'sha-of-b'));
    mocks.listBindings.mockResolvedValue([]);
    renderModal({ node: nodeB, space: mockSpace, open: true, onClose: vi.fn() });

    expect(await screen.findByText('加载项目详情失败')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /重\s*试/ }));

    expect(await screen.findByText('sha-of-b')).toBeInTheDocument();
    expect(screen.queryByText('加载项目详情失败')).not.toBeInTheDocument();
  });
});
