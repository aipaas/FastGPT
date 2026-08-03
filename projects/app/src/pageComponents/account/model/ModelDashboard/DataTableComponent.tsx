import React, { useMemo, useState } from 'react';
import { Table, TableContainer, Thead, Tbody, Tr, Th, Td, Button } from '@chakra-ui/react';
import { formatNumber } from '@fastgpt/global/common/math/tools';
import { useTranslation } from 'next-i18next';
import MyBox from '@fastgpt/web/components/common/MyBox';
import MyIcon from '@fastgpt/web/components/common/Icon';
import EmptyTip from '@fastgpt/web/components/common/EmptyTip';
import type { DashboardDataItemType } from '@/global/aiproxy/type';
import { useSystemStore } from '@/web/common/system/useSystemStore';
import { calculateModelPrice } from '@fastgpt/global/core/ai/pricing';
import type { ModelPriceTierType } from '@fastgpt/global/core/ai/model.schema';

export type DashboardDataEntry = {
  timestamp: number;
  summary: DashboardDataItemType[];
};

export type DataTableComponentProps = {
  data: DashboardDataEntry[];
  filterProps: {
    channelId?: string;
    model?: string;
  };
  channelList: {
    label: string;
    value: string;
  }[];
  modelPriceMap: Map<
    string,
    {
      inputPrice?: number;
      outputPrice?: number;
      charsPointsPrice?: number;
      priceTiers?: ModelPriceTierType[];
    }
  >;
  onViewDetail: (model: string) => void;
  isLLMModel: (model: string) => boolean;
};

type SortFieldType = 'totalCalls' | 'errorCalls' | 'totalCost' | 'cacheHitRate';

