import type { StoreNodeItemType } from '@fastgpt/global/core/workflow/type/node';
import React, { useMemo } from 'react';
import { SmallCloseIcon } from '@chakra-ui/icons';
import { Box, Flex, IconButton } from '@chakra-ui/react';
import MyIcon from '@fastgpt/web/components/common/Icon';
import MyTooltip from '@fastgpt/web/components/common/MyTooltip';
import { useTranslation } from 'next-i18next';
import { type StoreEdgeItemType } from '@fastgpt/global/core/workflow/type/edge';

import { useContextSelector } from 'use-context-selector';
import { AppContext } from '@/pageComponents/app/detail/context';
import { useChatTest } from '../../useChatTest';
import { AppTypeEnum } from '@fastgpt/global/core/app/constants';
import LightRowTabs from '@fastgpt/web/components/common/Tabs/LightRowTabs';
import { PluginRunBoxTabEnum } from '@/components/core/chat/ChatContainer/PluginRunBox/constants';
import CloseIcon from '@fastgpt/web/components/common/Icon/close';
import ChatItemContextProvider, { ChatItemContext } from '@/web/core/chat/context/chatItemContext';
import ChatRecordContextProvider, {
  ChatRecordContext
} from '@/web/core/chat/context/chatRecordContext';
import { useChatStore } from '@/web/core/chat/context/useChatStore';
import MyBox from '@fastgpt/web/components/common/MyBox';
import ChatQuoteList from '@/pageComponents/chat/ChatQuoteList';
import VariablePopover from '@/components/core/chat/ChatContainer/components/VariablePopover';
import { useCopyData } from '@fastgpt/web/hooks/useCopyData';
import { ChatTypeEnum } from '@/components/core/chat/ChatContainer/ChatBox/constants';
import { useSandboxEditor, useSandboxStatus } from '@/pageComponents/chat/SandboxEditor/hook';
import { getAppChatConfig, getGuideModule } from '@fastgpt/global/core/workflow/utils';

type Props = {
  isOpen: boolean;
  nodes?: StoreNodeItemType[];
  edges?: StoreEdgeItemType[];
  onClose: () => void;
  chatId: string;
  debuggerMode?: boolean;
};

