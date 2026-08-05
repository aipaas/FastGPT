import { Box, type BoxProps, Card, Flex, Button } from '@chakra-ui/react';
import React, { useMemo, useState, useRef } from 'react';
import ChatController, { type ChatControllerProps } from './ChatController';
import ChatAvatar from './ChatAvatar';
import { MessageCardStyle } from '../constants';
import { formatChatValue2InputType } from '../utils';
import Markdown from '@/components/Markdown';
import styles from '../index.module.scss';
import markdownStyles from '@/components/Markdown/index.module.scss';
import { ChatRoleEnum, ChatStatusEnum } from '@fastgpt/global/core/chat/constants';
import FilesBlock from './FilesBox';
import { ChatBoxContext } from '../Provider';
import { useContextSelector } from 'use-context-selector';
import { WorkflowRuntimeContext } from '../../context/workflowRuntimeContext';
import AIResponseBox from '../../../components/AIResponseBox';
import { useCopyData } from '@fastgpt/web/hooks/useCopyData';
import MyIcon from '@fastgpt/web/components/common/Icon';
import MyTooltip from '@fastgpt/web/components/common/MyTooltip';
import MyTag from '@fastgpt/web/components/common/Tag/index';
import { useTranslation } from 'next-i18next';
import type { UserChatItemValueItemType } from '@fastgpt/global/core/chat/type';
import { type AIChatItemValueItemType } from '@fastgpt/global/core/chat/type';
import { CodeClassNameEnum } from '@/components/Markdown/utils';
import { isEqual } from 'lodash';
import { useSystem } from '@fastgpt/web/hooks/useSystem';
import { formatTimeToChatItemTime } from '@fastgpt/global/common/string/time';
import dayjs from 'dayjs';
import {
  ChatItemContext,
  type OnOpenCiteModalProps
} from '@/web/core/chat/context/chatItemContext';
import { addStatisticalDataToHistoryItem } from '@/global/core/chat/utils';
import dynamic from 'next/dynamic';
import { useMemoizedFn, useSize } from 'ahooks';
import ChatBoxDivider from '../../../Divider';
import { eventBus, EventNameEnum } from '@/web/common/utils/eventbus';
import { ConfirmPlanAgentText } from '@fastgpt/global/core/workflow/runtime/constants';
import { useMemoEnhance } from '@fastgpt/web/hooks/useMemoEnhance';

const ResponseTags = dynamic(() => import('./ResponseTags'));

const colorMap = {
  [ChatStatusEnum.loading]: {
    bg: 'myGray.100',
    color: 'myGray.600'
  },
  [ChatStatusEnum.running]: {
    bg: 'green.50',
    color: 'green.700'
  },
  [ChatStatusEnum.finish]: {
    bg: 'green.50',
    color: 'green.700'
  }
};

type Props = {
  avatar?: string;
  statusBoxData?: {
    status: `${ChatStatusEnum}`;
    name: string;
  };
  questionGuides?: string[];
  children?: React.ReactNode;
  hideCiteIcon?: boolean;
  hasPlanCheck?: boolean;
} & ChatControllerProps;

const RenderQuestionGuide = ({ questionGuides }: { questionGuides: string[] }) => {
  return (
    <Markdown
      source={`\`\`\`${CodeClassNameEnum.questionguide}
${JSON.stringify(questionGuides)}`}
      data-testid="core-chat-chat-container-chat-box-components-chat-item-markd"
    />
  );
};

