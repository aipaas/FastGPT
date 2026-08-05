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
import { ChatSourceMap } from '@fastgpt/global/core/chat/constants';
import { ChatSourceEnum } from '@fastgpt/global/core/chat/constants';
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'next-i18next';
import { useRequest } from '@fastgpt/web/hooks/useRequest';
import { AppLogKeysEnum, AppLogKeysEnumMap } from '@fastgpt/global/core/app/logs/constants';
import PopoverConfirm from '@fastgpt/web/components/common/MyPopover/PopoverConfirm';
import { downloadFetch } from '@/web/common/system/utils';
import { usePagination } from '@fastgpt/web/hooks/usePagination';
import { getAppChatLogs } from '@/web/core/app/api/log';
import QuestionTip from '@fastgpt/web/components/common/MyTooltip/QuestionTip';
import type { AppLogsListItemType } from '@fastgpt/global/openapi/core/app/log/api';
import dayjs from 'dayjs';
import MyIcon from '@fastgpt/web/components/common/Icon';
import EmptyTip from '@fastgpt/web/components/common/EmptyTip';
import dynamic from 'next/dynamic';
import FeedbackTypeFilter from './FeedbackTypeFilter';
import UserIpTypeFilter, { type UserIpTypeValue } from './UserIpTypeFilter';
import ErrorCountFilter from './ErrorCountFilter';
import MyBox from '@fastgpt/web/components/common/MyBox';
import { useContextSelector } from 'use-context-selector';
import { AppContext } from '../context';
import { useMemoEnhance } from '@fastgpt/web/hooks/useMemoEnhance';
import { batchDeleteChatHistories } from '@/web/core/chat/history/api';
import { useTableMultipleSelect } from '@fastgpt/web/hooks/useTableMultipleSelect';
import MyIconButton from '@fastgpt/web/components/common/Icon/button';
import { useConfirm } from '@fastgpt/web/hooks/useConfirm';
import { LogsContext } from './context';

const DetailLogsModal = dynamic(() => import('./DetailLogsModal'));

