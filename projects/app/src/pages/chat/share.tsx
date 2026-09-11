import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useRouter } from 'next/router';
import { Box, Flex } from '@chakra-ui/react';
import { streamFetch } from '@/web/common/api/fetch';
import SideBar from '@/components/SideBar';
import { GPTMessages2Chats } from '@fastgpt/global/core/chat/adapt';

import ChatBox from '@/components/core/chat/ChatContainer/ChatBox';
import type { StartChatFnProps } from '@/components/core/chat/ChatContainer/type';

import PageContainer from '@/components/PageContainer';
import ChatHeader from '@/pageComponents/chat/ChatHeader';
import { serviceSideProps } from '@/web/common/i18n/utils';
import { useTranslation } from 'next-i18next';
import { getInitOutLinkChatInfo } from '@/web/core/chat/api';
import { getChatTitleFromChatMessage } from '@fastgpt/global/core/chat/utils';
import { MongoOutLink } from '@fastgpt/service/support/outLink/schema';
import { getLogger, LogCategories } from '@fastgpt/service/common/logger';

import NextHead from '@/components/common/NextHead';
import { useContextSelector } from 'use-context-selector';
import ChatContextProvider, { ChatContext } from '@/web/core/chat/context/chatContext';
import { GetChatTypeEnum } from '@fastgpt/global/core/chat/constants';
import { useMount } from 'ahooks';
import { useRequest } from '@fastgpt/web/hooks/useRequest';
import { getNanoid } from '@fastgpt/global/common/string/tools';

import dynamic from 'next/dynamic';
import { useSystem } from '@fastgpt/web/hooks/useSystem';
import { useShareChatStore } from '@/web/core/chat/storeShareChat';
import ChatItemContextProvider, { ChatItemContext } from '@/web/core/chat/context/chatItemContext';
import ChatRecordContextProvider, {
  ChatRecordContext
} from '@/web/core/chat/context/chatRecordContext';
import { useChatStore } from '@/web/core/chat/context/useChatStore';
import { ChatSourceEnum } from '@fastgpt/global/core/chat/constants';
import type { LoginSuccessResponseType } from '@fastgpt/global/openapi/support/user/account/login/api';
import { AppErrEnum } from '@fastgpt/global/common/error/code/app';
import { useI18nLng } from '@fastgpt/web/hooks/useI18n';
import { type AppSchemaType } from '@fastgpt/global/core/app/type';
import QuoteReader from '@/pageComponents/chat/ChatQuoteList/QuoteReader';
import ReferencePanel from '@/pageComponents/chat/ChatQuoteList/ReferencePanel';
import ResizableDivider from '@/components/common/ResizableDivider';
import { useToast } from '@fastgpt/web/hooks/useToast';
import { ChatTypeEnum } from '@/components/core/chat/ChatContainer/ChatBox/constants';
import { ChatSidebarPaneEnum } from '@/pageComponents/chat/constants';
import ChatHistorySidebar from '@/pageComponents/chat/slider/ChatSliderSidebar';
import ChatSliderMobileDrawer from '@/pageComponents/chat/slider/ChatSliderMobileDrawer';
import { getInitChatInfo } from '@/web/core/chat/api';
import LoginModal from '@/pageComponents/login/LoginModal';
import { useSystemStore } from '@/web/common/system/useSystemStore';
import { getTokenLogin } from '@/web/support/user/api';
import MyBox from '@fastgpt/web/components/common/MyBox';
import { useMemoEnhance } from '@fastgpt/web/hooks/useMemoEnhance';
import { getShareChatIdentity } from '@/web/core/chat/utils/shareChat';

const logger = getLogger(LogCategories.MODULE.CHAT.ITEM);

const CustomPluginRunBox = dynamic(() => import('@/pageComponents/chat/CustomPluginRunBox'));

type Props = {
  appId: string;
  appName: string;
  appIntro: string;
  appAvatar: string;
  shareId: string;
  teamId: string;
  authToken: string;
  customUid: string;
  canDownloadSource: boolean;
  isShowCite: boolean;
  isShowFullText: boolean;
  showRunningStatus: boolean;
  showSkillReferences: boolean;
  allowAnonymous?: boolean;
};