const HumanContentCard = React.memo(
  function HumanContentCard({
    chatValue,
    isChatLog
  }: {
    chatValue: UserChatItemValueItemType[];
    isChatLog: boolean;
  }) {
    const { text, files = [] } = formatChatValue2InputType(chatValue);
    const { t } = useTranslation();

    // Check if compression was applied to this message
    const compressedItem = chatValue.find(
      (item) => 'compression' in item && (item as any).compression?.modelId
    );
    const originalContent =
      compressedItem?.text && 'originalContent' in compressedItem.text
        ? (compressedItem.text as any).originalContent
        : undefined;
    const hasCompression = !!compressedItem && !!originalContent;

    const [showOriginal, setShowOriginal] = useState(false);

    const displayText = hasCompression && showOriginal ? originalContent : text;

    return (
      <Flex
        flexDirection={'column'}
        gap={4}
        data-testid="core-chat-chat-container-chat-box-components-chat-item-flex-"
      >
        {files.length > 0 && (
          <FilesBlock
            files={files}
            data-testid="core-chat-chat-container-chat-box-components-chat-item-files"
          />
        )}
        {isChatLog && hasCompression && (
          <Flex
            alignItems={'center'}
            gap={2}
            data-testid="core-chat-chat-container-chat-box-components-chat-item--2"
          >
            <MyTag
              colorSchema="orange"
              data-testid="core-chat-chat-container-chat-box-components-chat-item-tag-1"
            >
              {t('chat:input_compressed')}
            </MyTag>
            <Button
              size={'xs'}
              variant={'link'}
              color={'primary.700'}
              fontSize={'xs'}
              onClick={() => setShowOriginal(!showOriginal)}
              data-testid="core-chat-chat-container-chat-box-components-chat-item-btn-1"
            >
              {showOriginal ? t('chat:show_compressed') : t('chat:show_original')}
            </Button>
          </Flex>
        )}
        {isChatLog
          ? displayText && (
              <Box
                fontSize={'inherit'}
                color={'inherit'}
                whiteSpace={'pre-wrap'}
                wordBreak={'break-word'}
                data-testid="core-chat-chat-container-chat-box-components-chat-item-box-1"
              >
                {displayText}
              </Box>
            )
          : (originalContent || text) && (
              <Box
                fontSize={'inherit'}
                color={'inherit'}
                whiteSpace={'pre-wrap'}
                wordBreak={'break-word'}
                data-testid="core-chat-chat-container-chat-box-components-chat-item-box-2"
              >
                {originalContent || text}
              </Box>
            )}
      </Flex>
    );
  },
  (prevProps, nextProps) =>
    isEqual(prevProps.chatValue, nextProps.chatValue) && prevProps.isChatLog === nextProps.isChatLog
);
const AIContentCard = React.memo(function AIContentCard({
  chatValue,
  dataId,
  isLastChild,
  isChatting,
  questionGuides,
  onOpenCiteModal,
  hideCiteIcon
}: {
  dataId: string;
  chatValue: AIChatItemValueItemType[];
  isLastChild: boolean;
  isChatting: boolean;
  questionGuides: string[];
  onOpenCiteModal: (e?: OnOpenCiteModalProps) => void;
  hideCiteIcon?: boolean;
}) {
  const lastValue = chatValue[chatValue.length - 1];
  const lastIsText = lastValue?.text;
  const lastIsReasoning = lastValue?.reasoning;
  return (
    <Flex
      flexDirection={'column'}
      data-testid="core-chat-chat-container-chat-box-components-chat-item--3"
    >
      {chatValue.map((value, i) => {
        const isLastResponse = isLastChild && i === chatValue.length - 1;
        const key = `${dataId}-ai-${i}`;
        const folded = value.stepId
          ? chatValue.find((item) => item.stepTitle?.stepId === value.stepId)?.stepTitle?.folded ??
            true
          : false;

        if (folded) return null;

        return (
          <Box
            key={key}
            _notFirst={
              value.stepId
                ? {
                    pb: 2,
                    pl: 4,
                    borderLeft: '4px solid',
                    borderLeftColor: 'myGray.200'
                  }
                : {
                    mt: 2
                  }
            }
            data-testid="core-chat-chat-container-chat-box-components-chat-item-box-3"
          >
            <AIResponseBox
              chatItemDataId={dataId}
              value={value}
              isLastResponseValue={isLastResponse}
              isLastChild={isLastChild}
              isChatting={isChatting}
              onOpenCiteModal={onOpenCiteModal}
              hideCiteIcon={hideCiteIcon}
              data-testid="core-chat-chat-container-chat-box-components-chat-item-aires"
            />
          </Box>
        );
      })}

      {/* 生成中占位动画（含断线续传拉流期间最后一条非文本时的 shimmer） */}
      {isLastChild && !lastIsText && !lastIsReasoning && isChatting && (
        <Box
          className={markdownStyles.animation}
          data-testid="core-chat-chat-container-chat-box-components-chat-item-box-4"
        ></Box>
      )}

      {isLastChild && questionGuides.length > 0 && (
        <RenderQuestionGuide
          questionGuides={questionGuides}
          data-testid="core-chat-chat-container-chat-box-components-chat-item-rende"
        />
      )}
    </Flex>
  );
});

