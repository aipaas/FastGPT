import React from 'react';
import { Button, Flex } from '@chakra-ui/react';
import { useTranslation } from 'next-i18next';
import dayjs from 'dayjs';
import PopoverConfirm from '@fastgpt/web/components/common/MyPopover/PopoverConfirm';
import LogKeysConfigPopover from './LogKeysConfigPopover';
import SyncLogKeysPopover from './SyncLogKeysPopover';
import { useRequest } from '@fastgpt/web/hooks/useRequest';
import { downloadFetch } from '@/web/common/system/utils';
import { AppLogKeysEnumMap, DefaultAssistantLogKey } from '@fastgpt/global/core/app/logs/constants';
import { ChatSourceMap } from '@fastgpt/global/core/chat/constants';
import type { AppLogKeysType } from '@fastgpt/global/core/app/logs/type';
import type { SetState } from 'ahooks/lib/createUseStorageState';
import type { getLogKeysResponseType } from '@fastgpt/global/openapi/core/app/log/api';
import type { LogFiltersType } from '../ConversationLogs/LogFilters';

interface LogActionsBarProps {
  appId: string;
  appName: string;
  logKeys: AppLogKeysType[];
  setLogKeys: (value: SetState<AppLogKeysType[]>) => void;
  showSyncPopover: boolean;
  teamLogKeys: getLogKeysResponseType | undefined;
  fetchLogKeys: () => Promise<getLogKeysResponseType>;
  logFilters: LogFiltersType | null;
  exportTotal: number;
  isAssistant?: boolean;
}

const LogActionsBar: React.FC<LogActionsBarProps> = ({
  appId,
  appName,
  logKeys,
  setLogKeys,
  showSyncPopover,
  teamLogKeys,
  fetchLogKeys,
  logFilters,
  exportTotal,
  isAssistant = false
}) => {
  const { t } = useTranslation();

  const { runAsync: handleExportLogs } = useRequest(
    async () => {
      if (!logFilters) return;

      const enabledKeys = logFilters.logKeys.filter((item) => item.enable).map((item) => item.key);
      const headerTitle = enabledKeys.map((k) => t(AppLogKeysEnumMap[k])).join(',');

      await downloadFetch({
        url: '/api/core/app/logs/exportLogs',
        filename: t('app:export_log_filename', { name: appName }),
        body: {
          appId,
          dateStart: dayjs(logFilters.dateRange.from || new Date()).format(),
          dateEnd: dayjs(logFilters.dateRange.to || new Date()).format(),
          sources: logFilters.isSelectAllSource ? undefined : logFilters.chatSources,
          tmbIds: logFilters.isSelectAllTmb ? undefined : logFilters.selectTmbIds,
          chatSearch: logFilters.chatSearch,
          feedbackFilter: logFilters.isSelectAllFeedback ? undefined : logFilters.feedbackFilters,
          title: `${headerTitle},${t('app:logs_keys_chatDetails')}`,
          logKeys: enabledKeys,
          sourcesMap: Object.fromEntries(
            Object.entries(ChatSourceMap).map(([key, config]) => [
              key,
              { label: t(config.name as any) }
            ])
          )
        }
      });
    },
    { errorToast: t('app:export_failed') }
  );

  return (
    <Flex alignItems={'center'} gap={2} data-testid="app-detail-logs-log-actions-bar-flex-1">
      {showSyncPopover && (
        <SyncLogKeysPopover
          appId={appId}
          logKeys={logKeys}
          setLogKeys={setLogKeys}
          teamLogKeys={teamLogKeys?.logKeys?.length ? teamLogKeys?.logKeys : DefaultAssistantLogKey}
          fetchLogKeys={fetchLogKeys}
          data-testid="app-detail-logs-log-actions-bar-synclogkeyspopover-popover-1"
        />
      )}
      <LogKeysConfigPopover
        logKeysList={logKeys}
        setLogKeysList={setLogKeys}
        isAssistant={isAssistant}
        data-testid="app-detail-logs-log-actions-bar-logkeysconfigpopover-popover"
      />
      <PopoverConfirm
        Trigger={
          <Button
            h="36px"
            rounded="4px"
            variant={'whiteBase'}
            data-testid="app-detail-logs-log-actions-bar-button-el-1"
          >
            {t('common:Export')}
          </Button>
        }
        showCancel
        content={t('app:logs_export_confirm_tip', { total: exportTotal })}
        onConfirm={handleExportLogs}
        data-testid="app-detail-logs-log-actions-bar-tcommon-export-popover"
      />
    </Flex>
  );
};

export default React.memo(LogActionsBar);
