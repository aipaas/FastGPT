import React, { useEffect, useMemo, useState } from 'react';
import { Box, Flex, Skeleton } from '@chakra-ui/react';
import { formatNumber } from '@fastgpt/global/common/math/tools';
import { type NameType, type ValueType } from 'recharts/types/component/DefaultTooltipContent';
import type { TooltipProps } from 'recharts';
import { useTranslation } from 'next-i18next';

export type usageFormType = {
  date: string;
  totalPoints: number;
  inputTokens?: number;
  outputTokens?: number;
};

type RechartsComponents = {
  ResponsiveContainer: any;
  LineChart: any;
  Line: any;
  XAxis: any;
  YAxis: any;
  CartesianGrid: any;
  Tooltip: any;
};

const POINTS_COLOR = '#5E8FFF';
const TOTAL_TOKENS_COLOR = '#5E8FFF';
const INPUT_TOKENS_COLOR = '#38A169';
const OUTPUT_TOKENS_COLOR = '#D69E2E';

const CustomTooltip = ({ active, payload }: TooltipProps<ValueType, NameType>) => {
  const data = payload?.[0]?.payload as usageFormType;
  const { t } = useTranslation();
  if (active && data) {
    return (
      <Box
        bg={'white'}
        p={3}
        borderRadius={'md'}
        border={'0.5px solid'}
        borderColor={'myGray.200'}
        boxShadow={
          '0px 24px 48px -12px rgba(19, 51, 107, 0.20), 0px 0px 1px 0px rgba(19, 51, 107, 0.20)'
        }
        data-testid="account-usage-dashboard-chart-box-1"
      >
        <Box
          fontSize={'mini'}
          color={'myGray.600'}
          mb={3}
          data-testid="account-usage-dashboard-chart-box-2"
        >
          {data.date}
        </Box>
        <Flex alignItems={'center'} gap={2} data-testid="account-usage-dashboard-chart-flex-1">
          <Box
            w={2}
            h={2}
            borderRadius={'full'}
            bg={POINTS_COLOR}
            flexShrink={0}
            data-testid="account-usage-dashboard-chart-box-3"
          />
          <Box
            fontSize={'14px'}
            color={'myGray.600'}
            data-testid="account-usage-dashboard-chart-box-4"
          >
            {`${t('account_usage:points')}: ${formatNumber(data.totalPoints)}`}
          </Box>
        </Flex>
      </Box>
    );
  }
  return null;
};

