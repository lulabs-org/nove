import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { RefundOrder } from '../types';
import { RefundOrderSelect } from './RefundOrderSelect';

const mocks = vi.hoisted(() => ({ list: vi.fn() }));
vi.mock('../../orders/api/orderApi', () => ({ orderApi: mocks }));

function order(id: string): RefundOrder {
  return {
    id,
    orderCode: `NV-${id}`,
    orderNumber: `NO-${id}`,
    productName: null,
    amount: 100,
    currency: 'CNY',
    email: null,
    phone: null,
  };
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

function Harness({
  onChange,
  value: initialValue,
  ...props
}: Parameters<typeof RefundOrderSelect>[0]) {
  const [value, setValue] = useState(initialValue);
  return (
    <RefundOrderSelect
      {...props}
      value={value}
      onChange={(next) => {
        setValue(next);
        onChange?.(next);
      }}
    />
  );
}

function mount(props: Parameters<typeof RefundOrderSelect>[0] = {}) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <Harness {...props} />
    </QueryClientProvider>
  );
  return screen.getByRole('combobox');
}

const type = (input: HTMLElement, value: string) => fireEvent.change(input, { target: { value } });
const searchedKeywords = () =>
  mocks.list.mock.calls.map(([params]) => params.keyword).filter(Boolean);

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
});

afterEach(() => vi.unstubAllGlobals());

describe('RefundOrderSelect', () => {
  it('loads orders only after the dropdown opens', async () => {
    mocks.list.mockResolvedValue({ data: [order('1001')] });
    const input = mount();
    expect(mocks.list).not.toHaveBeenCalled();
    fireEvent.mouseDown(input);
    expect(await screen.findByText('NV-1001 · NO-1001')).toBeInTheDocument();
  });

  it('sends one search for continuous typing', async () => {
    const input = mount();
    fireEvent.mouseDown(input);
    for (const text of ['1', '10', '100', '1001']) type(input, text);
    await waitFor(() => expect(searchedKeywords()).toEqual(['1001']));
  });

  it('keeps the current results when an older search responds late', async () => {
    const older = deferred<{ data: RefundOrder[] }>();
    mocks.list.mockImplementation(({ keyword }: { keyword?: string }) => {
      if (keyword === '1') return older.promise;
      return Promise.resolve({ data: keyword === '1001' ? [order('1001')] : [] });
    });
    const input = mount();
    fireEvent.mouseDown(input);
    type(input, '1');
    await waitFor(() => expect(searchedKeywords()).toEqual(['1']));
    type(input, '1001');
    expect(await screen.findByText('NV-1001 · NO-1001')).toBeInTheDocument();

    await act(async () => {
      older.resolve({ data: [order('2100')] });
      await new Promise((done) => setTimeout(done, 50));
    });

    expect(screen.getByText('NV-1001 · NO-1001')).toBeInTheDocument();
    expect(screen.queryByText('NV-2100 · NO-2100')).not.toBeInTheDocument();
  });

  it('shows the linked order, loads the list on open, and hides it from other searches', async () => {
    mocks.list.mockImplementation(({ keyword }: { keyword?: string }) =>
      Promise.resolve({ data: [order(keyword || '2002')] })
    );
    const input = mount({ value: '9000', initialOrder: order('9000') });
    expect(screen.getByText('NV-9000 · NO-9000')).toBeInTheDocument();
    fireEvent.mouseDown(input);
    expect(await screen.findByText('NV-2002 · NO-2002')).toBeInTheDocument();
    type(input, '1001');
    expect(await screen.findByText('NV-1001 · NO-1001')).toBeInTheDocument();
    expect(
      document.querySelector('.ant-select-item-option[title="NV-9000 · NO-9000"]')
    ).not.toBeInTheDocument();
  });

  it('keeps the selected label and reopens with the unfiltered list', async () => {
    mocks.list.mockImplementation(({ keyword }: { keyword?: string }) =>
      Promise.resolve({ data: [order(keyword || '2002')] })
    );
    const onChange = vi.fn();
    const input = mount({ onChange });
    fireEvent.mouseDown(input);
    type(input, '1001');
    fireEvent.click(await screen.findByText('NV-1001 · NO-1001'));
    expect(onChange).toHaveBeenCalledWith('1001');

    // Outlast the debounce so the options return to the unfiltered list.
    await act(() => new Promise((done) => setTimeout(done, 400)));
    expect(document.querySelector('.ant-select')).toHaveTextContent('NV-1001 · NO-1001');
    fireEvent.mouseDown(input);
    expect(await screen.findByText('NV-2002 · NO-2002')).toBeInTheDocument();
  });

  it('hides the previous results while a new keyword waits for the debounce', async () => {
    mocks.list.mockImplementation(({ keyword }: { keyword?: string }) =>
      Promise.resolve({ data: [order(keyword || '2002')] })
    );
    const input = mount();
    fireEvent.mouseDown(input);
    expect(await screen.findByText('NV-2002 · NO-2002')).toBeInTheDocument();
    type(input, '1001');
    expect(screen.queryByText('NV-2002 · NO-2002')).not.toBeInTheDocument();
    expect(screen.getByText('搜索中…')).toBeInTheDocument();
    expect(await screen.findByText('NV-1001 · NO-1001')).toBeInTheDocument();
  });

  it('reports a failed load next to the linked order', async () => {
    mocks.list.mockRejectedValue(new Error('offline'));
    fireEvent.mouseDown(mount({ value: '9000', initialOrder: order('9000') }));
    expect(await screen.findByText('订单加载失败')).toBeInTheDocument();
    expect(
      document.querySelector('.ant-select-item-option[title="NV-9000 · NO-9000"]')
    ).toBeInTheDocument();
  });

  it('reports a failed search instead of an empty result', async () => {
    mocks.list.mockRejectedValue(new Error('offline'));
    fireEvent.mouseDown(mount());
    expect(await screen.findByText('订单加载失败')).toBeInTheDocument();
    expect(screen.queryByText('未找到匹配订单')).not.toBeInTheDocument();
  });
});
