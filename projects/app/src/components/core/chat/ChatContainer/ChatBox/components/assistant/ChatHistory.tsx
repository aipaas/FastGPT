import React, { useState, useCallback, useEffect, useMemo } from 'react';
import { Box, Checkbox } from '@chakra-ui/react';
import { useTranslation } from 'next-i18next';
import type { ChatItemType } from '@fastgpt/global/core/chat/type';
import type { ChatSiteItemType } from '../../type';
import { ChatRoleEnum } from '@fastgpt/global/core/chat/constants';
import type { ChatStatusEnum } from '@fastgpt/global/core/chat/constants';
import SfChatItem from '../SfChatItem';
import ChatBoxDivider from '@/components/core/chat/Divider';
import MyTooltip from '@fastgpt/web/components/common/MyTooltip';
import MyIcon from '@fastgpt/web/components/common/Icon';
import { useContextSelector } from 'use-context-selector';
import { ChatRecordContext } from '@/web/core/chat/context/chatRecordContext';
import EmptyTip from '@fastgpt/web/components/common/EmptyTip';
import dynamic from 'next/dynamic';
import { ChatItemContext } from '@/web/core/chat/context/chatItemContext';
import type { SubmitChatCorrectionResponse } from '@fastgpt/global/core/chat/correction/api';
import type { CorrectionDataType } from '@fastgpt/global/core/chat/correction/type';
import { formatChatValue2InputType } from '../../utils';
import { removeDatasetCiteText } from '@fastgpt/global/core/ai/llm/utils';
import { addStatisticalDataToHistoryItem } from '@/global/core/chat/utils';
import { isDatabaseSource } from '@fastgpt/global/core/dataset/utils';
import { getDatasetDataBatchPermission } from '@/web/core/dataset/api';
import { useUserStore } from '@/web/support/user/useUserStore';
import { AppTypeEnum } from '@fastgpt/global/core/app/constants';

const CorrectionModal = dynamic(
  () => import('@/pageComponents/app/detail/ConversationLogs/CorrectionModal')
);

type ChatHistoryProps = {
  showMarkIcon?: boolean;
  statusBoxData?: {
    status: ChatStatusEnum;
    name: string;
  };
  onCloseCustomFeedback: (
    chat: ChatSiteItemType,
    i: number
  ) => (e: React.ChangeEvent<HTMLInputElement>) => void;
};

