import React, { useMemo, useState, useCallback } from 'react';
import { Flex, Box, IconButton } from '@chakra-ui/react';
import { useTranslation } from 'next-i18next';
import { HUMAN_ICON } from '@fastgpt/global/common/system/constants';
import { getInitChatInfo } from '@/web/core/chat/api';
import MyBox from '@fastgpt/web/components/common/MyBox';
import { AppTypeEnum } from '@fastgpt/global/core/app/constants';

import dynamic from 'next/dynamic';
import LightRowTabs from '@fastgpt/web/components/common/Tabs/LightRowTabs';
import { PluginRunBoxTabEnum } from '@/components/core/chat/ChatContainer/PluginRunBox/constants';
import { useSystem } from '@fastgpt/web/hooks/useSystem';
import { PcHeader } from '@/pageComponents/chat/ChatHeader';
import { GetChatTypeEnum } from '@fastgpt/global/core/chat/constants';
import ChatItemContextProvider, { ChatItemContext } from '@/web/core/chat/context/chatItemContext';
import ChatRecordContextProvider, {
  ChatRecordContext
} from '@/web/core/chat/context/chatRecordContext';
import { useRequest } from '@fastgpt/web/hooks/useRequest';
import { useContextSelector } from 'use-context-selector';
import ChatQuoteList from '@/pageComponents/chat/ChatQuoteList';
import { ChatTypeEnum } from '@/components/core/chat/ChatContainer/ChatBox/constants';
import { DetailLogsModalFeedbackTypeFilter } from './FeedbackTypeFilter';
import { useSandboxEditor, useSandboxStatus } from '@/pageComponents/chat/SandboxEditor/hook';
import MyIcon from '@fastgpt/web/components/common/Icon';

const PluginRunBox = dynamic(() => import('@/components/core/chat/ChatContainer/PluginRunBox'));
const ChatBox = dynamic(() => import('@/components/core/chat/ChatContainer/ChatBox'));

type Props = {
  appId: string;
  chatId: string;
  onClose: () => void;
};

