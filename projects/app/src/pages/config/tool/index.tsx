'use client';

import { useState } from 'react';
import { serviceSideProps } from '@/web/common/i18n/utils';
import { Box, Button, Center, Flex, useDisclosure } from '@chakra-ui/react';
import MyIcon from '@fastgpt/web/components/common/Icon';
import MyMenu from '@fastgpt/web/components/common/MyMenu';
import QuestionTip from '@fastgpt/web/components/common/MyTooltip/QuestionTip';
import DndDrag, { Draggable } from '@fastgpt/web/components/common/DndDrag';
import { AppToolSourceEnum } from '@fastgpt/global/core/app/tool/constants';
import { splitCombineToolId } from '@fastgpt/global/core/app/tool/utils';
import EmptyTip from '@fastgpt/web/components/common/EmptyTip';
import ToolRow from '@/pageComponents/config/tool/ToolRow';
import { useRequest } from '@fastgpt/web/hooks/useRequest';
import TagManageModal from '@/pageComponents/config/TagManageModal';
import dynamic from 'next/dynamic';
import { useSafeTranslation } from '@fastgpt/web/hooks/useSafeTranslation';
import { useRouter } from 'next/router';
import { getAdminSystemTools, putAdminUpdateToolOrder } from '@/web/core/plugin/admin/tool/api';
import type { GetAdminSystemToolsResponseType } from '@fastgpt/global/openapi/core/plugin/admin/tool/api';
import type { AdminSystemToolListItemType } from '@fastgpt/global/core/plugin/admin/tool/type';
import AccountContainer from '@/pageComponents/account/AccountContainer';

const SystemToolConfigModal = dynamic(
  () => import('@/pageComponents/config/tool/SystemToolConfigModal')
);
const WorkflowToolConfig = dynamic(
  () => import('@/pageComponents/config/tool/WorkflowToolConfigModal')
);
const ImportPluginModal = dynamic(() => import('@/pageComponents/config/ImportPluginModal'));

