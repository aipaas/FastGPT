import React, { useCallback, useMemo, useRef, useState } from 'react';
import NextHead from '@/components/common/NextHead';
import { Box, Flex } from '@chakra-ui/react';
import { useChatStore } from '@/web/core/chat/context/useChatStore';
import PageContainer from '@/components/PageContainer';
import ChatSlider from '@/pageComponents/chat/slider';
import { serviceSideProps } from '@/web/common/i18n/utils';
import { ChatSidebarPaneEnum } from '@/pageComponents/chat/constants';
import ChatContextProvider from '@/web/core/chat/context/chatContext';
import { useContextSelector } from 'use-context-selector';
import { useSystem } from '@fastgpt/web/hooks/useSystem';
import { GetChatTypeEnum, ChatSourceEnum } from '@fastgpt/global/core/chat/constants';
import { ChatTypeEnum } from '@/components/core/chat/ChatContainer/ChatBox/constants';
import ChatItemContextProvider, { ChatItemContext } from '@/web/core/chat/context/chatItemContext';
import ChatRecordContextProvider from '@/web/core/chat/context/chatRecordContext';
import ChatQuoteList from '@/pageComponents/chat/ChatQuoteList';
import QuoteReader from '@/pageComponents/chat/ChatQuoteList/QuoteReader';
import ReferencePanel from '@/pageComponents/chat/ChatQuoteList/ReferencePanel';
import ResizableDivider from '@/components/common/ResizableDivider';
import LoginModal from '@/pageComponents/login/LoginModal';
import { useSystemStore } from '@/web/common/system/useSystemStore';
import ChatSetting from '@/pageComponents/chat/ChatSetting';
import AppChatWindow from '@/pageComponents/chat/ChatWindow/AppChatWindow';
import HomeChatWindow from '@/pageComponents/chat/ChatWindow/HomeChatWindow';
import { ChatPageContext, ChatPageContextProvider } from '@/web/core/chat/context/chatPageContext';
import ChatTeamApp from '@/pageComponents/chat/ChatTeamApp';
import ChatFavouriteApp from '@/pageComponents/chat/ChatFavouriteApp';
import { useUserStore } from '@/web/support/user/useUserStore';
import { MongoOutLink } from '@fastgpt/service/support/outLink/schema';
import { MongoApp } from '@fastgpt/service/core/app/schema';
import { getLogger, LogCategories } from '@fastgpt/service/common/logger';
import { PublishChannelEnum } from '@fastgpt/global/support/outLink/constant';
import type { LoginSuccessResponseType } from '@fastgpt/global/openapi/support/user/account/login/api';
import { normalizeChatNavigation } from '@/web/core/chat/context/chatRoute';
import type { ChatSettingTabOptionEnum } from '@/pageComponents/chat/constants';

const logger = getLogger(LogCategories.MODULE.CHAT.ITEM);

