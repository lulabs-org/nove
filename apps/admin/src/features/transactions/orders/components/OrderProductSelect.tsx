import { useQuery } from '@tanstack/react-query';
import Select from 'antd/es/select';
import { useMemo, useState } from 'react';
import { useDebouncedValue } from '../../../../shared/hooks';
import { orderApi } from '../api/orderApi';
import type { OrderRelation } from '../types';
import { mergeOrderProductOptions } from './orderProductOptions';

interface OrderProductSelectProps {
  value?: string;
  onChange?: (value?: string) => void;
  initialProduct?: OrderRelation | null;
}

export function OrderProductSelect({ value, onChange, initialProduct }: OrderProductSelectProps) {
  const [search, setSearch] = useState('');
  const keyword = useDebouncedValue(search.trim());

  const productsQuery = useQuery({
    queryKey: ['order-product-options', keyword],
    queryFn: () => orderApi.searchProducts(keyword),
    staleTime: 30_000,
  });

  // Until the debounce ends, the results still belong to the previous keyword.
  const debouncing = search.trim() !== keyword;
  const searching = debouncing || productsQuery.isFetching;

  const options = useMemo(() => {
    if (debouncing) return [];
    // The selected product may not match a keyword, so only add it to the unfiltered list.
    return mergeOrderProductOptions(
      productsQuery.data?.items ?? [],
      keyword ? null : initialProduct
    );
  }, [debouncing, initialProduct, keyword, productsQuery.data?.items]);

  return (
    <Select
      allowClear
      // searchValue is controlled because antd does not call onSearch when selecting clears the input.
      showSearch={{ filterOption: false, searchValue: search, onSearch: setSearch }}
      value={value || undefined}
      options={options}
      placeholder="搜索产品名称或编号"
      loading={searching}
      notFoundContent={
        searching ? '搜索中...' : productsQuery.isError ? '产品加载失败' : '未找到匹配产品'
      }
      onChange={onChange}
    />
  );
}