const DataTableComponent = ({
  data,
  filterProps,
  onViewDetail,
  channelList,
  modelPriceMap,
  isLLMModel
}: DataTableComponentProps) => {
  const { t } = useTranslation();
  const { feConfigs } = useSystemStore();
  const [sortField, setSortField] = useState<SortFieldType>('totalCalls');
  const [sortDirection, setSortDirection] = useState<'asc' | 'desc'>('desc');

  // Create a mapping from channel ID to channel name
  const channelIdToNameMap = useMemo(() => {
    const map = new Map<number, string>();
    channelList.forEach((channel) => {
      if (channel.value && channel.value !== '') {
        const channelId = parseInt(channel.value);
        if (!isNaN(channelId)) {
          map.set(channelId, channel.label);
        }
      }
    });
    return map;
  }, [channelList]);

  // display the channel column
  const showChannelColumn = !!filterProps.model;

  const tableData = useMemo(() => {
    if (data.length === 0) {
      return [];
    }

    const rows: {
      model: string;
      channelName?: string;
      totalCalls: number;
      errorCalls: number;
      totalCost: number;
      avgResponseTime: number;
      avgTtfb: number;
      cacheHitRate: number;
    }[] = [];

    if (showChannelColumn) {
      // When a specific model is selected, aggregate the data by channel_id
      const channelMap = new Map<
        string,
        {
          model: string;
          totalCalls: number;
          errorCalls: number;
          totalCost: number;
          totalResponseTime: number;
          totalTtfb: number;
          cacheHitCount: number;
          llmRequestCount: number;
        }
      >();

      data.forEach((dayData) => {
        const summary = dayData.summary;

        summary.forEach((item: DashboardDataItemType) => {
          const channelId = `${item.channel_id!}`;
          const existing = channelMap.get(channelId) || {
            model: item.model || '-',
            totalCalls: 0,
            errorCalls: 0,
            totalCost: 0,
            totalResponseTime: 0,
            totalTtfb: 0,
            cacheHitCount: 0,
            llmRequestCount: 0
          };

          existing.totalCalls += item.request_count || 0;
          existing.errorCalls += item.exception_count || 0;
          existing.totalResponseTime += item.total_time_milliseconds || 0;
          existing.totalTtfb += item.total_ttfb_milliseconds || 0;
          existing.cacheHitCount += item.cache_hit_count || 0;
          if (isLLMModel(item.model)) {
            existing.llmRequestCount += item.request_count || 0;
          }

          const modelPricing = modelPriceMap.get(item.model);
          if (modelPricing) {
            const inputTokens = item.input_tokens || 0;
            const outputTokens = item.output_tokens || 0;
            const { totalPoints } = calculateModelPrice({
              config: modelPricing,
              inputTokens,
              outputTokens
            });

            existing.totalCost += totalPoints;
          }

          channelMap.set(channelId, existing);
        });
      });

      channelMap.forEach((item, channelId) => {
        const successCalls = item.totalCalls - item.errorCalls;
        const cacheHitRate =
          item.llmRequestCount === 0 ? 0 : formatNumber(item.cacheHitCount / item.llmRequestCount);

        rows.push({
          channelName: channelIdToNameMap.get(parseInt(channelId)) || '',
          model: item.model,
          totalCalls: item.totalCalls,
          errorCalls: item.errorCalls,
          totalCost: Math.floor(item.totalCost),
          avgResponseTime: successCalls > 0 ? item.totalResponseTime / successCalls / 1000 : 0,
          avgTtfb: successCalls > 0 ? item.totalTtfb / successCalls / 1000 : 0,
          cacheHitRate
        });
      });
    } else {
      // When no specific model is selected, aggregate the data by the model.
      const modelMap = new Map<
        string,
        {
          totalCalls: number;
          errorCalls: number;
          totalCost: number;
          totalResponseTime: number;
          totalTtfb: number;
          cacheHitCount: number;
          llmRequestCount: number;
        }
      >();

      data.forEach((dayData) => {
        const summary = dayData.summary;

        summary.forEach((item: DashboardDataItemType) => {
          const modelName = item.model || '-';
          const existing = modelMap.get(modelName) || {
            totalCalls: 0,
            errorCalls: 0,
            totalCost: 0,
            totalResponseTime: 0,
            totalTtfb: 0,
            cacheHitCount: 0,
            llmRequestCount: 0
          };

          existing.totalCalls += item.request_count || 0;
          existing.errorCalls += item.exception_count || 0;
          existing.totalResponseTime += item.total_time_milliseconds || 0;
          existing.totalTtfb += item.total_ttfb_milliseconds || 0;
          existing.cacheHitCount += item.cache_hit_count || 0;
          if (isLLMModel(modelName)) {
            existing.llmRequestCount += item.request_count || 0;
          }

          const modelPricing = modelPriceMap.get(item.model);
          if (modelPricing) {
            const inputTokens = item.input_tokens || 0;
            const outputTokens = item.output_tokens || 0;
            const { totalPoints } = calculateModelPrice({
              config: modelPricing,
              inputTokens,
              outputTokens
            });

            existing.totalCost += totalPoints;
          }

          modelMap.set(modelName, existing);
        });
      });

      modelMap.forEach((item, modelName) => {
        const successCalls = item.totalCalls - item.errorCalls;
        const cacheHitRate =
          item.llmRequestCount === 0 ? 0 : formatNumber(item.cacheHitCount / item.llmRequestCount);
        rows.push({
          model: modelName,
          totalCalls: item.totalCalls,
          errorCalls: item.errorCalls,
          totalCost: Math.floor(item.totalCost),
          avgResponseTime: successCalls > 0 ? item.totalResponseTime / successCalls / 1000 : 0,
          avgTtfb: successCalls > 0 ? item.totalTtfb / successCalls / 1000 : 0,
          cacheHitRate
        });
      });
    }

    // sort
    if (sortField) {
      rows.sort((a, b) => {
        const aVal = a[sortField];
        const bVal = b[sortField];
        return sortDirection === 'desc' ? bVal - aVal : aVal - bVal;
      });
    }

    return rows;
  }, [
    data,
    showChannelColumn,
    sortField,
    modelPriceMap,
    channelIdToNameMap,
    sortDirection,
    isLLMModel
  ]);

  const handleSort = (field: SortFieldType) => {
    if (sortField === field) {
      // Toggle between desc and asc
      setSortDirection(sortDirection === 'desc' ? 'asc' : 'desc');
    } else {
      // Switch to new field, default to desc
      setSortField(field);
      setSortDirection('desc');
    }
  };

  const getSortIcon = (field: SortFieldType) => {
    if (sortField !== field) return null;
    return sortDirection === 'desc' ? '↓' : '↑';
  };

  return (
    <MyBox h={'100%'} data-testid="account-model-model-dashboard-data-table-component-box-1">
      <TableContainer
        fontSize={'sm'}
        data-testid="account-model-model-dashboard-data-table-component-table-con"
      >
        <Table data-testid="account-model-model-dashboard-data-table-component-table-1">
          <Thead data-testid="account-model-model-dashboard-data-table-component-thead-1">
            <Tr
              userSelect={'none'}
              data-testid="account-model-model-dashboard-data-table-component-tr-1"
            >
              <Th data-testid="account-model-model-dashboard-data-table-component-th-1">
                {t('account_model:dashboard_model')}
              </Th>
              {showChannelColumn && (
                <Th data-testid="account-model-model-dashboard-data-table-component-th-2">
                  {t('account_model:dashboard_channel')}
                </Th>
              )}
              <Th
                cursor="pointer"
                onClick={() => handleSort('totalCalls')}
                _hover={{ color: 'primary.600' }}
                data-testid="account-model-model-dashboard-data-table-component-th-3"
              >
                {t('account_model:total_call_volume')} {getSortIcon('totalCalls')}
              </Th>
              <Th
                cursor="pointer"
                onClick={() => handleSort('errorCalls')}
                _hover={{ color: 'primary.600' }}
                data-testid="account-model-model-dashboard-data-table-component-th-4"
              >
                {t('account_model:volunme_of_failed_calls')} {getSortIcon('errorCalls')}
              </Th>
              {feConfigs?.isPlus && (
                <Th
                  cursor="pointer"
                  onClick={() => handleSort('totalCost')}
                  _hover={{ color: 'primary.600' }}
                  data-testid="account-model-model-dashboard-data-table-component-th-5"
                >
                  {t('account_model:aipoint_usage')} {getSortIcon('totalCost')}
                </Th>
              )}
              <Th data-testid="account-model-model-dashboard-data-table-component-th-6">
                {t('account_model:avg_response_time')}
              </Th>
              <Th data-testid="account-model-model-dashboard-data-table-component-th-7">
                {t('account_model:avg_ttfb')}
              </Th>
              <Th
                cursor="pointer"
                onClick={() => handleSort('cacheHitRate')}
                _hover={{ color: 'primary.600' }}
                data-testid="account-model-model-dashboard-data-table-component-th-8"
              >
                {t('account_model:cache_hit_rate')} {getSortIcon('cacheHitRate')}
              </Th>
              <Th data-testid="account-model-model-dashboard-data-table-component-th-9"></Th>
            </Tr>
          </Thead>
          <Tbody data-testid="account-model-model-dashboard-data-table-component-tbody-1">
            {tableData.map((item, index) => (
              <Tr key={index} data-testid="account-model-model-dashboard-data-table-component-tr-2">
                <Td data-testid="account-model-model-dashboard-data-table-component-td-1">
                  {item.model}
                </Td>
                {showChannelColumn && (
                  <Td data-testid="account-model-model-dashboard-data-table-component-td-2">
                    {item.channelName}
                  </Td>
                )}
                <Td
                  color={'primary.700'}
                  data-testid="account-model-model-dashboard-data-table-component-td-3"
                >
                  {formatNumber(item.totalCalls).toLocaleString()}
                </Td>
                <Td
                  color={'red.700'}
                  data-testid="account-model-model-dashboard-data-table-component-td-4"
                >
                  {formatNumber(item.errorCalls)}
                </Td>
                {feConfigs?.isPlus && (
                  <Td data-testid="account-model-model-dashboard-data-table-component-td-5">
                    {formatNumber(item.totalCost).toLocaleString()}
                  </Td>
                )}
                <Td
                  color={item.avgResponseTime > 10 ? 'yellow.700' : ''}
                  data-testid="account-model-model-dashboard-data-table-component-td-6"
                >
                  {item.avgResponseTime > 0 ? `${item.avgResponseTime.toFixed(2)}` : '-'}
                </Td>
                <Td data-testid="account-model-model-dashboard-data-table-component-td-7">
                  {item.avgTtfb > 0 ? `${item.avgTtfb.toFixed(2)}` : '-'}
                </Td>
                <Td data-testid="account-model-model-dashboard-data-table-component-td-8">
                  {isLLMModel(item.model)
                    ? `${formatNumber(item.cacheHitRate).toLocaleString()}`
                    : '-'}
                </Td>
                <Td data-testid="account-model-model-dashboard-data-table-component-td-9">
                  <Button
                    leftIcon={
                      <MyIcon
                        name={'menu'}
                        w={'1rem'}
                        data-testid="account-model-model-dashboard-data-table-component-icon-1"
                      />
                    }
                    size={'sm'}
                    variant={'whiteBase'}
                    onClick={() => onViewDetail(item.model)}
                    data-testid="account-model-model-dashboard-data-table-component-btn-1"
                  >
                    {t('account_model:detail')}
                  </Button>
                </Td>
              </Tr>
            ))}
          </Tbody>
        </Table>
      </TableContainer>
      {tableData.length === 0 && (
        <EmptyTip
          text={t('account_model:dashboard_no_data')}
          data-testid="account-model-model-dashboard-data-table-component-empty-tip"
        />
      )}
    </MyBox>
  );
};

export default DataTableComponent;
