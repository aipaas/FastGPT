import React, { useMemo, useState } from 'react';
import { Box, Button, Flex, HStack, Input } from '@chakra-ui/react';
import LogTable from './LogTable';
import LogChart from './LogChart';
import { useTranslation } from 'next-i18next';
import FillRowTabs from '@fastgpt/web/components/common/Tabs/FillRowTabs';
import DateRangePicker, {
  type DateRangeType
} from '@fastgpt/web/components/common/DateRangePicker';
import { addDays } from 'date-fns';
import { ChatSourceEnum, ChatSourceMap } from '@fastgpt/global/core/chat/constants';
import MultipleSelect, {
  useMultipleSelect
} from '@fastgpt/web/components/common/MySelect/MultipleSelect';
import { useSystemStore } from '@/web/common/system/useSystemStore';
import ProTag from '@/components/ProTip/Tag';
import ProText from '@/components/ProTip/ProText';
import { useContextSelector } from 'use-context-selector';
import { AppContext } from '@/pageComponents/app/detail/context';
import Avatar from '@fastgpt/web/components/common/Avatar';
import { useScrollPagination } from '@fastgpt/web/hooks/useScrollPagination';
import { getTeamMembers } from '@/web/support/user/team/api';
import { getLogKeys } from '@/web/core/app/api/log';
import { useRequest } from '@fastgpt/web/hooks/useRequest';
import { useLocalStorageState } from 'ahooks';
import type { AppLogKeysType } from '@fastgpt/global/core/app/logs/type';
import {
  AppLogKeysEnum,
  AppLogKeysEnumMap,
  DefaultAppLogKeys
} from '@fastgpt/global/core/app/logs/constants';
import { isEqual } from 'lodash';
import SyncLogKeysPopover from './SyncLogKeysPopover';
import LogKeysConfigPopover from './LogKeysConfigPopover';
import PopoverConfirm from '@fastgpt/web/components/common/MyPopover/PopoverConfirm';
import { downloadFetch } from '@/web/common/system/utils';
import dayjs from 'dayjs';
import type { UserIpTypeValue } from './UserIpTypeFilter';
import LogsFilterContext from './context';

