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
  Link,
  HStack
} from '@chakra-ui/react';
import MyIcon from '@fastgpt/web/components/common/Icon';
import { useLoading } from '@fastgpt/web/hooks/useLoading';
import { getShareChatList, delShareChatById } from '@/web/support/outLink/api';
import { formatTimeToChatTime } from '@fastgpt/global/common/string/time';
import { defaultFeishuOutLinkForm } from '@/web/core/app/constants';
import type { FeishuAppType, OutLinkEditType } from '@fastgpt/global/support/outLink/type';
import { PublishChannelEnum } from '@fastgpt/global/support/outLink/constant';
import { useTranslation } from 'next-i18next';
import { useSystemStore } from '@/web/common/system/useSystemStore';
import dayjs from 'dayjs';
import dynamic from 'next/dynamic';
import MyMenu from '@fastgpt/web/components/common/MyMenu';
import EmptyTip from '@fastgpt/web/components/common/EmptyTip';
import { useRequest } from '@fastgpt/web/hooks/useRequest';
import { getDocPath } from '@/web/common/system/doc';

const FeiShuEditModal = dynamic(() => import('./FeiShuEditModal'));
const ShowShareLinkModal = dynamic(() => import('../components/showShareLinkModal'));

const LangMap: Record<string, string> = {
  'zh-CN': '/imgs/outlink/feishu-copylink-instruction.png',
  'zh-Hant': '/imgs/outlink/feishu-copylink-instruction.png',
  en: '/imgs/outlink/feishu-copylink-instruction-en.png'
};