const OutLink = (props: Props) => {
  const { t } = useTranslation();
  const router = useRouter();
  const {
    shareId = '',
    showHistory = '1',
    showHead = '1',
    authToken,
    customUid,
    showWorkorder,
    hideMenu = '0',
    ...customVariables
  } = router.query as {
    shareId: string;
    showHistory: '0' | '1';
    showHead: '0' | '1';
    authToken: string;
    showWorkorder: '0' | '1';
    hideMenu: '0' | '1';
    [key: string]: string;
  };
  const { isPc } = useSystem();
  const { outLinkAuthData, appId, chatId } = useChatStore();

  const [referencePanelWidth, setReferencePanelWidth] = useState(580);
  const [sidebarWidth, setSidebarWidth] = useState(250);

  // Remove empty value field
  const formatedCustomVariables = useMemo(() => {
    return Object.fromEntries(Object.entries(customVariables).filter(([_, value]) => value !== ''));
  }, [customVariables]);

  const forbidLoadChat = useContextSelector(ChatContext, (v) => v.forbidLoadChat);
  const forbidLoadChatMap = useContextSelector(ChatContext, (v) => v.forbidLoadChatMap);
  const onChangeChatId = useContextSelector(ChatContext, (v) => v.onChangeChatId);
  const onUpdateHistoryTitle = useContextSelector(ChatContext, (v) => v.onUpdateHistoryTitle);
  const histories = useContextSelector(ChatContext, (v) => v.histories);

  const resetVariables = useContextSelector(ChatItemContext, (v) => v.resetVariables);
  const isPlugin = useContextSelector(ChatItemContext, (v) => v.isPlugin);
  const setChatBoxData = useContextSelector(ChatItemContext, (v) => v.setChatBoxData);
  const datasetCiteData = useContextSelector(ChatItemContext, (v) => v.datasetCiteData);
  const setCiteModalData = useContextSelector(ChatItemContext, (v) => v.setCiteModalData);
  const handleCloseCiteModal = useCallback(() => setCiteModalData(undefined), [setCiteModalData]);
  const isShowCite = useContextSelector(ChatItemContext, (v) => v.isShowCite);
  const isNoneWelcomeAndVariable = useContextSelector(
    ChatItemContext,
    (v) => v.isNoneWelcomeAndVariable
  );

  const chatRecords = useContextSelector(ChatRecordContext, (v) => v.chatRecords);
  const totalRecordsCount = useContextSelector(ChatRecordContext, (v) => v.totalRecordsCount);
  const isChatRecordsLoaded = useContextSelector(ChatRecordContext, (v) => v.isChatRecordsLoaded);

  const chatBoxData = useContextSelector(ChatItemContext, (v) => v.chatBoxData);

  const isShowHeader = useMemo(
    () =>
      (!isNoneWelcomeAndVariable || (isChatRecordsLoaded && chatRecords.length !== 0)) &&
      showHead === '1',
    [chatBoxData, isChatRecordsLoaded, chatRecords, showHead]
  );

  const initSign = useRef(false);
  const { data, loading } = useRequest(
    async () => {
      const shareId = outLinkAuthData.shareId;
      const outLinkUid = outLinkAuthData.outLinkUid;
      // 使用 chatId 级别的禁止加载标记
      if (!outLinkUid || !shareId || forbidLoadChatMap.current.get(chatId)) return;

      const res = await getInitOutLinkChatInfo({
        chatId,
        shareId,
        outLinkUid
      });

      setChatBoxData(res);

      resetVariables({
        variables: {
          ...formatedCustomVariables,
          ...res.variables
        },
        variableList: res.app?.chatConfig?.variables
      });

      return res;
    },
    {
      manual: false,
      refreshDeps: [shareId, outLinkAuthData, chatId],
      onFinally() {
        // 清除当前 chatId 的禁止加载标记
        forbidLoadChatMap.current.delete(chatId);
        forbidLoadChat.current = false;
      }
    }
  );
  useEffect(() => {
    if (initSign.current === false && data && isChatRecordsLoaded) {
      initSign.current = true;
      if (window !== top) {
        window.top?.postMessage({ type: 'shareChatReady' }, '*');
      }
    }
  }, [data, isChatRecordsLoaded]);

  const startChat = useCallback(
    async ({
      messages,
      controller,
      generatingMessage,
      variables,
      responseChatItemId
    }: StartChatFnProps) => {
      const completionChatId = chatId || getNanoid();
      const histories_messages = messages.slice(-1);

      const isNewChat = !histories.find((h) => h.chatId === completionChatId);

      if (isNewChat && completionChatId) {
        forbidLoadChatMap.current.set(completionChatId, true);
        forbidLoadChat.current = true;
      }

      //post message to report chat start
      window.top?.postMessage(
        {
          type: 'shareChatStart',
          data: {
            question: histories_messages[0]?.content
          }
        },
        '*'
      );

      const { responseText } = await streamFetch({
        data: {
          messages: histories_messages,
          variables: {
            ...variables,
            ...customVariables
          },
          responseChatItemId,
          chatId: completionChatId,
          ...outLinkAuthData,
          retainDatasetCite: isShowCite,
          showSkillReferences: props.showSkillReferences
        },
        onMessage: generatingMessage,
        abortCtrl: controller
      });

      // new chat
      if (completionChatId !== chatId) {
        onChangeChatId(completionChatId, true);
      }

      const newTitle = getChatTitleFromChatMessage(
        GPTMessages2Chats({ messages: histories_messages })[0]
      );

      onUpdateHistoryTitle({ chatId: completionChatId, newTitle });
      setChatBoxData((state) => ({
        ...state,
        title: newTitle
      }));

      // hook message
      window.top?.postMessage(
        {
          type: 'shareChatFinish',
          data: {
            question: histories_messages[0]?.content,
            answer: responseText
          }
        },
        '*'
      );

      return { responseText, isNewChat: forbidLoadChat.current };
    },
    [
      chatId,
      customVariables,
      outLinkAuthData,
      isShowCite,
      props.showSkillReferences,
      onUpdateHistoryTitle,
      setChatBoxData,
      forbidLoadChat,
      onChangeChatId,
      histories,
      appId
    ]
  );

  // window init
  const [isEmbed, setIdEmbed] = useState(true);
  useMount(() => {
    setIdEmbed(window !== top);
  });

  const historySidebarChildren = useMemo(
    () => (
      <ChatHistorySidebar
        menuConfirmButtonText={t('chat:confirm_to_clear_share_chat_history')}
        isShareMode={true}
        data-testid="chat-share-chathistorysidebar-el-1"
      />
    ),
    [t]
  );

  const RenderHistoryList = useMemo(() => {
    if (showHistory !== '1') return null;

    return !isPc ? (
      <ChatSliderMobileDrawer
        showHeader={false}
        showFooter={false}
        menuConfirmButtonText={t('common:core.chat.Confirm to clear history')}
        data-testid="chat-share-chatslidermobiledrawer-drawer-1"
      />
    ) : null;
  }, [isPc, showHistory, t]);

  return (
    <>
      <NextHead
        title={props.appName || data?.app?.name || 'AI'}
        desc={props.appIntro || data?.app?.intro}
        icon={props.appAvatar || data?.app?.avatar}
        data-testid="chat-share-next-head-1"
      />
      <Flex
        h={'full'}
        p={'0 !important'}
        borderRadius={'0'}
        boxShadow={'none'}
        data-testid="chat-share-flex-1"
      >
        {/* PC Sidebar with resizable divider */}
        {isPc && showHistory === '1' && (
          <>
            <SideBar
              w={[
                '100%',
                `0 0 ${sidebarWidth}px`,
                `0 0 ${sidebarWidth}px`,
                `0 0 ${sidebarWidth}px`,
                `0 0 ${sidebarWidth}px`
              ]}
              externalTrigger={!!datasetCiteData}
              data-testid="chat-share-sidebar-el-1"
            >
              {historySidebarChildren}
            </SideBar>
            <ResizableDivider
              minWidth={180}
              maxWidth={350}
              defaultWidth={250}
              direction="left"
              onResize={setSidebarWidth}
              data-testid="chat-share-resizabledivider-el-1"
            />
          </>
        )}

        {(!datasetCiteData || isPc) && (
          <PageContainer
            flex={'1 0 0'}
            w={0}
            p={'0 !important'}
            insertProps={{ borderRadius: '0' }}
            data-testid="chat-share-pagecontainer-container-1"
          >
            <Flex h={'100%'} flexDirection={['column', 'row']} data-testid="chat-share-flex-2">
              {RenderHistoryList}

              {/* chat container */}
              <Flex
                position={'relative'}
                h={[0, '100%']}
                w={['100%', 0]}
                flex={'1 0 0'}
                flexDirection={'column'}
                data-testid="chat-share-flex-3"
              >
                {/* header */}
                {isShowHeader ? (
                  <ChatHeader
                    chatSettings={undefined}
                    pane={ChatSidebarPaneEnum.RECENTLY_USED_APPS}
                    history={chatRecords}
                    totalRecordsCount={totalRecordsCount}
                    showHistory={showHistory === '1'}
                    reserveSpace={showWorkorder !== undefined}
                    hideMenu={hideMenu === '1'}
                    data-testid="chat-share-chatheader-header-1"
                  />
                ) : null}
                {/* chat box */}
                <Box flex={1} bg={'white'} data-testid="chat-share-box-1">
                  {isPlugin ? (
                    <CustomPluginRunBox
                      appId={appId}
                      chatId={chatId}
                      outLinkAuthData={outLinkAuthData}
                      onNewChat={() => onChangeChatId(getNanoid())}
                      onStartChat={startChat}
                      data-testid="chat-share-custompluginrunbox-box-1"
                    />
                  ) : (
                    <ChatBox
                      isReady={!loading}
                      appId={appId}
                      chatId={chatId}
                      outLinkAuthData={outLinkAuthData}
                      enableAutoResume
                      feedbackType={'user'}
                      onStartChat={startChat}
                      chatType={ChatTypeEnum.share}
                      showWorkorder={showWorkorder === '1'}
                      data-testid="chat-share-chatbox-box-1"
                    />
                  )}
                </Box>
              </Flex>
            </Flex>
          </PageContainer>
        )}

        {datasetCiteData && isPc && (
          <>
            <ResizableDivider
              minWidth={400}
              maxWidth={900}
              defaultWidth={580}
              onResize={setReferencePanelWidth}
              data-testid="chat-share-resizabledivider-el-2"
            />
            <Box
              w={`${referencePanelWidth}px`}
              flexShrink={0}
              h={'full'}
              overflow={'hidden'}
              data-testid="chat-share-box-2"
            >
              {'collectionId' in datasetCiteData.metadata ? (
                <ReferencePanel
                  rawSearch={datasetCiteData.rawSearch}
                  metadata={datasetCiteData.metadata}
                  onClose={handleCloseCiteModal}
                  data-testid="chat-share-referencepanel-el-1"
                />
              ) : (
                <QuoteReader
                  rawSearch={datasetCiteData.rawSearch}
                  metadata={datasetCiteData.metadata}
                  onClose={handleCloseCiteModal}
                  data-testid="chat-share-quotereader-el-1"
                />
              )}
            </Box>
          </>
        )}
        {datasetCiteData && !isPc && (
          <PageContainer
            flex={'1 0 0'}
            w={0}
            maxW={'560px'}
            p={'0 !important'}
            data-testid="chat-share-pagecontainer-container-2"
          >
            {'collectionId' in datasetCiteData.metadata ? (
              <ReferencePanel
                rawSearch={datasetCiteData.rawSearch}
                metadata={datasetCiteData.metadata}
                onClose={handleCloseCiteModal}
                data-testid="chat-share-referencepanel-el-2"
              />
            ) : (
              <QuoteReader
                rawSearch={datasetCiteData.rawSearch}
                metadata={datasetCiteData.metadata}
                onClose={handleCloseCiteModal}
                data-testid="chat-share-quotereader-el-2"
              />
            )}
          </PageContainer>
        )}
      </Flex>
    </>
  );
};

