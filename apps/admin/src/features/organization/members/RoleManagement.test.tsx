import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import message from 'antd/es/message';
import type { ReactNode } from 'react';
import { RoleManagement } from './RoleManagement';

const apiMocks = vi.hoisted(() => ({
  unbindMember: vi.fn(),
  listRoles: vi.fn(),
  roleOptions: vi.fn(),
  permissionTree: vi.fn(),
  updateRole: vi.fn(),
  getRoleDataRules: vi.fn(),
  setRoleDataRules: vi.fn(),
  listDataRules: vi.fn(),
}));

vi.mock('../../../app/guards/Perm', () => ({
  Perm: ({ children }: { children: ReactNode }) => children,
}));

vi.mock('../../../shared/hooks/useAuth', () => ({
  useAuth: () => ({ user: { currentOrgId: 'org-1' } }),
}));

vi.mock('./api/roleManagementApi', () => ({
  roleManagementApi: {
    unbindMember: apiMocks.unbindMember,
    list: apiMocks.listRoles,
    create: vi.fn(),
    update: apiMocks.updateRole,
    delete: vi.fn(),
    bindMember: vi.fn(),
    getRoleDataRules: apiMocks.getRoleDataRules,
    setRoleDataRules: apiMocks.setRoleDataRules,
  },
}));

vi.mock('./api/orgMemberApi', () => ({
  orgMemberApi: { roleOptions: apiMocks.roleOptions },
}));

vi.mock('../../governance/permissions/api/permissionManagementApi', () => ({
  permissionManagementApi: {
    permissionTree: apiMocks.permissionTree,
    listDataRules: apiMocks.listDataRules,
  },
}));

