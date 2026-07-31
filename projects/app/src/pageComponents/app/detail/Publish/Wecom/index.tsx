import React, { useMemo, useState } from 'react';
import {
  Flex,
  Box,
  Button,
  TableContainer,
  Table,
  Thead,
  Tr,
  Th,
  Td,
  Tbody,
  useDisclosure,
  Link
} from '@chakra-ui/react';
import MyIcon from '@fastgpt/web/components/common/Icon';
import { useLoading } from '@fastgpt/web/hooks/useLoading';
import { getShareChatList, delShareChatById } from '@/web/support/outLink/api';
import { formatTimeToChatTime } from '@fastgpt/global/common/string/time';
import { defaultWecomOutLinkForm } from '@/web/core/app/constants';
import type { WecomAppType, OutLinkEditType } from '@fastgpt/global/support/outLink/type';
import { PublishChannelEnum } from '@fastgpt/global/support/outLink/constant';
import { Trans, useTranslation } from 'next-i18next';
import { useSystemStore } from '@/web/common/system/useSystemStore';
import dayjs from 'dayjs';
import dynamic from 'next/dynamic';
import MyMenu from '@fastgpt/web/components/common/MyMenu';
import EmptyTip from '@fastgpt/web/components/common/EmptyTip';
import { useRequest } from '@fastgpt/web/hooks/useRequest';
import { getDocPath } from '@/web/common/system/doc';
import { listCustomDomain } from '@/web/support/customDomain/api';
import MyTag from '@fastgpt/web/components/common/Tag';
import type { ColorSchemaType } from '@fastgpt/web/components/common/Tag/index';

const WecomEditModal = dynamic(() => import('./WecomEditModal'));
const ShowShareLinkModal = dynamic(() => import('../components/showShareLinkModal'));

