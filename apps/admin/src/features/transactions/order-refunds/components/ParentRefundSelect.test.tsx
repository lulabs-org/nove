import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ParentRefundSelect } from './ParentRefundSelect';

const mocks = vi.hoisted(() => ({ list: vi.fn(), get: vi.fn() }));
vi.mock('../api/orderRefundApi', () => ({ orderRefundApi: mocks }));

function mount(props: Parameters<typeof ParentRefundSelect>[0] = {}) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <ParentRefundSelect {...props} />
    </QueryClientProvider>
  );
}

const parent = {
  id: 'parent-1',
  afterSaleCode: 'AS-001',
  applicantName: '测试申请人',
  order: null,
};

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe = vi.fn();
      unobserve = vi.fn();
      disconnect = vi.fn();
    }
  );
  mocks.list.mockResolvedValue({ data: [] });
  mocks.get.mockResolvedValue(parent);
});

afterEach(() => vi.unstubAllGlobals());

describe('ParentRefundSelect', () => {
  it('loads the selected record even when it is outside the search results', async () => {
    mount({ value: parent.id });
    expect(await screen.findByText('AS-001 · 测试申请人')).toBeInTheDocument();
    expect(mocks.get).toHaveBeenCalledWith(parent.id);
  });

  it('searches remotely, excludes itself, and submits the selected record ID', async () => {
    mocks.list.mockResolvedValue({
      data: [parent, { ...parent, id: 'self', afterSaleCode: 'AS-SELF' }],
    });
    const onChange = vi.fn();
    mount({ excludeId: 'self', onChange });
    const input = screen.getByRole('combobox');
    fireEvent.mouseDown(input);
    fireEvent.change(input, { target: { value: 'AS-001' } });
    await waitFor(() =>
      expect(mocks.list).toHaveBeenCalledWith({ page: 1, pageSize: 20, keyword: 'AS-001' })
    );
    expect(screen.queryByText('AS-SELF · 测试申请人')).not.toBeInTheDocument();
    fireEvent.click(await screen.findByText('AS-001 · 测试申请人'));
    expect(onChange.mock.calls[0][0]).toBe(parent.id);
  });

  describe('searching', () => {
    const record = (id: string) => ({ ...parent, id, afterSaleCode: `AS-${id}` });
    const option = (id: string) =>
      document.querySelector(`.ant-select-item-option[title="AS-${id} · 测试申请人"]`);
    const findOption = (id: string) =>
      waitFor(() => {
        const element = option(id);
        if (!element) throw new Error(`Option ${id} is not shown`);
        return element;
      });
    const type = (input: HTMLElement, value: string) =>
      fireEvent.change(input, { target: { value } });
    const pressEnter = (input: HTMLElement) => {
      fireEvent.keyDown(input, { key: 'Enter', keyCode: 13, which: 13 });
      fireEvent.keyUp(input, { key: 'Enter', keyCode: 13, which: 13 });
    };

    function open(initialValue?: string) {
      // The unfiltered list has 3003; a search returns the record with that ID.
      mocks.list.mockImplementation(({ keyword }: { keyword: string }) =>
        Promise.resolve({ data: [record(keyword || '3003')] })
      );
      mocks.get.mockImplementation((id: string) => Promise.resolve(record(id)));
      const onChange = vi.fn();
      function Harness() {
        const [value, setValue] = useState(initialValue);
        return (
          <ParentRefundSelect
            value={value}
            onChange={(next) => {
              setValue(next);
              onChange(next);
            }}
          />
        );
      }
      const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
      render(
        <QueryClientProvider client={client}>
          <Harness />
        </QueryClientProvider>
      );
      const input = screen.getByRole('combobox');
      fireEvent.mouseDown(input);
      return { input, onChange };
    }

    it('does not select a result of the previous keyword during the debounce', async () => {
      const { input, onChange } = open();
      type(input, '1001');
      await findOption('1001');
      type(input, '2002');
      expect(option('1001')).toBeNull();
      expect(screen.getByText('搜索中…')).toBeInTheDocument();
      pressEnter(input);
      expect(onChange).not.toHaveBeenCalled();

      // antd closes the empty dropdown and clears the input on Enter, so search again.
      await waitFor(() => expect(input).toHaveValue(''));
      type(input, '2002');
      await findOption('2002');
      pressEnter(input);
      expect(onChange).toHaveBeenCalledWith('2002');
    });

    it('keeps the selected label and reopens with the unfiltered list', async () => {
      const { input } = open();
      type(input, '2002');
      fireEvent.click(await findOption('2002'));
      // Outlast the debounce so the options return to the unfiltered list.
      await act(() => new Promise<void>((done) => setTimeout(done, 400)));
      expect(document.querySelector('.ant-select')).toHaveTextContent('AS-2002 · 测试申请人');
      fireEvent.mouseDown(input);
      await findOption('3003');
    });

    it('offers the selected record only in the unfiltered list', async () => {
      const { input, onChange } = open('9000');
      await findOption('3003');
      await findOption('9000');

      type(input, '2002');
      expect(option('9000')).toBeNull();
      pressEnter(input);
      expect(onChange).not.toHaveBeenCalled();

      // antd closes the empty dropdown and clears the input on Enter, so search again.
      await waitFor(() => expect(input).toHaveValue(''));
      type(input, '2002');
      await findOption('2002');
      expect(option('9000')).toBeNull();
      pressEnter(input);
      expect(onChange).toHaveBeenCalledWith('2002');
    });
  });
});
