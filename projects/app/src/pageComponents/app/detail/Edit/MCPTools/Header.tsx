import { Box, Button, Flex } from '@chakra-ui/react';
import FolderPath from '@/components/common/folder/Path';
import { useTranslation } from 'next-i18next';
import { useRequest } from '@fastgpt/web/hooks/useRequest';
import { useContextSelector } from 'use-context-selector';
import { AppContext } from '../../context';
import { getAppFolderPath } from '@/web/core/app/api/app';
import { useCallback } from 'react';
import { useRouter } from 'next/router';
import { useSystemStore } from '@/web/common/system/useSystemStore';
import { type McpToolConfigType } from '@fastgpt/global/core/app/tool/mcpTool/type';
import { postUpdateMCPTools } from '@/web/core/app/api/mcpTools';
import { type StoreSecretValueType } from '@fastgpt/global/common/secret/type';
import type { ParentIdType } from '@fastgpt/global/common/parentFolder/type';

const Header = ({
  url,
  toolList,
  headerSecret
}: {
  url: string;
  toolList: McpToolConfigType[];
  headerSecret: StoreSecretValueType;
}) => {
  const { t } = useTranslation();
  const appId = useContextSelector(AppContext, (v) => v.appId);
  const router = useRouter();

  const { lastAppListRouteType } = useSystemStore();

  const { data: paths = [] } = useRequest(
    () => getAppFolderPath({ sourceId: appId, type: 'parent' }),
    {
      manual: false,
      refreshDeps: [appId]
    }
  );

  const onClickRoute = useCallback(
    (parentId: ParentIdType) => {
      router.push({
        pathname: '/dashboard/tool',
        query: {
          parentId: parentId || '',
          type: lastAppListRouteType
        }
      });
    },
    [router, lastAppListRouteType]
  );

  const { runAsync: saveMCPTools, loading: isSavingMCPTools } = useRequest(
    async () => {
      return await postUpdateMCPTools({ appId, url, toolList, headerSecret });
    },
    {
      successToast: t('common:update_success')
    }
  );

  return (
    <Box h={14} data-testid="app-detail-edit-mcptools-header-box-1">
      {/* {!isPc && (
        <Flex justifyContent={'center'} data-testid="app-detail-edit-mcptools-header-flex-1">
          <RouteTab  data-testid="app-detail-edit-mcptools-header-routetab-tab-1"/>
        </Flex>
      )} */}
      <Flex
        w={'full'}
        alignItems={'center'}
        position={'relative'}
        h={'full'}
        data-testid="app-detail-edit-mcptools-header-flex-2"
      >
        <Box flex={'1'} data-testid="app-detail-edit-mcptools-header-box-2">
          <FolderPath
            rootName={t('common:All')}
            paths={paths}
            hoverStyle={{ color: 'primary.600' }}
            onClick={onClickRoute}
            fontSize={'14px'}
            data-testid="app-detail-edit-mcptools-header-folder-path-1"
          />
        </Box>
        {/* {isPc && (
          <Box position={'absolute'} left={'50%'} transform={'translateX(-50%)'} data-testid="app-detail-edit-mcptools-header-box-3">
            <RouteTab  data-testid="app-detail-edit-mcptools-header-routetab-tab-2"/>
          </Box>
        )} */}
        <Button
          size={'sm'}
          isLoading={isSavingMCPTools}
          onClick={() => saveMCPTools()}
          data-testid="app-detail-edit-mcptools-header-btn-1"
        >
          {t('common:Save')}
        </Button>
      </Flex>
    </Box>
  );
};

export default Header;
