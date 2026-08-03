import React, { useCallback, useMemo, useState } from 'react';
import { Box, Flex, IconButton } from '@chakra-ui/react';
import { useTranslation } from 'next-i18next';
import MyIcon from '@fastgpt/web/components/common/Icon';
import { useContextSelector } from 'use-context-selector';
import { SkillDetailContext } from '../context';
import AIModelSelector from '@/components/Select/AIModelSelector';
import { useSystemStore } from '@/web/common/system/useSystemStore';
import ChatItemContextProvider from '@/web/core/chat/context/chatItemContext';
import ChatRecordContextProvider from '@/web/core/chat/context/chatRecordContext';
import { useSkillChatTest } from './useSkillChatTest';
import { getNanoid } from '@fastgpt/global/common/string/tools';
import { getSkillDebugRecords } from '@/web/core/skill/api';
import type { LinkedPaginationProps } from '@fastgpt/global/openapi/api';
import type { GetPaginationRecordsBodyType } from '@fastgpt/global/openapi/core/chat/record/api';

const SkillPreview = ({ chatId, restartChat }: { chatId: string; restartChat: () => void }) => {
  const { t } = useTranslation();
  const skillId = useContextSelector(SkillDetailContext, (v) => v.skillId);

  const { llmModelList } = useSystemStore();
  const [selectedModel, setSelectedModel] = useState(llmModelList[0]?.id || '');

  const modelSelectList = useMemo(
    () => llmModelList.map((item) => ({ label: item.name, value: item.id })),
    [llmModelList]
  );

  // Agent sandbox lazily initialized; ChatBox always allows send; first message triggers warm-up
  const { ChatContainer } = useSkillChatTest({
    skillId,
    modelId: selectedModel,
    chatId
  });

  return (
    <Flex
      h={'100%'}
      direction={'column'}
      py={'16px'}
      px={'24px'}
      data-testid="dashboard-skill-detail-preview-skill-preview-flex-1"
    >
      {/* Header */}
      <Flex
        alignItems={'center'}
        justifyContent={'space-between'}
        mb={4}
        flexShrink={0}
        data-testid="dashboard-skill-detail-preview-skill-preview-flex-2"
      >
        <Box
          fontSize={'18px'}
          fontWeight={500}
          color={'#111824'}
          lineHeight={'28px'}
          data-testid="dashboard-skill-detail-preview-skill-preview-box-1"
        >
          {t('skill:detail_tab_preview')}
        </Box>
        <Flex
          alignItems={'center'}
          gap={'8px'}
          data-testid="dashboard-skill-detail-preview-skill-preview-flex-3"
        >
          <AIModelSelector
            w={'200px'}
            size={'sm'}
            value={selectedModel}
            list={modelSelectList}
            onChange={(val) => setSelectedModel(val)}
            data-testid="dashboard-skill-detail-preview-skill-preview-model-selector-"
          />
          <IconButton
            w={'32px'}
            h={'32px'}
            minW={'32px'}
            icon={
              <MyIcon
                name={'common/clearLight'}
                w={'14px'}
                data-testid="dashboard-skill-detail-preview-skill-preview-icon-1"
              />
            }
            variant={'whiteDanger'}
            borderRadius={'md'}
            aria-label={'clear'}
            onClick={(e) => {
              e.stopPropagation();
              restartChat();
            }}
            data-testid="dashboard-skill-detail-preview-skill-preview-icon-btn-1"
          />
        </Flex>
      </Flex>

      {/* Chat area */}
      <Box
        flex={1}
        overflow={'hidden'}
        data-testid="dashboard-skill-detail-preview-skill-preview-box-2"
      >
        <ChatContainer data-testid="dashboard-skill-detail-preview-skill-preview-chatcontainer-c" />
      </Box>
    </Flex>
  );
};

const CHAT_ID_STORAGE_KEY = (skillId: string) => `skill_debug_chatId_${skillId}`;

const Render = () => {
  const { skillId } = useContextSelector(SkillDetailContext, (v) => v);
  const [chatId, setChatId] = useState(() => {
    const stored = localStorage.getItem(CHAT_ID_STORAGE_KEY(skillId));
    if (stored) return stored;
    const newId = getNanoid(24);
    localStorage.setItem(CHAT_ID_STORAGE_KEY(skillId), newId);
    return newId;
  });

  const chatRecordProviderParams = useMemo(
    () => ({
      appId: skillId,
      chatId
    }),
    [skillId, chatId]
  );

  const restartChat = useCallback(() => {
    const newId = getNanoid(24);
    localStorage.setItem(CHAT_ID_STORAGE_KEY(skillId), newId);
    setChatId(newId);
  }, [skillId]);

  const skillFetchFn = useCallback(
    (data: LinkedPaginationProps<GetPaginationRecordsBodyType>) =>
      getSkillDebugRecords({
        skillId,
        chatId: data.chatId!,
        pageSize: data.pageSize,
        initialId: data.initialId,
        nextId: data.nextId,
        prevId: data.prevId
      }),
    [skillId]
  );

  return (
    <ChatItemContextProvider
      showRouteToDatasetDetail={false}
      canDownloadSource={false}
      isShowCite={false}
      isShowFullText={false}
      showRunningStatus={true}
      showSkillReferences={true}
      showWholeResponse={false}
      showAvatar={false}
      data-testid="dashboard-skill-detail-preview-skill-preview-chatitemcontext"
    >
      <ChatRecordContextProvider
        params={chatRecordProviderParams}
        fetchFn={skillFetchFn}
        data-testid="dashboard-skill-detail-preview-skill-preview-chatrecordconte"
      >
        <SkillPreview
          chatId={chatId}
          restartChat={restartChat}
          data-testid="dashboard-skill-detail-preview-skill-preview-skillpreview-pr"
        />
      </ChatRecordContextProvider>
    </ChatItemContextProvider>
  );
};

export default React.memo(Render);
