import {
  Box,
  Button,
  Flex,
  HStack,
  Table,
  TableContainer,
  Tbody,
  Td,
  Th,
  Thead,
  Tr,
  Checkbox
} from '@chakra-ui/react';
import type { ChatSourceEnum } from '@fastgpt/global/core/chat/constants';
import { ChatSourceMap } from '@fastgpt/global/core/chat/constants';
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'next-i18next';
import { usePagination } from '@fastgpt/web/hooks/usePagination';
import { getAppChatLogs } from '@/web/core/app/api/log';
import QuestionTip from '@fastgpt/web/components/common/MyTooltip/QuestionTip';
import type { AppLogsListItemType } from '@fastgpt/global/openapi/core/app/log/api';
import dayjs from 'dayjs';
import UserBox from '@fastgpt/web/components/common/UserBox';
import MyIcon from '@fastgpt/web/components/common/Icon';
import EmptyTip from '@fastgpt/web/components/common/EmptyTip';
import dynamic from 'next/dynamic';
import FeedbackTypeFilter from './FeedbackTypeFilter';
import UserIpTypeFilter from './UserIpTypeFilter';
import MyBox from '@fastgpt/web/components/common/MyBox';
import { useMemoEnhance } from '@fastgpt/web/hooks/useMemoEnhance';
import { batchDeleteChatHistories } from '@/web/core/chat/history/api';
import { useTableMultipleSelect } from '@fastgpt/web/hooks/useTableMultipleSelect';
import MyIconButton from '@fastgpt/web/components/common/Icon/button';
import { useConfirm } from '@fastgpt/web/hooks/useConfirm';
import PopoverConfirm from '@fastgpt/web/components/common/MyPopover/PopoverConfirm';
import { AppLogKeysEnum } from '@fastgpt/global/core/app/logs/constants';
import { useRequest } from '@fastgpt/web/hooks/useRequest';
import { useLogsFilter } from './context';

const DetailLogsModal = dynamic(() => import('./DetailLogsModal'));

type LogTableProps = {
  appId: string;
  px?: [number, number];
};

