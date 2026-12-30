import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { OrderChannelSelect } from './OrderChannelSelect';
import { OrderProductSelect } from './OrderProductSelect';
import { OrderUserSelect } from './OrderUserSelect';

const mocks = vi.hoisted(() => ({
  searchChannels: vi.fn(),
  searchProducts: vi.fn(),
  searchUsers: vi.fn(),
  mutator: vi.fn(),
}));
vi.mock('../api/orderApi', () => ({ orderApi: mocks }));
vi.mock('../../../../shared/lib/api/mutator', () => ({ mutator: mocks.mutator }));

interface FieldProps<T> {
  value?: T;
  onChange: (value?: T) => void;
}

const linked = { id: 9000, name: 'Item 9000' };

const cases = [
  {
    name: 'OrderChannelSelect',
    search: mocks.searchChannels,
    item: (id: number) => ({ id, name: `Item ${id}`, code: '' }),
    toValue: (id: number): number | string => id,
    field: (props: FieldProps<number | string>, withLinked: boolean) => (
      <OrderChannelSelect
        {...(props as FieldProps<number>)}
        initialChannel={withLinked ? linked : null}
      />
    ),
  },
  {
    name: 'OrderProductSelect',
    search: mocks.searchProducts,
    item: (id: number) => ({ id: String(id), name: `Item ${id}`, productCode: '', price: null }),
    toValue: (id: number): number | string => String(id),
    field: (props: FieldProps<number | string>, withLinked: boolean) => (
      <OrderProductSelect
        {...(props as FieldProps<string>)}
        initialProduct={withLinked ? linked : null}
      />
    ),
  },
  {
    name: 'OrderUserSelect',
    search: mocks.searchUsers,
    item: (id: number) => ({ id: String(id), fullName: `Item ${id}` }),
    toValue: (id: number): number | string => String(id),
    field: (props: FieldProps<number | string>, withLinked: boolean) => (
      <OrderUserSelect
        {...(props as FieldProps<string>)}
        initialUser={withLinked ? linked : null}
        placeholder="搜索用户"
      />
    ),
  },
];

const type = (input: HTMLElement, value: string) => fireEvent.change(input, { target: { value } });
const pressEnter = (input: HTMLElement) => {
  fireEvent.keyDown(input, { key: 'Enter', keyCode: 13, which: 13 });
  fireEvent.keyUp(input, { key: 'Enter', keyCode: 13, which: 13 });
};
const option = (id: number) =>
  document.querySelector(`.ant-select-item-option[title="Item ${id}"]`);
const findOption = (id: number) =>
  waitFor(() => {
    const element = option(id);
    if (!element) throw new Error(`Option ${id} is not shown`);
    return element;
  });
// Outlast the debounce so the options return to the unfiltered list.
const settle = () => act(() => new Promise<void>((done) => setTimeout(done, 400)));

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
});

afterEach(() => vi.unstubAllGlobals());

describe.each(cases)('$name', ({ search, item, toValue, field }) => {
  function mount(withLinked = false) {
    // The unfiltered list has 3003; a search returns the item with that ID.
    search.mockImplementation((keyword: string) =>
      Promise.resolve({ items: [item(Number(keyword || 3003))] })
    );
    mocks.mutator.mockImplementation(({ url }: { url: string }) =>
      Promise.resolve(item(Number(url.split('/').pop())))
    );
    const onChange = vi.fn();
    function Harness() {
      const [value, setValue] = useState(withLinked ? toValue(linked.id) : undefined);
      return field(
        {
          value,
          onChange: (next) => {
            setValue(next);
            onChange(next);
          },
        },
        withLinked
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
    const { input, onChange } = mount();
    type(input, '1001');
    await findOption(1001);
    type(input, '2002');
    expect(option(1001)).toBeNull();
    expect(screen.getByText('搜索中...')).toBeInTheDocument();
    pressEnter(input);
    expect(onChange).not.toHaveBeenCalled();

    // antd closes the empty dropdown and clears the input on Enter, so search again.
    await waitFor(() => expect(input).toHaveValue(''));
    type(input, '2002');
    await findOption(2002);
    pressEnter(input);
    expect(onChange.mock.calls[0][0]).toBe(toValue(2002));
  });

  it('keeps the selected label and reopens with the unfiltered list', async () => {
    const { input } = mount();
    type(input, '2002');
    fireEvent.click(await findOption(2002));
    await settle();
    expect(document.querySelector('.ant-select')).toHaveTextContent('Item 2002');
    fireEvent.mouseDown(input);
    await findOption(3003);
  });

  it('offers the linked item only in the unfiltered list', async () => {
    const { input, onChange } = mount(true);
    await findOption(3003);
    expect(option(9000)).not.toBeNull();

    type(input, '2002');
    expect(option(9000)).toBeNull();
    pressEnter(input);
    expect(onChange).not.toHaveBeenCalled();

    // antd closes the empty dropdown and clears the input on Enter, so search again.
    await waitFor(() => expect(input).toHaveValue(''));
    type(input, '2002');
    await findOption(2002);
    expect(option(9000)).toBeNull();
    pressEnter(input);
    expect(onChange.mock.calls[0][0]).toBe(toValue(2002));
  });
});
