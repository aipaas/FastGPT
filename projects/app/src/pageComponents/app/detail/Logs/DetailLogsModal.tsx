import React, { useMemo, useState } from 'react';
import { Flex, Box, IconButton, Text } from '@chakra-ui/react';
import { useTranslation } from 'next-i18next';
import { HUMAN_ICON } from '@fastgpt/global/common/system/constants';
import { getInitChatInfo } from '@/web/core/chat/api';
import MyBox from '@fastgpt/web/components/common/MyBox';
import { AppTypeEnum } from '@fastgpt/global/core/app/constants';

import dynamic from 'next/dynamic';
import LightRowTabs from '@fastgpt/web/components/common/Tabs/LightRowTabs';
import FillRowTabs from '@fastgpt/web/components/common/Tabs/FillRowTabs';
import { PluginRunBoxTabEnum } from '@/components/core/chat/ChatContainer/PluginRunBox/constants';
import { GetChatTypeEnum } from '@fastgpt/global/core/chat/constants';
import { ChatLogsFilterEnum } from '@fastgpt/global/core/chat/correction/constants';
import ChatItemContextProvider, { ChatItemContext } from '@/web/core/chat/context/chatItemContext';
import ChatRecordContextProvider, {
  ChatRecordContext
} from '@/web/core/chat/context/chatRecordContext';
import { useRequest } from '@fastgpt/web/hooks/useRequest';
import { useContextSelector } from 'use-context-selector';
import ChatQuoteList from '@/pageComponents/chat/ChatQuoteList';
import { ChatTypeEnum } from '@/components/core/chat/ChatContainer/ChatBox/constants';
import { useSandboxEditor, useSandboxStatus } from '@/pageComponents/chat/SandboxEditor/hook';
import MyIcon from '@fastgpt/web/components/common/Icon';
import CloseIcon from '@fastgpt/web/components/common/Icon/close';

const PluginRunBox = dynamic(() => import('@/components/core/chat/ChatContainer/PluginRunBox'));
const ChatBox = dynamic(() => import('@/components/core/chat/ChatContainer/ChatBox'));

type Props = {
  appId: string;
  chatId: string;
  onClose: () => void;
};

const DetailLogsModal = ({ appId, chatId, onClose }: Props) => {
  const { t } = useTranslation();

  const [refreshTrigger, setRefreshTrigger] = useState(false);

  const chatLogsFilter =
    useContextSelector(ChatRecordContext, (v) => v.chatLogsFilter) ?? ChatLogsFilterEnum.all;
  const setChatLogsFilter = useContextSelector(ChatRecordContext, (v) => v.setChatLogsFilter);

  const resetVariables = useContextSelector(ChatItemContext, (v) => v.resetVariables);
  const setChatBoxData = useContextSelector(ChatItemContext, (v) => v.setChatBoxData);
  const pluginRunTab = useContextSelector(ChatItemContext, (v) => v.pluginRunTab);
  const setPluginRunTab = useContextSelector(ChatItemContext, (v) => v.setPluginRunTab);
  const datasetCiteData = useContextSelector(ChatItemContext, (v) => v.datasetCiteData);
  const setCiteModalData = useContextSelector(ChatItemContext, (v) => v.setCiteModalData);

  const chatRecords = useContextSelector(ChatRecordContext, (v) => v.chatRecords);
  const totalRecordsCount = useContextSelector(ChatRecordContext, (v) => v.totalRecordsCount);
  const goodTotal = useContextSelector(ChatRecordContext, (v) => v.goodTotal || 0);
  const badTotal = useContextSelector(ChatRecordContext, (v) => v.badTotal || 0);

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
        w={'960px'}
        bg={'white'}
        boxShadow={'3px 0 20px rgba(0,0,0,0.2)'}
        borderRadius={'md'}
        overflow={'hidden'}
        transition={'.2s ease'}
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
              icon={<MyIcon name={'common/closeLight'} w={'16px'} />}
              onClick={onClose}
              aria-label="Close"
            />
          </Flex>
        ) : (
          <Flex
            alignItems={'center'}
            px={[1, 1]}
            w={'100%'}
            justifyContent={'space-between'}
            h={['46px', '60px']}
            borderBottom={'base'}
            borderBottomColor={'gray.200'}
            color={'myGray.900'}
            position={'relative'}
          >
            {/* 左侧: 标题 */}
            <Text maxW={'240px'} className="textEllipsis" title={title}>
              {title}
            </Text>

            {/* 中间: 筛选 tabs */}
            <FillRowTabs<ChatLogsFilterEnum>
              list={[
                {
                  label: `${t('app:logs_all_records')}(${totalRecordsCount})`,
                  value: ChatLogsFilterEnum.all
                },
                {
                  label: `${t('app:logs_has_good_feedback')}(${goodTotal})`,
                  value: ChatLogsFilterEnum.good
                },
                {
                  label: `${t('app:logs_has_bad_feedback')}(${badTotal})`,
                  value: ChatLogsFilterEnum.bad
                }
              ]}
              position={'absolute'}
              transform={'translateX(-50%)'}
              left={'50%'}
              value={chatLogsFilter}
              py={1}
              onChange={(v) => setChatLogsFilter?.(v)}
            />

            {/* 右侧: Sandbox + 关闭 */}
            <Flex alignItems={'center'}>
              <SandboxEntryIcon size={'smSquare'} mr={2} onOpen={onOpenSandboxModal} />
              <CloseIcon onClick={onClose} />
            </Flex>
          </Flex>
        )}

        {/* Chat container */}
        <Flex pt={2} flex={'1 0 0'} h={0}>
          <Box flex={'1 0 0'} h={'100%'} overflow={'auto'}>
            {isPlugin ? (
              <Box px={5} py={2}>
                <PluginRunBox appId={appId} chatId={chatId} />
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
            >
              <ChatQuoteList
                rawSearch={datasetCiteData.rawSearch}
                metadata={datasetCiteData.metadata}
                onClose={() => setCiteModalData(undefined)}
              />
            </Box>
          )}
        </Flex>
      </MyBox>

      <Box zIndex={2} position={'fixed'} top={0} left={0} bottom={0} right={0} onClick={onClose} />
      <SandboxEditorModal />
    </>
  );
};

const Render = (props: Props) => {
  const { appId, chatId } = props;

  const params = useMemo(() => {
    return {
      chatId,
      appId,
      loadCustomFeedbacks: true,
      type: GetChatTypeEnum.normal,
      includeDeleted: true
    };
  }, [appId, chatId]);

  return (
    <ChatItemContextProvider
      showRouteToDatasetDetail={true}
      canDownloadSource={true}
      isShowCite={true}
      isShowFullText={true}
      showRunningStatus={true}
      showSkillReferences={true}
      showWholeResponse={true}
    >
      <ChatRecordContextProvider params={params}>
        <DetailLogsModal {...props} />
      </ChatRecordContextProvider>
    </ChatItemContextProvider>
  );
};
export default Render;