const Chat = () => {
  const { isPc } = useSystem();

  const datasetCiteData = useContextSelector(ChatItemContext, (v) => v.datasetCiteData);
  const setCiteModalData = useContextSelector(ChatItemContext, (v) => v.setCiteModalData);
  const chatType = useContextSelector(ChatItemContext, (v) => v.chatType);

  const collapse = useContextSelector(ChatPageContext, (v) => v.collapse);
  const appId = useContextSelector(ChatPageContext, (v) => v.appId);
  const pane = useContextSelector(ChatPageContext, (v) => v.pane);
  const mountedPanes = useRef(new Set<ChatSidebarPaneEnum>([pane]));
  mountedPanes.current.add(pane);

  const [referencePanelWidth, setReferencePanelWidth] = useState(580);
  const [sidebarWidth, setSidebarWidth] = useState(226);

  const isFromPublish = chatType === ChatTypeEnum.share;
  const showReferencePanel = datasetCiteData && isFromPublish && isPc;

  const handleCloseCiteModal = useCallback(() => setCiteModalData(undefined), [setCiteModalData]);

  return (
    <Flex
      h={'100%'}
      background={'linear-gradient(180deg, #F2F8FF 0%, #F5F8FC 10%)'}
      data-testid="chat-index-flex-1"
    >
      {/* Side bar */}
      {isPc && (
        <>
          <Box
            flexGrow={0}
            flexShrink={0}
            w={collapse ? '72px' : `${sidebarWidth}px`}
            overflow={'hidden'}
            py={[6, 0]}
            transition={'width 0.1s ease-in-out'}
            data-testid="chat-index-box-1"
          >
            <ChatSlider activeAppId={appId} data-testid="chat-index-chatslider-el-1" />
          </Box>
          {!collapse && (
            <ResizableDivider
              minWidth={180}
              maxWidth={350}
              defaultWidth={226}
              direction="left"
              onResize={setSidebarWidth}
              data-testid="chat-index-resizabledivider-el-1"
            />
          )}
        </>
      )}

      {(!datasetCiteData || isPc) && (
        <PageContainer
          flex="1 0 0"
          w={0}
          position="relative"
          pr={showReferencePanel ? 0 : undefined}
          insertProps={
            showReferencePanel ? { borderRadius: '0', borderWidth: '0' } : { borderRadius: '8px' }
          }
          data-testid="chat-index-pagecontainer-container-1"
        >
          {/* home chat window */}
          {pane === ChatSidebarPaneEnum.HOME && (
            <HomeChatWindow data-testid="chat-index-homechatwindow-el-1" />
          )}

          {/* Keep list panes mounted after their first visit so filters, data and scroll position survive. */}
          {mountedPanes.current.has(ChatSidebarPaneEnum.FAVORITE_APPS) && (
            <Box
              key="favorite-apps-pane"
              display={pane === ChatSidebarPaneEnum.FAVORITE_APPS ? 'block' : 'none'}
              h="full"
              data-testid="chat-index-favourite-pane"
            >
              <ChatFavouriteApp data-testid="chat-index-chatfavouriteapp-el-1" />
            </Box>
          )}

          {mountedPanes.current.has(ChatSidebarPaneEnum.TEAM_APPS) && (
            <Box
              key="team-apps-pane"
              display={pane === ChatSidebarPaneEnum.TEAM_APPS ? 'block' : 'none'}
              h="full"
              data-testid="chat-index-team-pane"
            >
              <ChatTeamApp data-testid="chat-index-chatteamapp-el-1" />
            </Box>
          )}

          {/* recently used apps chat window */}
          {pane === ChatSidebarPaneEnum.RECENTLY_USED_APPS && (
            <AppChatWindow data-testid="chat-index-appchatwindow-el-1" />
          )}

          {/* setting */}
          {pane === ChatSidebarPaneEnum.SETTING && (
            <ChatSetting data-testid="chat-index-chatsetting-el-1" />
          )}
        </PageContainer>
      )}

      {datasetCiteData && isFromPublish && isPc && (
        <>
          <ResizableDivider
            minWidth={400}
            maxWidth={900}
            defaultWidth={580}
            onResize={setReferencePanelWidth}
            data-testid="chat-index-resizabledivider-el-2"
          />
          <Box
            w={`${referencePanelWidth}px`}
            flexShrink={0}
            h={'full'}
            overflow={'hidden'}
            data-testid="chat-index-box-2"
          >
            {'collectionId' in datasetCiteData.metadata ? (
              <ReferencePanel
                rawSearch={datasetCiteData.rawSearch}
                metadata={datasetCiteData.metadata}
                onClose={handleCloseCiteModal}
                data-testid="chat-index-referencepanel-el-1"
              />
            ) : (
              <QuoteReader
                rawSearch={datasetCiteData.rawSearch}
                metadata={datasetCiteData.metadata}
                onClose={handleCloseCiteModal}
                data-testid="chat-index-quotereader-el-1"
              />
            )}
          </Box>
        </>
      )}
      {datasetCiteData && isFromPublish && !isPc && (
        <PageContainer
          flex="1 0 0"
          w={0}
          maxW="560px"
          data-testid="chat-index-pagecontainer-container-2"
        >
          {'collectionId' in datasetCiteData.metadata ? (
            <ReferencePanel
              rawSearch={datasetCiteData.rawSearch}
              metadata={datasetCiteData.metadata}
              onClose={handleCloseCiteModal}
              data-testid="chat-index-referencepanel-el-2"
            />
          ) : (
            <QuoteReader
              rawSearch={datasetCiteData.rawSearch}
              metadata={datasetCiteData.metadata}
              onClose={handleCloseCiteModal}
              data-testid="chat-index-quotereader-el-2"
            />
          )}
        </PageContainer>
      )}
      {datasetCiteData && !isFromPublish && (
        <PageContainer
          flex="1 0 0"
          w={0}
          maxW="560px"
          data-testid="chat-index-pagecontainer-container-3"
        >
          <ChatQuoteList
            metadata={datasetCiteData.metadata}
            rawSearch={datasetCiteData.rawSearch}
            onClose={() => setCiteModalData(undefined)}
            data-testid="chat-index-chatquotelist-list-1"
          />
        </PageContainer>
      )}
    </Flex>
  );
};

type ChatPageProps = {
  appId: string;
  initialPane?: ChatSidebarPaneEnum | null;
  initialTab?: ChatSettingTabOptionEnum | null;
  initialParentId?: string;
  teamId: string;
  isStandalone?: string;
  fromPublish?: string;
  showRunningStatus: boolean;
  showSkillReferences: boolean;
  showCite: boolean;
  showFullText: boolean;
  canDownloadSource: boolean;
  showWholeResponse: boolean;
};

