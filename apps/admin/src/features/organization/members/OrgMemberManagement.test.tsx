import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import message from 'antd/es/message';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { OrgMemberManagement } from './OrgMemberManagement';

const mocks = vi.hoisted(() => ({
  list: vi.fn(),
  getById: vi.fn(),
  update: vi.fn(),
  updateDepartments: vi.fn(),
}));

vi.mock('../../../app/guards/Perm', () => ({
  Perm: ({ children }: { children: ReactNode }) => children,
}));

vi.mock('../../../shared/hooks/useAuth', () => ({
  useAuth: () => ({ user: { currentOrgId: 'org-1' }, checkPermission: () => true }),
}));

vi.mock('./api/orgMemberApi', () => ({
  orgMemberApi: {
    ...mocks,
    organization: vi.fn().mockResolvedValue({ id: 'org-1', name: '测试组织' }),
    departments: vi
      .fn()
      .mockResolvedValue([{ id: 'dept-1', name: '教学部', code: 'TEACH', children: [] }]),
    roles: vi.fn().mockResolvedValue([]),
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

const member = (id: string, name: string, employeeNo: string, title: string) => ({
  id,
  userId: `user-${id}`,
  type: 'INTERNAL',
  status: 'ACTIVE',
  orgDisplayName: name,
  employeeNo,
  title,
  joinedAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
  primaryDeptId: 'dept-1',
  departments: [{ id: 'dept-1', name: '教学部' }],
  roles: [],
  user: null,
});

const memberA = member('member-a', '张三', 'NO-001', '财务主管');
const memberB = member('member-b', '李四', 'NO-002', '讲师');

describe('OrgMemberManagement member detail', () => {
  let queryClient: QueryClient;

  beforeEach(() => {
    vi.clearAllMocks();
    queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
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
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
        addListener: vi.fn(),
        removeListener: vi.fn(),
      }))
    );
    mocks.list.mockResolvedValue({ data: [memberA, memberB], total: 2, page: 1, pageSize: 10 });
    mocks.getById.mockImplementation((id: string) =>
      Promise.resolve(id === 'member-a' ? memberA : memberB)
    );
    mocks.update.mockResolvedValue({});
    mocks.updateDepartments.mockResolvedValue({});
  });

  afterEach(async () => {
    await act(async () => {
      cleanup();
      await queryClient.cancelQueries();
      queryClient.clear();
      message.destroy();
    });
    vi.unstubAllGlobals();
  });

  async function renderPage() {
    render(
      <QueryClientProvider client={queryClient}>
        <OrgMemberManagement />
      </QueryClientProvider>
    );
    await screen.findByText('NO-002');
  }

  const row = (employeeNo: string) =>
    within(
      screen
        .getAllByText(employeeNo)
        .map((element) => element.closest('tr'))
        .find((element) => element !== null)!
    );
  const drawer = () => within(document.querySelector<HTMLElement>('.org-member-detail-drawer')!);
  const openDetail = (employeeNo: string) =>
    fireEvent.click(row(employeeNo).getByRole('button', { name: /详\s*情/ }));
  const closeDrawer = () =>
    fireEvent.click(document.querySelector('.org-member-detail-drawer .ant-drawer-close')!);
  const startEdit = async () =>
    fireEvent.click(await drawer().findByRole('button', { name: '编辑基本信息' }));
  const save = () => fireEvent.click(drawer().getByRole('button', { name: /保\s*存/ }));
  const settle = (finish: () => void) =>
    act(async () => {
      finish();
      await new Promise((resolve) => setTimeout(resolve, 0));
    });

  function stallMemberA() {
    const request = deferred<typeof memberA>();
    mocks.getById.mockImplementation((id: string) =>
      id === 'member-a' ? request.promise : Promise.resolve(memberB)
    );
    return request;
  }

  it('keeps showing the open member when an earlier response arrives late', async () => {
    const late = stallMemberA();
    await renderPage();
    openDetail('NO-001');
    closeDrawer();
    openDetail('NO-002');
    expect(await drawer().findByRole('heading', { name: '李四' })).toBeInTheDocument();

    await settle(() => late.resolve(memberA));

    expect(drawer().getByRole('heading', { name: '李四' })).toBeInTheDocument();
    expect(drawer().queryByText('张三')).not.toBeInTheDocument();
  });

  it('saves the form to the member it was filled from', async () => {
    const late = stallMemberA();
    await renderPage();
    openDetail('NO-001');
    closeDrawer();
    fireEvent.click(row('NO-002').getAllByRole('button').at(-1)!);
    fireEvent.click(await screen.findByText('编辑信息'));
    fireEvent.change(await drawer().findByPlaceholderText('请输入职位'), {
      target: { value: '高级讲师' },
    });

    await settle(() => late.resolve(memberA));
    save();

    await waitFor(() => expect(mocks.updateDepartments).toHaveBeenCalledTimes(1));
    expect(mocks.update).toHaveBeenCalledExactlyOnceWith(
      'member-b',
      expect.objectContaining({ orgDisplayName: '李四', employeeNo: 'NO-002', title: '高级讲师' })
    );
    expect(mocks.updateDepartments).toHaveBeenCalledWith('member-b', expect.anything());
  });

  it('keeps another member in edit mode when an earlier save finishes', async () => {
    const saving = deferred<object>();
    mocks.updateDepartments.mockReturnValue(saving.promise);
    await renderPage();
    openDetail('NO-001');
    await startEdit();
    save();
    await waitFor(() => expect(mocks.updateDepartments).toHaveBeenCalled());
    closeDrawer();
    openDetail('NO-002');
    await startEdit();
    expect(drawer().getByPlaceholderText('请输入姓名')).toHaveValue('李四');
    fireEvent.change(drawer().getByPlaceholderText('请输入职位'), {
      target: { value: '高级讲师' },
    });

    await settle(() => saving.resolve({}));
    expect(await screen.findByText('成员信息已保存')).toBeInTheDocument();

    expect(drawer().getByPlaceholderText('请输入姓名')).toHaveValue('李四');
    expect(drawer().getByPlaceholderText('请输入职位')).toHaveValue('高级讲师');
  });

  it('shows the saved details after saving', async () => {
    await renderPage();
    openDetail('NO-002');
    await startEdit();
    mocks.getById.mockResolvedValue({ ...memberB, orgDisplayName: '李四（新）' });
    save();

    expect(await drawer().findByRole('heading', { name: '李四（新）' })).toBeInTheDocument();
    expect(drawer().queryByPlaceholderText('请输入职位')).not.toBeInTheDocument();
  });

  it('reloads details that were requested before the save finished', async () => {
    const saving = deferred<object>();
    mocks.updateDepartments.mockReturnValue(saving.promise);
    await renderPage();
    openDetail('NO-002');
    await startEdit();
    save();
    await waitFor(() => expect(mocks.updateDepartments).toHaveBeenCalled());
    closeDrawer();
    // Let the closed member leave the cache, so reopening is a first load again.
    await settle(() => {});
    const beforeSave = deferred<typeof memberB>();
    mocks.getById.mockReturnValueOnce(beforeSave.promise);
    openDetail('NO-002');
    await waitFor(() => expect(mocks.getById).toHaveBeenCalledTimes(2));
    mocks.getById.mockResolvedValue({ ...memberB, orgDisplayName: '李四（新）' });

    await settle(() => saving.resolve({}));
    await settle(() => beforeSave.resolve(memberB));

    expect(await drawer().findByRole('heading', { name: '李四（新）' })).toBeInTheDocument();
  });

  it('blocks saving values from before the last save until the refresh settles', async () => {
    await renderPage();
    openDetail('NO-002');
    await startEdit();
    const refresh = deferred<typeof memberB>();
    mocks.getById.mockReturnValueOnce(refresh.promise);
    save();
    await waitFor(() => expect(mocks.getById).toHaveBeenCalledTimes(2));
    fireEvent.click(drawer().getByRole('button', { name: /取\s*消/ }));
    await startEdit();

    save();
    await settle(() => {});
    expect(mocks.update).toHaveBeenCalledTimes(1);

    await settle(() => refresh.resolve({ ...memberB, orgDisplayName: '李四（新）' }));
    expect(await drawer().findByRole('heading', { name: '李四（新）' })).toBeInTheDocument();
  });

  it('ignores a late failure of another member', async () => {
    const late = stallMemberA();
    await renderPage();
    openDetail('NO-001');
    closeDrawer();
    openDetail('NO-002');
    await drawer().findByRole('heading', { name: '李四' });

    await settle(() => late.reject(new Error('late failure')));

    expect(drawer().getByRole('heading', { name: '李四' })).toBeInTheDocument();
    expect(screen.queryByText('获取成员详情失败')).not.toBeInTheDocument();
  });

  it('offers a retry when loading fails', async () => {
    mocks.getById.mockRejectedValueOnce(new Error('failed'));
    await renderPage();
    openDetail('NO-002');
    expect(await drawer().findByText('获取成员详情失败')).toBeInTheDocument();

    fireEvent.click(drawer().getByRole('button', { name: /重\s*试/ }));

    expect(await drawer().findByRole('heading', { name: '李四' })).toBeInTheDocument();
  });
});
