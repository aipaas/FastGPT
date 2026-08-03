import React, { useState, useCallback, useEffect } from 'react';
import { Flex, Box } from '@chakra-ui/react';
import { useContextSelector } from 'use-context-selector';
import { AppContext } from '../context';
import LogFilters, { type LogFiltersType } from '../ConversationLogs/LogFilters';
import LogList from '../ConversationLogs/LogList';
import LogActionsBar from './LogActionsBar';
import { useLogKeys } from './useLogKeys';

const Logs = () => {
  const appId = useContextSelector(AppContext, (v) => v.appId);
  const appDetail = useContextSelector(AppContext, (v) => v.appDetail);
  const [logFilters, setLogFilters] = useState<LogFiltersType | null>(null);
  const [refreshKey, setRefreshKey] = useState(0);
  const [exportTotal, setExportTotal] = useState<number>(0);

  const { logKeys, setLogKeys, fetchLogKeys, teamLogKeys, showSyncPopover } = useLogKeys(appId);

  const handleLogFiltersChange = useCallback((filters: LogFiltersType) => {
    setLogFilters(filters);
  }, []);

  useEffect(() => {
    const onVisibility = () => {
      if (document.visibilityState === 'visible') {
        setRefreshKey((k) => k + 1);
      }
    };
    document.addEventListener('visibilitychange', onVisibility);
    return () => document.removeEventListener('visibilitychange', onVisibility);
  }, []);

  return (
    <Flex
      flexDirection={'column'}
      h={'full'}
      bg={'white'}
      borderRadius={'8px'}
      data-testid="app-detail-logs-index-flex-1"
    >
      <Box px={4} pt={4} data-testid="app-detail-logs-index-box-1">
        <Flex
          alignItems={'center'}
          gap={2}
          justifyContent={'space-between'}
          data-testid="app-detail-logs-index-flex-2"
        >
          <LogFilters
            onFiltersChange={handleLogFiltersChange}
            logKeys={logKeys}
            data-testid="app-detail-logs-index-logfilters-el-1"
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
            data-testid="app-detail-logs-index-logactionsbar-el-1"
          />
        </Flex>
      </Box>
      <Box
        flex={'1 0 0'}
        h={0}
        my={4}
        bg={'white'}
        px={4}
        data-testid="app-detail-logs-index-box-2"
      >
        <LogList
          filters={logFilters}
          onTotalChange={setExportTotal}
          refreshKey={refreshKey}
          data-testid="app-detail-logs-index-loglist-list-1"
        />
      </Box>
    </Flex>
  );
};

export default React.memo(Logs);
