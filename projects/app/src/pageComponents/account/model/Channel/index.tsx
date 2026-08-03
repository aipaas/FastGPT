import {
  deleteChannel,
  getChannelList,
  getChannelProviders,
  putChannel,
  putChannelStatus
} from '@/web/core/ai/channel';
import { useRequest } from '@fastgpt/web/hooks/useRequest';
import React, { useState } from 'react';
import {
  Table,
  Thead,
  Tbody,
  Tr,
  Th,
  Td,
  TableContainer,
  Box,
  Flex,
  Button,
  HStack
} from '@chakra-ui/react';
import { useTranslation } from 'next-i18next';
import MyBox from '@fastgpt/web/components/common/MyBox';
import MyIconButton from '@fastgpt/web/components/common/Icon/button';
import { useUserStore } from '@/web/support/user/useUserStore';
import { type ChannelInfoType } from '@/global/aiproxy/type';
import MyTag from '@fastgpt/web/components/common/Tag/index';
import { useSystemStore } from '@/web/common/system/useSystemStore';
import { ChannelStatusEnum, ChannelStautsMap, defaultChannel } from '@/global/aiproxy/constants';
import MyMenu from '@fastgpt/web/components/common/MyMenu';
import dynamic from 'next/dynamic';
import QuestionTip from '@fastgpt/web/components/common/MyTooltip/QuestionTip';
import MyNumberInput from '@fastgpt/web/components/common/Input/NumberInput';
import { useConfirm } from '@fastgpt/web/hooks/useConfirm';
import { parseI18nString } from '@fastgpt/global/common/i18n/utils';
import type { localeType } from '@fastgpt/global/common/i18n/type';
import Avatar from '@fastgpt/web/components/common/Avatar';

const EditChannelModal = dynamic(() => import('./EditChannelModal'), { ssr: false });
const ModelTest = dynamic(() => import('./ModelTest'), { ssr: false });