const LogTable = (props: { appId?: string }) => {
  const { t } = useTranslation();
  const appId = useContextSelector(AppContext, (v) => v.appId || props.appId);
  const appName = useContextSelector(AppContext, (v) => v.appDetail.name);

  const [detailLogsId, setDetailLogsId] = useState<string>();
  const [unreadOnly, setUnreadOnly] = useState<boolean>(false);
  const [userIpType, setUserIpType] = useState<UserIpTypeValue>('all');
  const [feedbackType, setFeedbackType] = useState<'all' | 'has_feedback' | 'good' | 'bad'>('all');
  const [errorFilter, setErrorFilter] = useState<'all' | 'has_error'>('all');

  const dateRange = useContextSelector(LogsContext, (v) => v.dateRange);
  const chatSources = useContextSelector(LogsContext, (v) => v.chatSources);
  const isSelectAllSource = useContextSelector(LogsContext, (v) => v.isSelectAllSource);
  const chatSearch = useContextSelector(LogsContext, (v) => v.chatSearch);
  const selectedUsers = useContextSelector(LogsContext, (v) => v.selectedUsers);
  const isSelectAllUser = useContextSelector(LogsContext, (v) => v.isSelectAllUser);
  const logKeys = useContextSelector(LogsContext, (v) => v.logKeys);
  const contextSetTotal = useContextSelector(LogsContext, (v) => v.setTotal);
  const setOnExport = useContextSelector(LogsContext, (v) => v.setOnExport);

  const { tmbIds, outLinkUids } = useMemo(() => {
    if (isSelectAllUser || selectedUsers.length === 0) {
      return { tmbIds: undefined, outLinkUids: undefined };
    }
    return {
      tmbIds: selectedUsers.filter((u) => u.tmbId && !u.outLinkUid).map((u) => u.tmbId!),
      outLinkUids: selectedUsers.filter((u) => u.outLinkUid).map((u) => u.outLinkUid!)
    };
  }, [selectedUsers, isSelectAllUser]);

  const { runAsync: exportLogs } = useRequest(
    async () => {
      const enabledKeys = logKeys.filter((item) => item.enable).map((item) => item.key);
      const headerTitle = enabledKeys.map((k) => t(AppLogKeysEnumMap[k])).join(',');
      await downloadFetch({
        url: '/api/core/app/logs/exportLogs',
        filename: t('app:export_log_filename', { name: appName }),
        body: {
          appId,
          dateStart: dayjs(dateRange.from || new Date()).format(),
          dateEnd: dayjs(dateRange.to || new Date()).format(),
          sources: isSelectAllSource ? undefined : chatSources,
          tmbIds: tmbIds?.length ? tmbIds : undefined,
          outLinkUids: outLinkUids?.length ? outLinkUids : undefined,
          chatSearch,
          title: `${headerTitle},${t('app:logs_keys_chatDetails')}`,
          logKeys: enabledKeys,
          sourcesMap: Object.fromEntries(
            Object.entries(ChatSourceMap).map(([key, config]) => [
              key,
              { label: t(config.name as any) }
            ])
          ),
          feedbackType,
          unreadOnly,
          errorFilter: errorFilter === 'all' ? undefined : errorFilter
        }
      });
    },
    { errorToast: t('app:export_failed') }
  );

  useEffect(() => {
    setOnExport(exportLogs);
    return () => setOnExport(undefined);
  }, [exportLogs, setOnExport]);

  const params = useMemoEnhance(
    () => ({
      appId: appId!,
      dateStart: dateRange.from!,
      dateEnd: dateRange.to!,
      sources: isSelectAllSource ? undefined : chatSources,
      tmbIds: tmbIds?.length ? tmbIds : undefined,
      outLinkUids: outLinkUids?.length ? outLinkUids : undefined,
      chatSearch,
      feedbackType,
      unreadOnly: feedbackType === 'all' ? undefined : unreadOnly,
      errorFilter: errorFilter === 'all' ? undefined : errorFilter
    }),
    [
      appId,
      chatSources,
      dateRange.from,
      dateRange.to,
      isSelectAllSource,
      tmbIds,
      outLinkUids,
      chatSearch,
      feedbackType,
      unreadOnly,
      errorFilter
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
    contextSetTotal(total);
  }, [total, contextSetTotal]);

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
      await batchDeleteChatHistories({ appId: appId!, chatIds });
      await getData(pageNum);
    },
    {
      successToast: t('common:delete_success')
    }
  );

  const HeaderRenderMap = useMemoEnhance(
    () => ({
      [AppLogKeysEnum.SOURCE]: (
        <Th key={AppLogKeysEnum.SOURCE} data-testid="app-detail-logs-log-table-th-1">
          {t('app:logs_keys_source')}
        </Th>
      ),
      [AppLogKeysEnum.CREATED_TIME]: (
        <Th key={AppLogKeysEnum.CREATED_TIME} data-testid="app-detail-logs-log-table-th-2">
          {t('app:logs_keys_createdTime')}
        </Th>
      ),
      [AppLogKeysEnum.LAST_CONVERSATION_TIME]: (
        <Th
          key={AppLogKeysEnum.LAST_CONVERSATION_TIME}
          data-testid="app-detail-logs-log-table-th-3"
        >
          {t('app:logs_keys_lastConversationTime')}
        </Th>
      ),
      [AppLogKeysEnum.USER]: (
        <Th key={AppLogKeysEnum.USER} data-testid="app-detail-logs-log-table-th-4">
          {t('app:logs_chat_user')}
        </Th>
      ),
      [AppLogKeysEnum.REGION]: (
        <Th key={AppLogKeysEnum.REGION} data-testid="app-detail-logs-log-table-th-5">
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
            data-testid="app-detail-logs-log-table-useriptypefilter-el-1"
          />
        </Th>
      ),
      [AppLogKeysEnum.TITLE]: (
        <Th key={AppLogKeysEnum.TITLE} data-testid="app-detail-logs-log-table-th-6">
          {t('app:logs_title')}
        </Th>
      ),
      [AppLogKeysEnum.SESSION_ID]: (
        <Th key={AppLogKeysEnum.SESSION_ID} data-testid="app-detail-logs-log-table-th-7">
          {t('app:logs_keys_sessionId')}
        </Th>
      ),
      [AppLogKeysEnum.MESSAGE_COUNT]: (
        <Th key={AppLogKeysEnum.MESSAGE_COUNT} data-testid="app-detail-logs-log-table-th-8">
          {t('app:logs_message_total')}
        </Th>
      ),
      [AppLogKeysEnum.FEEDBACK]: (
        <Th key={AppLogKeysEnum.FEEDBACK} data-testid="app-detail-logs-log-table-th-9">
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
            data-testid="app-detail-logs-log-table-feedbacktypefilter-el-1"
          />
        </Th>
      ),
      [AppLogKeysEnum.CUSTOM_FEEDBACK]: (
        <Th key={AppLogKeysEnum.CUSTOM_FEEDBACK} data-testid="app-detail-logs-log-table-th-10">
          {t('common:core.app.feedback.Custom feedback')}
        </Th>
      ),
      [AppLogKeysEnum.ANNOTATED_COUNT]: (
        <Th key={AppLogKeysEnum.ANNOTATED_COUNT} data-testid="app-detail-logs-log-table-th-11">
          <Flex gap={1} alignItems={'center'} data-testid="app-detail-logs-log-table-flex-1">
            {t('app:mark_count')}
            <QuestionTip
              label={t('common:core.chat.Mark Description')}
              data-testid="app-detail-logs-log-table-question-tip-1"
            />
          </Flex>
        </Th>
      ),
      [AppLogKeysEnum.RESPONSE_TIME]: (
        <Th key={AppLogKeysEnum.RESPONSE_TIME} data-testid="app-detail-logs-log-table-th-12">
          {t('app:logs_response_time')}
        </Th>
      ),
      [AppLogKeysEnum.ERROR_COUNT]: (
        <Th key={AppLogKeysEnum.ERROR_COUNT} data-testid="app-detail-logs-log-table-th-13">
          <ErrorCountFilter
            errorFilter={errorFilter}
            setErrorFilter={setErrorFilter}
            placement="right"
            menuButtonProps={{
              fontSize: '12.8px',
              fontWeight: 'medium',
              color: 'myGray.600',
              px: 0,
              _hover: {},
              _active: {}
            }}
            data-testid="app-detail-logs-log-table-errorcountfilter-el-1"
          />
        </Th>
      ),
      [AppLogKeysEnum.POINTS]: (
        <Th key={AppLogKeysEnum.POINTS} data-testid="app-detail-logs-log-table-th-14">
          {t('app:logs_points')}
        </Th>
      ),
      [AppLogKeysEnum.OPTIMIZED_COUNT]: (
        <Th key={AppLogKeysEnum.OPTIMIZED_COUNT} data-testid="app-detail-logs-log-table-th-15">
          {t('app:logs_keys_optimizedCount')}
        </Th>
      ),
      [AppLogKeysEnum.VERSION_NAME]: (
        <Th key={AppLogKeysEnum.VERSION_NAME} data-testid="app-detail-logs-log-table-th-16">
          {t('app:logs_keys_versionName')}
        </Th>
      )
    }),
    [t, feedbackType, unreadOnly, userIpType, errorFilter]
  );

  const getCellRenderMap = useCallback(
    (item: AppLogsListItemType) => ({
      [AppLogKeysEnum.SOURCE]: (
        <Td key={AppLogKeysEnum.SOURCE} data-testid="app-detail-logs-log-table-td-1">
          {/* @ts-ignore */}
          {item.sourceName || t(ChatSourceMap[item.source]?.name) || item.source}
        </Td>
      ),
      [AppLogKeysEnum.CREATED_TIME]: (
        <Td key={AppLogKeysEnum.CREATED_TIME} data-testid="app-detail-logs-log-table-td-2">
          {dayjs(item.createTime).format('YYYY/MM/DD HH:mm')}
        </Td>
      ),
      [AppLogKeysEnum.LAST_CONVERSATION_TIME]: (
        <Td
          key={AppLogKeysEnum.LAST_CONVERSATION_TIME}
          data-testid="app-detail-logs-log-table-td-3"
        >
          {dayjs(item.updateTime).format('YYYY/MM/DD HH:mm')}
        </Td>
      ),
      [AppLogKeysEnum.USER]: (
        <Td key={AppLogKeysEnum.USER} data-testid="app-detail-logs-log-table-td-4">
          <Box data-testid="app-detail-logs-log-table-box-1">
            {item.source === 'share' ? (
              /* share 渠道：sourceMember（登录用户）优先于 outLinkUid（匿名回退） */
              item.sourceMember ? (
                <Box
                  maxW={'150px'}
                  whiteSpace={'nowrap'}
                  overflow={'hidden'}
                  data-testid="app-detail-logs-log-table-userbox-box-1"
                >
                  {item.sourceMember.name || '-'}
                </Box>
              ) : !!item.outLinkUid ? (
                item.outLinkUid
              ) : (
                '-'
              )
            ) : /* 其他渠道：保持原渲染逻辑 */
            !!item.outLinkUid ? (
              item.outLinkUid
            ) : item.sourceMember ? (
              item.sourceMember.name
            ) : (
              '-'
            )}
          </Box>
        </Td>
      ),
      [AppLogKeysEnum.REGION]: (
        <Td key={AppLogKeysEnum.REGION} data-testid="app-detail-logs-log-table-td-5">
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
        <Td
          key={AppLogKeysEnum.TITLE}
          className="textEllipsis"
          maxW={'250px'}
          data-testid="app-detail-logs-log-table-td-6"
        >
          {item.customTitle || item.title}
        </Td>
      ),
      [AppLogKeysEnum.SESSION_ID]: (
        <Td
          key={AppLogKeysEnum.SESSION_ID}
          className="textEllipsis"
          maxW={'200px'}
          data-testid="app-detail-logs-log-table-td-7"
        >
          {item.chatId || '-'}
        </Td>
      ),
      [AppLogKeysEnum.MESSAGE_COUNT]: (
        <Td key={AppLogKeysEnum.MESSAGE_COUNT} data-testid="app-detail-logs-log-table-td-8">
          {item.messageCount}
        </Td>
      ),
      [AppLogKeysEnum.FEEDBACK]: (
        <Td key={AppLogKeysEnum.FEEDBACK} data-testid="app-detail-logs-log-table-td-9">
          <Flex gap={3} px={1} data-testid="app-detail-logs-log-table-flex-2">
            {!!item?.userGoodFeedbackCount && (
              <Flex alignItems={'center'} data-testid="app-detail-logs-log-table-flex-3">
                <MyIcon
                  mr={1}
                  name={'core/chat/feedback/goodLight'}
                  color={'green.500'}
                  w={4}
                  data-testid="app-detail-logs-log-table-icon-1"
                />
                {item.userGoodFeedbackCount}
              </Flex>
            )}
            {!!item?.userBadFeedbackCount && (
              <Flex alignItems={'center'} data-testid="app-detail-logs-log-table-flex-4">
                <MyIcon
                  mr={1}
                  name={'core/chat/feedback/badLight'}
                  color={'yellow.500'}
                  w={4}
                  data-testid="app-detail-logs-log-table-icon-2"
                />
                {item.userBadFeedbackCount}
              </Flex>
            )}
            {!item?.userGoodFeedbackCount && !item?.userBadFeedbackCount && <>-</>}
          </Flex>
        </Td>
      ),
      [AppLogKeysEnum.CUSTOM_FEEDBACK]: (
        <Td key={AppLogKeysEnum.CUSTOM_FEEDBACK} data-testid="app-detail-logs-log-table-td-10">
          {item.customFeedbacksCount || '-'}
        </Td>
      ),
      [AppLogKeysEnum.ANNOTATED_COUNT]: (
        <Td key={AppLogKeysEnum.ANNOTATED_COUNT} data-testid="app-detail-logs-log-table-td-11">
          {item.markCount}
        </Td>
      ),
      [AppLogKeysEnum.RESPONSE_TIME]: (
        <Td key={AppLogKeysEnum.RESPONSE_TIME} data-testid="app-detail-logs-log-table-td-12">
          {item.averageResponseTime ? `${item.averageResponseTime.toFixed(2)}s` : '-'}
        </Td>
      ),
      [AppLogKeysEnum.ERROR_COUNT]: (
        <Td key={AppLogKeysEnum.ERROR_COUNT} data-testid="app-detail-logs-log-table-td-13">
          {item.errorCount || '-'}
        </Td>
      ),
      [AppLogKeysEnum.POINTS]: (
        <Td key={AppLogKeysEnum.POINTS} data-testid="app-detail-logs-log-table-td-14">
          {item.totalPoints ? `${item.totalPoints.toFixed(2)}` : '-'}
        </Td>
      ),
      [AppLogKeysEnum.OPTIMIZED_COUNT]: (
        <Td key={AppLogKeysEnum.OPTIMIZED_COUNT} data-testid="app-detail-logs-log-table-td-15">
          {' '}
          {item.correctionCount}{' '}
        </Td>
      ),
      [AppLogKeysEnum.VERSION_NAME]: (
        <Td key={AppLogKeysEnum.VERSION_NAME} data-testid="app-detail-logs-log-table-td-16">
          {item.versionName || '-'}
        </Td>
      )
    }),
    [t, userIpType]
  );

  return (
    <MyBox
      isLoading={isLoading}
      display={'flex'}
      flexDir={'column'}
      h={'full'}
      px={'16px'}
      data-testid="app-detail-logs-log-table-box-1-1"
    >
      <TableContainer
        mt={[2, 4]}
        flex={'1 0 0'}
        overflowY={'auto'}
        data-testid="app-detail-logs-log-table-table-container-1"
      >
        <Table variant={'simple'} fontSize={'sm'} data-testid="app-detail-logs-log-table-table-1">
          <Thead data-testid="app-detail-logs-log-table-thead-1">
            <Tr data-testid="app-detail-logs-log-table-tr-1">
              <Th data-testid="app-detail-logs-log-table-th-17">
                <Checkbox
                  isChecked={isSelecteAll}
                  onChange={selectAllTrigger}
                  data-testid="app-detail-logs-log-table-checkbox-1"
                />
              </Th>
              {logKeys
                .filter((logKey) => logKey.enable)
                .map((logKey) => HeaderRenderMap[logKey.key])}
              <Th data-testid="app-detail-logs-log-table-th-18">{t('common:Action')}</Th>
            </Tr>
          </Thead>
          <Tbody fontSize={'xs'} data-testid="app-detail-logs-log-table-tbody-1">
            {logs.map((item) => {
              const cellRenderMap = getCellRenderMap(item);
              return (
                <Tr
                  key={item._id}
                  _hover={{ bg: 'myWhite.600' }}
                  cursor={'pointer'}
                  onClick={() => setDetailLogsId(item.chatId)}
                  data-testid="app-detail-logs-log-table-tr-2"
                >
                  <Td data-testid="app-detail-logs-log-table-td-17">
                    <HStack
                      onClick={(e) => e.stopPropagation()}
                      data-testid="app-detail-logs-log-table-hstack-1"
                    >
                      <Checkbox
                        isChecked={isSelected(item)}
                        onChange={() => toggleSelect(item)}
                        data-testid="app-detail-logs-log-table-checkbox-2"
                      />
                    </HStack>
                  </Td>
                  {logKeys
                    .filter((logKey) => logKey.enable)
                    .map((logKey) => cellRenderMap[logKey.key as AppLogKeysEnum])}
                  <Td
                    onClick={(e) => e.stopPropagation()}
                    data-testid="app-detail-logs-log-table-td-18"
                  >
                    <PopoverConfirm
                      content={t('app:confirm_delete_chat_content')}
                      type="delete"
                      onConfirm={() => handleDelete([item.chatId])}
                      Trigger={
                        <Flex data-testid="app-detail-logs-log-table-flex-5">
                          <MyIconButton
                            icon={'delete'}
                            hoverColor={'red.600'}
                            hoverBg="red.100"
                            data-testid="app-detail-logs-log-table-myiconbutton-el-1"
                          />
                        </Flex>
                      }
                    />
                  </Td>
                </Tr>
              );
            })}
          </Tbody>
        </Table>
        {logs.length === 0 && !isLoading && (
          <EmptyTip
            text={t('app:logs_empty')}
            data-testid="app-detail-logs-log-table-empty-tip-1"
          ></EmptyTip>
        )}
      </TableContainer>

      <FloatingActionBar
        pb={0}
        Controler={
          <HStack data-testid="app-detail-logs-log-table-hstack-2">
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
              data-testid="app-detail-logs-log-table-btn-1"
            >
              {t('common:Delete')} ({chatIds.length})
            </Button>
          </HStack>
        }
      >
        {total > pageSize && (
          <Flex justifyContent={'center'} data-testid="app-detail-logs-log-table-flex-6">
            <Pagination data-testid="app-detail-logs-log-table-pagination-el-1" />
          </Flex>
        )}
      </FloatingActionBar>

      {!!detailLogsId && (
        <DetailLogsModal
          appId={appId!}
          chatId={detailLogsId}
          onClose={() => {
            setDetailLogsId(undefined);
            getData(pageNum);
          }}
          data-testid="app-detail-logs-log-table-detaillogsmodal-modal-1"
        />
      )}

      <ConfirmDeleteModal data-testid="app-detail-logs-log-table-confirmdeletemodal-modal-1" />
    </MyBox>
  );
};

export default React.memo(LogTable);