const AutoLoginChecker = ({
  appId,
  teamId,
  onSuccess
}: {
  appId: string;
  teamId: string;
  onSuccess: (tmbId: string) => void;
}) => {
  const { t } = useTranslation();
  const { toast } = useToast();
  const { feConfigs } = useSystemStore();
  const [isChecking, setIsChecking] = useState(true);
  const [showLoginModal, setShowLoginModal] = useState(false);

  useEffect(() => {
    let cancelled = false;
    const checkAutoLogin = async () => {
      try {
        const user = await getTokenLogin();
        if (!user?.team?.tmbId) throw new Error('Missing login identity');
        await getInitChatInfo({ appId, chatId: getNanoid() });
        if (!cancelled) onSuccess(user.team.tmbId);
      } catch (error: any) {
        if (cancelled) return;
        if (error?.statusText === AppErrEnum.unAuthApp || (error?.code && error.code >= 502000)) {
          toast({ title: t('chat:no_auth_to_chat'), status: 'error' });
        }
        setShowLoginModal(true);
      } finally {
        if (!cancelled) setIsChecking(false);
      }
    };
    checkAutoLogin();
    return () => {
      cancelled = true;
    };
  }, [appId, onSuccess, t, toast]);

  const handleLoginSuccess = async (e: LoginSuccessResponseType) => {
    try {
      const tmbId = e?.user?.team?.tmbId;
      if (!tmbId) throw new Error('Missing login identity');
      await getInitChatInfo({ appId, chatId: getNanoid() });
      onSuccess(tmbId);
      return true;
    } catch (error: any) {
      if (error?.statusText === AppErrEnum.unAuthApp || (error?.code && error.code >= 502000)) {
        toast({ title: t('chat:no_auth_to_chat'), status: 'error' });
      } else {
        toast({ title: t('login:login_failed'), status: 'error' });
      }
      return false;
    }
  };

  return (
    <>
      <NextHead title={feConfigs?.systemTitle} data-testid="chat-share-next-head-2" />
      {isChecking ? (
        <MyBox
          display="flex"
          justifyContent="center"
          alignItems="center"
          h="100vh"
          isLoading
          data-testid="chat-share-box-1-1"
        />
      ) : showLoginModal ? (
        <LoginModal
          onSuccess={handleLoginSuccess}
          teamId={teamId}
          data-testid="chat-share-loginmodal-modal-1"
        />
      ) : null}
    </>
  );
};