const Wecom = ({ appId }: { appId: string }) => {
  const { t } = useTranslation();
  const { Loading, setIsLoading } = useLoading();
  const { feConfigs } = useSystemStore();
  const [editWecomData, setEditWecomData] = useState<OutLinkEditType<WecomAppType> | undefined>();
  const [isEdit, setIsEdit] = useState<boolean>(false);

  const baseUrl = useMemo(
    () => feConfigs?.customApiDomain || `${location.origin}/api`,
    [feConfigs?.customApiDomain]
  );

  const {
    data: shareChatList = [],
    loading: isFetching,
    runAsync: refetchShareChatList
  } = useRequest(() => getShareChatList<WecomAppType>({ appId, type: PublishChannelEnum.wecom }), {
    manual: false,
    refreshDeps: [appId],
    pollingInterval: 30_000
  });

  const {
    onOpen: openShowShareLinkModal,
    isOpen: showShareLinkModalOpen,
    onClose: closeShowShareLinkModal
  } = useDisclosure();

  const [showShareLink, setShowShareLink] = useState<string | null>(null);

  const { data: customDomains = [] } = useRequest(listCustomDomain, {
    manual: false,
    refreshOnWindowFocus: true
  });

  const statusBadge = (status?: string) => {
    const map: Record<string, { colorSchema: ColorSchemaType; label: string }> = {
      connecting: { colorSchema: 'blue', label: t('publish:wecom.status.connecting') },
      online: { colorSchema: 'green', label: t('publish:wecom.status.online') },
      offline: { colorSchema: 'gray', label: t('publish:wecom.status.offline') },
      error: { colorSchema: 'red', label: t('publish:wecom.status.error') }
    };
    const cfg = map[status || 'offline'] ?? map['offline'];
    return (
      <MyTag colorSchema={cfg.colorSchema} data-testid="app-detail-publish-wecom-index-tag-1">
        {cfg.label}
      </MyTag>
    );
  };

  return (
    <Box
      position={'relative'}
      pt={3}
      px={5}
      minH={'50vh'}
      data-testid="app-detail-publish-wecom-index-box-1"
    >
      <Flex
        justifyContent={'space-between'}
        flexDirection="row"
        data-testid="app-detail-publish-wecom-index-flex-1"
      >
        <Flex alignItems={'center'} data-testid="app-detail-publish-wecom-index-flex-2">
          <Box
            fontWeight={'bold'}
            fontSize={['md', 'lg']}
            data-testid="app-detail-publish-wecom-index-box-2"
          >
            {t('publish:wecom.title')}
          </Box>
          {feConfigs?.docUrl && (
            <Link
              href={getDocPath('/docs/use-cases/external-integration/wecom')}
              target={'_blank'}
              ml={2}
              color={'primary.500'}
              fontSize={'sm'}
              data-testid="app-detail-publish-wecom-index-link-1"
            >
              <Flex alignItems={'center'} data-testid="app-detail-publish-wecom-index-flex-3">
                <MyIcon
                  name="book"
                  w={'17px'}
                  h={'17px'}
                  mr="1"
                  data-testid="app-detail-publish-wecom-index-book-icon"
                />
                {t('common:read_doc')}
              </Flex>
            </Link>
          )}
        </Flex>
        <Flex gap={3} data-testid="app-detail-publish-wecom-index-flex-4">
          {feConfigs.customDomain?.enable && (
            <Button
              variant={'whitePrimary'}
              size={['sm', 'md']}
              onClick={() => {
                window.open('/account/customDomain', '_blank');
              }}
              data-testid="app-detail-publish-wecom-index-btn-1"
            >
              {t('publish:custom_domain_management')}
            </Button>
          )}
          <Button
            variant={'whiteBase'}
            size={['sm', 'md']}
            leftIcon={
              <MyIcon
                name={'common/refreshLight'}
                w="1rem"
                data-testid="app-detail-publish-wecom-index-icon-1"
              />
            }
            isLoading={isFetching}
            onClick={() => refetchShareChatList()}
            data-testid="app-detail-publish-wecom-index-btn-2"
          >
            {t('publish:wecom.refresh_status')}
          </Button>
          <Button
            variant={'primary'}
            colorScheme={'blue'}
            size={['sm', 'md']}
            leftIcon={
              <MyIcon
                name={'common/addLight'}
                w="1.25rem"
                color="white"
                data-testid="app-detail-publish-wecom-index-icon-2"
              />
            }
            {...(shareChatList.length >= 10
              ? {
                  isDisabled: true,
                  title: t('common:core.app.share.Amount limit tip')
                }
              : {})}
            onClick={() => {
              setEditWecomData(defaultWecomOutLinkForm);
              setIsEdit(false);
            }}
            data-testid="app-detail-publish-wecom-index-btn-3"
          >
            {t('common:add_new')}
          </Button>
        </Flex>
      </Flex>
      <TableContainer mt={3} data-testid="app-detail-publish-wecom-index-table-container-1">
        <Table
          variant={'simple'}
          w={'100%'}
          overflowX={'auto'}
          fontSize={'sm'}
          data-testid="app-detail-publish-wecom-index-table-1"
        >
          <Thead data-testid="app-detail-publish-wecom-index-thead-1">
            <Tr data-testid="app-detail-publish-wecom-index-tr-1">
              <Th data-testid="app-detail-publish-wecom-index-th-1">{t('common:Name')} </Th>
              <Th data-testid="app-detail-publish-wecom-index-th-2">
                {t('publish:wecom.connection_mode')}{' '}
              </Th>
              <Th data-testid="app-detail-publish-wecom-index-th-3">
                {t('common:support.outlink.Usage points')}{' '}
              </Th>
              {feConfigs?.isPlus && (
                <>
                  <Th data-testid="app-detail-publish-wecom-index-th-3">
                    {t('common:core.app.share.Ip limit title')}{' '}
                  </Th>
                  <Th data-testid="app-detail-publish-wecom-index-th-4">
                    {' '}
                    {t('common:expired_time')}{' '}
                  </Th>
                </>
              )}
              <Th data-testid="app-detail-publish-wecom-index-th-5">
                {t('common:last_use_time')}{' '}
              </Th>
              <Th data-testid="app-detail-publish-wecom-index-th-6">
                {t('publish:wecom.status')}{' '}
              </Th>
              <Th data-testid="app-detail-publish-wecom-index-th-7"> </Th>
            </Tr>
          </Thead>
          <Tbody data-testid="app-detail-publish-wecom-index-tbody-1">
            {shareChatList.map((item) => (
              <Tr key={item._id} data-testid="app-detail-publish-wecom-index-tr-2">
                <Td data-testid="app-detail-publish-wecom-index-td-1">{item.name} </Td>
                <Td data-testid="app-detail-publish-wecom-index-td-2">
                  {item.app?.mode === 'websocket' ? (
                    <MyTag colorSchema="green">
                      {t('publish:wecom.connection_mode.websocket')}
                    </MyTag>
                  ) : (
                    <MyTag colorSchema="blue">{t('publish:wecom.connection_mode.webhook')}</MyTag>
                  )}
                </Td>
                <Td data-testid="app-detail-publish-wecom-index-td-3">
                  {Math.round(item.usagePoints)}
                  {feConfigs?.isPlus
                    ? `${
                        item.limit?.maxUsagePoints && item.limit.maxUsagePoints > -1
                          ? ` / ${item.limit.maxUsagePoints}`
                          : ` / ${t('common:Unlimited')}`
                      }`
                    : ''}
                </Td>
                {feConfigs?.isPlus && (
                  <>
                    <Td data-testid="app-detail-publish-wecom-index-td-3">
                      {item?.limit?.QPM || '-'}{' '}
                    </Td>
                    <Td data-testid="app-detail-publish-wecom-index-td-4">
                      {item?.limit?.expiredTime
                        ? dayjs(item.limit?.expiredTime).format('YYYY/MM/DD\nHH:mm')
                        : '-'}
                    </Td>
                  </>
                )}
                <Td data-testid="app-detail-publish-wecom-index-td-5">
                  {item.lastTime
                    ? t(formatTimeToChatTime(item.lastTime) as any).replace('#', ':')
                    : t('common:un_used')}
                </Td>
                <Td data-testid="app-detail-publish-wecom-index-td-6">
                  {item.app?.mode === 'websocket' ? statusBadge(item.app?.status) : '-'}
                </Td>
                <Td
                  display={'flex'}
                  alignItems={'center'}
                  data-testid="app-detail-publish-wecom-index-td-7"
                >
                  {item.app?.mode !== 'websocket' && (
                    <Button
                      onClick={() => {
                        setShowShareLink(`${baseUrl}/support/outLink/wecom/${item.shareId}`);
                        openShowShareLinkModal();
                      }}
                      size={'sm'}
                      mr={3}
                      variant={'whitePrimary'}
                      data-testid="app-detail-publish-wecom-index-btn-4"
                    >
                      {t('publish:wecom.callback_address')}
                    </Button>
                  )}
                  <MyMenu
                    Button={
                      <MyIcon
                        name={'more'}
                        _hover={{ bg: 'myGray.100' }}
                        cursor={'pointer'}
                        borderRadius={'md'}
                        w={'14px'}
                        p={2}
                        data-testid="app-detail-publish-wecom-index-icon-3"
                      />
                    }
                    menuList={[
                      {
                        children: [
                          {
                            label: t('common:Edit'),
                            icon: 'edit',
                            onClick: () => {
                              setEditWecomData({
                                _id: item._id,
                                name: item.name,
                                limit: item.limit,
                                app: item.app,
                                showCite: item.showCite,
                                defaultResponse: item.defaultResponse,
                                immediateResponse: item.immediateResponse
                              });
                              setIsEdit(true);
                            }
                          },
                          {
                            label: t('common:Delete'),
                            icon: 'delete',
                            onClick: async () => {
                              setIsLoading(true);
                              try {
                                await delShareChatById(item._id);
                                refetchShareChatList();
                              } catch (error) {
                                console.log(error);
                              }
                              setIsLoading(false);
                            }
                          }
                        ]
                      }
                    ]}
                  />
                </Td>
              </Tr>
            ))}
          </Tbody>
        </Table>
      </TableContainer>
      {editWecomData && (
        <WecomEditModal
          appId={appId}
          defaultData={editWecomData}
          onCreate={async (shareId: string) => {
            const newList = await refetchShareChatList();
            const newItem = newList.find((item) => item.shareId === shareId);
            return newItem?._id;
          }}
          onEdit={() => refetchShareChatList()}
          onClose={() => setEditWecomData(undefined)}
          isEdit={isEdit}
          data-testid="app-detail-publish-wecom-index-wecomeditmodal-modal-1"
        />
      )}
      {shareChatList.length === 0 && !isFetching && (
        <EmptyTip
          {...(feConfigs.customDomain?.enable && customDomains.length > 0
            ? { text: '' }
            : {
                text: (
                  <Trans
                    i18nKey="app:publish_channel.wecom.empty"
                    components={{
                      a: (
                        <Link
                          color="primary.600"
                          key="link"
                          href="/account/customDomain"
                          target="_blank"
                          rel="noopener noreferrer"
                          data-testid="app-detail-publish-wecom-index-link-2"
                        />
                      )
                    }}
                  />
                )
              })}
        />
      )}
      <Loading
        loading={isFetching}
        fixed={false}
        data-testid="app-detail-publish-wecom-index-loading-1"
      />
      {showShareLinkModalOpen && (
        <ShowShareLinkModal
          shareLink={showShareLink ?? ''}
          onClose={closeShowShareLinkModal}
          img="/imgs/outlink/wecom-copylink-instruction.png"
          defaultDomain={false}
          showCustomDomainSelector={true}
          data-testid="app-detail-publish-wecom-index-showsharelinkmodal-modal-1"
        />
      )}
    </Box>
  );
};

export default React.memo(Wecom);