const DashboardChart = ({
  totalPoints,
  totalUsage,
  totalInputTokens,
  totalOutputTokens
}: {
  totalPoints: usageFormType[];
  totalUsage: number;
  totalInputTokens: number;
  totalOutputTokens: number;
}) => {
  const { t } = useTranslation();
  const [recharts, setRecharts] = useState<RechartsComponents | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string>('');

  // 动态导入 recharts
  useEffect(() => {
    let mounted = true;

    import('recharts')
      .then((module) => {
        if (!mounted) return;

        setRecharts({
          ResponsiveContainer: module.ResponsiveContainer,
          LineChart: module.LineChart,
          Line: module.Line,
          XAxis: module.XAxis,
          YAxis: module.YAxis,
          CartesianGrid: module.CartesianGrid,
          Tooltip: module.Tooltip
        });
        setIsLoading(false);
      })
      .catch((error) => {
        console.error('Failed to load recharts:', error);
        setError(t('account_usage:chart_library_load_failed'));
        setIsLoading(false);
      });

    return () => {
      mounted = false;
    };
  }, []);

  const tokenChartData = useMemo(
    () =>
      totalPoints.map((d) => ({ ...d, totalTokens: (d.inputTokens || 0) + (d.outputTokens || 0) })),
    [totalPoints]
  );

  const formatTokenYAxis = (value: number): string => {
    if (value >= 1000000) return `${value / 1000000}M`;
    if (value >= 1000) return `${value / 1000}K`;
    return String(value);
  };

  // 加载状态
  if (isLoading) {
    return (
      <Box data-testid="account-usage-dashboard-chart-box-5">
        <Flex
          fontSize={'20px'}
          fontWeight={'medium'}
          my={6}
          data-testid="account-usage-dashboard-chart-flex-2"
        >
          <Box color={'black'} data-testid="account-usage-dashboard-chart-box-6">
            {t('account_usage:total_usage')}
          </Box>
          <Box color={'primary.600'} ml={2} data-testid="account-usage-dashboard-chart-box-7">
            {t('account_usage:usage_summary', {
              points: formatNumber(totalUsage),
              tokens: totalInputTokens + totalOutputTokens
            })}
          </Box>
        </Flex>
        <Flex
          mb={4}
          fontSize={'mini'}
          color={'myGray.500'}
          fontWeight={'medium'}
          data-testid="account-usage-dashboard-chart-flex-3"
        >
          {t('account_usage:points')}
        </Flex>
        <Skeleton
          height="424px"
          width="100%"
          borderRadius={'md'}
          data-testid="account-usage-dashboard-chart-skeleton-el-1"
        />
      </Box>
    );
  }

  // 错误状态
  if (error || !recharts) {
    return (
      <Box data-testid="account-usage-dashboard-chart-box-8">
        <Flex
          fontSize={'20px'}
          fontWeight={'medium'}
          my={6}
          data-testid="account-usage-dashboard-chart-flex-4"
        >
          <Box color={'black'} data-testid="account-usage-dashboard-chart-box-9">
            {t('account_usage:total_usage')}
          </Box>
          <Box color={'primary.600'} ml={2} data-testid="account-usage-dashboard-chart-box-10">
            {t('account_usage:usage_summary', {
              points: formatNumber(totalUsage),
              tokens: totalInputTokens + totalOutputTokens
            })}
          </Box>
        </Flex>
        <Box
          minH={'424px'}
          py={4}
          bg={'red.50'}
          borderRadius={'md'}
          p={3}
          data-testid="account-usage-dashboard-chart-box-11"
        >
          <Box color={'red.600'} fontSize={'sm'} data-testid="account-usage-dashboard-chart-box-12">
            {error || t('account_usage:chart_load_failed')}
          </Box>
        </Box>
      </Box>
    );
  }

  const { ResponsiveContainer, LineChart, Line, XAxis, YAxis, CartesianGrid, Tooltip } = recharts;

  return (
    <>
      <Flex
        fontSize={'20px'}
        fontWeight={'medium'}
        my={6}
        data-testid="account-usage-dashboard-chart-flex-5"
      >
        <Box color={'black'} data-testid="account-usage-dashboard-chart-box-13">
          {t('account_usage:total_usage')}
        </Box>
        <Box color={'primary.600'} ml={2} data-testid="account-usage-dashboard-chart-box-14">
          {t('account_usage:usage_summary', {
            points: formatNumber(totalUsage),
            tokens: totalInputTokens + totalOutputTokens
          })}
        </Box>
      </Flex>
      <Flex
        mb={4}
        fontSize={'mini'}
        color={'myGray.500'}
        fontWeight={'medium'}
        data-testid="account-usage-dashboard-chart-flex-6"
      >
        {t('account_usage:points')}
      </Flex>
      <ResponsiveContainer
        width="100%"
        height={424}
        data-testid="account-usage-dashboard-chart-resp-container-1"
      >
        <LineChart
          data={totalPoints}
          margin={{ top: 10, right: 30, left: -12, bottom: 0 }}
          data-testid="account-usage-dashboard-chart-linechart-chart-1"
        >
          <XAxis
            dataKey="date"
            padding={{ left: 40, right: 40 }}
            tickMargin={10}
            tickSize={0}
            tick={{ fontSize: '12px', color: '#667085', fontWeight: '500' }}
            data-testid="account-usage-dashboard-chart-x-axis-1"
          />
          <YAxis
            axisLine={false}
            tickSize={0}
            tickMargin={12}
            tick={{ fontSize: '12px', color: '#667085', fontWeight: '500' }}
            data-testid="account-usage-dashboard-chart-y-axis-1"
          />
          <CartesianGrid
            strokeDasharray="3 3"
            horizontal={true}
            vertical={false}
            data-testid="account-usage-dashboard-chart-cartesian-grid-1"
          />
          <Tooltip
            content={
              <CustomTooltip data-testid="account-usage-dashboard-chart-customtooltip-el-1" />
            }
            data-testid="account-usage-dashboard-chart-tooltip-1"
          />
          <Line
            type="monotone"
            dataKey="totalPoints"
            stroke={POINTS_COLOR}
            strokeWidth={2.5}
            dot={false}
            data-testid="account-usage-dashboard-chart-line-el-1"
          />
        </LineChart>
      </ResponsiveContainer>
      <Flex
        mb={4}
        mt={8}
        fontSize={'mini'}
        color={'myGray.500'}
        fontWeight={'medium'}
        data-testid="account-usage-dashboard-chart-flex-7"
      >
        {`Tokens`}
      </Flex>
      <ResponsiveContainer
        width="100%"
        height={300}
        data-testid="account-usage-dashboard-chart-resp-container-2"
      >
        <LineChart
          data={tokenChartData}
          margin={{ top: 10, right: 30, left: -12, bottom: 0 }}
          data-testid="account-usage-dashboard-chart-linechart-chart-2"
        >
          <XAxis
            dataKey="date"
            padding={{ left: 40, right: 40 }}
            tickMargin={10}
            tickSize={0}
            tick={{ fontSize: '12px', color: '#667085', fontWeight: '500' }}
            data-testid="account-usage-dashboard-chart-x-axis-2"
          />
          <YAxis
            axisLine={false}
            tickSize={0}
            tickMargin={12}
            tick={{ fontSize: '12px', color: '#667085', fontWeight: '500' }}
            tickFormatter={formatTokenYAxis}
            data-testid="account-usage-dashboard-chart-y-axis-2"
          />
          <CartesianGrid
            strokeDasharray="3 3"
            horizontal={true}
            vertical={false}
            data-testid="account-usage-dashboard-chart-cartesian-grid-2"
          />
          <Tooltip
            content={({ active, payload }: TooltipProps<ValueType, NameType>) => {
              const data = payload?.[0]?.payload as usageFormType;
              if (active && data) {
                const input = Number(data.inputTokens) || 0;
                const output = Number(data.outputTokens) || 0;
                return (
                  <Box
                    bg={'white'}
                    p={3}
                    borderRadius={'md'}
                    border={'0.5px solid'}
                    borderColor={'myGray.200'}
                    boxShadow={
                      '0px 24px 48px -12px rgba(19, 51, 107, 0.20), 0px 0px 1px 0px rgba(19, 51, 107, 0.20)'
                    }
                    data-testid="account-usage-dashboard-chart-box-15"
                  >
                    <Box
                      fontSize={'mini'}
                      color={'myGray.600'}
                      mb={3}
                      data-testid="account-usage-dashboard-chart-box-16"
                    >
                      {data.date}
                    </Box>
                    <Flex
                      alignItems={'center'}
                      gap={2}
                      mb={1}
                      data-testid="account-usage-dashboard-chart-flex-8"
                    >
                      <Box
                        w={2}
                        h={2}
                        borderRadius={'full'}
                        bg={TOTAL_TOKENS_COLOR}
                        flexShrink={0}
                        data-testid="account-usage-dashboard-chart-box-17"
                      />
                      <Box
                        fontSize={'14px'}
                        color={'myGray.600'}
                        data-testid="account-usage-dashboard-chart-box-18"
                      >
                        {`${t('account_usage:total_tokens')}: ${formatNumber(input + output)}`}
                      </Box>
                    </Flex>
                    <Flex
                      alignItems={'center'}
                      gap={2}
                      mb={1}
                      data-testid="account-usage-dashboard-chart-flex-9"
                    >
                      <Box
                        w={2}
                        h={2}
                        borderRadius={'full'}
                        bg={INPUT_TOKENS_COLOR}
                        flexShrink={0}
                        data-testid="account-usage-dashboard-chart-box-19"
                      />
                      <Box
                        fontSize={'12px'}
                        color={'myGray.600'}
                        data-testid="account-usage-dashboard-chart-box-20"
                      >
                        {`${t('account_usage:input_tokens')}: ${formatNumber(input)}`}
                      </Box>
                    </Flex>
                    <Flex
                      alignItems={'center'}
                      gap={2}
                      data-testid="account-usage-dashboard-chart-flex-10"
                    >
                      <Box
                        w={2}
                        h={2}
                        borderRadius={'full'}
                        bg={OUTPUT_TOKENS_COLOR}
                        flexShrink={0}
                        data-testid="account-usage-dashboard-chart-box-21"
                      />
                      <Box
                        fontSize={'12px'}
                        color={'myGray.600'}
                        data-testid="account-usage-dashboard-chart-box-22"
                      >
                        {`${t('account_usage:output_tokens')}: ${formatNumber(output)}`}
                      </Box>
                    </Flex>
                  </Box>
                );
              }
              return null;
            }}
          />
          <Line
            type="monotone"
            dataKey="totalTokens"
            name={t('account_usage:total_tokens')}
            stroke={TOTAL_TOKENS_COLOR}
            strokeWidth={2.5}
            dot={false}
            data-testid="account-usage-dashboard-chart-line-el-2"
          />
          <Line
            type="monotone"
            dataKey="inputTokens"
            name={t('account_usage:input_tokens')}
            stroke={INPUT_TOKENS_COLOR}
            strokeWidth={2}
            dot={false}
            data-testid="account-usage-dashboard-chart-line-el-3"
          />
          <Line
            type="monotone"
            dataKey="outputTokens"
            name={t('account_usage:output_tokens')}
            stroke={OUTPUT_TOKENS_COLOR}
            strokeWidth={2}
            dot={false}
            data-testid="account-usage-dashboard-chart-line-el-4"
          />
        </LineChart>
      </ResponsiveContainer>
    </>
  );
};

export default DashboardChart;