const DetailLogsModal = ({
  appId,
  chatId,
  onClose,

  feedbackRecordId,
  handleRecordChange
}: Props & {
  feedbackRecordId: string | undefined;
  handleRecordChange: (recordId: string | undefined) => void;
}) => {
  const { t } = useTranslation();
  const { isPc } = useSystem();

  const [refreshTrigger, setRefreshTrigger] = useState(false);
  const [feedbackType, setFeedbackType] = useState<'all' | 'has_feedback' | 'good' | 'bad'>('all');
  const [unreadOnly, setUnreadOnly] = useState<boolean>(false);

  const resetVariables = useContextSelector(ChatItemContext, (v) => v.resetVariables);
  const setChatBoxData = useContextSelector(ChatItemContext, (v) => v.setChatBoxData);
  const pluginRunTab = useContextSelector(ChatItemContext, (v) => v.pluginRunTab);
  const setPluginRunTab = useContextSelector(ChatItemContext, (v) => v.setPluginRunTab);
  const datasetCiteData = useContextSelector(ChatItemContext, (v) => v.datasetCiteData);
  const setCiteModalData = useContextSelector(ChatItemContext, (v) => v.setCiteModalData);

  const chatRecords = useContextSelector(ChatRecordContext, (v) => v.chatRecords);
  const totalRecordsCount = useContextSelector(ChatRecordContext, (v) => v.totalRecordsCount);

  const { data: chat } = useRequest(
    async () => {
      const res = await getInitChatInfo({ appId, chatId, loadCustomFeedbacks: true });
      res.userAvatar = HUMAN_ICON;

      setChatBoxData(res);
      resetVariables({
        variables: res.variables,
        variableList: res.app?.chatConfig?.variables
      });

      return res;
    },
    {
      manual: false,
      refreshDeps: [chatId],
      onError(e) {
        onClose();
      }
    }
  );

  const title = chat?.title;
  const chatModels = chat?.app?.chatModels;
  const isPlugin = chat?.app.type === AppTypeEnum.workflowTool;

  // Sandbox: Status Hook 负责网络同步，UI Hook 负责弹窗渲染
  const { SandboxEntryIcon } = useSandboxStatus({ appId, chatId });
  const { SandboxEditorModal, onOpenSandboxModal } = useSandboxEditor({ appId, chatId });

  return (
    <>
      <MyBox
        display={'flex'}
        flexDirection={'column'}
        zIndex={1000}
        position={['fixed', 'absolute']}
        top={[0, '2%']}
        right={0}
        h={['100%', '96%']}
        w={'100%'}
        maxW={datasetCiteData ? ['100%', '1080px'] : ['100%', '600px']}
        bg={'white'}
        boxShadow={'3px 0 20px rgba(0,0,0,0.2)'}
        borderRadius={'md'}
        overflow={'hidden'}
        transition={'.2s ease'}
        data-testid="app-detail-logs-detail-logs-modal-box-1"
      >
        {/* Header */}
        {isPlugin ? (
          <Flex
            alignItems={'flex-start'}
            justifyContent={'space-between'}
            px={3}
            pt={3}
            bg={'myGray.25'}
            borderBottom={'base'}
            data-testid="app-detail-logs-detail-logs-modal-flex-1"
          >
            <LightRowTabs<PluginRunBoxTabEnum>
              list={[
                { label: t('common:Input'), value: PluginRunBoxTabEnum.input },
                ...(chatRecords.length > 0
                  ? [
                      { label: t('common:Output'), value: PluginRunBoxTabEnum.output },
                      { label: t('common:all_result'), value: PluginRunBoxTabEnum.detail }
                    ]
                  : [])
              ]}
              value={pluginRunTab}
              onChange={setPluginRunTab}
              inlineStyles={{ px: 0.5, pb: 2 }}
              gap={5}
              py={0}
              fontSize={'sm'}
            />

            <IconButton
              variant={'whiteBase'}
              size={'smSquare'}
              icon={
                <MyIcon
                  name={'common/closeLight'}
                  w={'16px'}
                  data-testid="app-detail-logs-detail-logs-modal-icon-1"
                />
              }
              onClick={onClose}
              aria-label="Close"
              data-testid="app-detail-logs-detail-logs-modal-close-icon-btn"
            />
          </Flex>
        ) : (
          <Flex
            alignItems={'center'}
            px={[3, 5]}
            h={['46px', '60px']}
            borderBottom={'base'}
            borderBottomColor={'gray.200'}
            color={'myGray.900'}
            data-testid="app-detail-logs-detail-logs-modal-flex-2"
          >
            {isPc ? (
              <>
                <PcHeader
                  totalRecordsCount={totalRecordsCount}
                  title={title || ''}
                  chatModels={chatModels}
                  chatId={chatId}
                  data-testid="app-detail-logs-detail-logs-modal-pcheader-header-1"
                />
                <Box flex={1} data-testid="app-detail-logs-detail-logs-modal-box-1-1" />
              </>
            ) : (
              <>
                <Flex
                  px={3}
                  alignItems={'center'}
                  flex={'1 0 0'}
                  w={0}
                  justifyContent={'center'}
                  data-testid="app-detail-logs-detail-logs-modal-flex-3"
                >
                  <Box
                    ml={1}
                    className="textEllipsis"
                    data-testid="app-detail-logs-detail-logs-modal-box-2"
                  >
                    {title}
                  </Box>
                </Flex>
              </>
            )}

            <SandboxEntryIcon
              size={'smSquare'}
              mr={2}
              onOpen={onOpenSandboxModal}
              data-testid="app-detail-logs-detail-logs-modal-sandboxentryicon-icon-1"
            />
            <IconButton
              variant={'whiteBase'}
              size={'smSquare'}
              aria-label="Close"
              icon={
                <MyIcon
                  name={'common/closeLight'}
                  w={'16px'}
                  data-testid="app-detail-logs-detail-logs-modal-icon-2"
                />
              }
              onClick={onClose}
              data-testid="app-detail-logs-detail-logs-modal-close-icon-btn-1"
            />
          </Flex>
        )}

        {/* Chat container */}
        <Flex
          pt={2}
          flex={'1 0 0'}
          h={0}
          flexDirection={'column'}
          data-testid="app-detail-logs-detail-logs-modal-flex-4"
        >
          <Flex flex={'1 0 0'} h={0} data-testid="app-detail-logs-detail-logs-modal-flex-5">
            <Box
              flex={'1 0 0'}
              h={'100%'}
              overflow={'auto'}
              data-testid="app-detail-logs-detail-logs-modal-box-3"
            >
              {isPlugin ? (
                <Box px={5} py={2} data-testid="app-detail-logs-detail-logs-modal-box-4">
                  <PluginRunBox
                    appId={appId}
                    chatId={chatId}
                    data-testid="app-detail-logs-detail-logs-modal-pluginrunbox-box-1"
                  />
                </Box>
              ) : (
                <ChatBox
                  isReady
                  appId={appId}
                  chatId={chatId}
                  feedbackType={'admin'}
                  showMarkIcon
                  showVoiceIcon={false}
                  chatType={ChatTypeEnum.log}
                  onTriggerRefresh={() => setRefreshTrigger((prev) => !prev)}
                  data-testid="app-detail-logs-detail-logs-modal-chatbox-box-1"
                />
              )}
            </Box>

            {datasetCiteData && (
              <Box
                flex={'1 0 0'}
                w={0}
                mr={4}
                maxW={'460px'}
                h={'98%'}
                bg={'white'}
                boxShadow={
                  '0px 4px 10px 0px rgba(19, 51, 107, 0.10), 0px 0px 1px 0px rgba(19, 51, 107, 0.10)'
                }
                borderRadius={'md'}
                data-testid="app-detail-logs-detail-logs-modal-box-5"
              >
                <ChatQuoteList
                  rawSearch={datasetCiteData.rawSearch}
                  metadata={datasetCiteData.metadata}
                  onClose={() => setCiteModalData(undefined)}
                  data-testid="app-detail-logs-detail-logs-modal-chatquotelist-list-1"
                />
              </Box>
            )}
          </Flex>

          {/* Feedback filter bar - commented out, moved to Render component */}
          <Flex
            bg="white"
            px={6}
            py={3}
            borderTop="1px solid"
            borderColor="gray.200"
            data-testid="app-detail-logs-detail-logs-modal-flex-6"
          >
            <DetailLogsModalFeedbackTypeFilter
              feedbackType={feedbackType}
              setFeedbackType={setFeedbackType}
              unreadOnly={unreadOnly}
              setUnreadOnly={setUnreadOnly}
              appId={appId}
              chatId={chatId}
              currentRecordId={feedbackRecordId}
              onRecordChange={handleRecordChange}
              menuButtonProps={{
                color: 'myGray.700',
                _active: {}
              }}
              data-testid="app-detail-logs-detail-logs-modal-detaillogsmodalfeedbacktyp"
            />
          </Flex>
        </Flex>
      </MyBox>

      <Box
        zIndex={2}
        position={'fixed'}
        top={0}
        left={0}
        bottom={0}
        right={0}
        onClick={onClose}
        data-testid="app-detail-logs-detail-logs-modal-box-6"
      />
      <SandboxEditorModal data-testid="app-detail-logs-detail-logs-modal-sandboxeditormodal-modal-1" />
    </>
  );
};

