import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { driveApi } from '../api/driveApi';
import type { DriveNode, DriveSpace } from '../model/types';
import { DrivePage } from './DrivePage';

vi.mock('../../../shared/hooks/useAuth', () => ({
  useAuth: () => ({ checkPermission: () => true }),
}));

vi.mock('../api/driveApi', () => ({
  driveApi: { listSpaces: vi.fn(), listNodes: vi.fn(), createFolder: vi.fn(), rename: vi.fn() },
}));

const space: DriveSpace = { id: 'space-1', name: '测试空间', type: 'PERSONAL', orgId: null };
const folder: DriveNode = {
  id: 'folder-1',
  spaceId: space.id,
  parentId: null,
  type: 'FOLDER',
  name: '旧文件夹',
  inheritAcl: true,
  fileId: null,
  contentType: null,
  sizeBytes: null,
  fileStatus: null,
  createdAt: '2026-11-28T00:00:00Z',
  updatedAt: '2026-11-28T00:00:00Z',
};

describe('DrivePage name validation', () => {
  beforeAll(() => {
    vi.stubGlobal(
      'ResizeObserver',
      class {
        observe() {}
        unobserve() {}
        disconnect() {}
      }
    );
    vi.stubGlobal('matchMedia', (media: string) => ({
      matches: false,
      media,
      addListener: vi.fn(),
      removeListener: vi.fn(),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    }));
  });

  afterAll(() => {
    vi.unstubAllGlobals();
  });

  beforeEach(() => {
    vi.resetAllMocks();
    vi.mocked(driveApi.listSpaces).mockResolvedValue([space]);
    vi.mocked(driveApi.listNodes).mockResolvedValue({ items: [folder], nextCursor: null });
    vi.mocked(driveApi.createFolder).mockResolvedValue(folder);
  });

  it('disables creation for a blank name without marking the input invalid', async () => {
    render(<DrivePage />);
    await screen.findByText(folder.name);
    fireEvent.click(screen.getByRole('button', { name: /新建文件夹/ }));

    const dialog = await screen.findByRole('dialog');
    const input = within(dialog).getByRole('textbox', { name: '文件夹名称' });
    const submit = within(dialog).getByRole('button', { name: /新\s*建/ });
    expect(submit).toBeDisabled();

    fireEvent.change(input, { target: { value: '  新文件夹  ' } });
    expect(submit).toBeEnabled();
    fireEvent.change(input, { target: { value: '   ' } });
    expect(submit).toBeDisabled();
    expect(input).not.toHaveAttribute('aria-invalid', 'true');
    expect(within(dialog).queryByText('请输入文件夹名称')).not.toBeInTheDocument();
    expect(driveApi.createFolder).not.toHaveBeenCalled();

    fireEvent.change(input, { target: { value: '  新文件夹  ' } });
    fireEvent.click(submit);

    await waitFor(() =>
      expect(driveApi.createFolder).toHaveBeenCalledWith(space.id, null, '新文件夹')
    );
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
  });

  it('rejects a blank folder rename without sending a request', async () => {
    render(<DrivePage />);
    await screen.findByText(folder.name);
    fireEvent.click(screen.getByLabelText(`更多操作：${folder.name}`));
    fireEvent.click(await screen.findByRole('menuitem', { name: '重命名' }));

    const dialog = await screen.findByRole('dialog');
    const input = within(dialog).getByRole('textbox', { name: /文件夹名称/ });
    expect(input).toHaveValue(folder.name);
    fireEvent.change(input, { target: { value: '' } });
    fireEvent.click(within(dialog).getByRole('button', { name: /确\s*定/ }));

    expect(await within(dialog).findByText('请输入文件夹名称')).toBeInTheDocument();
    expect(driveApi.rename).not.toHaveBeenCalled();
  });
});
