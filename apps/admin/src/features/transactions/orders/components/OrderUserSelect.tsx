import { useQuery } from '@tanstack/react-query';
import Select from 'antd/es/select';
import { useMemo, useState } from 'react';
import { useDebouncedValue } from '../../../../shared/hooks';
import { mutator } from '../../../../shared/lib/api/mutator';
import { orderApi } from '../api/orderApi';
import type { OrderRelation, OrderUserOption } from '../types';
import { mergeOrderUserOptions } from './orderUserOptions';

interface OrderUserSelectProps {
  value?: string;
  onChange?: (value?: string) => void;
  initialUser?: OrderRelation | null;
  placeholder: string;
}

export function OrderUserSelect({
  value,
  onChange,
  initialUser,
  placeholder,
}: OrderUserSelectProps) {
  const [search, setSearch] = useState('');
  const keyword = useDebouncedValue(search.trim());

  const usersQuery = useQuery({
    queryKey: ['order-user-options', keyword],
    queryFn: () => orderApi.searchUsers(keyword),
    staleTime: 30_000,
  });

  const singleUserQuery = useQuery({
    queryKey: ['order-user-single', value],
    queryFn: () => mutator<OrderUserOption>({ url: `/admin/users/${value}`, method: 'GET' }),
    enabled: Boolean(value && !usersQuery.data?.items?.some((u) => u.id === value)),
    staleTime: 60_000,
  });

  // Until the debounce ends, the results still belong to the previous keyword.
  const debouncing = search.trim() !== keyword;
  const searching = debouncing || usersQuery.isFetching;

  const options = useMemo(() => {
    if (debouncing) return [];
    const items = [...(usersQuery.data?.items ?? [])];
    // The selected user may not match a keyword, so only add it to the unfiltered list.
    if (keyword) return mergeOrderUserOptions(items);
    if (singleUserQuery.data && !items.some((u) => u.id === singleUserQuery.data?.id)) {
      items.unshift(singleUserQuery.data);
    }
    return mergeOrderUserOptions(items, initialUser);
  }, [debouncing, initialUser, keyword, usersQuery.data?.items, singleUserQuery.data]);

  return (
    <Select
      allowClear
      // searchValue is controlled because antd does not call onSearch when selecting clears the input.
      showSearch={{ filterOption: false, searchValue: search, onSearch: setSearch }}
      value={value || undefined}
      options={options}
      placeholder={placeholder}
      loading={searching}
      notFoundContent={
        searching ? '搜索中...' : usersQuery.isError ? '用户加载失败' : '未找到匹配用户'
      }
      onChange={onChange}
    />
  );
}
