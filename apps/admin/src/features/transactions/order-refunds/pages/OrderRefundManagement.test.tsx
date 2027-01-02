import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { BenefitCalculationPreview, OrderRefund } from '../types';
import { OrderRefundManagement } from './OrderRefundManagement';

const api = vi.hoisted(() => ({
  list: vi.fn(),
  create: vi.fn(),
  update: vi.fn(),
  previewCalculation: vi.fn(),
}));
vi.mock('../api/orderRefundApi', () => ({ orderRefundApi: api }));
vi.mock('../api/stripeRefundSyncApi', () => ({ stripeRefundSyncApi: {} }));
vi.mock('../../../../app/guards/Perm', () => ({
  Perm: ({ children }: { children: React.ReactNode }) => children,
}));
vi.mock('../components/ParentRefundSelect', () => ({ ParentRefundSelect: () => null }));
vi.mock('../components/RefundOrderSelect', () => ({
  RefundOrderSelect: ({
    value,
    onChange,
  }: {
    value?: string;
    onChange?: (value?: string) => void;
  }) => (
    <select
      aria-label="order"
      value={value ?? ''}
      onChange={(event) => onChange?.(event.target.value || undefined)}
    >
      <option value="" />
      <option value="a">A</option>
      <option value="b">B</option>
    </select>
  ),
}));

function preview(effectiveUsedDays: number, suggestedRefundAmount: number) {
  return {
    benefitStart: null,
    applyAt: '2026-12-28T00:00:00.000Z',
    naturalDays: effectiveUsedDays,
    totalFrozenDays: 0,
    isCurrentlyFrozen: false,
    effectiveUsedDays,
    remainingDays: 1,
    suggestedRefundAmount,
  } satisfies BenefitCalculationPreview;
}
const A = preview(30, 328900);
const B = preview(12, 5940);

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

/** Sets what each order's calculation returns. */
function respond(results: Record<string, () => Promise<BenefitCalculationPreview>>) {
  api.previewCalculation.mockImplementation((orderId: string) => results[orderId]());
}

const days = () => screen.getByLabelText<HTMLInputElement>(/权益使用天数/, { selector: 'input' });
const amount = () => screen.getByLabelText<HTMLInputElement>('退款金额（分）');
const selectOrder = (id: string) =>
  fireEvent.change(screen.getByLabelText('order'), { target: { value: id } });
// By text: computing accessible names for this page takes over a second per lookup.
const button = (name: string | RegExp) =>
  screen.getByText(name, { selector: 'button > span' }).closest('button')!;
const settle = () => act(() => new Promise((done) => setTimeout(done, 50)));
const openCreate = () => fireEvent.click(button(/登记退款/));
const save = () => fireEvent.click(button(/保\s*存/));
const apply = () => fireEvent.click(button('应用建议值'));

function mount() {
  const client = new QueryClient();
  render(
    <QueryClientProvider client={client}>
      <OrderRefundManagement />
    </QueryClientProvider>
  );
}

async function openEdit() {
  api.list.mockResolvedValue({
    data: [
      {
        id: 'refund-1',
        afterSaleCode: 'AS-1',
        orderId: 'a',
        benefitUsedDays: 28,
        refundAmount: 1000,
        status: 'PENDING',
      } as OrderRefund,
    ],
    total: 1,
  });
  mount();
  await screen.findByText('AS-1');
  fireEvent.click(document.querySelector('.anticon-edit')!.closest('button')!);
  await screen.findByText(/¥3289\.00/);
}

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
  vi.stubGlobal('matchMedia', () => ({
    matches: false,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  }));
  api.list.mockResolvedValue({ data: [], total: 0 });
  api.update.mockResolvedValue({});
  respond({ a: () => Promise.resolve(A), b: () => Promise.resolve(B) });
});

afterEach(() => vi.unstubAllGlobals());

