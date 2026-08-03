import LogTable from '@/pageComponents/app/detail/Logs/LogTable';
import { LogsContext, LogsContextProvider } from '@/pageComponents/app/detail/Logs/context';
import { HeaderControl } from '@/pageComponents/app/detail/Logs/LogChart';
import { ChatPageContext } from '@/web/core/chat/context/chatPageContext';
import LogKeysConfigPopover from '@/pageComponents/app/detail/Logs/LogKeysConfigPopover';
import { Box, Flex, Input } from '@chakra-ui/react';
import React from 'react';
import { useContextSelector } from 'use-context-selector';
import { useTranslation } from 'next-i18next';

type Props = {
  Header: React.FC<{ children?: React.ReactNode }>;
};

const LogsFilterBar = () => {
  const { t } = useTranslation();
  const dateRange = useContextSelector(LogsContext, (v) => v.dateRange);
  const setDateRange = useContextSelector(LogsContext, (v) => v.setDateRange);
  const chatSources = useContextSelector(LogsContext, (v) => v.chatSources);
  const setChatSources = useContextSelector(LogsContext, (v) => v.setChatSources);
  const isSelectAllSource = useContextSelector(LogsContext, (v) => v.isSelectAllSource);
  const setIsSelectAllSource = useContextSelector(LogsContext, (v) => v.setIsSelectAllSource);
  const chatSearch = useContextSelector(LogsContext, (v) => v.chatSearch);
  const setChatSearch = useContextSelector(LogsContext, (v) => v.setChatSearch);
  const logKeys = useContextSelector(LogsContext, (v) => v.logKeys);
  const setLogKeys = useContextSelector(LogsContext, (v) => v.setLogKeys);

  return (
    <Flex gap={3} data-testid="chat-chat-setting-log-details-flex-1">
      <HeaderControl
        chatSources={chatSources}
        setChatSources={setChatSources}
        isSelectAllSource={isSelectAllSource}
        setIsSelectAllSource={setIsSelectAllSource}
        dateRange={dateRange}
        setDateRange={setDateRange}
        px={[2, 0]}
        data-testid="chat-chat-setting-log-details-headercontrol-header-1"
      />
      <Flex
        alignItems="center"
        gap={3}
        px={[2, 0]}
        data-testid="chat-chat-setting-log-details-flex-2"
      >
        <Flex
          flex={'0 1 240px'}
          rounded={'4px'}
          alignItems={'center'}
          border={'1px solid'}
          borderColor={'myGray.200'}
          _focusWithin={{
            borderColor: 'primary.600',
            boxShadow: '0 0 0 2.4px rgba(51, 112, 255, 0.15)'
          }}
          pl={3}
          h={'36px'}
          flexShrink={0}
          data-testid="chat-chat-setting-log-details-flex-3"
        >
          <Box
            rounded={'4px'}
            bg={'white'}
            fontSize={'sm'}
            border={'none'}
            whiteSpace={'nowrap'}
            data-testid="chat-chat-setting-log-details-box-1"
          >
            {t('common:Search')}
          </Box>
          <Box
            w={'1px'}
            h={'12px'}
            bg={'myGray.200'}
            mx={2}
            data-testid="chat-chat-setting-log-details-box-2"
          />
          <Input
            placeholder={t('app:logs_search_title')}
            value={chatSearch}
            onChange={(e) => setChatSearch(e.target.value)}
            fontSize={'sm'}
            border={'none'}
            pl={0}
            _focus={{ boxShadow: 'none' }}
            _placeholder={{ fontSize: 'sm' }}
            data-testid="chat-chat-setting-log-details-input-1"
          />
        </Flex>
        <LogKeysConfigPopover
          logKeysList={logKeys}
          setLogKeysList={(value) =>
            setLogKeys(typeof value === 'function' ? value(logKeys) : value)
          }
          data-testid="chat-chat-setting-log-details-logkeysconfigpopover-popover-1"
        />
      </Flex>
    </Flex>
  );
};

const LogDetails = ({ Header }: Props) => {
  const appId = useContextSelector(ChatPageContext, (v) => v.chatSettings?.appId || '');

  if (!appId) {
    return (
      <Flex
        gap={'13px'}
        flexDir="column"
        h={['calc(100vh - 69px)', 'full']}
        data-testid="chat-chat-setting-log-details-flex-4"
      >
        <Header data-testid="chat-chat-setting-log-details-header-1" />
      </Flex>
    );
  }

  return (
    <LogsContextProvider
      appId={appId}
      data-testid="chat-chat-setting-log-details-logscontextprovider-provider-1"
    >
      <Flex
        gap={'13px'}
        flexDir="column"
        h={['calc(100vh - 69px)', 'full']}
        data-testid="chat-chat-setting-log-details-flex-5"
      >
        <Header data-testid="chat-chat-setting-log-details-header-2" />
        <LogsFilterBar data-testid="chat-chat-setting-log-details-logsfilterbar-el-1" />
        <LogTable appId={appId} data-testid="chat-chat-setting-log-details-logtable-tab-1" />
      </Flex>
    </LogsContextProvider>
  );
};

export default React.memo(LogDetails);
