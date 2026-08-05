import MyPopover from '@fastgpt/web/components/common/MyPopover';
import { Box, Button, Flex } from '@chakra-ui/react';
import MyIcon from '@fastgpt/web/components/common/Icon';
import { useTranslation } from 'next-i18next';
import React from 'react';
import { useRequest } from '@fastgpt/web/hooks/useRequest';
import { updateLogKeys } from '@/web/core/app/api/log';
import type { AppLogKeysType } from '@fastgpt/global/core/app/logs/type';
import type {
  getLogKeysResponseType,
  updateLogKeysBody
} from '@fastgpt/global/openapi/core/app/log/api';
import type { SetState } from 'ahooks/lib/createUseStorageState';

const SyncLogKeysPopover = ({
  logKeys,
  setLogKeys,
  teamLogKeys,
  fetchLogKeys,
  appId
}: {
  logKeys: AppLogKeysType[];
  setLogKeys: (value: SetState<AppLogKeysType[]>) => void;
  teamLogKeys: AppLogKeysType[];
  fetchLogKeys: () => Promise<getLogKeysResponseType>;
  appId: string;
}) => {
  const { t } = useTranslation();

  const { runAsync: updateList, loading: updateLoading } = useRequest(
    async (data: updateLogKeysBody) => {
      await updateLogKeys(data);
    },
    {
      manual: true,
      onSuccess: async () => {
        await fetchLogKeys();
      }
    }
  );

  return (
    <MyPopover
      placement="bottom-end"
      w={'300px'}
      closeOnBlur={true}
      trigger="click"
      Trigger={
        <Flex
          alignItems={'center'}
          cursor={'pointer'}
          data-testid="app-detail-logs-sync-log-keys-popover-flex-1"
        >
          <MyIcon
            name="common/warn"
            w={4}
            color={'yellow.500'}
            data-testid="app-detail-logs-sync-log-keys-popover-commonwarn-icon"
          />
        </Flex>
      }
    >
      {({ onClose }) => {
        return (
          <Box p={4} data-testid="app-detail-logs-sync-log-keys-popover-box-1">
            <Box mb={4} data-testid="app-detail-logs-sync-log-keys-popover-box-2">
              {t('app:sync_log_keys_popover_text')}
            </Box>

            <Flex
              justifyContent={'end'}
              gap={2}
              data-testid="app-detail-logs-sync-log-keys-popover-flex-2"
            >
              <Button
                variant={'outline'}
                size={'sm'}
                onClick={() => {
                  setLogKeys(teamLogKeys);
                  onClose();
                }}
                data-testid="app-detail-logs-sync-log-keys-popover-btn-1"
              >
                {t('app:sync_team_app_log_keys')}
              </Button>
              <Button
                size={'sm'}
                isLoading={updateLoading}
                onClick={async () => {
                  await updateList({
                    appId: appId,
                    logKeys
                  });
                  onClose();
                }}
                data-testid="app-detail-logs-sync-log-keys-popover-async-btn"
              >
                {t('app:save_team_app_log_keys')}
              </Button>
            </Flex>
          </Box>
        );
      }}
    </MyPopover>
  );
};

export default SyncLogKeysPopover;