const Logs = () => {
  const { t } = useTranslation();
  const { feConfigs } = useSystemStore();
  const [viewMode, setViewMode] = useState<'chart' | 'table'>(feConfigs.isPlus ? 'chart' : 'table');
  const appId = useContextSelector(AppContext, (v) => v.appId);
  const appName = useContextSelector(AppContext, (v) => v.appDetail.name);

  // ── 公共筛选：来源 + 日期 ──
  const [dateRange, setDateRange] = useState<DateRangeType>({
    from: new Date(addDays(new Date(), -6).setHours(0, 0, 0, 0)),
    to: new Date(new Date().setHours(23, 59, 59, 999))
  });
  const {
    value: chatSources,
    setValue: setChatSources,
    isSelectAll: isSelectAllSource,
    setIsSelectAll: setIsSelectAllSource
  } = useMultipleSelect<ChatSourceEnum>(Object.values(ChatSourceEnum), true);
  const sourceList = useMemo(
    () =>
      Object.entries(ChatSourceMap).map(([key, value]) => ({
        label: t(value.name as any),
        value: key as ChatSourceEnum
      })),
    [t]
  );

  // ── 表格专属：成员筛选 ──
  const [tmbInputValue, setTmbInputValue] = useState('');
  const { data: members, ScrollData: TmbScrollData } = useScrollPagination(getTeamMembers, {
    params: { searchKey: tmbInputValue },
    refreshDeps: [tmbInputValue],
    disabled: !feConfigs?.isPlus
  });
  const tmbList = useMemo(
    () =>
      members.map((item) => ({
        label: (
          <HStack spacing={1}>
            <Avatar src={item.avatar} w={'1.2rem'} rounded={'full'} />
            <Box color={'myGray.900'} className="textEllipsis">
              {item.memberName}
            </Box>
          </HStack>
        ),
        value: item.tmbId
      })),
    [members]
  );
  const {
    value: selectTmbIds,
    setValue: setSelectTmbIds,
    isSelectAll: isSelectAllTmb,
    setIsSelectAll: setIsSelectAllTmb
  } = useMultipleSelect<string>([], true);

  // ── 表格专属：搜索 ──
  const [chatSearch, setChatSearch] = useState('');

  // ── 表格专属：列配置 ──
  const [logKeys = DefaultAppLogKeys, setLogKeys] = useLocalStorageState<AppLogKeysType[]>(
    `app_log_keys_${appId}`
  );
  const { runAsync: fetchLogKeys, data: teamLogKeys } = useRequest(
    async () => getLogKeys({ appId }),
    {
      manual: false,
      refreshDeps: [appId],
      onSuccess: (res) => {
        if (logKeys.length > 0) return;
        if (res.logKeys.length > 0) {
          setLogKeys(res.logKeys);
        } else {
          setLogKeys(DefaultAppLogKeys);
        }
      }
    }
  );
  const showSyncPopover = useMemo(() => {
    const teamLogKeysList = (
      teamLogKeys?.logKeys?.length ? teamLogKeys?.logKeys : DefaultAppLogKeys
    ).filter((item) => item.enable);
    const personalLogKeysList = logKeys.filter((item) => item.enable);
    return !isEqual(teamLogKeysList, personalLogKeysList);
  }, [teamLogKeys, logKeys]);

  // ── 表格专属：列级过滤 ──
  const [feedbackType, setFeedbackType] = useState<
    'all' | 'has_feedback' | 'good' | 'bad'
  >('all');
  const [unreadOnly, setUnreadOnly] = useState(false);
  const [userIpType, setUserIpType] = useState<UserIpTypeValue>('all');

  // ── 表格专属：总数 + 导出 ──
  const [logsTotal, setLogsTotal] = useState(0);
  const { runAsync: exportLogs } = useRequest(async () => {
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
        tmbIds: isSelectAllTmb ? undefined : selectTmbIds,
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
        unreadOnly
      }
    });
  });

  return (
    <LogsFilterContext.Provider
      value={{
        chatSources,
        setChatSources,
        isSelectAllSource,
        setIsSelectAllSource,
        dateRange,
        setDateRange,
        selectTmbIds,
        setSelectTmbIds,
        isSelectAllTmb,
        setIsSelectAllTmb,
        chatSearch,
        setChatSearch,
        logKeys,
        setLogKeys: (keys) => setLogKeys(keys as AppLogKeysType[]),
        showSyncPopover,
        teamLogKeys: teamLogKeys?.logKeys ?? [],
        fetchLogKeys,
        feedbackType,
        setFeedbackType,
        unreadOnly,
        setUnreadOnly,
        userIpType,
        setUserIpType,
        logsTotal,
        setLogsTotal
      }}
    >
      <Flex flexDirection={'column'} h={'full'} bg={'white'} borderRadius={'16px'} py={[4, 6]}>
        {/* Tab 切换 + 所有筛选项同一行 */}
        <Flex
          px={[4, 8]}
          gap={2}
          pb={4}
          mb={4}
          borderBottom={'1px solid'}
          borderColor={'myGray.200'}
          alignItems={'center'}
          flexWrap={'nowrap'}
          overflow={'hidden'}
        >
          <FillRowTabs
            list={[
              {
                icon: 'core/app/logsLight',
                label: (
                  <HStack spacing={1} display="inline-flex">
                    <Box>{t('app:logs_app_data')}</Box>
                    <ProTag />
                  </HStack>
                ),
                value: 'chart'
              },
              {
                icon: 'core/app/logsLight',
                label: t('app:log_detail'),
                value: 'table'
              }
            ]}
            value={viewMode}
            onChange={(val) => setViewMode(val as 'chart' | 'table')}
          />
          <Box flex={1} />

          <Flex gap={2} alignItems={'center'} flexShrink={0}>
            {viewMode === 'table' && feConfigs?.isPlus && (
              <MultipleSelect<string>
                list={tmbList}
                value={selectTmbIds}
                onSelect={(val) => setSelectTmbIds(val as string[])}
                ScrollData={TmbScrollData}
                isSelectAll={isSelectAllTmb}
                setIsSelectAll={setIsSelectAllTmb}
                h={10}
                w={'200px'}
                rounded={'8px'}
                formLabelFontSize={'sm'}
                formLabel={t('common:member')}
                tagStyle={{
                  px: 1,
                  borderRadius: 'sm',
                  bg: 'myGray.100',
                  w: '76px'
                }}
                inputValue={tmbInputValue}
                setInputValue={setTmbInputValue}
              />
            )}
            <MultipleSelect<ChatSourceEnum>
              list={sourceList}
              value={chatSources}
              onSelect={setChatSources}
              isSelectAll={isSelectAllSource}
              setIsSelectAll={setIsSelectAllSource}
              h={10}
              w={'180px'}
              rounded={'8px'}
              tagStyle={{
                px: 1,
                py: 0.5,
                borderRadius: 'sm',
                bg: 'myGray.100',
                color: 'myGray.900'
              }}
              borderColor={'myGray.200'}
              formLabel={t('app:logs_source')}
              formLabelFontSize={'sm'}
            />
            <DateRangePicker
              defaultDate={dateRange}
              onSuccess={(date) => setDateRange(date)}
              bg={'white'}
              h={10}
              w={'240px'}
              rounded={'8px'}
              borderColor={'myGray.200'}
              formLabel={t('app:logs_date')}
              _hover={{ borderColor: 'primary.300' }}
            />
            {viewMode === 'table' && (
              <Flex
                w={'230px'}
                flexShrink={0}
                h={10}
                alignItems={'center'}
                rounded={'8px'}
                border={'1px solid'}
                borderColor={'myGray.200'}
                _focusWithin={{
                  borderColor: 'primary.600',
                  boxShadow: '0 0 0 2.4px rgba(51, 112, 255, 0.15)'
                }}
                pl={3}
              >
                <Box
                  rounded={'8px'}
                  bg={'white'}
                  fontSize={'sm'}
                  border={'none'}
                  whiteSpace={'nowrap'}
                >
                  {t('common:Search')}
                </Box>
                <Box w={'1px'} h={'12px'} bg={'myGray.200'} mx={2} />
                <Input
                  placeholder={t('app:logs_search_chat')}
                  value={chatSearch}
                  onChange={(e) => setChatSearch(e.target.value)}
                  fontSize={'sm'}
                  border={'none'}
                  pl={0}
                  h={10}
                  _focus={{ boxShadow: 'none' }}
                  _placeholder={{ fontSize: 'sm' }}
                />
              </Flex>
            )}
            {viewMode === 'table' && showSyncPopover && (
              <SyncLogKeysPopover
                appId={appId}
                logKeys={logKeys}
                setLogKeys={setLogKeys}
                teamLogKeys={teamLogKeys?.logKeys?.length ? teamLogKeys?.logKeys : DefaultAppLogKeys}
                fetchLogKeys={fetchLogKeys}
              />
            )}
            {viewMode === 'table' && (
              <LogKeysConfigPopover
                logKeysList={logKeys.filter(
                  (item) => item.key !== AppLogKeysEnum.OPTIMIZED_COUNT
                )}
                setLogKeysList={setLogKeys}
              />
            )}
            {viewMode === 'table' && (
              <PopoverConfirm
                Trigger={<Button size={'sm'}>{t('common:Export')}</Button>}
                showCancel
                content={t('app:logs_export_confirm_tip', { total: logsTotal })}
                onConfirm={exportLogs}
              />
            )}
            {viewMode === 'chart' && !feConfigs.isPlus && (
              <ProText signKey={'app_log'}>
                <Flex alignItems={'center'} cursor={'pointer'}>
                  <Box color={'primary.600'} fontSize="sm" fontWeight={'medium'} mr={1}>
                    {t('common:upgrade')}
                  </Box>
                  <ProTag />
                </Flex>
              </ProText>
            )}
          </Flex>
        </Flex>

        {/* 内容区 */}
        {viewMode === 'table' ? (
          <LogTable appId={appId} />
        ) : (
          <LogChart
            appId={appId}
            chatSources={chatSources}
            setChatSources={setChatSources}
            isSelectAllSource={isSelectAllSource}
            setIsSelectAllSource={setIsSelectAllSource}
            dateRange={dateRange}
            setDateRange={setDateRange}
          />
        )}
      </Flex>
    </LogsFilterContext.Provider>
  );
};

export default React.memo(Logs);
