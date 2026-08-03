import LogChart, { HeaderControl } from '@/pageComponents/app/detail/Logs/LogChart';
import { LogsContext, LogsContextProvider } from '@/pageComponents/app/detail/Logs/context';
import { ChatPageContext } from '@/web/core/chat/context/chatPageContext';
import { Flex } from '@chakra-ui/react';
import React from 'react';
import { useContextSelector } from 'use-context-selector';

type Props = {
  Header: React.FC<{ children?: React.ReactNode }>;
};

const LogsFilterBar = () => {
  const dateRange = useContextSelector(LogsContext, (v) => v.dateRange);
  const setDateRange = useContextSelector(LogsContext, (v) => v.setDateRange);
  const chatSources = useContextSelector(LogsContext, (v) => v.chatSources);
  const setChatSources = useContextSelector(LogsContext, (v) => v.setChatSources);
  const isSelectAllSource = useContextSelector(LogsContext, (v) => v.isSelectAllSource);
  const setIsSelectAllSource = useContextSelector(LogsContext, (v) => v.setIsSelectAllSource);

  return (
    <HeaderControl
      chatSources={chatSources}
      setChatSources={setChatSources}
      isSelectAllSource={isSelectAllSource}
      setIsSelectAllSource={setIsSelectAllSource}
      dateRange={dateRange}
      setDateRange={setDateRange}
      px={[2, 0]}
      data-testid="chat-chat-setting-data-dashboard-headercontrol-header-1"
    />
  );
};

const DataDashboard = ({ Header }: Props) => {
  const appId = useContextSelector(ChatPageContext, (v) => v.chatSettings?.appId || '');

  return (
    <LogsContextProvider
      appId={appId}
      data-testid="chat-chat-setting-data-dashboard-logscontextprovider-provide"
    >
      <Flex
        gap={'13px'}
        flexDir="column"
        h={['calc(100vh - 69px)', 'full']}
        data-testid="chat-chat-setting-data-dashboard-flex-1"
      >
        <Header data-testid="chat-chat-setting-data-dashboard-header-1" />
        <LogsFilterBar data-testid="chat-chat-setting-data-dashboard-logsfilterbar-el-1" />
        <LogChart appId={appId} data-testid="chat-chat-setting-data-dashboard-logchart-chart-1" />
      </Flex>
    </LogsContextProvider>
  );
};

export default React.memo(DataDashboard);
