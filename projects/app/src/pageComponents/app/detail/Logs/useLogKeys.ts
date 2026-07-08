import { useMemo } from 'react';
import { useLocalStorageState } from 'ahooks';
import { useRequest } from '@fastgpt/web/hooks/useRequest';
import { getLogKeys } from '@/web/core/app/api/log';
import type { AppLogKeysType } from '@fastgpt/global/core/app/logs/type';
import { DefaultAssistantLogKey } from '@fastgpt/global/core/app/logs/constants';
import { isEqual } from 'lodash';

export const useLogKeys = (appId: string) => {
  const [logKeys = DefaultAssistantLogKey, setLogKeys] = useLocalStorageState<AppLogKeysType[]>(
    `app_assistant_log_keys_${appId}`,
    { defaultValue: DefaultAssistantLogKey }
  );

  const { runAsync: fetchLogKeys, data: teamLogKeys } = useRequest(
    async () => getLogKeys({ appId }),
    {
      manual: false,
      refreshDeps: [appId],
      onSuccess: (res) => {
        if (logKeys.length > 0) return;
        if (res.logKeys.length > 0) {
          setLogKeys(res.logKeys);
        } else {
          setLogKeys(DefaultAssistantLogKey);
        }
      }
    }
  );

  const showSyncPopover = useMemo(() => {
    const teamLogKeysList = (
      teamLogKeys?.logKeys?.length ? teamLogKeys?.logKeys : DefaultAssistantLogKey
    ).filter((item) => item.enable);
    const personalLogKeysList = logKeys.filter((item) => item.enable);
    return !isEqual(teamLogKeysList, personalLogKeysList);
  }, [teamLogKeys, logKeys]);

  return {
    logKeys,
    setLogKeys,
    fetchLogKeys,
    teamLogKeys,
    showSyncPopover
  };
};