const LogTable = ({ appId, px = [4, 8] }: LogTableProps) => {
  const { t } = useTranslation();

  const {
    chatSources,
    isSelectAllSource,
    dateRange,
    selectTmbIds,
    isSelectAllTmb,
    chatSearch,
    logKeys,
    feedbackType,
    setFeedbackType,
    unreadOnly,
    setUnreadOnly,
    userIpType,
    setUserIpType,
    setLogsTotal
  } = useLogsFilter();

  const [detailLogsId, setDetailLogsId] = useState<string>();

  const params = useMemoEnhance(
    () => ({
      appId,
      dateStart: dateRange.from!,
      dateEnd: dateRange.to!,
      sources: isSelectAllSource ? undefined : chatSources,
      tmbIds: isSelectAllTmb ? undefined : selectTmbIds,
      chatSearch,
      feedbackType,
      unreadOnly: feedbackType === 'all' ? undefined : unreadOnly
    }),
    [
      appId,
      chatSources,
      dateRange.from,
      dateRange.to,
      isSelectAllSource,
      selectTmbIds,
      isSelectAllTmb,
      chatSearch,
      feedbackType,
      unreadOnly
    ]
  );

  const {
    data: logs,
    isLoading,
    Pagination,
    getData,
    pageNum,
    total,
    pageSize
  } = usePagination(getAppChatLogs, {
    defaultPageSize: 20,
    params,
    refreshDeps: [params]
  });

  useEffect(() => {
    setLogsTotal(total);
  }, [total, setLogsTotal]);

  const {
    selectedItems,
    toggleSelect,
    isSelected,
    FloatingActionBar,
    isSelecteAll,
    selectAllTrigger
  } = useTableMultipleSelect({
    list: logs,
    getItemId: (item) => item._id
  });
  const chatIds = useMemoEnhance(() => selectedItems.map((item) => item.chatId), [selectedItems]);

  const { openConfirm: openConfirmDelete, ConfirmModal: ConfirmDeleteModal } = useConfirm({
    type: 'delete'
  });

  const { runAsync: handleDelete } = useRequest(
    async (chatIds: string[]) => {
      await batchDeleteChatHistories({ appId, chatIds });
      await getData(pageNum);
    },
    {
      successToast: t('common:delete_success')
    }
  );

  const HeaderRenderMap = useMemoEnhance(
    () => ({
      [AppLogKeysEnum.SOURCE]: <Th key={AppLogKeysEnum.SOURCE}>{t('app:logs_keys_source')}</Th>,
      [AppLogKeysEnum.CREATED_TIME]: (
        <Th key={AppLogKeysEnum.CREATED_TIME}>{t('app:logs_keys_createdTime')}</Th>
      ),
      [AppLogKeysEnum.LAST_CONVERSATION_TIME]: (
        <Th key={AppLogKeysEnum.LAST_CONVERSATION_TIME}>
          {t('app:logs_keys_lastConversationTime')}
        </Th>
      ),
      [AppLogKeysEnum.USER]: <Th key={AppLogKeysEnum.USER}>{t('app:logs_chat_user')}</Th>,
      [AppLogKeysEnum.REGION]: (
        <Th key={AppLogKeysEnum.REGION}>
          <UserIpTypeFilter
            userIpType={userIpType}
            setUserIpType={setUserIpType}
            menuButtonProps={{
              fontSize: '12.8px',
              fontWeight: 'medium',
              color: 'myGray.600',
              px: 0,
              _hover: {},
              _active: {}
            }}
          />
        </Th>
      ),
      [AppLogKeysEnum.TITLE]: <Th key={AppLogKeysEnum.TITLE}>{t('app:logs_title')}</Th>,
      [AppLogKeysEnum.SESSION_ID]: (
        <Th key={AppLogKeysEnum.SESSION_ID}>{t('app:logs_keys_sessionId')}</Th>
      ),
      [AppLogKeysEnum.MESSAGE_COUNT]: (
        <Th key={AppLogKeysEnum.MESSAGE_COUNT}>{t('app:logs_message_total')}</Th>
      ),
      [AppLogKeysEnum.FEEDBACK]: (
        <Th key={AppLogKeysEnum.FEEDBACK}>
          <FeedbackTypeFilter
            feedbackType={feedbackType}
            setFeedbackType={setFeedbackType}
            unreadOnly={unreadOnly}
            setUnreadOnly={setUnreadOnly}
            placement="right"
            menuButtonProps={{
              fontSize: '12.8px',
              fontWeight: 'medium',
              color: 'myGray.600',
              px: 0,
              _hover: {},
              _active: {}
            }}
          />
        </Th>
      ),
      [AppLogKeysEnum.CUSTOM_FEEDBACK]: (
        <Th key={AppLogKeysEnum.CUSTOM_FEEDBACK}>
          {t('common:core.app.feedback.Custom feedback')}
        </Th>
      ),
      [AppLogKeysEnum.ANNOTATED_COUNT]: (
        <Th key={AppLogKeysEnum.ANNOTATED_COUNT}>
          <Flex gap={1} alignItems={'center'}>
            {t('app:mark_count')}
            <QuestionTip label={t('common:core.chat.Mark Description')} />
          </Flex>
        </Th>
      ),
      [AppLogKeysEnum.RESPONSE_TIME]: (
        <Th key={AppLogKeysEnum.RESPONSE_TIME}>{t('app:logs_response_time')}</Th>
      ),
      [AppLogKeysEnum.ERROR_COUNT]: (
        <Th key={AppLogKeysEnum.ERROR_COUNT}>{t('app:logs_error_count')}</Th>
      ),
      [AppLogKeysEnum.POINTS]: <Th key={AppLogKeysEnum.POINTS}>{t('app:logs_points')}</Th>,
      [AppLogKeysEnum.OPTIMIZED_COUNT]: (
        <Th key={AppLogKeysEnum.OPTIMIZED_COUNT}>{t('app:logs_keys_optimizedCount')}</Th>
      ),
      [AppLogKeysEnum.VERSION_NAME]: (
        <Th key={AppLogKeysEnum.VERSION_NAME}>{t('app:logs_keys_versionName')}</Th>
      )
    }),
    [t, feedbackType, setFeedbackType, unreadOnly, setUnreadOnly, userIpType, setUserIpType]
  );

  const getCellRenderMap = useCallback(
    (item: AppLogsListItemType) => ({
      [AppLogKeysEnum.SOURCE]: (
        <Td key={AppLogKeysEnum.SOURCE}>
          {/* @ts-ignore */}
          {item.sourceName || t(ChatSourceMap[item.source]?.name) || item.source}
        </Td>
      ),
      [AppLogKeysEnum.CREATED_TIME]: (
        <Td key={AppLogKeysEnum.CREATED_TIME}>
          {dayjs(item.createTime).format('YYYY/MM/DD HH:mm')}
        </Td>
      ),
      [AppLogKeysEnum.LAST_CONVERSATION_TIME]: (
        <Td key={AppLogKeysEnum.LAST_CONVERSATION_TIME}>
          {dayjs(item.updateTime).format('YYYY/MM/DD HH:mm')}
        </Td>
      ),
      [AppLogKeysEnum.USER]: (
        <Td key={AppLogKeysEnum.USER}>
          <Box>
            {!!item.outLinkUid ? (
              item.outLinkUid
            ) : item.sourceMember ? (
              <UserBox sourceMember={item.sourceMember} />
            ) : (
              '-'
            )}
          </Box>
        </Td>
      ),
      [AppLogKeysEnum.REGION]: (
        <Td key={AppLogKeysEnum.REGION}>
          {userIpType === 'only_ip'
            ? item.originIp || '-'
            : userIpType === 'only_region'
              ? item.originIp !== item.region
                ? item.region || '-'
                : '-'
              : item.originIp
                ? `${item.region || '-'}: ${item.originIp}`
                : '-'}
        </Td>
      ),
      [AppLogKeysEnum.TITLE]: (
        <Td key={AppLogKeysEnum.TITLE} className="textEllipsis" maxW={'250px'}>
          {item.customTitle || item.title}
        </Td>
      ),
      [AppLogKeysEnum.SESSION_ID]: (
        <Td key={AppLogKeysEnum.SESSION_ID} className="textEllipsis" maxW={'200px'}>
          {item.chatId || '-'}
        </Td>
      ),
      [AppLogKeysEnum.MESSAGE_COUNT]: (
        <Td key={AppLogKeysEnum.MESSAGE_COUNT}>{item.messageCount}</Td>
      ),
      [AppLogKeysEnum.FEEDBACK]: (
        <Td key={AppLogKeysEnum.FEEDBACK}>
          <Flex gap={3} px={1}>
            {!!item?.userGoodFeedbackCount && (
              <Flex alignItems={'center'}>
                <MyIcon mr={1} name={'core/chat/feedback/goodLight'} color={'green.500'} w={4} />
                {item.userGoodFeedbackCount}
              </Flex>
            )}
            {!!item?.userBadFeedbackCount && (
              <Flex alignItems={'center'}>
                <MyIcon mr={1} name={'core/chat/feedback/badLight'} color={'yellow.500'} w={4} />
                {item.userBadFeedbackCount}
              </Flex>
            )}
            {!item?.userGoodFeedbackCount && !item?.userBadFeedbackCount && <>-</>}
          </Flex>
        </Td>
      ),
      [AppLogKeysEnum.CUSTOM_FEEDBACK]: (
        <Td key={AppLogKeysEnum.CUSTOM_FEEDBACK}>{item.customFeedbacksCount || '-'}</Td>
      ),
      [AppLogKeysEnum.ANNOTATED_COUNT]: (
        <Td key={AppLogKeysEnum.ANNOTATED_COUNT}>{item.markCount}</Td>
      ),
      [AppLogKeysEnum.RESPONSE_TIME]: (
        <Td key={AppLogKeysEnum.RESPONSE_TIME}>
          {item.averageResponseTime ? `${item.averageResponseTime.toFixed(2)}s` : '-'}
        </Td>
      ),
      [AppLogKeysEnum.ERROR_COUNT]: (
        <Td key={AppLogKeysEnum.ERROR_COUNT}>{item.errorCount || '-'}</Td>
      ),
      [AppLogKeysEnum.POINTS]: (
        <Td key={AppLogKeysEnum.POINTS}>
          {item.totalPoints ? `${item.totalPoints.toFixed(2)}` : '-'}
        </Td>
      ),
      [AppLogKeysEnum.OPTIMIZED_COUNT]: (
        <Td key={AppLogKeysEnum.OPTIMIZED_COUNT}> {item.correctionCount} </Td>
      ),
      [AppLogKeysEnum.VERSION_NAME]: (
        <Td key={AppLogKeysEnum.VERSION_NAME}>{item.versionName || '-'}</Td>
      )
    }),
    [t, userIpType]
  );

  return (
    <MyBox isLoading={isLoading} display={'flex'} flexDir={'column'} h={'full'} px={px}>
      <TableContainer mt={[2, 4]} flex={'1 0 0'} overflowY={'auto'}>
        <Table variant={'simple'} fontSize={'sm'}>
          <Thead>
            <Tr>
              <Th>
                <Checkbox isChecked={isSelecteAll} onChange={selectAllTrigger} />
              </Th>
              {logKeys
                .filter((logKey) => logKey.enable)
                .map((logKey) => HeaderRenderMap[logKey.key])}
              <Th>{t('common:Action')}</Th>
            </Tr>
          </Thead>
          <Tbody fontSize={'xs'}>
            {logs.map((item) => {
              const cellRenderMap = getCellRenderMap(item);
              return (
                <Tr
                  key={item._id}
                  _hover={{ bg: 'myWhite.600' }}
                  cursor={'pointer'}
                  onClick={() => setDetailLogsId(item.chatId)}
                >
                  <Td>
                    <HStack onClick={(e) => e.stopPropagation()}>
                      <Checkbox isChecked={isSelected(item)} onChange={() => toggleSelect(item)} />
                    </HStack>
                  </Td>
                  {logKeys
                    .filter((logKey) => logKey.enable)
                    .map((logKey) => cellRenderMap[logKey.key as AppLogKeysEnum])}
                  <Td onClick={(e) => e.stopPropagation()}>
                    <PopoverConfirm
                      content={t('app:confirm_delete_chat_content')}
                      type="delete"
                      onConfirm={() => handleDelete([item.chatId])}
                      Trigger={
                        <Flex>
                          <MyIconButton icon={'delete'} hoverColor={'red.600'} hoverBg="red.100" />
                        </Flex>
                      }
                    />
                  </Td>
                </Tr>
              );
            })}
          </Tbody>
        </Table>
        {logs.length === 0 && !isLoading && <EmptyTip text={t('app:logs_empty')}></EmptyTip>}
      </TableContainer>

      <FloatingActionBar
        pb={0}
        Controler={
          <HStack>
            <Button
              variant={'whiteDanger'}
              onClick={() =>
                openConfirmDelete({
                  onConfirm: () => handleDelete(chatIds),
                  customContent: t('app:confirm_delete_chats', {
                    n: chatIds.length
                  })
                })()
              }
            >
              {t('common:Delete')} ({chatIds.length})
            </Button>
          </HStack>
        }
      >
        {total > pageSize && (
          <Flex justifyContent={'center'}>
            <Pagination />
          </Flex>
        )}
      </FloatingActionBar>

      {!!detailLogsId && (
        <DetailLogsModal
          appId={appId}
          chatId={detailLogsId}
          onClose={() => {
            setDetailLogsId(undefined);
            getData(pageNum);
          }}
        />
      )}

      <ConfirmDeleteModal />
    </MyBox>
  );
};

export default React.memo(LogTable);