const Render = (props: Props) => {
  const { appId, chatId } = props;
  const [feedbackRecordId, setFeedbackRecordId] = useState<string | undefined>(undefined);

  const params = useMemo(() => {
    return {
      chatId,
      appId,
      loadCustomFeedbacks: true,
      type: GetChatTypeEnum.normal,
      includeDeleted: true
    };
  }, [appId, chatId]);

  const handleRecordChange = useCallback((recordId: string | undefined) => {
    setFeedbackRecordId(recordId);
  }, []);

  return (
    <ChatItemContextProvider
      showRouteToDatasetDetail={true}
      canDownloadSource={true}
      isShowCite={true}
      isShowFullText={true}
      showRunningStatus={true}
      showSkillReferences={true}
      showWholeResponse={true}
      data-testid="app-detail-logs-detail-logs-modal-chatitemcontextprovider-it"
    >
      <ChatRecordContextProvider
        params={params}
        feedbackRecordId={feedbackRecordId}
        data-testid="app-detail-logs-detail-logs-modal-chatrecordcontextprovider-"
      >
        <DetailLogsModal
          {...props}
          feedbackRecordId={feedbackRecordId}
          handleRecordChange={handleRecordChange}
          data-testid="app-detail-logs-detail-logs-modal-detaillogsmodal-modal-1"
        />
      </ChatRecordContextProvider>
    </ChatItemContextProvider>
  );
};
export default Render;
