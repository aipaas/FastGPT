import type { Dispatch, SetStateAction } from 'react';
import React from 'react';
import { Box, Flex, IconButton, Input, InputGroup, InputLeftElement } from '@chakra-ui/react';
import FillRowTabs from '@fastgpt/web/components/common/Tabs/FillRowTabs';
import MyIcon from '@fastgpt/web/components/common/Icon';
import { useTranslation } from 'next-i18next';
import { useSystemStore } from '@/web/common/system/useSystemStore';
import { useRouter } from 'next/router';
import { useRequest } from '@fastgpt/web/hooks/useRequest';
import { getAppToolPaths } from '@/web/core/app/api/tool';
import { getAppFolderPath } from '@/web/core/app/api/app';
import FolderPath from '@/components/common/folder/Path';
import type { ParentIdType } from '@fastgpt/global/common/parentFolder/type';
import ToolTagFilterBox from '@fastgpt/web/components/core/plugin/tool/TagFilterBox';
import type { SystemPluginToolTagType } from '@fastgpt/global/core/plugin/type';

export enum TemplateTypeEnum {
  'basic' = 'basic',
  'systemTools' = 'systemTools',
  'myTools' = 'myTools',
  'agent' = 'agent'
}

export type NodeTemplateListHeaderProps = {
  onClose?: () => void;
  isPopover?: boolean;
  templateType: TemplateTypeEnum;
  parentId: ParentIdType;
  searchKey: string;
  setSearchKey: Dispatch<SetStateAction<string>>;
  onUpdateTemplateType: (type: TemplateTypeEnum) => void;
  onUpdateParentId: (parentId: ParentIdType) => void;

  selectedTagIds: string[];
  setSelectedTagIds: (e: string[]) => any;
  toolTags: SystemPluginToolTagType[];
};