const Render = (props: Props) => {
  const { t } = useTranslation();
  const { toast } = useToast();
  const { shareId, authToken, customUid, appId, allowAnonymous, teamId } = props;
  const { localUId, setLocalUId, loaded } = useShareChatStore();
  const { source, chatId, shareChatScope, initShareChat, outLinkAuthData, setOutLinkAuthData } =
    useChatStore();
  const { setUserDefaultLng } = useI18nLng();

  // Login identities must never overwrite the browser's persistent anonymous identity.
  const [loginUId, setLoginUId] = useState('');
  const { outLinkUid, scope } = getShareChatIdentity({
    shareId,
    allowAnonymous,
    authToken,
    customUid,
    localUId: loaded ? localUId : undefined,
    loginUId
  });
  const identityReady = !!outLinkUid && (allowAnonymous !== false || !!loginUId);

  const chatHistoryProviderParams = useMemoEnhance(() => {
    return { shareId, outLinkUid };
  }, [outLinkUid, shareId]);
  const chatRecordProviderParams = useMemoEnhance(() => {
    return {
      appId,
      shareId,
      outLinkUid: chatHistoryProviderParams.outLinkUid,
      chatId,
      type: GetChatTypeEnum.outLink
    };
  }, [appId, chatHistoryProviderParams.outLinkUid, chatId, shareId]);

  useMount(() => {
    setUserDefaultLng(true);
  });

  // Set default localUId
  useEffect(() => {
    if (loaded && allowAnonymous !== false && !authToken && !customUid) {
      // Only migrate invalid identities left by older versions; preserve existing anonymous UIDs.
      if (!localUId?.startsWith('shareChat-')) {
        setLocalUId(`shareChat-${Date.now()}-${getNanoid(24)}`);
      }
    }
  }, [loaded, localUId, setLocalUId, allowAnonymous, authToken, customUid]);

  // Restore the chat and publish its identity together before mounting chat providers.
  useEffect(() => {
    if (identityReady) {
      initShareChat({ scope, appId, shareId, outLinkUid });
    }
    return () => {
      setOutLinkAuthData({});
    };
  }, [identityReady, scope, appId, shareId, outLinkUid, initShareChat, setOutLinkAuthData]);
  useMount(() => {
    if (!appId) {
      toast({
        status: 'warning',
        title: t('chat:invalid_share_url')
      });
    }
  });
  // 当不允许匿名访问且未确认时，显示自动登录检查组件
  if (allowAnonymous === false && !loginUId) {
    return <AutoLoginChecker appId={appId} teamId={teamId} onSuccess={setLoginUId} />;
  }

  return source === ChatSourceEnum.share &&
    identityReady &&
    shareChatScope === scope &&
    outLinkAuthData.shareId === shareId &&
    outLinkAuthData.outLinkUid === outLinkUid ? (
    <ChatContextProvider
      key={scope}
      params={chatHistoryProviderParams}
      data-testid="chat-share-chatcontextprovider-provider-1"
    >
      <ChatItemContextProvider
        showRouteToDatasetDetail={false}
        showWholeResponse={false}
        canDownloadSource={props.canDownloadSource}
        isShowCite={props.isShowCite}
        isShowFullText={props.isShowFullText}
        showRunningStatus={props.showRunningStatus}
        showSkillReferences={props.showSkillReferences}
        chatType={ChatTypeEnum.share}
        data-testid="chat-share-chatitemcontextprovider-item-1"
      >
        <ChatRecordContextProvider
          params={chatRecordProviderParams}
          data-testid="chat-share-chatrecordcontextprovider-provider-1"
        >
          <OutLink {...props} data-testid="chat-share-outlink-el-1" />
        </ChatRecordContextProvider>
      </ChatItemContextProvider>
    </ChatContextProvider>
  ) : (
    <NextHead
      title={props.appName}
      desc={props.appIntro}
      icon={props.appAvatar}
      data-testid="chat-share-next-head-4"
    />
  );
};