const ChannelTable = () => {
  const { t, i18n } = useTranslation();
  const { userInfo } = useUserStore();
  const { aiproxyChannels } = useSystemStore();

  const isRoot = userInfo?.username === 'root';

  const {
    data: channelList = [],
    runAsync: refreshChannelList,
    loading: loadingChannelList
  } = useRequest(getChannelList, {
    manual: false
  });

  const { data: channelProviders = {} } = useRequest(getChannelProviders, {
    manual: false
  });

  const [editChannel, setEditChannel] = useState<ChannelInfoType>();

  const { runAsync: updateChannel, loading: loadingUpdateChannel } = useRequest(putChannel, {
    manual: true,
    onSuccess: () => {
      refreshChannelList();
    }
  });
  const { runAsync: updateChannelStatus, loading: loadingUpdateChannelStatus } = useRequest(
    putChannelStatus,
    {
      onSuccess: () => {
        refreshChannelList();
      }
    }
  );

  const { openConfirm, ConfirmModal } = useConfirm({
    type: 'delete'
  });
  const { runAsync: onDeleteChannel, loading: loadingDeleteChannel } = useRequest(deleteChannel, {
    manual: true,
    onSuccess: () => {
      refreshChannelList();
    }
  });

  const [modelTestData, setTestModelData] = useState<{ channelId: number; models: string[] }>();

  const isLoading =
    loadingChannelList ||
    loadingUpdateChannel ||
    loadingDeleteChannel ||
    loadingUpdateChannelStatus;

  return (
    <>
      {isRoot && (
        <Flex alignItems={'center'} mb={4} data-testid="account-model-channel-index-flex-1">
          <Box flex={1} data-testid="account-model-channel-index-box-1" />
          <Button
            h={'36px'}
            variant={'whiteBase'}
            mr={2}
            onClick={() => setEditChannel(defaultChannel)}
            data-testid="account-model-channel-index-btn-1"
          >
            {t('account_model:create_channel')}
          </Button>
        </Flex>
      )}
      <MyBox
        flex={'1 0 0'}
        h={0}
        isLoading={isLoading}
        data-testid="account-model-channel-index-box-1-1"
      >
        <TableContainer
          h={'100%'}
          overflowY={'auto'}
          fontSize={'sm'}
          data-testid="account-model-channel-index-table-container-1"
        >
          <Table data-testid="account-model-channel-index-table-1">
            <Thead data-testid="account-model-channel-index-thead-1">
              <Tr data-testid="account-model-channel-index-tr-1">
                <Th data-testid="account-model-channel-index-th-1">ID</Th>
                <Th data-testid="account-model-channel-index-th-2">
                  {t('account_model:channel_name')}
                </Th>
                <Th data-testid="account-model-channel-index-th-3">
                  {t('account_model:channel_type')}
                </Th>
                <Th data-testid="account-model-channel-index-th-4">
                  {t('account_model:channel_status')}
                </Th>
                <Th data-testid="account-model-channel-index-th-5">
                  {t('account_model:channel_priority')}
                  <QuestionTip
                    label={t('account_model:channel_priority_tip')}
                    data-testid="account-model-channel-index-question-tip-1"
                  />
                </Th>
                <Th data-testid="account-model-channel-index-th-6"></Th>
              </Tr>
            </Thead>
            <Tbody data-testid="account-model-channel-index-tbody-1">
              {channelList.map((item) => {
                const channelProvider = channelProviders[item.type];
                const providerData = aiproxyChannels.find(
                  (channel) => channel.channelId === item.type
                ) || {
                  name: channelProvider?.name || 'Invalid provider',
                  avatar: 'model/huggingface'
                };
                return (
                  <Tr
                    key={item.id}
                    _hover={{ bg: 'myGray.100' }}
                    data-testid="account-model-channel-index-tr-2"
                  >
                    <Td data-testid="account-model-channel-index-td-1">{item.id}</Td>
                    <Td data-testid="account-model-channel-index-td-2">{item.name}</Td>
                    <Td data-testid="account-model-channel-index-td-3">
                      <HStack data-testid="account-model-channel-index-hstack-1">
                        <Avatar
                          src={providerData.avatar}
                          w={'1rem'}
                          data-testid="account-model-channel-index-avatar-1"
                        />
                        <Box data-testid="account-model-channel-index-box-2">
                          {parseI18nString(providerData.name, i18n.language)}
                        </Box>
                      </HStack>
                    </Td>
                    <Td data-testid="account-model-channel-index-td-4">
                      <MyTag
                        colorSchema={ChannelStautsMap[item.status]?.colorSchema as any}
                        type="borderFill"
                        data-testid="account-model-channel-index-tag-1"
                      >
                        {t(ChannelStautsMap[item.status]?.label as any) ||
                          t('account_model:channel_status_unknown')}
                      </MyTag>
                    </Td>
                    <Td data-testid="account-model-channel-index-td-5">
                      <MyNumberInput
                        defaultValue={item.priority || 1}
                        min={1}
                        max={100}
                        h={'32px'}
                        w={'80px'}
                        onBlur={(e) => {
                          const val = (() => {
                            if (!e) return 1;
                            return e;
                          })();
                          updateChannel({
                            ...item,
                            priority: val
                          });
                        }}
                        data-testid="account-model-channel-index-num-input-1"
                      />
                    </Td>
                    <Td data-testid="account-model-channel-index-td-6">
                      <MyMenu
                        menuList={[
                          {
                            label: '',
                            children: [
                              {
                                icon: 'core/chat/sendLight',
                                label: t('account_model:model_test'),
                                onClick: () =>
                                  setTestModelData({
                                    channelId: item.id,
                                    models: item.models
                                  })
                              },
                              ...(item.status === ChannelStatusEnum.ChannelStatusEnabled
                                ? [
                                    {
                                      icon: 'common/disable',
                                      label: t('account_model:forbid_channel'),
                                      onClick: () =>
                                        updateChannelStatus(
                                          item.id,
                                          ChannelStatusEnum.ChannelStatusDisabled
                                        )
                                    }
                                  ]
                                : [
                                    {
                                      icon: 'common/enable',
                                      label: t('account_model:enable_channel'),
                                      onClick: () =>
                                        updateChannelStatus(
                                          item.id,
                                          ChannelStatusEnum.ChannelStatusEnabled
                                        )
                                    }
                                  ]),
                              {
                                icon: 'common/settingLight',
                                label: t('account_model:edit'),
                                onClick: () => setEditChannel(item)
                              },
                              {
                                type: 'danger',
                                icon: 'delete',
                                label: t('common:Delete'),
                                onClick: () =>
                                  openConfirm({
                                    onConfirm: () => onDeleteChannel(item.id),
                                    customContent: t('account_model:confirm_delete_channel', {
                                      name: item.name
                                    })
                                  })()
                              }
                            ]
                          }
                        ]}
                        Button={
                          <MyIconButton
                            icon={'more'}
                            data-testid="account-model-channel-index-myiconbutton-el-1"
                          />
                        }
                        data-testid="account-model-channel-index-mymenu-menu-1"
                      />
                    </Td>
                  </Tr>
                );
              })}
            </Tbody>
          </Table>
        </TableContainer>
      </MyBox>

      {!!editChannel && (
        <EditChannelModal
          defaultConfig={editChannel}
          onClose={() => setEditChannel(undefined)}
          onSuccess={refreshChannelList}
          data-testid="account-model-channel-index-editchannelmodal-modal-1"
        />
      )}
      {!!modelTestData && (
        <ModelTest
          {...modelTestData}
          onClose={() => setTestModelData(undefined)}
          data-testid="account-model-channel-index-modeltest-el-1"
        />
      )}
      <ConfirmModal data-testid="account-model-channel-index-confirm-modal-1" />
    </>
  );
};

export default ChannelTable;
