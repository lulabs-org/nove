import { useQuery } from '@tanstack/react-query';
import Select from 'antd/es/select';
import { useMemo, useState } from 'react';
import { useDebouncedValue } from '../../../../shared/hooks';
import { orderApi } from '../api/orderApi';
import type { OrderRelation } from '../types';
import { mergeOrderChannelOptions } from './orderChannelOptions';

interface OrderChannelSelectProps {
  value?: number;
  onChange?: (value?: number) => void;
  initialChannel?: OrderRelation | null;
}

export function OrderChannelSelect({ value, onChange, initialChannel }: OrderChannelSelectProps) {
  const [search, setSearch] = useState('');
  const keyword = useDebouncedValue(search.trim());

  const channelsQuery = useQuery({
    queryKey: ['order-channel-options', keyword],
    queryFn: () => orderApi.searchChannels(keyword),
    staleTime: 30_000,
  });

  // Until the debounce ends, the results still belong to the previous keyword.
  const debouncing = search.trim() !== keyword;
  const searching = debouncing || channelsQuery.isFetching;

  const options = useMemo(() => {
    if (debouncing) return [];
    // The selected channel may not match a keyword, so only add it to the unfiltered list.
    return mergeOrderChannelOptions(
      channelsQuery.data?.items ?? [],
      keyword ? null : initialChannel
    );
  }, [debouncing, initialChannel, keyword, channelsQuery.data?.items]);

  return (
    <Select
      allowClear
      // searchValue is controlled because antd does not call onSearch when selecting clears the input.
      showSearch={{ filterOption: false, searchValue: search, onSearch: setSearch }}
      value={value ?? undefined}
      options={options}
      placeholder="搜索渠道名称或编码"
      loading={searching}
      notFoundContent={
        searching ? '搜索中...' : channelsQuery.isError ? '渠道加载失败' : '未找到匹配渠道'
      }
      onChange={onChange}
    />
  );
}
