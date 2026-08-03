/**
 * @file 日志列表组件
 * @description 智能客服应用的对话日志列表页面，显示筛选后的日志数据
 */
import { Box, Flex, Table, TableContainer, Tbody, Td, Th, Thead, Tr } from '@chakra-ui/react';
import { ChatSourceMap, FeedbackFilterEnum } from '@fastgpt/global/core/chat/constants';
import React, { useMemo, useEffect, useState } from 'react';
import { useTranslation } from 'next-i18next';
import { usePagination } from '@fastgpt/web/hooks/usePagination';
import { getAppChatLogs } from '@/web/core/app/api/log';
import type { AppLogsListItemType } from '@/types/app';
import dayjs from 'dayjs';
import MyIcon from '@fastgpt/web/components/common/Icon';
import EmptyTip from '@fastgpt/web/components/common/EmptyTip';
import dynamic from 'next/dynamic';
import MyBox from '@fastgpt/web/components/common/MyBox';
import { useContextSelector } from 'use-context-selector';
import { AppContext } from '../context';
import type { LogFiltersType } from './LogFilters';
import { AppLogKeysEnum } from '@fastgpt/global/core/app/logs/constants';

const DetailLogsModal = dynamic(() => import('./DetailLogs'));

interface LogListProps {
  filters: LogFiltersType | null;
  onTotalChange?: (total: number) => void;
  refreshKey?: number;
}