const ToolProvider = () => {
  const { t } = useSafeTranslation();
  const router = useRouter();

  const [localTools, setLocalTools] = useState<GetAdminSystemToolsResponseType>([]);
  const [editingToolId, setEditingToolId] = useState<string>();

  const {
    isOpen: isOpenTagModal,
    onOpen: onOpenTagModal,
    onClose: onCloseTagModal
  } = useDisclosure();
  const {
    isOpen: isOpenImportModal,
    onOpen: onOpenImportModal,
    onClose: onCloseImportModal
  } = useDisclosure();

  const { runAsync: refreshTools, loading: loadingTools } = useRequest(
    () => getAdminSystemTools({ parentId: null }),
    {
      onSuccess: (data) => {
        if (data) {
          setLocalTools(data);
        }
      },
      manual: false
    }
  );

  return (
    <AccountContainer data-testid="config-tool-index-accountcontainer-container-1">
      <Flex
        h={'100%'}
        flexDirection={'column'}
        py={4}
        px={6}
        data-testid="config-tool-index-flex-1"
      >
        <Flex
          alignItems={'center'}
          flexShrink={0}
          fontSize={'16px'}
          data-testid="config-tool-index-flex-2"
        >
          <MyIcon
            mr={2}
            name={'common/settingLight'}
            w={'20px'}
            data-testid="config-tool-index-icon-1"
          />
          <Box flex={'1'} color={'myGray.900'} data-testid="config-tool-index-box-1">
            {t('common:system_tool_manage')}
          </Box>
          <Button
            onClick={onOpenTagModal}
            variant={'whiteBase'}
            mr={2}
            data-testid="config-tool-index-open-tag-modal-btn"
          >
            {t('app:toolkit_tags_manage')}
          </Button>
          <MyMenu
            trigger="hover"
            Button={
              <Button
                leftIcon={
                  <MyIcon
                    name="common/addLight"
                    w={'18px'}
                    data-testid="config-tool-index-commonadd-light-icon"
                  />
                }
              >
                {t('app:toolkit_add_resource')}
              </Button>
            }
            menuList={[
              {
                children: [
                  {
                    label: t('app:toolkit_open_marketplace'),
                    onClick: () => {
                      router.push('/config/tool/marketplace');
                    }
                  },
                  {
                    label: t('app:toolkit_import_resource'),
                    onClick: () => {
                      onOpenImportModal();
                    }
                  },
                  {
                    label: t('app:toolkit_select_app'),
                    onClick: () => {
                      setEditingToolId('');
                    }
                  }
                ]
              }
            ]}
          />
        </Flex>

        <Flex
          bg={'myGray.50'}
          mt={5}
          h={'50px'}
          flexShrink={0}
          borderRadius={'md'}
          alignItems={'center'}
          fontSize={'mini'}
          fontWeight={'medium'}
          color={'myGray.600'}
          data-testid="config-tool-index-flex-3"
        >
          <Box w={2 / 10} pl={8} data-testid="config-tool-index-box-2">
            {t('app:toolkit_name')}
          </Box>
          <Box w={1.5 / 10} data-testid="config-tool-index-box-3">
            {t('app:toolkit_tags')}
          </Box>
          <Box w={2.5 / 10} data-testid="config-tool-index-box-4">
            {t('common:Intro')}
          </Box>
          <Box w={1 / 10} pl={6} data-testid="config-tool-index-box-5">
            {t('app:toolkit_status')}
          </Box>
          <Box w={1 / 10} data-testid="config-tool-index-box-6">
            {t('app:toolkit_default_install')}
          </Box>
          <Box
            w={1 / 10}
            display={'flex'}
            alignItems={'center'}
            data-testid="config-tool-index-box-7"
          >
            {t('app:toolkit_token_fee')}
            <QuestionTip
              display={'flex'}
              alignItems={'center'}
              ml={1}
              label={t('app:toolkit_token_fee_tip')}
              color={'myGray.300'}
              data-testid="config-tool-index-question-tip-1"
            />
          </Box>
          <Box
            w={1 / 10}
            display={'flex'}
            alignItems={'center'}
            data-testid="config-tool-index-box-8"
          >
            {t('app:toolkit_system_key')}
            <QuestionTip
              display={'flex'}
              alignItems={'center'}
              ml={1}
              label={t('app:toolkit_system_key_tip')}
              color={'myGray.300'}
              data-testid="config-tool-index-question-tip-2"
            />
          </Box>
        </Flex>

        <Box flex={'1 0 0'} overflow={'auto'} mt={2} data-testid="config-tool-index-box-9">
          {loadingTools ? null : localTools.length > 0 ? (
            <DndDrag<AdminSystemToolListItemType>
              onDragEndCb={async (list: Array<AdminSystemToolListItemType>) => {
                const newOrder = list.map((item, index) => ({
                  pluginId: item.id,
                  pluginOrder: index
                }));
                setLocalTools(list);
                await putAdminUpdateToolOrder({ plugins: newOrder });
              }}
              dataList={localTools}
            >
              {({ provided }) => (
                <Flex
                  gap={1}
                  flex={1}
                  flexDirection={'column'}
                  {...provided.droppableProps}
                  ref={provided.innerRef}
                  data-testid="config-tool-index-flex-4"
                >
                  {localTools.map((item, index) => (
                    <Draggable
                      key={item.id}
                      draggableId={item.id}
                      index={index}
                      data-testid="config-tool-index-draggable-el-1"
                    >
                      {(provided, snapshot) => (
                        <ToolRow
                          key={item.id}
                          tool={item}
                          setEditingToolId={setEditingToolId}
                          setLocalTools={setLocalTools}
                          provided={provided}
                          snapshot={snapshot}
                          data-testid="config-tool-index-toolrow-row-1"
                        />
                      )}
                    </Draggable>
                  ))}
                </Flex>
              )}
            </DndDrag>
          ) : (
            <Center h={'full'} data-testid="config-tool-index-center-1">
              <EmptyTip
                text={t('app:toolkit_no_plugins')}
                py={2}
                data-testid="config-tool-index-empty-tip-1"
              />
            </Center>
          )}
        </Box>

        {isOpenTagModal && (
          <TagManageModal
            onClose={onCloseTagModal}
            data-testid="config-tool-index-tagmanagemodal-modal-1"
          />
        )}
        {isOpenImportModal && (
          <ImportPluginModal
            onClose={onCloseImportModal}
            onSuccess={refreshTools}
            tools={localTools}
            data-testid="config-tool-index-importpluginmodal-modal-1"
          />
        )}
        {editingToolId !== undefined &&
          splitCombineToolId(editingToolId).source === AppToolSourceEnum.systemTool && (
            <SystemToolConfigModal
              toolId={editingToolId}
              onSuccess={refreshTools}
              onClose={() => setEditingToolId(undefined)}
              data-testid="config-tool-index-systemtoolconfigmodal-modal-1"
            />
          )}
        {editingToolId !== undefined &&
          splitCombineToolId(editingToolId).source !== AppToolSourceEnum.systemTool && (
            <WorkflowToolConfig
              toolId={editingToolId}
              onSuccess={refreshTools}
              onClose={() => setEditingToolId(undefined)}
              data-testid="config-tool-index-workflowtoolconfig-el-1"
            />
          )}
      </Flex>
    </AccountContainer>
  );
};

export async function getServerSideProps(content: any) {
  return {
    props: {
      ...(await serviceSideProps(content, ['app', 'file', 'dataset']))
    }
  };
}

export default ToolProvider;