const ChatTest = ({ isOpen, nodes = [], edges = [], onClose, chatId, debuggerMode }: Props) => {
  const { t } = useTranslation();
  const appDetail = useContextSelector(AppContext, (v) => v.appDetail);
  const isPlugin = appDetail.type === AppTypeEnum.workflowTool;
  const { copyData } = useCopyData();

  // 与画布「用户引导」节点一致：合并当前 appDetail.chatConfig 与本次调试用的系统配置节点，避免未发布时与编辑态不一致
  const chatConfigForDebug = useMemo(
    () =>
      getAppChatConfig({
        chatConfig: appDetail.chatConfig,
        systemConfigNode: getGuideModule(nodes),
        isPublicFetch: true
      }),
    [appDetail.chatConfig, nodes]
  );

  const { restartChat, ChatContainer } = useChatTest({
    nodes,
    edges,
    chatConfig: chatConfigForDebug,
    isReady: isOpen,
    debuggerMode
  });
  const pluginRunTab = useContextSelector(ChatItemContext, (v) => v.pluginRunTab);
  const setPluginRunTab = useContextSelector(ChatItemContext, (v) => v.setPluginRunTab);
  const datasetCiteData = useContextSelector(ChatItemContext, (v) => v.datasetCiteData);
  const setCiteModalData = useContextSelector(ChatItemContext, (v) => v.setCiteModalData);

  const isVariableVisible = useContextSelector(ChatItemContext, (v) => v.isVariableVisible);
  const chatRecords = useContextSelector(ChatRecordContext, (v) => v.chatRecords);

  // Sandbox: Status Hook 负责网络同步，UI Hook 负责弹窗渲染
  const { SandboxEntryIcon } = useSandboxStatus({
    appId: appDetail._id,
    chatId
  });
  const { SandboxEditorModal, onOpenSandboxModal } = useSandboxEditor({
    appId: appDetail._id,
    chatId
  });

  return (
    <Flex h={'full'} data-testid="app-detail-workflow-components-flow-chat-test-flex-1">
      <Box
        zIndex={300}
        display={isOpen ? 'block' : 'none'}
        position={'fixed'}
        top={0}
        left={0}
        bottom={0}
        right={0}
        onClick={() => {
          setCiteModalData(undefined);
          onClose();
        }}
        data-testid="app-detail-workflow-components-flow-chat-test-box-1"
      />
      <MyBox
        zIndex={300}
        display={'flex'}
        flexDirection={'column'}
        position={'absolute'}
        top={5}
        right={0}
        h={isOpen ? '95%' : '0'}
        w={isOpen ? (datasetCiteData ? ['100%', '960px'] : ['100%', '460px']) : '0'}
        bg={'white'}
        boxShadow={'3px 0 20px rgba(0,0,0,0.2)'}
        borderRadius={'md'}
        overflow={'hidden'}
        transition={'.2s ease'}
        data-testid="app-detail-workflow-components-flow-chat-test-box-1-1"
      >
        {isPlugin ? (
          <Flex
            alignItems={'flex-start'}
            justifyContent={'space-between'}
            px={3}
            pt={3}
            bg={'myGray.25'}
            borderBottom={'base'}
            data-testid="app-detail-workflow-components-flow-chat-test-flex-2"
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

            <CloseIcon
              mt={1}
              onClick={onClose}
              data-testid="app-detail-workflow-components-flow-chat-test-close-icon-1"
            />
          </Flex>
        ) : (
          <Flex
            py={2.5}
            px={5}
            whiteSpace={'nowrap'}
            bg={'myGray.25'}
            borderBottom={'1px solid #F4F4F7'}
            data-testid="app-detail-workflow-components-flow-chat-test-flex-3"
          >
            <Flex
              fontSize={'16px'}
              fontWeight={'bold'}
              alignItems={'center'}
              mr={3}
              data-testid="app-detail-workflow-components-flow-chat-test-flex-4"
            >
              <MyIcon
                name={'common/paused'}
                w={'14px'}
                mr={2.5}
                data-testid="app-detail-workflow-components-flow-chat-test-icon-1"
              />
              <MyTooltip
                label={chatId ? t('common:chat_chatId', { chatId }) : ''}
                data-testid="app-detail-workflow-components-flow-chat-test-tooltip-1"
              >
                <Box
                  cursor={'pointer'}
                  onClick={() => {
                    copyData(chatId);
                  }}
                  data-testid="app-detail-workflow-components-flow-chat-test-box-2"
                >
                  {t('common:core.chat.Run test')}
                </Box>
              </MyTooltip>
            </Flex>
            {!isVariableVisible && (
              <VariablePopover
                chatType={ChatTypeEnum.test}
                data-testid="app-detail-workflow-components-flow-chat-test-variablepopove"
              />
            )}
            <Box flex={1} data-testid="app-detail-workflow-components-flow-chat-test-box-3" />

            <SandboxEntryIcon
              mr={2}
              onOpen={onOpenSandboxModal}
              data-testid="app-detail-workflow-components-flow-chat-test-sandboxentryic"
            />
            <MyTooltip
              label={t('common:core.chat.Restart')}
              data-testid="app-detail-workflow-components-flow-chat-test-tooltip-2"
            >
              <IconButton
                mr={2}
                className="chat"
                size={'smSquare'}
                icon={
                  <MyIcon
                    name={'common/clearLight'}
                    w={'14px'}
                    data-testid="app-detail-workflow-components-flow-chat-test-icon-2"
                  />
                }
                variant={'whiteDanger'}
                borderRadius={'md'}
                aria-label={'delete'}
                onClick={restartChat}
                data-testid="app-detail-workflow-components-flow-chat-test-restart-chat-i"
              />
            </MyTooltip>
            <MyTooltip
              label={t('common:Close')}
              data-testid="app-detail-workflow-components-flow-chat-test-tooltip-3"
            >
              <IconButton
                icon={
                  <SmallCloseIcon
                    fontSize={'22px'}
                    data-testid="app-detail-workflow-components-flow-chat-test-smallcloseicon"
                  />
                }
                variant={'grayBase'}
                size={'smSquare'}
                aria-label={''}
                onClick={onClose}
                bg={'none'}
                data-testid="app-detail-workflow-components-flow-chat-test-close-icon-btn"
              />
            </MyTooltip>
          </Flex>
        )}

        <Flex
          flex={'1 0 0'}
          alignItems={'end'}
          h={'100%'}
          data-testid="app-detail-workflow-components-flow-chat-test-flex-5"
        >
          <Box
            flex={'1 0 0'}
            h={'100%'}
            overflow={'auto'}
            data-testid="app-detail-workflow-components-flow-chat-test-box-4"
          >
            <ChatContainer data-testid="app-detail-workflow-components-flow-chat-test-chatcontainer-" />
          </Box>

          {datasetCiteData && (
            <Box
              flex={'1 0 0'}
              w={0}
              mr={4}
              maxW={'440px'}
              h={'98%'}
              bg={'white'}
              boxShadow={
                '0px 4px 10px 0px rgba(19, 51, 107, 0.10), 0px 0px 1px 0px rgba(19, 51, 107, 0.10)'
              }
              borderRadius={'md'}
              data-testid="app-detail-workflow-components-flow-chat-test-box-5"
            >
              <ChatQuoteList
                rawSearch={datasetCiteData.rawSearch}
                metadata={datasetCiteData.metadata}
                onClose={() => setCiteModalData(undefined)}
                data-testid="app-detail-workflow-components-flow-chat-test-chatquotelist-"
              />
            </Box>
          )}
        </Flex>
      </MyBox>

      <SandboxEditorModal data-testid="app-detail-workflow-components-flow-chat-test-sandboxeditorm" />
    </Flex>
  );
};

const Render = (Props: Props) => {
  const { chatId } = useChatStore();
  const { appDetail } = useContextSelector(AppContext, (v) => v);

  const chatRecordProviderParams = useMemo(
    () => ({
      chatId: chatId,
      appId: appDetail._id
    }),
    [appDetail._id, chatId]
  );

  return (
    <ChatItemContextProvider
      showRouteToDatasetDetail={true}
      canDownloadSource={true}
      isShowCite={true}
      isShowFullText={true}
      showRunningStatus={true}
      showSkillReferences={true}
      showWholeResponse={true}
      data-testid="app-detail-workflow-components-flow-chat-test-chatitemcontex"
    >
      <ChatRecordContextProvider
        params={chatRecordProviderParams}
        data-testid="app-detail-workflow-components-flow-chat-test-chatrecordcont"
      >
        <ChatTest
          {...Props}
          chatId={chatId}
          data-testid="app-detail-workflow-components-flow-chat-test-chattest-el-1"
        />
      </ChatRecordContextProvider>
    </ChatItemContextProvider>
  );
};

export default React.memo(Render);
