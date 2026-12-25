import { useQuery } from '@tanstack/react-query';
import Select from 'antd/es/select';
import Typography from 'antd/es/typography';
import { useEffect, useState } from 'react';
import { orderApi } from '../../orders/api/orderApi';
import type { RefundOrder } from '../types';

interface Props {
  value?: string;
  onChange?: (value?: string) => void;
  initialOrder?: RefundOrder | null;
}

type OrderOption = Pick<RefundOrder, 'id' | 'orderCode' | 'orderNumber'> & {
  productName?: string | null;
};

function label(order: OrderOption) {
  return `${order.orderCode} · ${order.orderNumber}${order.productName ? ` · ${order.productName}` : ''}`;
}

export function RefundOrderSelect({ value, onChange, initialOrder }: Props) {
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState('');
  const [keyword, setKeyword] = useState('');

  useEffect(() => {
    const timer = window.setTimeout(() => setKeyword(search.trim()), 300);
    return () => window.clearTimeout(timer);
  }, [search]);

  // No placeholderData: orders of the previous keyword must not be selectable under the new one.
  const results = useQuery({
    queryKey: ['refund-order-options', keyword],
    queryFn: () => orderApi.list({ page: 1, pageSize: 20, keyword }),
    enabled: open,
    staleTime: 30_000,
  });

  // Until the debounce ends, the results still belong to the previous keyword.
  const debouncing = search.trim() !== keyword;
  const searching = debouncing || results.isFetching;

  const orders = new Map<string, OrderOption>();
  if (!debouncing) {
    // The linked order may not match a keyword, so only add it to the unfiltered list.
    if (initialOrder && !keyword) orders.set(initialOrder.id, initialOrder);
    for (const order of results.data?.data ?? []) orders.set(order.id, order);
  }
  const options = [...orders.values()].map((order) => ({ value: order.id, label: label(order) }));

  const errorText = '订单加载失败';

  return (
    <Select
      showSearch
      allowClear
      filterOption={false}
      value={value || undefined}
      options={options}
      loading={searching}
      placeholder="搜索订单号或客户"
      notFoundContent={searching ? '搜索中…' : results.isError ? errorText : '未找到匹配订单'}
      popupRender={(menu) => (
        <>
          {menu}
          {/* notFoundContent is hidden while the linked order or cached orders are listed. */}
          {!searching && results.isError && options.length > 0 && (
            <Typography.Text type="danger" style={{ display: 'block', padding: '5px 12px' }}>
              {errorText}
            </Typography.Text>
          )}
        </>
      )}
      onOpenChange={setOpen}
      // Controlled, because antd does not call onSearch when selecting an option clears the input.
      searchValue={search}
      onSearch={setSearch}
      onChange={onChange}
    />
  );
}