const ChatItem = ({ hasPlanCheck, ...props }: Props) => {
  const {
    avatar,
    statusBoxData,
    children,
    isLastChild,
    questionGuides = [],
    chat,
    hideCiteIcon
  } = props;

  const { t } = useTranslation();
  const { isPc } = useSystem();

  const [showFeedbackContent, setShowFeedbackContent] = useState(false);

  // Error variables
  const [errorExpanded, setErrorExpanded] = useState(false);
  const errorContentRef = useRef<HTMLDivElement>(null);
  const errorContentSize = useSize(errorContentRef);
  const errorContentOverflow = (errorContentSize?.height || 0) > 100;

  const styleMap: BoxProps = useMemoEnhance(
    () => ({
      ...(chat.obj === ChatRoleEnum.Human
        ? {
            order: 0,
            borderRadius: '8px 0 8px 8px',
            justifyContent: 'flex-end',
            textAlign: 'right',
            bg: 'primary.100'
          }
        : {
            order: 1,
            borderRadius: '0 8px 8px 8px',
            justifyContent: 'flex-start',
            textAlign: 'left',
            bg: 'myGray.50'
          }),
      fontSize: 'mini',
      fontWeight: '400',
      color: 'myGray.500'
    }),
    [chat.obj]
  );

  const isChatting = useContextSelector(ChatBoxContext, (v) => v.isChatting);
  const chatType = useContextSelector(ChatBoxContext, (v) => v.chatType);
  const showRunningStatus = useContextSelector(ChatItemContext, (v) => v.showRunningStatus);
  const showAvatar = useContextSelector(ChatItemContext, (v) => v.showAvatar);

  const appId = useContextSelector(WorkflowRuntimeContext, (v) => v.appId);
  const chatId = useContextSelector(WorkflowRuntimeContext, (v) => v.chatId);
  const outLinkAuthData = useContextSelector(WorkflowRuntimeContext, (v) => v.outLinkAuthData);
  const isShowFullText = useContextSelector(ChatItemContext, (v) => v.isShowFullText);

  const { totalQuoteList: quoteList = [], errorText } = useMemoEnhance(
    () => addStatisticalDataToHistoryItem(chat),
    [chat]
  );

  const isChatLog = chatType === 'log';

  const { copyData } = useCopyData();

  const chatStatusMap = useMemoEnhance(() => {
    if (!statusBoxData?.status) return;
    return colorMap[statusBoxData.status];
  }, [statusBoxData?.status]);

  /*
    1. The interactive node is divided into n dialog boxes.
    2. Auto-complete the last textnode
  */
  const splitAiResponseResults = useMemo(() => {
    if (chat.obj === ChatRoleEnum.Human) return [chat.value];

    if (chat.obj === ChatRoleEnum.AI) {
      // Remove empty text node
      const filterList = chat.value.filter((item, i) => {
        if (item.text && !item.text.content?.trim()) {
          return false;
        }
        if (item.reasoning && !item.reasoning.content?.trim()) {
          return false;
        }
        return item;
      });

      const groupedValues: AIChatItemValueItemType[][] = [];
      let currentGroup: AIChatItemValueItemType[] = [];

      filterList.forEach((value) => {
        if (value.interactive) {
          if (currentGroup.length > 0) {
            groupedValues.push(currentGroup);
            currentGroup = [];
          }

          groupedValues.push([value]);
        } else {
          currentGroup.push(value);
        }
      });

      if (currentGroup.length > 0) {
        groupedValues.push(currentGroup);
      }

      // Check last group is interactive, Auto add a empty text node(animation)
      const lastGroup = groupedValues[groupedValues.length - 1];
      if (isLastChild && (isChatting || groupedValues.length === 0)) {
        if (
          (lastGroup &&
            lastGroup[lastGroup.length - 1] &&
            lastGroup[lastGroup.length - 1].interactive) ||
          groupedValues.length === 0
        ) {
          groupedValues.push([
            {
              text: {
                content: ''
              }
            }
          ]);
        }
      } else if (groupedValues.length === 0) {
        // 对于非最后一条的空 AI 消息，也补充一个空节点，避免消息"消失"
        groupedValues.push([
          {
            text: {
              content: ''
            }
          }
        ]);
      }

      return groupedValues;
    }

    return [];
  }, [chat.obj, chat.value, isChatting, isLastChild]);

  const setCiteModalData = useContextSelector(ChatItemContext, (v) => v.setCiteModalData);
  const onOpenCiteModal = useMemoizedFn(
    (item?: {
      collectionId?: string;
      sourceId?: string;
      sourceName?: string;
      datasetId?: string;
      quoteId?: string;
    }) => {
      const collectionIdList = item?.collectionId
        ? [item.collectionId]
        : [...new Set(quoteList.map((item) => item.collectionId))];

      setCiteModalData({
        rawSearch: quoteList,
        metadata:
          item?.collectionId && isShowFullText
            ? {
                appId: appId,
                chatId: chatId,
                chatItemDataId: chat.dataId,
                collectionId: item.collectionId,
                collectionIdList,
                sourceId: item.sourceId || '',
                sourceName: item.sourceName || '',
                datasetId: item.datasetId || '',
                outLinkAuthData,
                quoteId: item.quoteId
              }
            : {
                appId: appId,
                chatId: chatId,
                chatItemDataId: chat.dataId,
                collectionIdList,
                sourceId: item?.sourceId,
                sourceName: item?.sourceName,
                outLinkAuthData
              }
      });
    }
  );

  return (
    <Box
      data-chat-id={chat.dataId}
      _hover={{
        '& .time-label': {
          display: 'block'
        }
      }}
      data-testid="core-chat-chat-container-chat-box-components-chat-item-box-5"
    >
      {/* control icon */}
      <Flex
        w={'100%'}
        alignItems={'center'}
        gap={2}
        justifyContent={styleMap.justifyContent}
        data-testid="core-chat-chat-container-chat-box-components-chat-item--4"
      >
        {isChatting && chat.obj === ChatRoleEnum.AI && isLastChild ? null : (
          <Flex
            order={styleMap.order}
            ml={styleMap.ml}
            align={'center'}
            gap={'0.62rem'}
            data-testid="core-chat-chat-container-chat-box-components-chat-item--5"
          >
            {chat.time && (isPc || isChatLog) && (
              <Box
                order={chat.obj === ChatRoleEnum.AI ? 2 : 0}
                className={'time-label'}
                fontSize={styleMap.fontSize}
                color={styleMap.color}
                fontWeight={styleMap.fontWeight}
                display={isChatLog ? 'block' : 'none'}
                data-testid="core-chat-chat-container-chat-box-components-chat-item-box-6"
              >
                {t(formatTimeToChatItemTime(chat.time) as any, {
                  time: dayjs(chat.time).format('HH:mm')
                }).replace('#', ':')}
              </Box>
            )}
            <ChatController
              {...props}
              isLastChild={isLastChild}
              showFeedbackContent={showFeedbackContent}
              onToggleFeedbackContent={() => setShowFeedbackContent(!showFeedbackContent)}
              data-testid="core-chat-chat-container-chat-box-components-chat-item-chatc"
            />
          </Flex>
        )}
        {showAvatar !== false && (
          <ChatAvatar
            src={avatar}
            type={chat.obj}
            data-testid="core-chat-chat-container-chat-box-components-chat-item-chata"
          />
        )}

        {/* Workflow status */}
        {!!chatStatusMap && statusBoxData && isLastChild && showRunningStatus && (
          <Flex
            alignItems={'center'}
            px={3}
            py={'1.5px'}
            borderRadius="md"
            bg={chatStatusMap.bg}
            fontSize={'sm'}
            data-testid="core-chat-chat-container-chat-box-components-chat-item--6"
          >
            <Box
              className={styles.statusAnimation}
              bg={chatStatusMap.color}
              w="8px"
              h="8px"
              borderRadius={'50%'}
              mt={'1px'}
              data-testid="core-chat-chat-container-chat-box-components-chat-item-box-7"
            />
            <Box
              ml={2}
              color={'myGray.600'}
              data-testid="core-chat-chat-container-chat-box-components-chat-item-box-8"
            >
              {statusBoxData.name}
            </Box>
          </Flex>
        )}
      </Flex>

      {/* User Feedback Content: Admin log show */}
      {isChatLog &&
        showFeedbackContent &&
        chat.obj === ChatRoleEnum.AI &&
        (chat.userGoodFeedback || chat.userBadFeedback) && (
          <Box
            mt={2}
            maxW={'250'}
            border={'1px solid'}
            borderColor={'myGray.250'}
            borderRadius={'md'}
            p={3}
            data-testid="core-chat-chat-container-chat-box-components-chat-item-box-9"
          >
            <Box
              fontSize={'sm'}
              color={'myGray.900'}
              whiteSpace={'pre-wrap'}
              data-testid="core-chat-chat-container-chat-box-components-chat-item--12"
            >
              {chat.userBadFeedback || chat.userGoodFeedback}
            </Box>
            <Flex
              justifyContent={'flex-end'}
              mt={2}
              data-testid="core-chat-chat-container-chat-box-components-chat-item--7"
            >
              <Button
                size={'xs'}
                variant={'grayGhost'}
                fontSize={'xs'}
                onClick={() => setShowFeedbackContent(false)}
                color={'primary.600'}
                data-testid="core-chat-chat-container-chat-box-components-chat-item-btn-2"
              >
                {t('chat:log.feedback.hide_feedback')}
              </Button>
            </Flex>
          </Box>
        )}

      {/* content */}
      {splitAiResponseResults.map((value, i) => {
        return (
          <Box
            key={i}
            mt={['6px', 2]}
            className="chat-box-card"
            textAlign={styleMap.textAlign}
            _hover={{
              '& .footer-copy': {
                display: 'block'
              }
            }}
            data-testid="core-chat-chat-container-chat-box-components-chat-item--14"
          >
            <Card
              {...MessageCardStyle}
              bg={styleMap.bg}
              borderRadius={styleMap.borderRadius}
              textAlign={'left'}
              data-testid="core-chat-chat-container-chat-box-components-chat-item-card-"
            >
              {chat.obj === ChatRoleEnum.Human && (
                <HumanContentCard
                  chatValue={value as UserChatItemValueItemType[]}
                  isChatLog={isChatLog}
                  data-testid="core-chat-chat-container-chat-box-components-chat-item-human"
                />
              )}
              {chat.obj === ChatRoleEnum.AI && (
                <>
                  <AIContentCard
                    chatValue={value as AIChatItemValueItemType[]}
                    dataId={chat.dataId}
                    isLastChild={isLastChild && i === splitAiResponseResults.length - 1}
                    isChatting={isChatting}
                    questionGuides={questionGuides}
                    onOpenCiteModal={onOpenCiteModal}
                    hideCiteIcon={hideCiteIcon}
                    data-testid="core-chat-chat-container-chat-box-components-chat-item-aicon"
                  />
                  {i === splitAiResponseResults.length - 1 && (
                    <ResponseTags
                      showTags={!isLastChild || !isChatting}
                      historyItem={chat}
                      onOpenCiteModal={onOpenCiteModal}
                      data-testid="core-chat-chat-container-chat-box-components-chat-item-respo"
                    />
                  )}
                </>
              )}
              {/* Example: Response tags. A set of dialogs only needs to be displayed once*/}
              {i === splitAiResponseResults.length - 1 && (
                <>
                  {/* error message */}
                  {!!chat.errorMsg && (
                    <Box
                      mt={2}
                      data-testid="core-chat-chat-container-chat-box-components-chat-item--16"
                    >
                      <ChatBoxDivider
                        icon={'common/errorFill'}
                        text={t('chat:error_message')}
                        data-testid="core-chat-chat-container-chat-box-components-chat-item-chatb"
                      />
                      <Box
                        fontSize={'xs'}
                        color={'myGray.500'}
                        data-testid="core-chat-chat-container-chat-box-components-chat-item--18"
                      >
                        {chat.errorMsg}
                      </Box>
                    </Box>
                  )}
                  {children}
                </>
              )}
              {/* 对话框底部的复制按钮 */}
              {chat.obj == ChatRoleEnum.AI &&
                !('interactive' in value[0]) &&
                (!isChatting || (isChatting && !isLastChild)) && (
                  <Box
                    className="footer-copy"
                    display={['block', 'none']}
                    position={'absolute'}
                    bottom={0}
                    right={0}
                    transform={'translateX(100%)'}
                    data-testid="core-chat-chat-container-chat-box-components-chat-item--19"
                  >
                    <MyTooltip
                      label={t('common:Copy')}
                      data-testid="core-chat-chat-container-chat-box-components-chat-item-toolt"
                    >
                      <MyIcon
                        w={'1rem'}
                        cursor="pointer"
                        p="5px"
                        bg="white"
                        name={'copy'}
                        color={'myGray.500'}
                        _hover={{ color: 'primary.600' }}
                        onClick={() => copyData(formatChatValue2InputType(value).text ?? '')}
                        data-testid="core-chat-chat-container-chat-box-components-chat-item-icon-"
                      />
                    </MyTooltip>
                  </Box>
                )}
            </Card>
          </Box>
        );
      })}

      {hasPlanCheck && isLastChild && (
        <Flex mt={3} data-testid="core-chat-chat-container-chat-box-components-chat-item--8">
          <Button
            leftIcon={
              <MyIcon
                name={'common/check'}
                w={'16px'}
                data-testid="core-chat-chat-container-chat-box-components-chat-item--13"
              />
            }
            variant={'primaryOutline'}
            onClick={() => {
              eventBus.emit(EventNameEnum.sendQuestion, {
                text: ConfirmPlanAgentText,
                focus: true
              });
            }}
            data-testid="core-chat-chat-container-chat-box-components-chat-item-btn-3"
          >
            {t('chat:confirm_plan')}
          </Button>
        </Flex>
      )}

      {isChatLog && chat.obj === ChatRoleEnum.AI && errorText && (
        <Box
          mt={2}
          maxW={'500px'}
          border={'1px solid'}
          borderColor={'myGray.200'}
          borderRadius={'md'}
          p={3}
          bg={'white'}
          data-testid="core-chat-chat-container-chat-box-components-chat-item--20"
        >
          <Flex
            alignItems={'center'}
            mb={2}
            data-testid="core-chat-chat-container-chat-box-components-chat-item--9"
          >
            <MyIcon
              name={'common/warn'}
              w={'16px'}
              color={'yellow.500'}
              mr={2}
              data-testid="core-chat-chat-container-chat-box-components-chat-item--15"
            />
            <Box
              fontSize={'mini'}
              fontWeight={'medium'}
              color={'myGray.600'}
              data-testid="core-chat-chat-container-chat-box-components-chat-item--21"
            >
              {t('chat:log.error.error_prefix')} - {errorText.moduleName}
            </Box>
          </Flex>
          <Box
            position={'relative'}
            maxH={errorExpanded ? '600px' : '100px'}
            overflow={errorExpanded ? 'auto' : 'hidden'}
            data-testid="core-chat-chat-container-chat-box-components-chat-item--22"
          >
            <Box
              ref={errorContentRef}
              fontSize={'sm'}
              color={'myGray.500'}
              whiteSpace={'pre-wrap'}
              ml={6}
              data-testid="core-chat-chat-container-chat-box-components-chat-item--10"
            >
              {errorText.errorText}
            </Box>
            {!errorExpanded && errorContentOverflow && (
              <Box
                position={'absolute'}
                bottom={0}
                left={0}
                right={0}
                h={'50px'}
                bgGradient={'linear(to-b, transparent, white)'}
                pointerEvents={'none'}
                data-testid="core-chat-chat-container-chat-box-components-chat-item--11"
              />
            )}
          </Box>
          {errorContentOverflow && (
            <Flex
              justifyContent={'center'}
              bg={'myGray.150'}
              cursor={'pointer'}
              onClick={() => setErrorExpanded(!errorExpanded)}
              alignItems={'center'}
              py={1}
              backdropFilter={'blur(2px)'}
              borderBottomRadius={'sm'}
              fontSize={'10px'}
              fontWeight={'medium'}
              color={'myGray.600'}
              _hover={{
                bg: 'myGray.200'
              }}
              mx={-3}
              mb={-3}
              mt={2}
              data-testid="core-chat-chat-container-chat-box-components-chat-item--23"
            >
              {errorExpanded ? t('chat:log.error.collapse') : t('chat:log.error.expand')}
              <MyIcon
                name={errorExpanded ? 'core/chat/chevronUp' : 'core/chat/chevronDown'}
                w={'12px'}
                ml={1}
                data-testid="core-chat-chat-container-chat-box-components-chat-item--17"
              />
            </Flex>
          )}
        </Box>
      )}
    </Box>
  );
};

export default React.memo(ChatItem);
