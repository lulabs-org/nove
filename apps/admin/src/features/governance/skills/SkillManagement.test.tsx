import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { SkillManagement } from './SkillManagement';

const mocks = vi.hoisted(() => ({
  list: vi.fn(),
  get: vi.fn(),
  upload: vi.fn(),
  activate: vi.fn(),
}));

vi.mock('../../../shared/hooks/useAuth', () => ({
  useAuth: () => ({ checkPermission: () => true }),
}));

vi.mock('./skillApi', () => ({
  skillApi: {
    list: mocks.list,
    get: mocks.get,
    upload: mocks.upload,
    update: vi.fn(),
    activate: mocks.activate,
    deleteVersion: vi.fn(),
    delete: vi.fn(),
    download: vi.fn(),
  },
}));

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((onResolve) => {
    resolve = onResolve;
  });
  return { promise, resolve };
}

function makeSkill(id: string, name: string) {
  return {
    id,
    code: `code-${id}`,
    name,
    description: null,
    category: 'GENERAL',
    status: 'ACTIVE',
    currentVersion: '1.0.0',
    createdAt: '2026-09-28T00:00:00Z',
    updatedAt: '2026-09-28T00:00:00Z',
  };
}

function makeDetail(skill: ReturnType<typeof makeSkill>) {
  return {
    ...skill,
    versions: ['1.0.0', '0.9.0'].map((version) => ({
      id: `${skill.id}-${version}`,
      version,
      changelog: `${skill.name} ${version}`,
      sizeBytes: '1024',
      checksumSha256: null,
      createdAt: '2026-09-28T00:00:00Z',
    })),
  };
}

const pageOf = (...items: ReturnType<typeof makeSkill>[]) => ({
  items,
  total: items.length,
  page: 1,
  pageSize: 20,
});

function renderPage() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={queryClient}>
      <SkillManagement />
    </QueryClientProvider>
  );
}

