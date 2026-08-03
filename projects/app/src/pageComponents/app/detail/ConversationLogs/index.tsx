/**
 * @file 对话日志主组件
 * @description 智能客服应用的对话日志管理页面，包含日志列表和优化记录两个子Tab
 */
import React, { useState, useCallback, useMemo, useEffect } from 'react';
import { Flex, Box, Button } from '@chakra-ui/react';
import { useTranslation } from 'next-i18next';
import { format } from 'date-fns';
import LogList from './LogList';
import OptimizeRecords from './OptimizeRecords';
import DateRangePicker from '@fastgpt/web/components/common/DateRangePicker';
import LogFilters, { type LogFiltersType } from './LogFilters';
import type { DateRangeType } from '@fastgpt/web/components/common/DateRangePicker';
import { useContextSelector } from 'use-context-selector';
import { AppContext } from '../context';
import { useRequest } from '@fastgpt/web/hooks/useRequest';
import { exportChatCorrectionRecords } from '@/web/core/app/api/log';
import MyTooltip from '@fastgpt/web/components/common/MyTooltip';
import FillRowTabs from '@fastgpt/web/components/common/Tabs/FillRowTabs';
import LogActionsBar from '../Logs/LogActionsBar';
import { useLogKeys } from '../Logs/useLogKeys';

type SubTabType = 'list' | 'optimize';

const ConversationLogs = () => {
  const { t } = useTranslation();
  const [subTab, setSubTab] = useState<SubTabType>('list');
  const [refreshKey, setRefreshKey] = useState(0);
  const [dateRange, setDateRange] = useState<DateRangeType>(() => {
    const now = new Date();
    const fromDate = new Date(now);
    fromDate.setDate(now.getDate() - 30);
    fromDate.setHours(0, 0, 0, 0);

    const toDate = new Date(now);
    toDate.setHours(23, 59, 59, 999);

    return {
      from: fromDate,
      to: toDate
    };
  });
  const appId = useContextSelector(AppContext, (v) => v.appId);
  const appDetail = useContextSelector(AppContext, (v) => v.appDetail);

  // 日志筛选条件
  const [logFilters, setLogFilters] = useState<LogFiltersType | null>(null);

  // 浏览器标签页切回时自动刷新当前子 tab
  useEffect(() => {
    const onVisibility = () => {
      if (document.visibilityState === 'visible') {
        setRefreshKey((k) => k + 1);
      }
    };
    document.addEventListener('visibilitychange', onVisibility);
    return () => document.removeEventListener('visibilitychange', onVisibility);
  }, []);

  // 导出相关状态
  const [exportTotal, setExportTotal] = useState<number>(0);

  // 处理日志筛选条件变化
  const handleLogFiltersChange = useCallback((filters: LogFiltersType) => {
    setLogFilters(filters);
  }, []);

  const { logKeys, setLogKeys, fetchLogKeys, teamLogKeys, showSyncPopover } = useLogKeys(appId);

  const { runAsync: handleExport, loading: isExporting } = useRequest(
    async () => {
      await exportChatCorrectionRecords({
        appId,
        startTime: dateRange.from,
        endTime: dateRange.to,
        colHeaders: [
          t('app:Correction_Question_Label'),
          t('app:Correction_Answer_Label'),
          t('app:optimize_records_col_indexes')
        ],
        filename: `${appDetail.name}-${t('app:optimize_records')}-${format(new Date(), 'yyyyMMdd_HHmmss')}.xlsx`
      });
    },
    { errorToast: t('app:fetch_optimize_records_error') }
  );

  // 处理日期范围确认
  const handleDateRangeConfirm = useCallback((newDateRange: DateRangeType) => {
    setDateRange(newDateRange);
  }, []);

  const SubTabHeader = useMemo(() => {
    return (
      <Flex
        gap={2}
        pt={4}
        alignItems={'center'}
        justifyContent={'space-between'}
        data-testid="app-detail-conversation-logs-index-flex-1"
      >
        <FillRowTabs
          list={[
            { label: t('app:log_detail'), value: 'list' as SubTabType },
            { label: t('app:optimize_records'), value: 'optimize' as SubTabType }
          ]}
          h={'36px'}
          value={subTab}
          onChange={(val) => setSubTab(val)}
          data-testid="app-detail-conversation-logs-index-row-tabs-1"
        />

        {subTab === 'optimize' && (
          <Flex gap={2} alignItems="center" data-testid="app-detail-conversation-logs-index-flex-2">
            <DateRangePicker
              dateRange={dateRange}
              onSuccess={handleDateRangeConfirm}
              bg={'myGray.25'}
              h={'36px'}
              w={'223px'}
              flex={'0 1 300px'}
              rounded={'8px'}
              borderColor={'myGray.200'}
              _hover={{
                borderColor: 'primary.300'
              }}
              data-testid="app-detail-conversation-logs-index-daterangepicker-el-1"
            />
            <MyTooltip
              label={t('app:export_optimize_records_tip')}
              data-testid="app-detail-conversation-logs-index-tooltip-1"
            >
              <Button
                h={'36px'}
                variant="whiteBase"
                isLoading={isExporting}
                onClick={handleExport}
                data-testid="app-detail-conversation-logs-index-export-btn"
              >
                {t('common:Export')}
              </Button>
            </MyTooltip>
          </Flex>
        )}
        {subTab === 'list' && (
          <Flex
            alignItems={'center'}
            gap={2}
            data-testid="app-detail-conversation-logs-index-flex-3"
          >
            <LogFilters
              onFiltersChange={handleLogFiltersChange}
              logKeys={logKeys}
              data-testid="app-detail-conversation-logs-index-logfilters-el-1"
            />
            <LogActionsBar
              appId={appId}
              appName={appDetail.name}
              logKeys={logKeys}
              setLogKeys={setLogKeys}
              showSyncPopover={showSyncPopover}
              teamLogKeys={teamLogKeys}
              fetchLogKeys={fetchLogKeys}
              logFilters={logFilters}
              exportTotal={exportTotal}
              isAssistant={true}
              data-testid="app-detail-conversation-logs-index-logactionsbar-el-1"
            />
          </Flex>
        )}
      </Flex>
    );
  }, [
    subTab,
    t,
    dateRange,
    handleDateRangeConfirm,
    appId,
    handleLogFiltersChange,
    handleExport,
    isExporting,
    exportTotal,
    logFilters,
    logKeys,
    setLogKeys,
    showSyncPopover,
    teamLogKeys,
    fetchLogKeys,
    appDetail.name
  ]);

  return (
    <Flex
      flexDirection={'column'}
      h={'full'}
      bg={'white'}
      borderRadius={'8px'}
      data-testid="app-detail-conversation-logs-index-flex-4"
    >
      <Box px={4} data-testid="app-detail-conversation-logs-index-box-1">
        {SubTabHeader}
      </Box>
      <Box
        flex={'1 0 0'}
        h={0}
        my={4}
        bg={'white'}
        px={4}
        data-testid="app-detail-conversation-logs-index-box-2"
      >
        {subTab === 'list' && (
          <LogList
            filters={logFilters}
            onTotalChange={setExportTotal}
            refreshKey={refreshKey}
            data-testid="app-detail-conversation-logs-index-loglist-list-1"
          />
        )}
        {subTab === 'optimize' && (
          <OptimizeRecords
            dateRange={dateRange}
            refreshKey={refreshKey}
            data-testid="app-detail-conversation-logs-index-optimizerecords-el-1"
          />
        )}
      </Box>
    </Flex>
  );
};

export default React.memo(ConversationLogs);
