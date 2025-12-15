import React from 'react';
import { Box, Checkbox } from '@chakra-ui/react';
import { useTranslation } from 'next-i18next';
import type { ChatSiteItemType } from '@fastgpt/global/core/chat/type.d';
import { ChatRoleEnum } from '@fastgpt/global/core/chat/constants';
import type { ChatStatusEnum } from '@fastgpt/global/core/chat/constants';
import { formatChatValue2InputType } from '../../utils';
import ChatItem from './ChatItem';
import ChatBoxDivider from '@/components/core/chat/Divider';
import MyTooltip from '@fastgpt/web/components/common/MyTooltip';
import MyIcon from '@fastgpt/web/components/common/Icon';
import TimeBox from '../TimeBox';
import { useContextSelector } from 'use-context-selector';
import { ChatRecordContext } from '@/web/core/chat/context/chatRecordContext';
import { ChatItemContext } from '@/web/core/chat/context/chatItemContext';

type ChatHistoryProps = {
  showVoiceIcon?: boolean;
  showMarkIcon?: boolean;
  statusBoxData?: {
    status: ChatStatusEnum;
    name: string;
  };
  questionGuides: string[];
  onRetry: (dataId: string) => () => Promise<void>;
  onDelete: (dataId: string) => () => void;
  onMark: (chat: ChatSiteItemType, q?: string) => () => void;
  onAddUserLike: (chat: ChatSiteItemType) => (() => void) | undefined;
  onCloseUserLike: (chat: ChatSiteItemType) => (() => void) | undefined;
  onAddUserDislike: (chat: ChatSiteItemType) => (() => void) | undefined;
  onReadUserDislike: (chat: ChatSiteItemType) => (() => void) | undefined;
  onCloseCustomFeedback: (
    chat: ChatSiteItemType,
    i: number
  ) => (e: React.ChangeEvent<HTMLInputElement>) => void;
};

const ChatHistory = ({
  showVoiceIcon,
  showMarkIcon,
  statusBoxData,
  questionGuides,
  onRetry,
  onDelete,
  onMark,
  onAddUserLike,
  onCloseUserLike,
  onAddUserDislike,
  onReadUserDislike,
  onCloseCustomFeedback
}: ChatHistoryProps) => {
  // 从 context 获取数据，与原文件保持一致
  const appAvatar = useContextSelector(ChatItemContext, (v) => v.chatBoxData?.app?.avatar);
  const userAvatar = useContextSelector(ChatItemContext, (v) => v.chatBoxData?.userAvatar);
  const chatRecords = useContextSelector(ChatRecordContext, (v) => v.chatRecords);
  const ScrollData = useContextSelector(ChatRecordContext, (v) => v.ScrollData);
  const { t } = useTranslation();

  return (
    <ScrollData flex={'1 0 0'} h={'100%'} w={'100%'} overflow={'overlay'} px={[4, 0]} pb={10}>
      <Box id="chat-container" maxW={['100%', '92%']} h={'100%'} mx={'auto'}>
        <Box id={'history'}>
          {chatRecords.map((item, index) => (
            <Box key={item.dataId}>
              {/* 并且时间和上一条的time相差超过十分钟 */}
              {index !== 0 &&
                item.time &&
                chatRecords[index - 1].time !== undefined &&
                new Date(item.time).getTime() - new Date(chatRecords[index - 1].time!).getTime() >
                  10 * 60 * 1000 && <TimeBox time={item.time} />}

              <Box py={item.hideInUI ? 0 : 6}>
                {item.obj === ChatRoleEnum.Human && !item.hideInUI && (
                  <ChatItem
                    type={item.obj}
                    avatar={userAvatar}
                    chat={item}
                    onRetry={onRetry(item.dataId)}
                    onDelete={onDelete(item.dataId)}
                    isLastChild={index === chatRecords.length - 1}
                  />
                )}
                {item.obj === ChatRoleEnum.AI && (
                  <ChatItem
                    type={item.obj}
                    avatar={appAvatar}
                    chat={item}
                    isLastChild={index === chatRecords.length - 1}
                    {...{
                      showVoiceIcon,
                      statusBoxData,
                      questionGuides,
                      onMark: onMark(
                        item,
                        formatChatValue2InputType(chatRecords[index - 1]?.value)?.text
                      ),
                      onAddUserLike: onAddUserLike(item),
                      onCloseUserLike: onCloseUserLike(item),
                      onAddUserDislike: onAddUserDislike(item),
                      onReadUserDislike: onReadUserDislike(item)
                    }}
                  >
                    {/* custom feedback */}
                    {item.customFeedbacks && item.customFeedbacks.length > 0 && (
                      <Box>
                        <ChatBoxDivider
                          icon={'core/app/customFeedback'}
                          text={t('common:core.app.feedback.Custom feedback')}
                        />
                        {item.customFeedbacks.map((text, i) => (
                          <Box key={i}>
                            <MyTooltip label={t('common:core.app.feedback.close custom feedback')}>
                              <Checkbox
                                onChange={onCloseCustomFeedback(item, i)}
                                icon={<MyIcon name={'common/check'} w={'12px'} />}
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
                      <Box fontSize={'sm'}>
                        <ChatBoxDivider
                          icon="core/app/markLight"
                          text={t('common:core.chat.Admin Mark Content')}
                        />
                        <Box whiteSpace={'pre-wrap'}>
                          <Box color={'black'}>{item.adminFeedback.q}</Box>
                          <Box color={'myGray.600'}>{item.adminFeedback.a}</Box>
                        </Box>
                      </Box>
                    )}
                  </ChatItem>
                )}
              </Box>
            </Box>
          ))}
        </Box>
      </Box>
    </ScrollData>
  );
};

export default React.memo(ChatHistory);
