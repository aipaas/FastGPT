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
import { defaultOutLinkForm } from '@/web/core/app/constants';
import type { OutLinkEditType, OffiAccountAppType } from '@fastgpt/global/support/outLink/type';
import { PublishChannelEnum } from '@fastgpt/global/support/outLink/constant';
import { useTranslation } from 'next-i18next';
import { useSystemStore } from '@/web/common/system/useSystemStore';
import dayjs from 'dayjs';
import dynamic from 'next/dynamic';
import MyMenu from '@fastgpt/web/components/common/MyMenu';
import EmptyTip from '@fastgpt/web/components/common/EmptyTip';
import { useRequest } from '@fastgpt/web/hooks/useRequest';
import { getDocPath } from '@/web/common/system/doc';

const OffiAccountEditModal = dynamic(() => import('./OffiAccountEditModal'));
const ShowShareLinkModal = dynamic(() => import('../components/showShareLinkModal'));

const OffiAccount = ({ appId }: { appId: string }) => {
  const { t } = useTranslation();
  const { Loading, setIsLoading } = useLoading();
  const { feConfigs } = useSystemStore();
  const [editOffiAccountData, setEditOffiAccountData] =
    useState<OutLinkEditType<OffiAccountAppType>>();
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
    () => getShareChatList<OffiAccountAppType>({ appId, type: PublishChannelEnum.officialAccount }),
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
      data-testid="app-detail-publish-offi-account-index-box-1"
    >
      <Flex
        justifyContent={'space-between'}
        flexDirection="row"
        data-testid="app-detail-publish-offi-account-index-flex-1"
      >
        <HStack data-testid="app-detail-publish-offi-account-index-hstack-1">
          <Box
            fontWeight={'bold'}
            fontSize={['md', 'lg']}
            data-testid="app-detail-publish-offi-account-index-box-2"
          >
            {t('publish:official_account.name')}
          </Box>

          {feConfigs?.docUrl && (
            <Link
              href={getDocPath('/docs/use-cases/external-integration/official_account')}
              target={'_blank'}
              ml={2}
              color={'primary.500'}
              fontSize={'sm'}
              data-testid="app-detail-publish-offi-account-index-link-1"
            >
              <Flex
                alignItems={'center'}
                data-testid="app-detail-publish-offi-account-index-flex-2"
              >
                <MyIcon
                  name="book"
                  mr="1"
                  w={'1rem'}
                  data-testid="app-detail-publish-offi-account-index-book-icon"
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
              data-testid="app-detail-publish-offi-account-index-icon-1"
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
            setEditOffiAccountData(defaultOutLinkForm as any); // HACK
            setIsEdit(false);
          }}
          data-testid="app-detail-publish-offi-account-index-btn-1"
        >
          {t('common:add_new')}
        </Button>
      </Flex>
      <TableContainer mt={3} data-testid="app-detail-publish-offi-account-index-table-container-1">
        <Table
          variant={'simple'}
          w={'100%'}
          overflowX={'auto'}
          fontSize={'sm'}
          data-testid="app-detail-publish-offi-account-index-table-1"
        >
          <Thead data-testid="app-detail-publish-offi-account-index-thead-1">
            <Tr data-testid="app-detail-publish-offi-account-index-tr-1">
              <Th data-testid="app-detail-publish-offi-account-index-th-1">{t('common:Name')} </Th>
              <Th data-testid="app-detail-publish-offi-account-index-th-2">
                {' '}
                {t('common:support.outlink.Usage points')}{' '}
              </Th>
              {feConfigs?.isPlus && (
                <>
                  <Th data-testid="app-detail-publish-offi-account-index-th-3">
                    {t('common:core.app.share.Ip limit title')}{' '}
                  </Th>
                  <Th data-testid="app-detail-publish-offi-account-index-th-4">
                    {' '}
                    {t('common:expired_time')}{' '}
                  </Th>
                </>
              )}
              <Th data-testid="app-detail-publish-offi-account-index-th-5">
                {t('common:last_use_time')}{' '}
              </Th>
              <Th data-testid="app-detail-publish-offi-account-index-th-6"> </Th>
            </Tr>
          </Thead>
          <Tbody data-testid="app-detail-publish-offi-account-index-tbody-1">
            {shareChatList.map((item) => (
              <Tr key={item._id} data-testid="app-detail-publish-offi-account-index-tr-2">
                <Td data-testid="app-detail-publish-offi-account-index-td-1">{item.name} </Td>
                <Td data-testid="app-detail-publish-offi-account-index-td-2">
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
                    <Td data-testid="app-detail-publish-offi-account-index-td-3">
                      {item?.limit?.QPM || '-'}{' '}
                    </Td>
                    <Td data-testid="app-detail-publish-offi-account-index-td-4">
                      {item?.limit?.expiredTime
                        ? dayjs(item.limit?.expiredTime).format('YYYY/MM/DD\nHH:mm')
                        : '-'}
                    </Td>
                  </>
                )}
                <Td data-testid="app-detail-publish-offi-account-index-td-5">
                  {item.lastTime
                    ? t(formatTimeToChatTime(item.lastTime) as any).replace('#', ':')
                    : t('common:un_used')}
                </Td>
                <Td
                  display={'flex'}
                  alignItems={'center'}
                  data-testid="app-detail-publish-offi-account-index-td-6"
                >
                  <Button
                    onClick={() => {
                      setShowShareLink(`${baseUrl}/support/outLink/offiaccount/${item.shareId}`);
                      openShowShareLinkModal();
                    }}
                    size={'sm'}
                    mr={3}
                    variant={'whitePrimary'}
                    data-testid="app-detail-publish-offi-account-index-btn-2"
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
                        data-testid="app-detail-publish-offi-account-index-icon-2"
                      />
                    }
                    menuList={[
                      {
                        children: [
                          {
                            label: t('common:Edit'),
                            icon: 'edit',
                            onClick: () => {
                              setEditOffiAccountData({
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
      {editOffiAccountData && (
        <OffiAccountEditModal
          appId={appId}
          defaultData={editOffiAccountData}
          onCreate={() => Promise.all([refetchShareChatList(), setEditOffiAccountData(undefined)])}
          onEdit={() => Promise.all([refetchShareChatList(), setEditOffiAccountData(undefined)])}
          onClose={() => setEditOffiAccountData(undefined)}
          isEdit={isEdit}
          data-testid="app-detail-publish-offi-account-index-offiaccounteditmodal-m"
        />
      )}
      {shareChatList.length === 0 && !isFetching && (
        <EmptyTip
          text={t('common:core.app.share.Not share link')}
          data-testid="app-detail-publish-offi-account-index-empty-tip-1"
        >
          {' '}
        </EmptyTip>
      )}
      <Loading
        loading={isFetching}
        fixed={false}
        data-testid="app-detail-publish-offi-account-index-loading-1"
      />
      {showShareLinkModalOpen && (
        <ShowShareLinkModal
          shareLink={showShareLink ?? ''}
          onClose={closeShowShareLinkModal}
          img="/imgs/outlink/offiaccount-copylink-instruction.jpg"
          data-testid="app-detail-publish-offi-account-index-showsharelinkmodal-mod"
        />
      )}
    </Box>
  );
};

export default React.memo(OffiAccount);