const ChatHistory = ({ showMarkIcon, statusBoxData, onCloseCustomFeedback }: ChatHistoryProps) => {
  // 从 context 获取数据，与原文件保持一致
  const chatRecords = useContextSelector(ChatRecordContext, (v) => v.chatRecords);
  const ScrollData = useContextSelector(ChatRecordContext, (v) => v.ScrollData);
  const isLoading = useContextSelector(ChatRecordContext, (v) => v.isLoading);
  const setChatRecords = useContextSelector(ChatRecordContext, (v) => v.setChatRecords);
  const { t } = useTranslation();

  // 从 ChatItemContext 获取 appId 和 chatId
  const chatBoxData = useContextSelector(ChatItemContext, (v) => v.chatBoxData);
  const appId = chatBoxData?.appId;
  const chatId = chatBoxData?.chatId;
  const isAssistantType = chatBoxData?.app?.type === AppTypeEnum.assistant;

  const { userInfo } = useUserStore();
  const [datasetReadPerMap, setDatasetReadPerMap] = useState<Record<string, boolean>>({});

  // 收集所有记录中唯一的 datasetId，批量查询权限
  const uniqueDatasetIds = useMemo(() => {
    if (!userInfo) return [];
    return Array.from(
      new Set(
        chatRecords
          .filter((record) => record.obj === ChatRoleEnum.AI)
          .flatMap((record) => {
            const { totalQuoteList = [] } = addStatisticalDataToHistoryItem(record);
            return totalQuoteList
              .filter((item) => !isDatabaseSource(item.sourceId) && item.datasetId)
              .map((item) => item.datasetId);
          })
      )
    );
  }, [chatRecords, userInfo]);

  useEffect(() => {
    if (uniqueDatasetIds.length === 0) return;
    getDatasetDataBatchPermission(uniqueDatasetIds)
      .then((resultMap) => {
        setDatasetReadPerMap(
          Object.fromEntries(
            uniqueDatasetIds.map((id) => [id, resultMap[id]?.permission?.hasReadPer ?? false])
          )
        );
      })
      .catch(() => {
        setDatasetReadPerMap(Object.fromEntries(uniqueDatasetIds.map((id) => [id, false])));
      });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [uniqueDatasetIds.join(',')]);

  // 纠错弹窗状态
  const [correctionModalData, setCorrectionModalData] = useState<{
    isOpen: boolean;
    dataId: string;
    defaultCorrectionData?: Partial<CorrectionDataType>;
    correctionId?: string;
  }>({
    isOpen: false,
    dataId: '',
    correctionId: undefined
  });

  // 去除文本开头的换行符
  const trimLeadingNewlines = useCallback((text: string) => {
    return text.replace(/^\n+/, '');
  }, []);

  // 获取问题和答案的函数
  const getQuestionAndAnswer = useCallback(
    (currentItem: ChatItemType) => {
      const currentIndex = chatRecords.findIndex((item) => item.dataId === currentItem.dataId);

      if (currentItem.obj === ChatRoleEnum.AI && currentIndex > 0) {
        // 当前是AI回答，找上一个人类问题
        const prevItem = chatRecords[currentIndex - 1];
        if (prevItem && prevItem.obj === ChatRoleEnum.Human) {
          // 优先使用 rewriteStandardizedQuery，如果没有则使用原始问题
          const question =
            prevItem.rewriteStandardizedQuery ||
            formatChatValue2InputType(prevItem.value).text ||
            '';
          const rawAnswer = formatChatValue2InputType(currentItem.value).text || '';
          return { question, rawAnswer };
        }
      }

      return { question: '', rawAnswer: '' };
    },
    [chatRecords]
  );

  // 处理纠错按钮点击
  const handleCorrectError = useCallback(
    (dataId: string) => {
      const currentItem = chatRecords.find((item) => item.dataId === dataId) as ChatItemType;
      if (!currentItem) return;

      const { question, rawAnswer } = getQuestionAndAnswer(currentItem);

      const cleanedRawAnswer = trimLeadingNewlines(removeDatasetCiteText(rawAnswer, false));

      setCorrectionModalData({
        isOpen: true,
        dataId,
        defaultCorrectionData: {
          question,
          rawAnswer: cleanedRawAnswer,
          correctedAnswer: cleanedRawAnswer
        },
        correctionId: currentItem.correctionId
      });
    },
    [chatRecords, getQuestionAndAnswer, trimLeadingNewlines]
  );

  // 关闭纠错弹窗
  const handleCloseCorrectionModal = useCallback(() => {
    setCorrectionModalData({
      isOpen: false,
      dataId: '',
      correctionId: undefined
    });
  }, []);

  // 提交纠错
  const handleSubmitCorrection = useCallback(
    async (response: SubmitChatCorrectionResponse) => {
      // 更新对应的聊天记录项，标记为已纠错
      setChatRecords((prevRecords) =>
        prevRecords.map((record) => {
          if (record.dataId === correctionModalData.dataId) {
            return {
              ...record,
              correctionId: response.correctionId
            };
          }
          return record;
        })
      );
      // 关闭弹窗
      handleCloseCorrectionModal();
    },
    [correctionModalData.dataId, handleCloseCorrectionModal, setChatRecords]
  );

  return (
    <ScrollData
      flex={'1 0 0'}
      h={'100%'}
      w={'100%'}
      overflow={'overlay'}
      px={[4, 0]}
      pb={10}
      dataScrollContainer="true"
      data-testid="core-chat-chat-container-chat-box-components-assistant-chat-"
    >
      <Box
        id="chat-container"
        maxW={['100%', '92%']}
        h={'100%'}
        mx={'auto'}
        data-testid="core-chat-chat-container-chat-box-components-assistant--2"
      >
        {chatRecords.length === 0 && !isLoading ? (
          <EmptyTip data-testid="core-chat-chat-container-chat-box-components-assistant--3" />
        ) : (
          <Box
            id={'history'}
            data-testid="core-chat-chat-container-chat-box-components-assistant--4"
          >
            {chatRecords.map((item, index) => (
              <Box
                key={item.dataId}
                data-testid="core-chat-chat-container-chat-box-components-assistant--5"
              >
                <Box
                  py={item.hideInUI ? 0 : 5}
                  data-testid="core-chat-chat-container-chat-box-components-assistant--6"
                >
                  {item.obj === ChatRoleEnum.Human && !item.hideInUI && (
                    <SfChatItem
                      type={item.obj}
                      chat={item}
                      isLastChild={index === chatRecords.length - 1}
                      showExtraInfo
                      data-testid="core-chat-chat-container-chat-box-components-assistant--7"
                    />
                  )}
                  {item.obj === ChatRoleEnum.AI && (
                    <SfChatItem
                      type={item.obj}
                      chat={item}
                      isLastChild={index === chatRecords.length - 1}
                      onCorrectError={
                        isAssistantType ? () => handleCorrectError(item.dataId) : undefined
                      }
                      datasetReadPerMap={datasetReadPerMap}
                      showExtraInfo
                      {...{
                        statusBoxData
                      }}
                      data-testid="core-chat-chat-container-chat-box-components-assistant--8"
                    >
                      {/* custom feedback */}
                      {item.customFeedbacks && item.customFeedbacks.length > 0 && (
                        <Box data-testid="core-chat-chat-container-chat-box-components-assistant--9">
                          <ChatBoxDivider
                            icon={'core/app/customFeedback'}
                            text={t('common:core.app.feedback.Custom feedback')}
                            data-testid="core-chat-chat-container-chat-box-components-assistant--10"
                          />
                          {item.customFeedbacks.map((text, i) => (
                            <Box
                              key={i}
                              data-testid="core-chat-chat-container-chat-box-components-assistant--11"
                            >
                              <MyTooltip
                                label={t('common:core.app.feedback.close custom feedback')}
                                data-testid="core-chat-chat-container-chat-box-components-assistant--12"
                              >
                                <Checkbox
                                  onChange={onCloseCustomFeedback(item, i)}
                                  icon={
                                    <MyIcon
                                      name={'common/check'}
                                      w={'12px'}
                                      data-testid="core-chat-chat-container-chat-box-components-assistant--13"
                                    />
                                  }
                                  data-testid="core-chat-chat-container-chat-box-components-assistant--14"
                                >
                                  {text}
                                </Checkbox>
                              </MyTooltip>
                            </Box>
                          ))}
                        </Box>
                      )}
                      {/* admin mark content */}
                      {showMarkIcon && item.adminFeedback && (
                        <Box
                          fontSize={'sm'}
                          data-testid="core-chat-chat-container-chat-box-components-assistant--15"
                        >
                          <ChatBoxDivider
                            icon="core/app/markLight"
                            text={t('common:core.chat.Admin Mark Content')}
                            data-testid="core-chat-chat-container-chat-box-components-assistant--16"
                          />
                          <Box
                            whiteSpace={'pre-wrap'}
                            data-testid="core-chat-chat-container-chat-box-components-assistant--17"
                          >
                            <Box
                              color={'black'}
                              data-testid="core-chat-chat-container-chat-box-components-assistant--18"
                            >
                              {item.adminFeedback.q}
                            </Box>
                            <Box
                              color={'myGray.600'}
                              data-testid="core-chat-chat-container-chat-box-components-assistant--19"
                            >
                              {item.adminFeedback.a}
                            </Box>
                          </Box>
                        </Box>
                      )}
                    </SfChatItem>
                  )}
                </Box>
              </Box>
            ))}
          </Box>
        )}
      </Box>

      {/* 纠错弹窗 */}
      {correctionModalData.isOpen && appId && chatId && (
        <CorrectionModal
          isOpen={correctionModalData.isOpen}
          onClose={handleCloseCorrectionModal}
          appId={appId}
          chatId={chatId}
          dataId={correctionModalData.dataId}
          defaultCorrectionData={correctionModalData.defaultCorrectionData}
          onSubmit={handleSubmitCorrection}
          correctionId={correctionModalData.correctionId}
          data-testid="core-chat-chat-container-chat-box-components-assistant--20"
        />
      )}
    </ScrollData>
  );
};

export default React.memo(ChatHistory);