const LogList: React.FC<LogListProps> = ({ filters, onTotalChange, refreshKey }) => {
  const { t } = useTranslation();
  const [detailLogsId, setDetailLogsId] = useState<string>();
  const appId = useContextSelector(AppContext, (v) => v.appId);

  // 根据传入的筛选条件生成请求参数
  const params = useMemo(() => {
    if (!filters) return null;

    return {
      appId,
      dateStart: filters.dateRange.from!,
      dateEnd: filters.dateRange.to!,
      sources: filters.isSelectAllSource ? undefined : filters.chatSources,
      tmbIds: filters.isSelectAllTmb ? undefined : filters.selectTmbIds,
      chatSearch: filters.chatSearch,
      feedbackFilter: filters.isSelectAllFeedback ? undefined : filters.feedbackFilters
    };
  }, [appId, filters]);

  const {
    data: logs,
    isLoading,
    Pagination,
    getData,
    pageNum,
    total
  } = usePagination(getAppChatLogs, {
    defaultPageSize: 20,
    params: params || undefined,
    disabled: !params,
    refreshDeps: [params, refreshKey]
  });

  // Report total to parent component
  useEffect(() => {
    onTotalChange?.(total);
  }, [total, onTotalChange]);

  const HeaderRenderMap: Record<string, React.ReactNode> = useMemo(() => {
    if (!filters?.logKeys) return {};

    return {
      [AppLogKeysEnum.SOURCE]: (
        <Th key={AppLogKeysEnum.SOURCE} data-testid="app-detail-conversation-logs-log-list-th-1">
          {t('app:logs_keys_source')}
        </Th>
      ),
      [AppLogKeysEnum.CREATED_TIME]: (
        <Th
          key={AppLogKeysEnum.CREATED_TIME}
          data-testid="app-detail-conversation-logs-log-list-th-2"
        >
          {t('app:logs_keys_createdTime')}
        </Th>
      ),
      [AppLogKeysEnum.LAST_CONVERSATION_TIME]: (
        <Th
          key={AppLogKeysEnum.LAST_CONVERSATION_TIME}
          data-testid="app-detail-conversation-logs-log-list-th-3"
        >
          {t('app:logs_keys_lastConversationTime')}
        </Th>
      ),
      [AppLogKeysEnum.USER]: (
        <Th key={AppLogKeysEnum.USER} data-testid="app-detail-conversation-logs-log-list-th-4">
          {t('app:logs_chat_user')}
        </Th>
      ),
      [AppLogKeysEnum.TITLE]: (
        <Th
          w={'336px'}
          key={AppLogKeysEnum.TITLE}
          data-testid="app-detail-conversation-logs-log-list-th-5"
        >
          {t('app:logs_title')}
        </Th>
      ),
      [AppLogKeysEnum.MESSAGE_COUNT]: (
        <Th
          key={AppLogKeysEnum.MESSAGE_COUNT}
          data-testid="app-detail-conversation-logs-log-list-th-6"
        >
          {t('app:logs_message_total')}
        </Th>
      ),
      [AppLogKeysEnum.FEEDBACK]: (
        <Th key={AppLogKeysEnum.FEEDBACK} data-testid="app-detail-conversation-logs-log-list-th-7">
          {t('app:logs_keys_feedback')}
        </Th>
      ),
      [AppLogKeysEnum.OPTIMIZED_COUNT]: (
        <Th
          key={AppLogKeysEnum.OPTIMIZED_COUNT}
          data-testid="app-detail-conversation-logs-log-list-th-8"
        >
          {t('app:logs_keys_optimizedCount')}
        </Th>
      ),
      [AppLogKeysEnum.RESPONSE_TIME]: (
        <Th
          key={AppLogKeysEnum.RESPONSE_TIME}
          data-testid="app-detail-conversation-logs-log-list-th-9"
        >
          {t('app:logs_response_time')}
        </Th>
      ),
      [AppLogKeysEnum.ERROR_COUNT]: (
        <Th
          key={AppLogKeysEnum.ERROR_COUNT}
          data-testid="app-detail-conversation-logs-log-list-th-10"
        >
          {t('app:logs_error_count')}
        </Th>
      ),
      [AppLogKeysEnum.VERSION_NAME]: (
        <Th
          key={AppLogKeysEnum.VERSION_NAME}
          data-testid="app-detail-conversation-logs-log-list-th-11"
        >
          {t('app:logs_keys_versionName')}
        </Th>
      )
    };
  }, [t, filters?.logKeys]);

  const getCellRenderMap = (item: AppLogsListItemType): Record<string, React.ReactNode> => ({
    [AppLogKeysEnum.SOURCE]: (
      <Td key={AppLogKeysEnum.SOURCE} data-testid="app-detail-conversation-logs-log-list-td-1">
        {/* @ts-ignore */}
        {item.sourceName || t(ChatSourceMap[item.source]?.name) || item.source}
      </Td>
    ),
    [AppLogKeysEnum.CREATED_TIME]: (
      <Td
        key={AppLogKeysEnum.CREATED_TIME}
        data-testid="app-detail-conversation-logs-log-list-td-2"
      >
        {dayjs(item.createTime).format('YYYY-MM-DD HH:mm:ss')}
      </Td>
    ),
    [AppLogKeysEnum.LAST_CONVERSATION_TIME]: (
      <Td
        key={AppLogKeysEnum.LAST_CONVERSATION_TIME}
        data-testid="app-detail-conversation-logs-log-list-td-3"
      >
        {dayjs(item.updateTime).format('YYYY-MM-DD HH:mm:ss')}
      </Td>
    ),
    [AppLogKeysEnum.USER]: (
      <Td key={AppLogKeysEnum.USER} data-testid="app-detail-conversation-logs-log-list-td-4">
        <Box data-testid="app-detail-conversation-logs-log-list-box-1">
          {item.source === 'share' ? (
            /* share 渠道：sourceMember（登录用户）优先于 outLinkUid（匿名回退） */
            item.sourceMember ? (
              <Box
                maxW={'150px'}
                whiteSpace={'nowrap'}
                overflow={'hidden'}
                data-testid="app-detail-conversation-logs-log-list-userbox-box-1"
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
          ) : (
            <Box
              maxW={'150px'}
              whiteSpace={'nowrap'}
              overflow={'hidden'}
              data-testid="app-detail-conversation-logs-log-list-box-2"
            >
              {item.sourceMember?.name || '-'}
            </Box>
          )}
        </Box>
      </Td>
    ),
    [AppLogKeysEnum.TITLE]: (
      <Td
        w={'336px'}
        key={AppLogKeysEnum.TITLE}
        className="textEllipsis"
        maxW={'336px'}
        data-testid="app-detail-conversation-logs-log-list-td-5"
      >
        {item.customTitle || item.title}
      </Td>
    ),
    [AppLogKeysEnum.MESSAGE_COUNT]: (
      <Td
        key={AppLogKeysEnum.MESSAGE_COUNT}
        data-testid="app-detail-conversation-logs-log-list-td-6"
      >
        {item.messageCount}
      </Td>
    ),
    [AppLogKeysEnum.FEEDBACK]: (
      <Td
        key={AppLogKeysEnum.FEEDBACK}
        w={'100px'}
        data-testid="app-detail-conversation-logs-log-list-td-7"
      >
        <Flex data-testid="app-detail-conversation-logs-log-list-flex-1">
          {!!item?.userGoodFeedbackCount && (
            <Flex
              mb={item?.userGoodFeedbackCount ? 1 : 0}
              px={2}
              py={1}
              alignItems={'center'}
              justifyContent={'center'}
              borderRadius={'sm'}
              data-testid="app-detail-conversation-logs-log-list-flex-2"
            >
              <MyIcon
                mr={1}
                name={'core/chat/feedback/goodLight'}
                w={'16px'}
                color={'green.500'}
                data-testid="app-detail-conversation-logs-log-list-icon-1"
              />
              {item.userGoodFeedbackCount}
            </Flex>
          )}
          {!!item?.userBadFeedbackCount && (
            <Flex
              px={2}
              py={1}
              alignItems={'center'}
              alignSelf={'baseline'}
              justifyContent={'center'}
              borderRadius={'sm'}
              data-testid="app-detail-conversation-logs-log-list-flex-3"
            >
              <MyIcon
                color={'yellow.500'}
                mr={1}
                name={'core/chat/feedback/badLight'}
                w={'16px'}
                data-testid="app-detail-conversation-logs-log-list-icon-2"
              />
              {item.userBadFeedbackCount}
            </Flex>
          )}
          {!item?.userGoodFeedbackCount && !item?.userBadFeedbackCount && <>-</>}
        </Flex>
      </Td>
    ),
    [AppLogKeysEnum.OPTIMIZED_COUNT]: (
      <Td
        key={AppLogKeysEnum.OPTIMIZED_COUNT}
        data-testid="app-detail-conversation-logs-log-list-td-8"
      >
        {item.correctionCount || 0}
      </Td>
    ),
    [AppLogKeysEnum.RESPONSE_TIME]: (
      <Td
        key={AppLogKeysEnum.RESPONSE_TIME}
        data-testid="app-detail-conversation-logs-log-list-td-9"
      >
        {item.averageResponseTime ? `${item.averageResponseTime.toFixed(2)}s` : '-'}
      </Td>
    ),
    [AppLogKeysEnum.ERROR_COUNT]: (
      <Td
        key={AppLogKeysEnum.ERROR_COUNT}
        data-testid="app-detail-conversation-logs-log-list-td-10"
      >
        {item.errorCount || '-'}
      </Td>
    ),
    [AppLogKeysEnum.VERSION_NAME]: (
      <Td
        key={AppLogKeysEnum.VERSION_NAME}
        data-testid="app-detail-conversation-logs-log-list-td-11"
      >
        {item.versionName || '-'}
      </Td>
    )
  });

  return (
    <MyBox
      isLoading={isLoading}
      display={'flex'}
      flexDir={'column'}
      h={'full'}
      data-testid="app-detail-conversation-logs-log-list-box-1-1"
    >
      <TableContainer
        flex={'1 0 0'}
        overflowY={'auto'}
        data-testid="app-detail-conversation-logs-log-list-table-container-1"
      >
        <Table
          variant={'simple'}
          fontSize={'sm'}
          data-testid="app-detail-conversation-logs-log-list-table-1"
        >
          <Thead data-testid="app-detail-conversation-logs-log-list-thead-1">
            <Tr data-testid="app-detail-conversation-logs-log-list-tr-1">
              {filters?.logKeys
                .filter((logKey) => logKey.enable)
                .map((logKey) => HeaderRenderMap[logKey.key])}
            </Tr>
          </Thead>
          <Tbody fontSize={'xs'} data-testid="app-detail-conversation-logs-log-list-tbody-1">
            {logs?.map((item) => {
              const cellRenderMap = getCellRenderMap(item as any);
              return (
                <Tr
                  key={item._id}
                  _hover={{ bg: 'myGray.50' }}
                  cursor={'pointer'}
                  title={t('common:core.view_chat_detail')}
                  onClick={() => setDetailLogsId(item.chatId)}
                  data-testid="app-detail-conversation-logs-log-list-tr-2"
                >
                  {filters?.logKeys
                    .filter((logKey) => logKey.enable)
                    .map((logKey) => cellRenderMap[logKey.key])}
                </Tr>
              );
            })}
          </Tbody>
        </Table>
        {(!logs || logs.length === 0) && !isLoading && (
          <EmptyTip
            text={t('app:logs_empty')}
            data-testid="app-detail-conversation-logs-log-list-empty-tip-1"
          ></EmptyTip>
        )}
      </TableContainer>

      <Flex
        mt={3}
        justifyContent={'center'}
        data-testid="app-detail-conversation-logs-log-list-flex-4"
      >
        <Pagination data-testid="app-detail-conversation-logs-log-list-pagination-el-1" />
      </Flex>

      {!!detailLogsId && (
        <DetailLogsModal
          appId={appId}
          chatId={detailLogsId}
          title={logs?.find((item) => item._id === detailLogsId)?.customTitle || undefined}
          onClose={() => {
            setDetailLogsId(undefined);
          }}
          data-testid="app-detail-conversation-logs-log-list-detaillogsmodal-modal-"
        />
      )}
    </MyBox>
  );
};

export default React.memo(LogList);