describe('SkillManagement', () => {
  beforeAll(() => {
    Object.defineProperty(window, 'matchMedia', {
      writable: true,
      value: vi.fn().mockImplementation(() => ({
        matches: false,
        addListener: vi.fn(),
        removeListener: vi.fn(),
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
        dispatchEvent: vi.fn(),
      })),
    });
    globalThis.ResizeObserver = class ResizeObserver {
      observe() {}
      unobserve() {}
      disconnect() {}
    };
  });

  beforeEach(() => {
    vi.clearAllMocks();
    const skill = {
      id: 'skill-1',
      code: 'demo-skill',
      name: '演示技能',
      description: '用于测试',
      category: 'GENERAL',
      status: 'ACTIVE',
      currentVersion: '1.0.0',
      createdAt: '2026-09-28T00:00:00Z',
      updatedAt: '2026-09-28T00:00:00Z',
    };
    mocks.list.mockResolvedValue({ items: [skill], total: 1, page: 1, pageSize: 20 });
    mocks.get.mockResolvedValue({
      ...skill,
      versions: [
        {
          id: 'version-1',
          version: '1.0.0',
          changelog: '首次发布',
          sizeBytes: '1024',
          checksumSha256: null,
          createdAt: '2026-09-28T00:00:00Z',
        },
      ],
    });
  });

  it('shows a skill, its current version, and the Zip upload action', async () => {
    const user = userEvent.setup();
    renderPage();
    await waitFor(() => expect(screen.getByText('演示技能')).toBeInTheDocument());
    expect(screen.getByText('demo-skill')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: '查看版本' }));
    await waitFor(() => expect(screen.getByText('首次发布')).toBeInTheDocument());
    expect(screen.getByText('当前')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: '上传新版本' }));
    expect(screen.getByText('为 演示技能 上传新版本')).toBeInTheDocument();
  });

  const meeting = makeSkill('sk-1', '会议纪要生成');
  const report = makeSkill('sk-4', '周报自动撰写');

  it('keeps the current search results when an earlier search answers late', async () => {
    const user = userEvent.setup();
    const slow = deferred<ReturnType<typeof pageOf>>();
    mocks.list.mockImplementation(({ keyword }: { keyword?: string }) =>
      keyword === '会议' ? slow.promise : Promise.resolve(keyword ? pageOf(report) : pageOf())
    );
    renderPage();
    const input = screen.getByPlaceholderText('搜索名称、编码或描述');

    await user.type(input, '会议{Enter}');
    await waitFor(() =>
      expect(mocks.list).toHaveBeenCalledWith(expect.objectContaining({ keyword: '会议' }))
    );
    await user.clear(input);
    await user.type(input, '报告{Enter}');
    expect(await screen.findByText('周报自动撰写')).toBeInTheDocument();
    await act(async () => slow.resolve(pageOf(meeting)));

    expect(screen.getByText('周报自动撰写')).toBeInTheDocument();
    expect(screen.queryByText('会议纪要生成')).not.toBeInTheDocument();
  });

  it('keeps the last opened skill when earlier details answer late', async () => {
    const slow = deferred<ReturnType<typeof makeDetail>>();
    mocks.list.mockResolvedValue(pageOf(meeting, report));
    mocks.get.mockImplementation((id: string) =>
      id === meeting.id ? slow.promise : Promise.resolve(makeDetail(report))
    );
    renderPage();
    await screen.findByText('会议纪要生成');
    const [viewMeeting, viewReport] = screen.getAllByText('查看版本');

    fireEvent.click(viewMeeting);
    fireEvent.click(viewReport);
    expect(await screen.findByText('周报自动撰写 1.0.0')).toBeInTheDocument();
    await act(async () => slow.resolve(makeDetail(meeting)));

    expect(screen.getByText('周报自动撰写 1.0.0')).toBeInTheDocument();
    expect(screen.queryByText('会议纪要生成 1.0.0')).not.toBeInTheDocument();
    fireEvent.click(screen.getByText('上传新版本'));
    expect(screen.getByText('为 周报自动撰写 上传新版本')).toBeInTheDocument();
  });

  it('does not reopen a drawer that was closed while refreshing', async () => {
    const refreshedList = deferred<ReturnType<typeof pageOf>>();
    mocks.list
      .mockResolvedValueOnce(pageOf(meeting))
      .mockImplementationOnce(() => refreshedList.promise);
    mocks.get.mockResolvedValue(makeDetail(meeting));
    mocks.activate.mockResolvedValue(meeting);
    renderPage();
    fireEvent.click(await screen.findByText('查看版本'));
    fireEvent.click(await screen.findByText('设为当前'));
    await waitFor(() => expect(mocks.list).toHaveBeenCalledTimes(2));

    fireEvent.click(document.querySelector('.ant-drawer-close')!);
    await waitFor(() => expect(document.querySelector('.ant-drawer-open')).toBeNull());
    await act(async () => refreshedList.resolve(pageOf(meeting)));

    expect(document.querySelector('.ant-drawer-open')).toBeNull();
  });

  it('shows an error with a retry when details fail to load', async () => {
    mocks.list.mockResolvedValue(pageOf(meeting));
    mocks.get
      .mockRejectedValueOnce(new Error('network'))
      .mockResolvedValueOnce(makeDetail(meeting));
    renderPage();
    fireEvent.click(await screen.findByText('查看版本'));

    expect(await screen.findByText('加载技能详情失败')).toBeInTheDocument();
    fireEvent.click(screen.getByText(/重\s*试/));

    expect(await screen.findByText('会议纪要生成 1.0.0')).toBeInTheDocument();
    expect(screen.queryByText('加载技能详情失败')).not.toBeInTheDocument();
  });

  it('does not allow editing outdated details after a failed refresh', async () => {
    mocks.list.mockResolvedValue(pageOf(meeting));
    mocks.get
      .mockResolvedValueOnce(makeDetail(meeting))
      .mockRejectedValueOnce(new Error('network'))
      .mockResolvedValueOnce(makeDetail(meeting));
    mocks.activate.mockResolvedValue(meeting);
    renderPage();
    fireEvent.click(await screen.findByText('查看版本'));
    fireEvent.click(await screen.findByText('设为当前'));
    expect(await screen.findByText('加载技能详情失败')).toBeInTheDocument();
    const editButton = () => screen.getByText(/编\s*辑/).closest('button');

    expect(editButton()).toBeDisabled();
    fireEvent.click(screen.getByText(/重\s*试/));

    await waitFor(() => expect(editButton()).toBeEnabled());
  });
});