describe('RoleManagement', () => {
  let queryClient: QueryClient;

  beforeEach(() => {
    queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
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
    apiMocks.listRoles.mockResolvedValue({
      data: [
        {
          id: 'role-1',
          name: '管理员',
          code: 'ADMIN',
          type: 'SYSTEM',
          level: 1,
          active: true,
          permissionIds: [],
          createdAt: '2026-08-25T00:00:00.000Z',
          updatedAt: '2026-08-25T00:00:00.000Z',
        },
      ],
      total: 1,
      page: 1,
      pageSize: 100,
      totalPages: 1,
    });
    apiMocks.roleOptions.mockResolvedValue({
      data: [
        {
          id: 'member-1',
          userId: 'user-1',
          displayName: '杨仕明',
          email: 'yangshiming@example.com',
          avatar: null,
          departmentNames: ['班主任'],
          roleIds: ['role-1'],
          roleBindings: [
            { id: 'binding-1', roleId: 'role-1' },
            { id: 'other-binding', roleId: 'other-role' },
          ],
        },
      ],
      total: 1,
      page: 1,
      pageSize: 20,
      totalPages: 1,
    });
    apiMocks.permissionTree.mockResolvedValue([]);
    apiMocks.updateRole.mockResolvedValue({});
    apiMocks.getRoleDataRules.mockResolvedValue([]);
    apiMocks.setRoleDataRules.mockResolvedValue([]);
    apiMocks.listDataRules.mockResolvedValue({ data: [], total: 0 });
  });

  afterEach(async () => {
    // Static messages live outside the render root and outlast RTL's automatic cleanup.
    await act(async () => {
      cleanup();
      await queryClient.cancelQueries();
      queryClient.clear();
      message.destroy();
    });
    await waitFor(() => {
      expect(document.querySelector('.ant-message-notice')).not.toBeInTheDocument();
    });
    vi.unstubAllGlobals();
  });

  it.each(['single', 'batch'])(
    'removes only the selected role binding after confirmation (%s)',
    async (mode) => {
      apiMocks.unbindMember.mockResolvedValue(undefined);
      render(
        <QueryClientProvider client={queryClient}>
          <RoleManagement />
        </QueryClientProvider>
      );
      await screen.findByText('杨仕明');
      if (mode === 'single') fireEvent.click(screen.getByRole('button', { name: '移除' }));
      else {
        expect(screen.getByRole('button', { name: '移除成员' })).toBeDisabled();
        fireEvent.click(screen.getAllByRole('checkbox')[1]);
        fireEvent.click(screen.getByRole('button', { name: /移除成员/ }));
      }
      expect(apiMocks.unbindMember).not.toHaveBeenCalled();
      expect(await screen.findByText('成员仍保留在组织中，其他角色不受影响。')).toBeInTheDocument();
      fireEvent.click(screen.getByRole('button', { name: '确认移除' }));
      await waitFor(() => expect(apiMocks.unbindMember).toHaveBeenCalledWith('org-1', 'binding-1'));
      expect(apiMocks.unbindMember).toHaveBeenCalledTimes(1);
      expect(await screen.findByText('已从角色中移除成员')).toBeInTheDocument();
      await waitFor(() => expect(apiMocks.roleOptions.mock.calls.length).toBeGreaterThan(1));
    }
  );

  it('refreshes members and reports failures when unbinding fails', async () => {
    apiMocks.unbindMember.mockRejectedValue(new Error('Forbidden'));
    render(
      <QueryClientProvider client={queryClient}>
        <RoleManagement />
      </QueryClientProvider>
    );
    await screen.findByText('杨仕明');
    fireEvent.click(screen.getByRole('button', { name: '移除' }));
    fireEvent.click(await screen.findByRole('button', { name: '确认移除' }));
    expect(await screen.findByText('有 1 条角色绑定移除失败，请刷新后重试')).toBeInTheDocument();
    await waitFor(() => expect(apiMocks.roleOptions.mock.calls.length).toBeGreaterThan(1));
  });

  it('disables removal and selection for super administrators', async () => {
    const roles = await apiMocks.listRoles();
    roles.data[0].code = 'SUPER_ADMIN';
    roles.data[0].name = '超级管理员';
    apiMocks.listRoles.mockResolvedValue(roles);
    render(
      <QueryClientProvider client={queryClient}>
        <RoleManagement />
      </QueryClientProvider>
    );
    await screen.findByText('杨仕明');
    expect(screen.getByRole('button', { name: '移除' })).toBeDisabled();
    expect(screen.getByRole('button', { name: '移除成员' })).toBeDisabled();
    for (const checkbox of screen.getAllByRole('checkbox')) expect(checkbox).toBeDisabled();
    expect(apiMocks.unbindMember).not.toHaveBeenCalled();
  });

  it('applies ellipsis only to the member name and not the avatar text', async () => {
    render(
      <QueryClientProvider client={queryClient}>
        <RoleManagement />
      </QueryClientProvider>
    );

    expect(await screen.findByText('杨仕明')).toHaveClass('org-role-member-name-text');
    expect(screen.getByText('仕明')).not.toHaveClass('org-role-member-name-text');
  });

  it('groups permissions by resource and can show only selected permissions', async () => {
    apiMocks.listRoles.mockResolvedValue({
      data: [
        {
          id: 'role-2',
          name: '师傅',
          code: 'MENTOR',
          type: 'CUSTOM',
          level: 10,
          active: true,
          permissionIds: ['permission-user-read'],
          createdAt: '2026-08-25T00:00:00.000Z',
          updatedAt: '2026-08-25T00:00:00.000Z',
        },
      ],
      total: 1,
      page: 1,
      pageSize: 100,
      totalPages: 1,
    });
    apiMocks.permissionTree.mockResolvedValue([
      {
        id: 'permission-user-read',
        name: '查看用户',
        code: 'user:read',
        resource: 'user',
        action: 'read',
        type: 'MENU',
        active: true,
        children: [],
      },
      {
        id: 'permission-user-create',
        name: '创建用户',
        code: 'user:create',
        resource: 'user',
        action: 'create',
        type: 'BUTTON',
        active: true,
        children: [],
      },
      {
        id: 'permission-meeting-read',
        name: '查看会议',
        code: 'meeting:read',
        resource: 'meeting',
        action: 'read',
        type: 'MENU',
        active: true,
        children: [],
      },
    ]);

    render(
      <QueryClientProvider client={queryClient}>
        <RoleManagement />
      </QueryClientProvider>
    );

    fireEvent.click(await screen.findByRole('button', { name: /配置权限/ }));
    expect(await screen.findByRole('complementary', { name: '权限分类' })).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /用户管理/ }));
    expect(screen.getByText('查看用户')).toBeInTheDocument();
    expect(screen.getByText('创建用户')).toBeInTheDocument();
    expect(screen.queryByText('查看会议')).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: '仅看已选' }));
    expect(screen.getByText('查看用户')).toBeInTheDocument();
    expect(screen.queryByText('创建用户')).not.toBeInTheDocument();
  });

  describe('role data rules', () => {
    const rule = (id: string, name: string) => ({
      id,
      name,
      code: id,
      description: null,
      resource: 'order',
      action: 'read',
      condition: '{}',
      active: true,
    });
    const viewAll = rule('rule-all', '查看全部订单');
    const viewOwn = rule('rule-own', '仅查看本人订单');

    const deferred = <T,>() => {
      let resolve!: (value: T) => void;
      const promise = new Promise<T>((done) => {
        resolve = done;
      });
      return { promise, resolve };
    };

    // Role queries are slow on this page in jsdom, so look elements up by text instead.
    const button = (text: RegExp) => screen.getByText(text).closest('button')!;
    const saveButton = () => button(/^保\s*存$/);
    const ruleCheckbox = (name: string) =>
      screen
        .getByText(name)
        .closest('.org-role-data-rule-card')!
        .querySelector('input[type="checkbox"]')!;

    const openRules = async (roleName: string) => {
      fireEvent.click(await screen.findByText(roleName, { selector: '.org-role-item-name' }));
      fireEvent.click(button(/^配置权限$/));
      expect(await screen.findByText(`配置 ${roleName} 权限`)).toBeInTheDocument();
      fireEvent.click(screen.getByText(/^数据规则/));
    };

    const closeModal = async () => {
      fireEvent.click(button(/^取\s*消$/));
      await waitFor(() => expect(screen.queryByText(/^数据规则/)).not.toBeInTheDocument());
    };

    beforeEach(() => {
      const role = (id: string, name: string) => ({
        id,
        name,
        code: id,
        type: 'CUSTOM',
        level: 10,
        active: true,
        permissionIds: [],
        createdAt: '2026-08-25T00:00:00.000Z',
        updatedAt: '2026-08-25T00:00:00.000Z',
      });
      apiMocks.listRoles.mockResolvedValue({
        data: [role('role-a', '财务'), role('role-b', '实习生')],
        total: 2,
        page: 1,
        pageSize: 100,
        totalPages: 1,
      });
      apiMocks.listDataRules.mockResolvedValue({ data: [viewAll, viewOwn], total: 2 });
      render(
        <QueryClientProvider client={queryClient}>
          <RoleManagement />
        </QueryClientProvider>
      );
    });

    it('blocks saving until the rules of the opened role have loaded', async () => {
      const intern = deferred<unknown[]>();
      apiMocks.getRoleDataRules.mockImplementation((roleId: string) =>
        roleId === 'role-a' ? Promise.resolve([viewAll]) : intern.promise
      );
      await openRules('财务');
      expect(await screen.findByText('数据规则 (1)')).toBeInTheDocument();
      await closeModal();

      await openRules('实习生');
      expect(screen.getByText('数据规则')).toBeInTheDocument();
      expect(saveButton()).toBeDisabled();
      fireEvent.click(saveButton());
      expect(apiMocks.setRoleDataRules).not.toHaveBeenCalled();

      await act(async () => intern.resolve([viewOwn]));
      await waitFor(() => expect(saveButton()).toBeEnabled());
      expect(ruleCheckbox('仅查看本人订单')).toBeChecked();
      expect(ruleCheckbox('查看全部订单')).not.toBeChecked();
      fireEvent.click(saveButton());
      await waitFor(() =>
        expect(apiMocks.setRoleDataRules).toHaveBeenCalledWith('role-b', ['rule-own'])
      );
    });

    it('ignores a late response for the previously opened role', async () => {
      const finance = deferred<unknown[]>();
      apiMocks.getRoleDataRules.mockImplementation((roleId: string) =>
        roleId === 'role-a' ? finance.promise : Promise.resolve([viewOwn])
      );
      await openRules('财务');
      await closeModal();
      await openRules('实习生');
      await waitFor(() => expect(saveButton()).toBeEnabled());

      await act(async () => finance.resolve([viewAll]));
      expect(ruleCheckbox('仅查看本人订单')).toBeChecked();
      expect(ruleCheckbox('查看全部订单')).not.toBeChecked();
      fireEvent.click(saveButton());
      await waitFor(() =>
        expect(apiMocks.setRoleDataRules).toHaveBeenCalledWith('role-b', ['rule-own'])
      );
    });

    it('requests the rules again when reopened during a pending load', async () => {
      const first = deferred<unknown[]>();
      const second = deferred<unknown[]>();
      apiMocks.getRoleDataRules
        .mockReturnValueOnce(first.promise)
        .mockReturnValueOnce(second.promise);
      await openRules('实习生');
      await closeModal();
      await openRules('实习生');
      await waitFor(() => expect(apiMocks.getRoleDataRules).toHaveBeenCalledTimes(2));

      await act(async () => first.resolve([viewAll]));
      expect(saveButton()).toBeDisabled();
      await act(async () => second.resolve([viewOwn]));
      await waitFor(() => expect(saveButton()).toBeEnabled());
      fireEvent.click(saveButton());
      await waitFor(() =>
        expect(apiMocks.setRoleDataRules).toHaveBeenCalledWith('role-b', ['rule-own'])
      );
    });

    it('blocks saving after a failed load until a retry succeeds', async () => {
      apiMocks.getRoleDataRules.mockRejectedValueOnce(new Error('Server error'));
      apiMocks.getRoleDataRules.mockResolvedValue([viewOwn]);
      await openRules('实习生');
      expect(await screen.findByText('加载数据规则失败，暂时无法保存')).toBeInTheDocument();
      expect(saveButton()).toBeDisabled();
      fireEvent.click(saveButton());
      expect(apiMocks.updateRole).not.toHaveBeenCalled();
      expect(apiMocks.setRoleDataRules).not.toHaveBeenCalled();

      fireEvent.click(button(/^重\s*试$/));
      await waitFor(() => expect(saveButton()).toBeEnabled());
      expect(screen.queryByText('加载数据规则失败，暂时无法保存')).not.toBeInTheDocument();
      expect(ruleCheckbox('仅查看本人订单')).toBeChecked();
    });

    it('drops cancelled edits and can still clear every rule', async () => {
      apiMocks.getRoleDataRules.mockResolvedValue([viewOwn]);
      await openRules('实习生');
      await waitFor(() => expect(saveButton()).toBeEnabled());
      fireEvent.click(ruleCheckbox('查看全部订单'));
      expect(screen.getByText('数据规则 (2)')).toBeInTheDocument();
      await closeModal();

      await openRules('实习生');
      expect(await screen.findByText('数据规则 (1)')).toBeInTheDocument();
      fireEvent.click(ruleCheckbox('仅查看本人订单'));
      fireEvent.click(saveButton());
      await waitFor(() => expect(apiMocks.setRoleDataRules).toHaveBeenCalledWith('role-b', []));
    });
  });
});
