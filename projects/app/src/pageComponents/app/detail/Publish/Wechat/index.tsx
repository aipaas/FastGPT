import React, { useState } from 'react';
import {
  Box,
  Button,
  Flex,
  Link,
  Table,
  TableContainer,
  Tbody,
  Td,
  Th,
  Thead,
  Tr
} from '@chakra-ui/react';
import MyIcon from '@fastgpt/web/components/common/Icon';
import { useLoading } from '@fastgpt/web/hooks/useLoading';
import { getShareChatList, delShareChatById } from '@/web/support/outLink/api';
import { formatTimeToChatTime } from '@fastgpt/global/common/string/time';
import { defaultOutLinkForm } from '@/web/core/app/constants';
import type { WechatAppType, OutLinkEditType } from '@fastgpt/global/support/outLink/type';
import { PublishChannelEnum } from '@fastgpt/global/support/outLink/constant';
import { useTranslation } from 'next-i18next';
import { useSystemStore } from '@/web/common/system/useSystemStore';
import dynamic from 'next/dynamic';
import MyMenu from '@fastgpt/web/components/common/MyMenu';
import EmptyTip from '@fastgpt/web/components/common/EmptyTip';
import { useRequest } from '@fastgpt/web/hooks/useRequest';
import { getDocPath } from '@/web/common/system/doc';
import { POST } from '@/web/common/api/request';
import type { ColorSchemaType } from '@fastgpt/web/components/common/Tag/index';
import MyTag from '@fastgpt/web/components/common/Tag/index';

const WechatEditModal = dynamic(() => import('./WechatEditModal'));
const QRLoginModal = dynamic(() => import('./QRLoginModal'));