const ChatContent = (props: ChatPageProps) => {
  const { isStandalone, teamId, fromPublish } = props;
  const { chatId } = useChatStore();
  const { setUserInfo } = useUserStore();
  const { feConfigs } = useSystemStore();

  const isInitedUser = useContextSelector(ChatPageContext, (v) => v.isInitedUser);
  const userInfo = useContextSelector(ChatPageContext, (v) => v.userInfo);
  const appId = useContextSelector(ChatPageContext, (v) => v.appId);

  const chatHistoryProviderParams = useMemo(
    () => ({ appId, source: ChatSourceEnum.online }),
    [appId]
  );

  const chatRecordProviderParams = useMemo(() => {
    return {
      appId,
      type: GetChatTypeEnum.normal,
      chatId
    };
  }, [appId, chatId]);

  const loginSuccess = useCallback(
    async (res: LoginSuccessResponseType) => {
      setUserInfo(res.user);
    },
    [setUserInfo]
  );

  // Waiting for user info to be initialized
  if (!isInitedUser) {
    return (
      <PageContainer isLoading flex={'1'} p={4} data-testid="chat-index-pagecontainer-container-4">
        <NextHead title={feConfigs?.systemTitle} data-testid="chat-index-next-head-1" />
      </PageContainer>
    );
  }

  // Not login
  if (!userInfo) {
    return (
      <>
        <NextHead title={feConfigs?.systemTitle} data-testid="chat-index-next-head-2"></NextHead>

        <LoginModal
          onSuccess={loginSuccess}
          teamId={teamId}
          data-testid="chat-index-loginmodal-modal-1"
        />
      </>
    );
  }

  // show main chat interface
  return (
    <ChatContextProvider
      params={chatHistoryProviderParams}
      data-testid="chat-index-chatcontextprovider-provider-1"
    >
      <ChatItemContextProvider
        showRouteToDatasetDetail={isStandalone !== '1'}
        showRunningStatus={props.showRunningStatus}
        showSkillReferences={props.showSkillReferences}
        canDownloadSource={props.canDownloadSource}
        isShowCite={props.showCite}
        isShowFullText={props.showFullText}
        showWholeResponse={props.showWholeResponse}
        chatType={fromPublish ? ChatTypeEnum.share : undefined}
        data-testid="chat-index-chatitemcontextprovider-item-1"
      >
        <ChatRecordContextProvider
          params={chatRecordProviderParams}
          data-testid="chat-index-chatrecordcontextprovider-provider-1"
        >
          <Chat data-testid="chat-index-chat-el-1" />
        </ChatRecordContextProvider>
      </ChatItemContextProvider>
    </ChatContextProvider>
  );
};

const Render = (props: ChatPageProps) => {
  return (
    <ChatPageContextProvider
      appId={props.appId}
      initialPane={props.initialPane}
      initialTab={props.initialTab}
      initialParentId={props.initialParentId}
      fromPublish={props.fromPublish}
      data-testid="chat-index-chatpagecontextprovider-provider-1"
    >
      <ChatContent {...props} data-testid="chat-index-chatcontent-el-1" />
    </ChatPageContextProvider>
  );
};

export default Render;

export async function getServerSideProps(context: any) {
  const appId = context?.query?.appId || '';
  const fromPublish = context?.query?.fromPublish || '';
  const initialNavigation = normalizeChatNavigation({
    appId,
    pane: context?.query?.pane,
    tab: context?.query?.tab,
    parentId: context?.query?.parentId
  });

  const chatQuoteReaderConfig = await (async () => {
    try {
      // 非发布渠道无需查询外链配置，跳过无效 DB 查询
      if (!appId || !fromPublish) return null;

      const config = await MongoOutLink.findOne(
        {
          appId,
          type: PublishChannelEnum.playground
        },
        'showRunningStatus showSkillReferences showCite showFullText canDownloadSource showWholeResponse'
      ).lean();

      return config;
    } catch (error) {
      logger.error('getServerSideProps failed', { error, appId });
      return null;
    }
  })();

  const teamId = await (async () => {
    try {
      if (!appId) return '';
      const app = await MongoApp.findById(appId, 'teamId').lean();
      return app?.teamId ? String(app.teamId) : '';
    } catch (error) {
      logger.error('getServerSideProps failed', { error, appId });
      return '';
    }
  })();

  /* 发布渠道：由外链配置决定，默认关闭；非发布渠道：不受配置控制，始终开启 */
  return {
    props: {
      appId,
      initialPane: context?.query?.pane ? initialNavigation.pane : null,
      initialTab: initialNavigation.tab,
      initialParentId: initialNavigation.parentId,
      teamId,
      fromPublish,
      showRunningStatus: fromPublish ? chatQuoteReaderConfig?.showRunningStatus ?? true : true,
      showSkillReferences: fromPublish
        ? chatQuoteReaderConfig?.showSkillReferences ?? false
        : false,
      showCite: fromPublish ? chatQuoteReaderConfig?.showCite ?? false : true,
      showFullText: fromPublish ? chatQuoteReaderConfig?.showFullText ?? false : true,
      canDownloadSource: fromPublish ? chatQuoteReaderConfig?.canDownloadSource ?? true : true,
      showWholeResponse: fromPublish ? chatQuoteReaderConfig?.showWholeResponse ?? true : true,
      ...(await serviceSideProps(context, [
        'file',
        'app',
        'chat',
        'workflow',
        'user',
        'login',
        'dataset',
        'dashboard_evaluation',
        'evaluation',
        'train',
        'database_client',
        'sangfor',
        'common'
      ]))
    }
  };
}
