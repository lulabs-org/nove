import { useQuery } from '@tanstack/react-query';
import Select from 'antd/es/select';
import { useState } from 'react';
import { useDebouncedValue } from '../../../../shared/hooks';
import { orderRefundApi } from '../api/orderRefundApi';

interface Props {
  value?: string;
  onChange?: (value: string) => void;
  excludeId?: string;
}

export function ParentRefundSelect({ value, onChange, excludeId }: Props) {
  const [search, setSearch] = useState('');
  const keyword = useDebouncedValue(search.trim());

  const results = useQuery({
    queryKey: ['parent-refund-options', keyword],
    queryFn: () => orderRefundApi.list({ page: 1, pageSize: 20, keyword }),
    staleTime: 30_000,
  });
  const selected = useQuery({
    queryKey: ['parent-refund-detail', value],
    queryFn: () => orderRefundApi.get(value!),
    enabled: !!value && value !== excludeId,
    staleTime: 30_000,
  });

  // Until the debounce ends, the results still belong to the previous keyword.
  const debouncing = search.trim() !== keyword;
  const searching = debouncing || results.isFetching;

  const records = new Map(
    (debouncing ? [] : (results.data?.data ?? [])).map((record) => [record.id, record])
  );
  // The selected record may not match a keyword, so only add it to the unfiltered list.
  const showSelected = !debouncing && !keyword;
  if (showSelected && selected.data) records.set(selected.data.id, selected.data);
  if (excludeId) records.delete(excludeId);
  const options = [...records.values()].map((record) => ({
    value: record.id,
    label: [record.afterSaleCode, record.applicantName, record.order?.orderNumber]
      .filter(Boolean)
      .join(' · '),
  }));
  if (showSelected && value && value !== excludeId && !records.has(value)) {
    options.push({
      value,
      label: selected.isError ? '关联退款记录加载失败' : '正在加载关联退款记录…',
    });
  }

  return (
    <Select
      // searchValue is controlled because antd does not call onSearch when selecting clears the input.
      showSearch={{ filterOption: false, searchValue: search, onSearch: setSearch }}
      value={value || undefined}
      options={options}
      placeholder="搜索售后编号、订单号或申请人"
      loading={searching || selected.isFetching}
      notFoundContent={
        searching ? '搜索中…' : results.isError ? '退款记录加载失败' : '未找到匹配退款记录'
      }
      onChange={onChange}
    />
  );
}