const NodeTemplateListHeader = ({
  onClose,
  isPopover = false,
  templateType,
  parentId,
  searchKey,
  setSearchKey,
  onUpdateTemplateType,
  onUpdateParentId,
  selectedTagIds,
  setSelectedTagIds,
  toolTags
}: NodeTemplateListHeaderProps) => {
  const { t } = useTranslation();
  const { feConfigs } = useSystemStore();
  const router = useRouter();

  // Get paths
  const { data: paths = [] } = useRequest(
    () => {
      if (templateType === TemplateTypeEnum.systemTools)
        return getAppToolPaths({ sourceId: parentId, type: 'current' });
      return getAppFolderPath({ sourceId: parentId, type: 'current' });
    },
    {
      manual: false,
      refreshDeps: [parentId]
    }
  );

  const showToolTag =
    templateType === TemplateTypeEnum.systemTools &&
    selectedTagIds !== undefined &&
    setSelectedTagIds;

  return (
    <Box
      px={'5'}
      mb={showToolTag ? 0.5 : 2}
      whiteSpace={'nowrap'}
      overflow={'hidden'}
      data-testid="app-detail-workflow-components-flow-components-node-template"
    >
      {/* Tabs */}
      <Flex
        flex={'1 0 0'}
        alignItems={'center'}
        gap={2}
        data-testid="app-detail-workflow-components-flow-components-node-tem-2"
      >
        <Box flex={'1 0 0'} data-testid="app-detail-workflow-components-flow-components-node-tem-3">
          <FillRowTabs<TemplateTypeEnum>
            list={[
              {
                icon: 'core/modules/basicNode',
                label: t('common:core.module.template.Basic Node'),
                value: TemplateTypeEnum.basic
              },
              {
                icon: 'common/app',
                label: t('app:core.module.template.System Tools'),
                value: TemplateTypeEnum.systemTools
              },
              {
                icon: 'core/app/type/plugin',
                label: t('common:navbar.Tools'),
                value: TemplateTypeEnum.myTools
              },
              {
                icon: 'core/chat/sidebar/star',
                label: t('common:App'),
                value: TemplateTypeEnum.agent
              }
            ]}
            width={'100%'}
            px={1}
            py={isPopover ? '3px' : '5px'}
            iconGap={1}
            {...(isPopover
              ? {
                  iconSize: '14px',
                  labelSize: '12.8px'
                }
              : {})}
            value={templateType}
            onChange={(e) => {
              onUpdateTemplateType(e);
            }}
          />
        </Box>
        {/* close icon */}
        {!isPopover && (
          <IconButton
            size={'sm'}
            icon={
              <MyIcon
                name={'common/backFill'}
                w={'14px'}
                color={'myGray.600'}
                data-testid="app-detail-workflow-components-flow-components-node-tem-4"
              />
            }
            bg={'myGray.100'}
            _hover={{
              bg: 'myGray.200',
              '& svg': {
                color: 'primary.600'
              }
            }}
            variant={'grayBase'}
            aria-label={''}
            onClick={onClose}
            data-testid="app-detail-workflow-components-flow-components-node-tem-5"
          />
        )}
      </Flex>
      {/* Search */}
      {templateType !== TemplateTypeEnum.basic && (
        <Flex
          mt={2}
          alignItems={'center'}
          h={isPopover ? 8 : 10}
          data-testid="app-detail-workflow-components-flow-components-node-tem-6"
        >
          <InputGroup
            h={'full'}
            data-testid="app-detail-workflow-components-flow-components-node-tem-7"
          >
            <InputLeftElement
              h={'full'}
              alignItems={'center'}
              display={'flex'}
              data-testid="app-detail-workflow-components-flow-components-node-tem-8"
            >
              <MyIcon
                name={'common/searchLight'}
                w={'16px'}
                color={'myGray.500'}
                ml={3}
                data-testid="app-detail-workflow-components-flow-components-node-tem-9"
              />
            </InputLeftElement>
            <Input
              h={'full'}
              bg={'myGray.50'}
              placeholder={
                templateType === TemplateTypeEnum.systemTools
                  ? t('common:search_tool')
                  : t('common:plugin.Search_app')
              }
              value={searchKey}
              onChange={(e) => setSearchKey(e.target.value)}
              data-testid="app-detail-workflow-components-flow-components-node-tem-10"
            />
          </InputGroup>
          <Box flex={1} data-testid="app-detail-workflow-components-flow-components-node-tem-11" />
          {!isPopover &&
            (templateType === TemplateTypeEnum.myTools ||
              templateType === TemplateTypeEnum.agent) && (
              <Flex
                alignItems={'center'}
                cursor={'pointer'}
                _hover={{
                  color: 'primary.600'
                }}
                fontSize={'sm'}
                onClick={() => {
                  if (templateType === TemplateTypeEnum.myTools) {
                    router.push('/dashboard/tool');
                  } else {
                    router.push('/dashboard/agent');
                  }
                }}
                gap={1}
                ml={4}
                data-testid="app-detail-workflow-components-flow-components-node-tem-12"
              >
                <Box data-testid="app-detail-workflow-components-flow-components-node-tem-13">
                  {t('common:create')}
                </Box>
                <MyIcon
                  name={'common/rightArrowLight'}
                  w={'0.8rem'}
                  data-testid="app-detail-workflow-components-flow-components-node-tem-14"
                />
              </Flex>
            )}
          {templateType === TemplateTypeEnum.systemTools && (
            <Flex
              alignItems={'center'}
              cursor={'pointer'}
              _hover={{
                color: 'primary.600'
              }}
              onClick={() => router.push('/dashboard/systemTool')}
              gap={1}
              ml={4}
              data-testid="app-detail-workflow-components-flow-components-node-tem-15"
            >
              <Box
                fontSize={'sm'}
                data-testid="app-detail-workflow-components-flow-components-node-tem-16"
              >
                {t('app:find_more_tools')}
              </Box>
              <MyIcon
                name={'common/rightArrowLight'}
                w={'0.9rem'}
                data-testid="app-detail-workflow-components-flow-components-node-tem-17"
              />
            </Flex>
          )}
        </Flex>
      )}
      {/* Tag filter */}
      {templateType === TemplateTypeEnum.systemTools &&
        selectedTagIds !== undefined &&
        setSelectedTagIds && (
          <Box mt={2} data-testid="app-detail-workflow-components-flow-components-node-tem-18">
            <ToolTagFilterBox
              tags={toolTags}
              selectedTagIds={selectedTagIds}
              onTagSelect={setSelectedTagIds}
              size={isPopover ? 'sm' : 'base'}
              data-testid="app-detail-workflow-components-flow-components-node-tem-19"
            />
          </Box>
        )}
      {/* paths */}
      {templateType !== TemplateTypeEnum.basic && !searchKey && parentId && (
        <Flex
          alignItems={'center'}
          mt={2}
          data-testid="app-detail-workflow-components-flow-components-node-tem-20"
        >
          <FolderPath
            paths={paths}
            FirstPathDom={null}
            onClick={onUpdateParentId}
            data-testid="app-detail-workflow-components-flow-components-node-tem-21"
          />
        </Flex>
      )}
    </Box>
  );
};

export default React.memo(NodeTemplateListHeader);
