import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { DrivePermissionModal } from './DrivePermissionModal';
import type { DriveNode, DriveSpace } from '../model/types';

const mocks = vi.hoisted(() => ({
  listGrants: vi.fn(),
  putGrant: vi.fn(),
  deleteGrant: vi.fn(),
  listMembers: vi.fn(),
  roles: vi.fn(),
  departments: vi.fn(),
}));

vi.mock('../api/driveApi', () => ({
  driveApi: {
    listGrants: mocks.listGrants,
    putGrant: mocks.putGrant,
    deleteGrant: mocks.deleteGrant,
  },
}));

vi.mock('../../organization/members/api/orgMemberApi', () => ({
  orgMemberApi: {
    list: mocks.listMembers,
    roles: mocks.roles,
    departments: mocks.departments,
  },
}));

vi.mock('../../../shared/hooks/useAuth', () => ({
  useAuth: () => ({
    user: {
      id: 'user-1',
      currentOrgId: 'org-1',
    },
  }),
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

const roleGrant = (id: string, principalId: string) => ({
  id,
  principalType: 'ROLE',
  principalId,
  effect: 'ALLOW',
  actions: ['VIEW'],
});

const EMPTY_TEXT = /当前节点暂无显式自定义授权/;
const LOADING_TEXT = '正在加载权限规则...';

describe('DrivePermissionModal', () => {
  const mockNode: DriveNode = {
    id: 'node-1',
    spaceId: 'space-1',
    parentId: null,
    type: 'FILE',
    name: 'nove-english.m4a',
    inheritAcl: true,
    fileId: 'file-1',
    contentType: 'audio/mp4',
    sizeBytes: '1048576',
    fileStatus: 'ACTIVE',
    createdAt: '2026-09-01T00:00:00Z',
    updatedAt: '2026-09-01T00:00:00Z',
  };

  const mockSpace: DriveSpace = {
    id: 'space-1',
    name: '公共空间',
    type: 'ORG',
    orgId: 'org-1',
  };

  const nodeA: DriveNode = { ...mockNode, id: 'node-a', name: '项目资料' };
  const nodeB: DriveNode = { ...mockNode, id: 'node-b', name: '财务报表' };

  function renderModal(initialNode: DriveNode | null = mockNode) {
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const ui = (node: DriveNode | null) => (
      <QueryClientProvider client={queryClient}>
        <DrivePermissionModal
          node={node}
          space={mockSpace}
          open={Boolean(node)}
          onClose={vi.fn()}
        />
      </QueryClientProvider>
    );
    const view = render(ui(initialNode));
    return { show: (node: DriveNode | null) => view.rerender(ui(node)) };
  }

  function stallGrants() {
    const a = deferred<ReturnType<typeof roleGrant>[]>();
    const b = deferred<ReturnType<typeof roleGrant>[]>();
    mocks.listGrants.mockImplementation((nodeId: string) =>
      nodeId === 'node-a' ? a.promise : b.promise
    );
    return { a, b };
  }

  function switchFromAToB() {
    const { show } = renderModal(nodeA);
    show(null);
    show(nodeB);
  }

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

    mocks.listGrants.mockResolvedValue([
      {
        id: 'grant-1',
        principalType: 'USER',
        principalId: 'user-2',
        effect: 'ALLOW',
        actions: ['VIEW', 'DOWNLOAD'],
      },
    ]);
    mocks.listMembers.mockResolvedValue({
      data: [
        {
          id: 'member-2',
          userId: 'user-2',
          user: {
            username: 'alice',
            email: 'alice@example.com',
            profile: { displayName: 'Alice' },
          },
        },
      ],
      total: 1,
    });
    mocks.roles.mockResolvedValue([{ id: 'role-admin', name: '系统管理员', code: 'ADMIN' }]);
    mocks.departments.mockResolvedValue([{ id: 'dept-tech', name: '技术研发部' }]);
  });

  it('renders node title, existing grants and permission details', async () => {
    renderModal();

    expect(await screen.findByText('nove-english.m4a')).toBeInTheDocument();
    expect(screen.getByText('所属空间：公共空间 · 已开启父级权限继承')).toBeInTheDocument();
    expect(await screen.findByText('Alice')).toBeInTheDocument();
    expect(screen.getByText('alice@example.com')).toBeInTheDocument();
    expect(screen.getByText('允许')).toBeInTheDocument();
    expect(screen.getAllByText('预览').length).toBeGreaterThanOrEqual(1);
    expect(screen.getAllByText('下载').length).toBeGreaterThanOrEqual(1);
  });

  it('displays permission rule explanation when clicking the help icon', async () => {
    const user = userEvent.setup();
    renderModal();

    await screen.findByText('nove-english.m4a');
    const helpBtn = screen.getByRole('button', { name: '查看权限判定规则说明' });
    expect(helpBtn).toBeInTheDocument();

    await user.click(helpBtn);
    expect(await screen.findByText('权限判定规则说明')).toBeInTheDocument();
    expect(screen.getByText(/组织成员默认具备基础只读与查看权限/)).toBeInTheDocument();
    expect(screen.getByText(/阻断对应操作/)).toBeInTheDocument();
  });

  it('handles preset selection and updates selected actions', async () => {
    const user = userEvent.setup();
    renderModal();

    await screen.findByText('nove-english.m4a');
    expect(screen.getByText('已选 2 项')).toBeInTheDocument();

    const fullControlBtn = screen.getByRole('button', { name: /完全控制/ });
    await user.click(fullControlBtn);
    expect(screen.getByText('已选 8 项')).toBeInTheDocument();

    const editableBtn = screen.getByRole('button', { name: /读写协作/ });
    await user.click(editableBtn);
    expect(screen.getByText('已选 5 项')).toBeInTheDocument();
  });

  it('supports selecting all organization members (ORG) and adding grant', async () => {
    mocks.putGrant.mockResolvedValue({ id: 'grant-2' });
    const user = userEvent.setup();
    renderModal();

    await screen.findByText('nove-english.m4a');

    // Switch to 全体成员
    await user.click(screen.getByText('全体成员'));
    expect(await screen.findByText('当前机构全体成员')).toBeInTheDocument();

    // Click submit
    const submitBtn = screen.getByRole('button', { name: /添加授权规则/ });
    await user.click(submitBtn);

    await waitFor(() => {
      expect(mocks.putGrant).toHaveBeenCalledWith('node-1', {
        principalType: 'ORG',
        principalId: 'org-1',
        effect: 'ALLOW',
        actions: ['VIEW', 'DOWNLOAD'],
      });
    });
  });

  it('keeps the current node grants when an earlier request answers late', async () => {
    const { a, b } = stallGrants();
    switchFromAToB();

    await act(async () => b.resolve([]));
    expect(await screen.findByText(EMPTY_TEXT)).toBeInTheDocument();
    await act(async () => a.resolve([roleGrant('grant-a', 'role-of-a')]));

    expect(screen.getByText('财务报表')).toBeInTheDocument();
    expect(screen.getByText(EMPTY_TEXT)).toBeInTheDocument();
    expect(screen.queryByText('角色 role-of-a')).not.toBeInTheDocument();
  });

  it('keeps loading the current node when an earlier request finishes first', async () => {
    const { a, b } = stallGrants();
    switchFromAToB();

    await act(async () => a.resolve([roleGrant('grant-a', 'role-of-a')]));
    expect(screen.getByText(LOADING_TEXT)).toBeInTheDocument();
    expect(screen.queryByText('角色 role-of-a')).not.toBeInTheDocument();

    await act(async () => b.resolve([]));
    expect(await screen.findByText(EMPTY_TEXT)).toBeInTheDocument();
  });

  it('shows a grant added while the initial list request is still pending', async () => {
    const initial = deferred<ReturnType<typeof roleGrant>[]>();
    mocks.listGrants
      .mockReturnValueOnce(initial.promise)
      .mockResolvedValue([roleGrant('grant-new', 'role-new')]);
    mocks.putGrant.mockResolvedValue({ id: 'grant-new' });
    const user = userEvent.setup();
    renderModal();

    await user.click(screen.getByText('全体成员'));
    await user.click(screen.getByRole('button', { name: /添加授权规则/ }));
    await waitFor(() => expect(mocks.putGrant).toHaveBeenCalledTimes(1));

    // The initial request read the list before the grant was written.
    await act(async () => initial.resolve([]));

    expect(await screen.findByText('角色 role-new')).toBeInTheDocument();
    expect(screen.queryByText(EMPTY_TEXT)).not.toBeInTheDocument();
    expect(mocks.listGrants).toHaveBeenCalledTimes(2);
  });

  it('revokes the grant of the current node after a late response', async () => {
    const { a, b } = stallGrants();
    mocks.deleteGrant.mockResolvedValue(undefined);
    const user = userEvent.setup();
    switchFromAToB();
    await act(async () => b.resolve([roleGrant('grant-b', 'role-of-b')]));
    await act(async () => a.resolve([roleGrant('grant-a', 'role-of-a')]));

    const row = (await screen.findByText('角色 role-of-b')).closest<HTMLElement>(
      '.drive-perm-grant-item'
    )!;
    mocks.listGrants.mockResolvedValue([]);
    await user.click(within(row).getByRole('button'));
    await user.click(await screen.findByRole('button', { name: '确认撤销' }));

    await waitFor(() => expect(mocks.deleteGrant).toHaveBeenCalledTimes(1));
    expect(mocks.deleteGrant).toHaveBeenCalledWith('node-b', 'grant-b');
    expect(await screen.findByText(EMPTY_TEXT)).toBeInTheDocument();
  });

  it('shows a retryable error instead of an empty list when loading fails', async () => {
    mocks.listGrants.mockRejectedValueOnce(new Error('network'));
    const user = userEvent.setup();
    renderModal();

    expect(await screen.findByText('加载权限列表失败')).toBeInTheDocument();
    expect(screen.queryByText(EMPTY_TEXT)).not.toBeInTheDocument();
    expect(screen.queryByText('0 条规则')).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: /重\s*试/ }));
    expect(await screen.findByText('Alice')).toBeInTheDocument();
    expect(screen.queryByText('加载权限列表失败')).not.toBeInTheDocument();
  });
});