const SharePage = (props: Props) => (
  <Render
    key={JSON.stringify([
      props.appId,
      props.shareId,
      props.allowAnonymous,
      props.authToken,
      props.customUid
    ])}
    {...props}
  />
);

export default React.memo(SharePage);

export async function getServerSideProps(context: any) {
  const shareId = context?.query?.shareId || '';
  const authToken = context?.query?.authToken || '';
  const customUid = context?.query?.customUid || '';

  const app = await (async () => {
    try {
      return MongoOutLink.findOne(
        {
          shareId
        },
        'appId teamId canDownloadSource showCite showFullText showRunningStatus showSkillReferences allowAnonymous'
      )
        .populate<{ associatedApp: AppSchemaType }>('associatedApp', 'name avatar intro')
        .lean();
    } catch (error) {
      logger.error('getServerSideProps failed', {
        error,
        shareId
      });
      return undefined;
    }
  })();

  return {
    props: {
      appId: app?.appId ? String(app?.appId) : '',
      appName: app?.associatedApp?.name ?? 'AI',
      appAvatar: app?.associatedApp?.avatar ?? '',
      appIntro: app?.associatedApp?.intro ?? 'AI',
      canDownloadSource: app?.canDownloadSource ?? true,
      isShowCite: app?.showCite ?? false,
      isShowFullText: app?.showFullText ?? false,
      showRunningStatus: app?.showRunningStatus ?? false,
      showSkillReferences: app?.showSkillReferences ?? false,
      shareId: shareId ?? '',
      teamId: app?.teamId ? String(app.teamId) : '',
      authToken: authToken ?? '',
      allowAnonymous: app?.allowAnonymous ?? true,
      customUid,
      ...(await serviceSideProps(context, [
        'file',
        'app',
        'chat',
        'workflow',
        'login',
        'database_client',
        'sangfor',
        'user',
        'dashboard_evaluation',
        'dataset'
      ]))
    }
  };
}
