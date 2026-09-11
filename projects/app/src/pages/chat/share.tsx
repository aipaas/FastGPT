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
import { getShareChatOutLinkUid } from '@/web/core/chat/utils';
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

const Render = (props: Props) => {
  const { t } = useTranslation();
  const { toast } = useToast();
  const { shareId, authToken, customUid, appId, allowAnonymous, teamId } = props;
  const { localUId, setLocalUId, loaded } = useShareChatStore();
  const { source, chatId, setSource, setAppId, setOutLinkAuthData } = useChatStore();
  const { setUserDefaultLng } = useI18nLng();

  // 确认状态管理
  const [isConfirmed, setIsConfirmed] = useState(() => {
    // 如果允许匿名访问，默认为已确认
    return allowAnonymous !== false;
  });
  // localUId 就绪标记：清洗完持久化残留的 tmbId 后才挂载 chat，避免首次渲染短暂使用残留值
  const [localUIdReady, setLocalUIdReady] = useState(false);
  // 免密登录关闭场景下的登录用户身份（tmbId）。只存内存，不写入 localUId：
  // localUId 是匿名访客的专属槽位，被 tmbId 覆盖会让匿名访客刷新后丢失已有对话。
  const [loginUId, setLoginUId] = useState('');

  const chatHistoryProviderParams = useMemoEnhance(() => {
    return {
      shareId,
      outLinkUid: getShareChatOutLinkUid({
        authToken,
        customUid,
        allowAnonymous,
        loginUId,
        localUId
      })
    };
  }, [authToken, customUid, allowAnonymous, loginUId, localUId, shareId]);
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
    // 会话作用域按分享链接隔离：不同 shareId 各自维护"上一次会话"，
    // 避免同浏览器打开多条分享链接时互相恢复对方的 chatId 而鉴权失败
    setSource('share', `share:${shareId}`);
    setUserDefaultLng(true);
  });

  // Set default localUId
  useEffect(() => {
    if (loaded) {
      if (!localUId) {
        setLocalUId(`shareChat-${Date.now()}-${getNanoid(24)}`);
      } else if (allowAnonymous && !localUId.startsWith('shareChat-')) {
        // 匿名分享页：清理历史版本（登录身份误写入 localUId 的版本）残留的 tmbId，
        // 避免匿名访客的对话被错误归因到他人。正常路径下 localUId 只会由本分支写入。
        setLocalUId(`shareChat-${Date.now()}-${getNanoid(24)}`);
      }
      // 清洗完成后再挂载 chat，确保 outLinkUid 不会短暂使用残留的 tmbId
      setLocalUIdReady(true);
    }
  }, [loaded, localUId, setLocalUId, allowAnonymous]);

  // Init outLinkAuthData
  useEffect(() => {
    if (localUIdReady && chatHistoryProviderParams.outLinkUid) {
      setOutLinkAuthData({
        shareId,
        outLinkUid: chatHistoryProviderParams.outLinkUid
      });
    }
    return () => {
      setOutLinkAuthData({});
    };
  }, [localUIdReady, chatHistoryProviderParams.outLinkUid, setOutLinkAuthData, shareId]);

  // Watch appId
  useEffect(() => {
    setAppId(appId);
  }, [appId, setAppId]);
  useMount(() => {
    if (!appId) {
      toast({
        status: 'warning',
        title: t('chat:invalid_share_url')
      });
    }
  });
  const { feConfigs } = useSystemStore();
  // 自动登录检查组件
  const AutoLoginChecker = () => {
    const [isChecking, setIsChecking] = useState(true);
    const [showLoginModal, setShowLoginModal] = useState(false);

    const checkAutoLogin = async () => {
      try {
        // 1. 尝试通过 tokenLogin 自动登录
        const user = await getTokenLogin();

        // 2. 登录成功，验证应用权限
        await getInitChatInfo({ appId, chatId: getNanoid() });

        // 3. 免密登录关闭场景：outLinkUid 使用登录用户的 tmbId，日志中显示用户名而非 shareChat-xxx。
        //    仅存内存态（loginUId），绝不写入 localUId —— 那是匿名访客身份的专属槽位。
        if (user?.team?.tmbId) {
          setLoginUId(user.team.tmbId);
        }

        setIsConfirmed(true);
      } catch (error: any) {
        if (error?.statusText === AppErrEnum.unAuthApp || (error?.code && error.code >= 502000)) {
          // 已登录但无应用权限，显示错误信息
          toast({ title: t('chat:no_auth_to_chat'), status: 'error' });
        }
        // 显示登录页面（允许切换账号或首次登录）
        setShowLoginModal(true);
      } finally {
        setIsChecking(false);
      }
    };

    useEffect(() => {
      checkAutoLogin();
    }, []);

    const handleLoginSuccess = async (e: LoginSuccessResponseType) => {
      try {
        // 免密登录关闭场景：登录成功回调已携带完整用户信息，直接用 tmbId 设置 outLinkUid，
        // 避免依赖 cookie 时序再次调用 getTokenLogin。
        // 仅存内存态（loginUId），不写入 localUId，避免污染匿名访客身份。
        if (e?.user?.team?.tmbId) {
          setLoginUId(e.user.team.tmbId);
        }

        // 验证应用权限
        await getInitChatInfo({ appId, chatId: getNanoid() });

        setIsConfirmed(true);
        return true;
      } catch (e: any) {
        if (e?.statusText === AppErrEnum.unAuthApp || (e?.code && e.code >= 502000)) {
          toast({ title: t('chat:no_auth_to_chat'), status: 'error' });
        } else {
          toast({ title: t('login:login_failed'), status: 'error' });
        }
        return false;
      }
    };

    if (isChecking) {
      return (
        <>
          <NextHead title={feConfigs?.systemTitle} data-testid="chat-share-next-head-2" />
          <MyBox
            display="flex"
            justifyContent="center"
            alignItems="center"
            h="100vh"
            isLoading={isChecking}
            data-testid="chat-share-box-1-1"
          ></MyBox>
        </>
      );
    }

    if (showLoginModal) {
      return (
        <>
          <NextHead title={feConfigs?.systemTitle} data-testid="chat-share-next-head-3" />
          <LoginModal
            onSuccess={handleLoginSuccess}
            teamId={teamId}
            data-testid="chat-share-loginmodal-modal-1"
          />
        </>
      );
    }

    return null;
  };

  // 当不允许匿名访问且未确认时，显示自动登录检查组件
  if (allowAnonymous === false && !isConfirmed) {
    return <AutoLoginChecker data-testid="chat-share-autologinchecker-el-1" />;
  }

  return source === ChatSourceEnum.share &&
    chatHistoryProviderParams.outLinkUid &&
    localUIdReady ? (
    <ChatContextProvider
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

export default React.memo(Render);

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