const FeiShu = ({ appId }: { appId: string }) => {
  const { t, i18n } = useTranslation();
  const { Loading, setIsLoading } = useLoading();
  const { feConfigs } = useSystemStore();
  const [editFeiShuLinkData, setEditFeiShuLinkData] = useState<OutLinkEditType<FeishuAppType>>();
  const [isEdit, setIsEdit] = useState<boolean>(false);

  const baseUrl = useMemo(
    () => feConfigs?.customApiDomain || `${location.origin}/api`,
    [feConfigs?.customApiDomain]
  );

  const {
    data: shareChatList = [],
    loading: isFetching,
    runAsync: refetchShareChatList
  } = useRequest(
    () => getShareChatList<FeishuAppType>({ appId, type: PublishChannelEnum.feishu }),
    {
      manual: false
    }
  );

  const {
    onOpen: openShowShareLinkModal,
    isOpen: showShareLinkModalOpen,
    onClose: closeShowShareLinkModal
  } = useDisclosure();

  const [showShareLink, setShowShareLink] = useState<string | null>(null);

  return (
    <Box
      position={'relative'}
      pt={3}
      px={5}
      minH={'50vh'}
      data-testid="app-detail-publish-fei-shu-index-box-1"
    >
      <Flex
        justifyContent={'space-between'}
        flexDirection="row"
        data-testid="app-detail-publish-fei-shu-index-flex-1"
      >
        <HStack data-testid="app-detail-publish-fei-shu-index-hstack-1">
          <Box
            fontWeight={'bold'}
            fontSize={['md', 'lg']}
            data-testid="app-detail-publish-fei-shu-index-box-2"
          >
            {t('common:core.app.publish.Fei shu bot publish')}
          </Box>
          {feConfigs?.docUrl && (
            <Link
              href={getDocPath('/docs/use-cases/external-integration/feishu')}
              target={'_blank'}
              color={'primary.500'}
              fontSize={'sm'}
              data-testid="app-detail-publish-fei-shu-index-link-1"
            >
              <Flex alignItems={'center'} data-testid="app-detail-publish-fei-shu-index-flex-2">
                <MyIcon
                  name="book"
                  mr="1"
                  w={'1rem'}
                  data-testid="app-detail-publish-fei-shu-index-book-icon"
                />
                {t('common:read_doc')}
              </Flex>
            </Link>
          )}
        </HStack>
        <Button
          variant={'primary'}
          colorScheme={'blue'}
          size={['sm', 'md']}
          leftIcon={
            <MyIcon
              name={'common/addLight'}
              w="1.25rem"
              color="white"
              data-testid="app-detail-publish-fei-shu-index-icon-1"
            />
          }
          ml={3}
          {...(shareChatList.length >= 10
            ? {
                isDisabled: true,
                title: t('common:core.app.share.Amount limit tip')
              }
            : {})}
          onClick={() => {
            setEditFeiShuLinkData(defaultFeishuOutLinkForm);
            setIsEdit(false);
          }}
          data-testid="app-detail-publish-fei-shu-index-btn-1"
        >
          {t('common:add_new')}
        </Button>
      </Flex>
      <TableContainer mt={3} data-testid="app-detail-publish-fei-shu-index-table-container-1">
        <Table
          variant={'simple'}
          w={'100%'}
          overflowX={'auto'}
          fontSize={'sm'}
          data-testid="app-detail-publish-fei-shu-index-table-1"
        >
          <Thead data-testid="app-detail-publish-fei-shu-index-thead-1">
            <Tr data-testid="app-detail-publish-fei-shu-index-tr-1">
              <Th data-testid="app-detail-publish-fei-shu-index-th-1">{t('common:Name')}</Th>
              <Th data-testid="app-detail-publish-fei-shu-index-th-2">
                {t('common:support.outlink.Usage points')}
              </Th>
              {feConfigs?.isPlus && (
                <>
                  <Th data-testid="app-detail-publish-fei-shu-index-th-3">
                    {t('common:core.app.share.Ip limit title')}
                  </Th>
                  <Th data-testid="app-detail-publish-fei-shu-index-th-4">
                    {t('common:expired_time')}
                  </Th>
                </>
              )}
              <Th data-testid="app-detail-publish-fei-shu-index-th-5">
                {t('common:last_use_time')}
              </Th>
              <Th data-testid="app-detail-publish-fei-shu-index-th-6"></Th>
            </Tr>
          </Thead>
          <Tbody data-testid="app-detail-publish-fei-shu-index-tbody-1">
            {shareChatList.map((item) => (
              <Tr key={item._id} data-testid="app-detail-publish-fei-shu-index-tr-2">
                <Td data-testid="app-detail-publish-fei-shu-index-td-1">{item.name}</Td>
                <Td data-testid="app-detail-publish-fei-shu-index-td-2">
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
                    <Td data-testid="app-detail-publish-fei-shu-index-td-3">
                      {item?.limit?.QPM || '-'}
                    </Td>
                    <Td data-testid="app-detail-publish-fei-shu-index-td-4">
                      {item?.limit?.expiredTime
                        ? dayjs(item.limit?.expiredTime).format('YYYY/MM/DD\nHH:mm')
                        : '-'}
                    </Td>
                  </>
                )}
                <Td data-testid="app-detail-publish-fei-shu-index-td-5">
                  {item.lastTime
                    ? t(formatTimeToChatTime(item.lastTime) as any).replace('#', ':')
                    : t('common:un_used')}
                </Td>
                <Td
                  display={'flex'}
                  alignItems={'center'}
                  data-testid="app-detail-publish-fei-shu-index-td-6"
                >
                  <Button
                    onClick={() => {
                      setShowShareLink(`${baseUrl}/support/outLink/feishu/${item.shareId}`);
                      openShowShareLinkModal();
                    }}
                    size={'sm'}
                    mr={3}
                    variant={'whitePrimary'}
                    data-testid="app-detail-publish-fei-shu-index-btn-2"
                  >
                    {t('publish:request_address')}
                  </Button>
                  <MyMenu
                    Button={
                      <MyIcon
                        name={'more'}
                        _hover={{ bg: 'myGray.100' }}
                        cursor={'pointer'}
                        borderRadius={'md'}
                        w={'14px'}
                        p={2}
                        data-testid="app-detail-publish-fei-shu-index-icon-2"
                      />
                    }
                    menuList={[
                      {
                        children: [
                          {
                            label: t('common:Edit'),
                            icon: 'edit',
                            onClick: () => {
                              setEditFeiShuLinkData({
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
      {editFeiShuLinkData && (
        <FeiShuEditModal
          appId={appId}
          defaultData={editFeiShuLinkData}
          onCreate={() => Promise.all([refetchShareChatList(), setEditFeiShuLinkData(undefined)])}
          onEdit={() => Promise.all([refetchShareChatList(), setEditFeiShuLinkData(undefined)])}
          onClose={() => setEditFeiShuLinkData(undefined)}
          isEdit={isEdit}
          data-testid="app-detail-publish-fei-shu-index-feishueditmodal-modal-1"
        />
      )}
      {shareChatList.length === 0 && !isFetching && (
        <EmptyTip
          text={t('common:core.app.share.Not share link')}
          data-testid="app-detail-publish-fei-shu-index-empty-tip-1"
        ></EmptyTip>
      )}
      <Loading
        loading={isFetching}
        fixed={false}
        data-testid="app-detail-publish-fei-shu-index-loading-1"
      />
      {showShareLinkModalOpen && (
        <ShowShareLinkModal
          shareLink={showShareLink ?? ''}
          onClose={closeShowShareLinkModal}
          img={LangMap[i18n.language]}
          data-testid="app-detail-publish-fei-shu-index-showsharelinkmodal-modal-1"
        />
      )}
    </Box>
  );
};

export default React.memo(FeiShu);