const Wechat = ({ appId }: { appId: string }) => {
  const { t } = useTranslation();
  const { Loading, setIsLoading } = useLoading();
  const { feConfigs } = useSystemStore();
  const [editData, setEditData] = useState<OutLinkEditType<WechatAppType>>();
  const [isEdit, setIsEdit] = useState(false);
  const [loginShareId, setLoginShareId] = useState<string>();

  const {
    data: shareChatList = [],
    loading: isFetching,
    runAsync: refetch
  } = useRequest(
    () => getShareChatList<WechatAppType>({ appId, type: PublishChannelEnum.wechat }),
    {
      manual: false,
      refreshDeps: [appId]
    }
  );

  const statusBadge = (status?: string) => {
    const map: Record<string, { colorSchema: ColorSchemaType; label: string }> = {
      online: { colorSchema: 'green', label: t('publish:wechat.status.online') },
      offline: { colorSchema: 'gray', label: t('publish:wechat.status.offline') },
      error: { colorSchema: 'red', label: t('publish:wechat.status.error') }
    };
    const cfg = map[status || 'offline'] ?? map['offline'];
    return (
      <MyTag colorSchema={cfg.colorSchema} data-testid="app-detail-publish-wechat-index-tag-1">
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
      data-testid="app-detail-publish-wechat-index-box-1"
    >
      <Flex justifyContent={'space-between'} data-testid="app-detail-publish-wechat-index-flex-1">
        <Flex alignItems={'center'} data-testid="app-detail-publish-wechat-index-flex-2">
          <Box
            fontWeight={'bold'}
            fontSize={['md', 'lg']}
            data-testid="app-detail-publish-wechat-index-box-2"
          >
            {t('publish:wechat.title')}
          </Box>
          {feConfigs?.docUrl && (
            <Link
              href={getDocPath('/docs/use-cases/external-integration/wechat')}
              target={'_blank'}
              ml={2}
              color={'primary.500'}
              fontSize={'sm'}
              data-testid="app-detail-publish-wechat-index-link-1"
            >
              <Flex alignItems={'center'} data-testid="app-detail-publish-wechat-index-flex-3">
                <MyIcon
                  name="book"
                  w={'17px'}
                  h={'17px'}
                  mr="1"
                  data-testid="app-detail-publish-wechat-index-book-icon"
                />
                {t('common:read_doc')}
              </Flex>
            </Link>
          )}
        </Flex>
        <Button
          variant={'primary'}
          size={['sm', 'md']}
          leftIcon={
            <MyIcon
              name={'common/addLight'}
              w="1.25rem"
              color="white"
              data-testid="app-detail-publish-wechat-index-icon-1"
            />
          }
          {...(shareChatList.length >= 10
            ? { isDisabled: true, title: t('common:core.app.share.Amount limit tip') }
            : {})}
          onClick={() => {
            setEditData(defaultOutLinkForm as any);
            setIsEdit(false);
          }}
          data-testid="app-detail-publish-wechat-index-btn-1"
        >
          {t('common:add_new')}
        </Button>
      </Flex>

      <TableContainer mt={3} data-testid="app-detail-publish-wechat-index-table-container-1">
        <Table
          variant={'simple'}
          w={'100%'}
          fontSize={'sm'}
          data-testid="app-detail-publish-wechat-index-table-1"
        >
          <Thead data-testid="app-detail-publish-wechat-index-thead-1">
            <Tr data-testid="app-detail-publish-wechat-index-tr-1">
              <Th data-testid="app-detail-publish-wechat-index-th-1">{t('common:Name')}</Th>
              <Th data-testid="app-detail-publish-wechat-index-th-2">
                {t('publish:wechat.status')}
              </Th>
              <Th data-testid="app-detail-publish-wechat-index-th-3">
                {t('common:support.outlink.Usage points')}
              </Th>
              <Th data-testid="app-detail-publish-wechat-index-th-4">
                {t('common:last_use_time')}
              </Th>
              <Th data-testid="app-detail-publish-wechat-index-th-5" />
            </Tr>
          </Thead>
          <Tbody data-testid="app-detail-publish-wechat-index-tbody-1">
            {shareChatList.map((item) => (
              <Tr key={item._id} data-testid="app-detail-publish-wechat-index-tr-2">
                <Td data-testid="app-detail-publish-wechat-index-td-1">{item.name}</Td>
                <Td data-testid="app-detail-publish-wechat-index-td-2">
                  {statusBadge(item.app?.status)}
                </Td>
                <Td data-testid="app-detail-publish-wechat-index-td-3">
                  {Math.round(item.usagePoints)}
                </Td>
                <Td data-testid="app-detail-publish-wechat-index-td-4">
                  {item.lastTime
                    ? t(formatTimeToChatTime(item.lastTime) as any).replace('#', ':')
                    : t('common:un_used')}
                </Td>
                <Td
                  display={'flex'}
                  alignItems={'center'}
                  data-testid="app-detail-publish-wechat-index-td-5"
                >
                  {!item.app?.token ? (
                    <Button
                      size={'sm'}
                      mr={3}
                      colorScheme="green"
                      onClick={() => {
                        setLoginShareId(item.shareId);
                      }}
                      data-testid="app-detail-publish-wechat-index-btn-2"
                    >
                      {t('publish:wechat.login')}
                    </Button>
                  ) : item.app.status === 'online' ? (
                    <Button
                      size={'sm'}
                      mr={3}
                      variant={'whiteBase'}
                      onClick={async () => {
                        setIsLoading(true);
                        try {
                          await POST('/support/outLink/wechat/logout', {
                            shareId: item.shareId
                          });
                          refetch();
                        } finally {
                          setIsLoading(false);
                        }
                      }}
                      data-testid="app-detail-publish-wechat-index-async-btn"
                    >
                      {t('publish:wechat.logout')}
                    </Button>
                  ) : (
                    <Button
                      size={'sm'}
                      mr={3}
                      variant={'whitePrimary'}
                      onClick={() => {
                        setLoginShareId(item.shareId);
                      }}
                      data-testid="app-detail-publish-wechat-index-btn-3"
                    >
                      {t('publish:wechat.relogin')}
                    </Button>
                  )}
                  <MyMenu
                    Button={
                      <Button
                        size={'smSquare'}
                        variant={'whiteBase'}
                        data-testid="app-detail-publish-wechat-index-button-el-1"
                      >
                        <MyIcon
                          name={'more'}
                          w={'14px'}
                          data-testid="app-detail-publish-wechat-index-icon-2"
                        />
                      </Button>
                    }
                    menuList={[
                      {
                        children: [
                          {
                            label: t('common:Edit'),
                            icon: 'edit',
                            onClick: () => {
                              setEditData({
                                _id: item._id,
                                name: item.name,
                                limit: item.limit,
                                app: item.app,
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
                                refetch();
                              } finally {
                                setIsLoading(false);
                              }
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

      {shareChatList.length === 0 && !isFetching && (
        <EmptyTip
          text={t('common:core.app.share.Not share link')}
          data-testid="app-detail-publish-wechat-index-empty-tip-1"
        />
      )}

      {editData && (
        <WechatEditModal
          appId={appId}
          defaultData={editData}
          isEdit={isEdit}
          onCreate={async (shareId) => {
            const newList = await refetch();
            return newList?.find((i) => i.shareId === shareId)?._id;
          }}
          onEdit={() => refetch()}
          onClose={() => setEditData(undefined)}
          data-testid="app-detail-publish-wechat-index-wechateditmodal-modal-1"
        />
      )}

      {loginShareId && (
        <QRLoginModal
          shareId={loginShareId}
          onSuccess={() => {
            refetch();
            setLoginShareId(undefined);
          }}
          onClose={() => setLoginShareId(undefined)}
          data-testid="app-detail-publish-wechat-index-qrloginmodal-modal-1"
        />
      )}

      <Loading
        loading={isFetching}
        fixed={false}
        data-testid="app-detail-publish-wechat-index-loading-1"
      />
    </Box>
  );
};

export default React.memo(Wechat);