describe('OrderRefundManagement benefit calculation', () => {
  it('keeps the result of the current order when the previous one responds late', async () => {
    const late = deferred<BenefitCalculationPreview>();
    respond({ a: () => late.promise, b: () => Promise.resolve(B) });
    mount();
    openCreate();
    selectOrder('a');
    await waitFor(() => expect(api.previewCalculation).toHaveBeenCalledWith('a'));
    selectOrder('b');
    await screen.findByText('¥59.40');

    late.resolve(A);
    await settle();

    expect(screen.queryByText('¥3289.00')).not.toBeInTheDocument();
    apply();
    await waitFor(() => expect(days()).toHaveValue('12'));
    expect(amount()).toHaveValue('5940');
  });

  it('ignores a result that arrives after the modal was closed and reopened', async () => {
    const late = deferred<BenefitCalculationPreview>();
    respond({ a: () => late.promise });
    mount();
    openCreate();
    selectOrder('a');
    await waitFor(() => expect(api.previewCalculation).toHaveBeenCalledWith('a'));
    fireEvent.click(button(/取\s*消/));
    await settle();
    openCreate();

    late.resolve(A);
    await settle();

    expect(screen.queryByText('¥3289.00')).not.toBeInTheDocument();
    expect(days()).toHaveValue('');
  });

  it('replaces the filled days and the applied amount when the order changes', async () => {
    mount();
    openCreate();
    selectOrder('a');
    await screen.findByText('¥3289.00');
    await waitFor(() => expect(days()).toHaveValue('30'));
    apply();
    expect(amount()).toHaveValue('328900');

    selectOrder('b');

    expect(amount()).toHaveValue('');
    await screen.findByText('¥59.40');
    await waitFor(() => expect(days()).toHaveValue('12'));
  });

  it('keeps manually entered days and amount when the order changes', async () => {
    mount();
    openCreate();
    selectOrder('a');
    await screen.findByText('¥3289.00');
    apply();
    fireEvent.change(days(), { target: { value: '25' } });
    fireEvent.change(amount(), { target: { value: '2000' } });

    selectOrder('b');
    await screen.findByText('¥59.40');

    expect(days()).toHaveValue('25');
    expect(amount()).toHaveValue('2000');
  });

  it('drops the previous result when the calculation fails, and can retry', async () => {
    respond({ a: () => Promise.resolve(A), b: () => Promise.reject(new Error('500')) });
    mount();
    openCreate();
    selectOrder('a');
    await screen.findByText('¥3289.00');

    selectOrder('b');
    await screen.findByText('权益测算失败，请重试或手动填写');

    expect(screen.queryByText('¥3289.00')).not.toBeInTheDocument();
    expect(screen.queryByText('应用建议值')).not.toBeInTheDocument();
    expect(days()).toHaveValue('');
    expect(api.previewCalculation).toHaveBeenCalledTimes(2);

    respond({ b: () => Promise.resolve(B) });
    fireEvent.click(button('重新测算'));
    await screen.findByText('¥59.40');
    await waitFor(() => expect(days()).toHaveValue('12'));
    expect(screen.queryByText('权益测算失败，请重试或手动填写')).not.toBeInTheDocument();
  });

  it('fills emptied days again when recalculating returns the same result', async () => {
    mount();
    openCreate();
    selectOrder('a');
    await screen.findByText('¥3289.00');
    fireEvent.change(days(), { target: { value: '' } });
    fireEvent.click(button('智能核算'));
    await waitFor(() => expect(days()).toHaveValue('30'));
  });

  it('keeps the saved days when editing, until the order changes', async () => {
    await openEdit();
    expect(days()).toHaveValue('28');
    selectOrder('b');
    await screen.findByText('¥59.40');
    await waitFor(() => expect(days()).toHaveValue('12'));
    expect(amount()).toHaveValue('1000');
  });

  it('does not save a changed order without days', async () => {
    respond({ a: () => Promise.resolve(A), b: () => Promise.reject(new Error('500')) });
    await openEdit();
    selectOrder('b');
    await screen.findByText('权益测算失败，请重试或手动填写');

    save();
    expect(await screen.findByText('更换订单后，请填写天数或重新核算')).toBeInTheDocument();
    expect(api.update).not.toHaveBeenCalled();

    fireEvent.change(days(), { target: { value: '10' } });
    save();
    await waitFor(() =>
      expect(api.update).toHaveBeenCalledWith(
        'refund-1',
        expect.objectContaining({ orderId: 'b', benefitUsedDays: 10 })
      )
    );
  });

  it('does not save a changed order after its applied amount was cleared', async () => {
    await openEdit();
    apply();
    selectOrder('b');
    await screen.findByText('¥59.40');
    await waitFor(() => expect(days()).toHaveValue('12'));
    expect(amount()).toHaveValue('');

    save();
    expect(await screen.findByText('更换订单后，请重新填写退款金额')).toBeInTheDocument();
    expect(api.update).not.toHaveBeenCalled();

    apply();
    save();
    await waitFor(() =>
      expect(api.update).toHaveBeenCalledWith(
        'refund-1',
        expect.objectContaining({ orderId: 'b', refundAmount: 5940, benefitUsedDays: 12 })
      )
    );
  });

  it('restores the saved values when going back to the saved order', async () => {
    await openEdit();
    apply();
    selectOrder('b');
    await screen.findByText('¥59.40');
    selectOrder('a');
    await screen.findByText('¥3289.00');

    expect(days()).toHaveValue('28');
    expect(amount()).toHaveValue('1000');
  });
});
