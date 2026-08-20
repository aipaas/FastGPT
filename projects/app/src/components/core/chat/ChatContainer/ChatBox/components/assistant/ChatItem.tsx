import { Box, type BoxProps, Card, Flex } from '@chakra-ui/react';
import React, { useMemo } from 'react';
import ChatItemController, { type ChatItemControllerProps } from './ChatItemController';
import { MessageCardStyle, ChatTypeEnum } from '../../constants';
import { formatChatValue2InputType } from '../../utils';
import Markdown from '@/components/Markdown';
import styles from '../../index.module.scss';
import { ChatRoleEnum, ChatStatusEnum } from '@fastgpt/global/core/chat/constants';
import FilesBlock from '../FilesBox';
import { ChatBoxContext } from '../../Provider';
import { useContextSelector } from 'use-context-selector';
import AIResponseBox from '../../../../components/AIResponseBox';
import MyIcon from '@fastgpt/web/components/common/Icon';
import MyTooltip from '@fastgpt/web/components/common/MyTooltip';
import { useTranslation } from 'next-i18next';
import {
  type AIChatItemValueItemType,
  type ChatItemValueItemType
} from '@fastgpt/global/core/chat/type';
import { isEqual } from 'lodash';
import { useSystem } from '@fastgpt/web/hooks/useSystem';
import { ChatItemContext } from '@/web/core/chat/context/chatItemContext';
import { addStatisticalDataToHistoryItem } from '@/global/core/chat/utils';
import ChatBoxDivider from '../../../../Divider';
import { getSourceNameIcon, isDatabaseSource } from '@fastgpt/global/core/dataset/utils';
import type { ChatSiteItemType } from '../../type';
import { isCorrectionRecord } from '@/global/core/chat/utils';
import { buildFileLinkMap } from '../../../../components/SandboxFilesPreview';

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

type BasicProps = {
  statusBoxData?: {
    status: `${ChatStatusEnum}`;
    name: string;
  };
  questionGuides?: string[];
  children?: React.ReactNode;
  datasetReadPerMap?: Record<string, boolean>;
} & Omit<ChatItemControllerProps, 'onCorrectError'> & {
    onCorrectError?: (dataId: string, defaultCorrectionData?: any) => void;
  };

type Props = BasicProps & {
  type: ChatRoleEnum.Human | ChatRoleEnum.AI;
};

// 轻量级引用展示组件
export const SimpleCitationDisplay = React.memo(
  function SimpleCitationDisplay({
    historyItem,
    datasetReadPerMap,
    onOpenCiteModal,
    isShowCite,
    chatType
  }: {
    historyItem: ChatSiteItemType;
    datasetReadPerMap: Record<string, boolean>;
    onOpenCiteModal?: (e?: {
      collectionId?: string;
      sourceId?: string;
      sourceName?: string;
      datasetId?: string;
      quoteId?: string;
    }) => void;
    isShowCite?: boolean;
    chatType?: ChatTypeEnum;
  }) {
    const { t } = useTranslation();
    const [isExpanded, setIsExpanded] = React.useState(false);

    if (!isShowCite) return null;

    const { totalQuoteList: quoteList = [], toolCiteLinks = [] } = useMemo(
      () => addStatisticalDataToHistoryItem(historyItem),
      [historyItem]
    );

    // 合并数据集引用和链接引用
    const citationList = useMemo(() => {
      // 数据集引用
      const datasetItems = Object.values(
        quoteList.reduce((acc: Record<string, any[]>, cur) => {
          if (!acc[cur.collectionId]) {
            acc[cur.collectionId] = [cur];
          }
          return acc;
        }, {})
      )
        .flat()
        .map((item, index) => {
          const isDbSource = isDatabaseSource(item.sourceId);
          const hasReadPer =
            !(item.datasetId in datasetReadPerMap) || datasetReadPerMap[item.datasetId];
          return {
            id: item.collectionId,
            displayText: item.sourceName,
            icon: item.imageId
              ? 'core/dataset/imageFill'
              : getSourceNameIcon({ sourceId: item.sourceId, sourceName: item.sourceName }),
            index: index + 1,
            url: `/dataset/detail?datasetId=${item.datasetId}&collectionId=${item.collectionId}&currentTab=dataCard`,
            noPermission: !isDbSource && !hasReadPer,
            datasetId: item.datasetId,
            collectionId: item.collectionId,
            sourceId: item.sourceId,
            quoteId: item.id
          };
        });

      // 链接引用
      const linkItems = toolCiteLinks.map((r, index) => ({
        id: `${r.url}-${index}`,
        displayText: r.name,
        icon: 'common/link',
        index: datasetItems.length + index + 1,
        url: r.url,
        noPermission: false
      }));

      return [...datasetItems, ...linkItems].filter((v) => !isCorrectionRecord(v.id));
    }, [quoteList, toolCiteLinks, datasetReadPerMap]);

    if (citationList.length === 0) return null;

    return (
      <Box
        mb={'24px'}
        className="ddd"
        data-testid="core-chat-chat-container-chat-box-components-assistant--21"
      >
        {/* 引用头部 */}
        <Flex
          mt={2}
          height={'24px'}
          alignItems={'center'}
          cursor={'pointer'}
          onClick={() => setIsExpanded(!isExpanded)}
          data-testid="core-chat-chat-container-chat-box-components-assistant--22"
        >
          <MyIcon
            name="core/chat/quoteBg"
            w={'14px'}
            h={'14px'}
            mr={2}
            data-testid="core-chat-chat-container-chat-box-components-assistant--23"
          />
          <Box
            fontSize={'12px'}
            lineHeight={'12px'}
            color={'myWhite.1000'}
            fontWeight={500}
            mr={2}
            data-testid="core-chat-chat-container-chat-box-components-assistant--24"
          >
            {t('app:chat_item_citation_source', { count: citationList.length })}
          </Box>
          <MyIcon
            name={isExpanded ? 'core/chat/chevronUp' : 'core/chat/chevronDown'}
            w={'12px'}
            h={'12px'}
            color={'myGray.550'}
            data-testid="core-chat-chat-container-chat-box-components-assistant--25"
          />
        </Flex>

        {/* 引用文件列表 */}
        {isExpanded && (
          <Box
            mt={2}
            background={'myGray.25'} /* Blue Gray/L70 ------------ #FAFBFC */
            borderRadius={'4px'}
            py={'16px'}
            px={'12px'}
            gap={2}
            display="flex"
            flexDirection="column"
            data-testid="core-chat-chat-container-chat-box-components-assistant--26"
          >
            {citationList.map((item) => (
              <MyTooltip
                key={item.id}
                label={item.noPermission ? t('common:core.dataset.error.unAuthDataset') : ''}
                data-testid="core-chat-chat-container-chat-box-components-assistant--27"
              >
                <Flex
                  height={'16px'}
                  alignItems={'center'}
                  gap={'4px'}
                  cursor={item.noPermission ? 'not-allowed' : 'pointer'}
                  opacity={item.noPermission ? 0.5 : 1}
                  onClick={() => {
                    if (item.noPermission) return;
                    if (
                      onOpenCiteModal &&
                      isShowCite &&
                      'collectionId' in item &&
                      chatType === ChatTypeEnum.share
                    ) {
                      onOpenCiteModal({
                        collectionId: item.collectionId,
                        sourceId: item.sourceId,
                        sourceName: item.displayText,
                        datasetId: item.datasetId,
                        quoteId: item.quoteId
                      });
                      return;
                    }
                    item.url && window.open(item.url, '_blank');
                  }}
                  _hover={
                    item.noPermission
                      ? {}
                      : { '& .citation-file-name': { textDecoration: 'underline' } }
                  }
                  data-testid="core-chat-chat-container-chat-box-components-assistant--28"
                >
                  <Box
                    w={'14px'}
                    h={'14px'}
                    display={'flex'}
                    alignItems={'center'}
                    justifyContent={'center'}
                    fontSize={'10px'}
                    color={'myWhite.850'}
                    background={'myGray.150'}
                    borderRadius={'10px'}
                    mr={'5px'}
                    flexShrink={0}
                    data-testid="core-chat-chat-container-chat-box-components-assistant--29"
                  >
                    {item.index}
                  </Box>
                  <Box
                    className="citation-file-name"
                    fontSize={'12px'}
                    lineHeight={'16px'}
                    color={item.noPermission ? 'myWhite.850' : 'blue.700'}
                    noOfLines={1}
                    data-testid="core-chat-chat-container-chat-box-components-assistant--30"
                  >
                    {item.displayText}
                  </Box>
                </Flex>
              </MyTooltip>
            ))}
          </Box>
        )}
      </Box>
    );
  },
  (prevProps, nextProps) =>
    prevProps.historyItem.dataId === nextProps.historyItem.dataId &&
    prevProps.datasetReadPerMap === nextProps.datasetReadPerMap
);

export const HumanContentCard = React.memo(
  function HumanContentCard({ chatValue }: { chatValue: ChatItemValueItemType[] }) {
    const { text, files = [] } = formatChatValue2InputType(chatValue);
    return (
      <Flex
        flexDirection={'column'}
        gap={4}
        color={'white'}
        sx={{
          a: {
            color: 'white !important',
            textDecoration: 'underline',
            textDecorationColor: 'white'
          }
        }}
        data-testid="core-chat-chat-container-chat-box-components-assistant--31"
      >
        {files.length > 0 && (
          <FilesBlock
            files={files}
            data-testid="core-chat-chat-container-chat-box-components-assistant--32"
          />
        )}
        {text && (
          <Markdown
            source={text}
            data-testid="core-chat-chat-container-chat-box-components-assistant--33"
          />
        )}
      </Flex>
    );
  },
  (prevProps, nextProps) => isEqual(prevProps.chatValue, nextProps.chatValue)
);
const AIContentCard = React.memo(function AIContentCard({
  chatValue,
  dataId,
  isLastChild,
  isChatting
}: {
  dataId: string;
  chatValue: ChatItemValueItemType[];
  isLastChild: boolean;
  isChatting: boolean;
}) {
  // 本条消息内 sandbox_get_file_url 返回的文件映射,用于把文本中提到的文件名渲染为可点击下载链接
  const fileLinkMap = useMemo(() => buildFileLinkMap(chatValue), [chatValue]);

  return (
    <Flex
      flexDirection={'column'}
      gap={2}
      data-testid="core-chat-chat-container-chat-box-components-assistant--34"
    >
      {chatValue.map((value, i) => {
        const key = `${dataId}-ai-${i}`;

        return (
          <AIResponseBox
            chatItemDataId={dataId}
            key={key}
            value={value}
            fileLinkMap={fileLinkMap}
            isLastResponseValue={isLastChild && i === chatValue.length - 1}
            isLastChild={isLastChild}
            isChatting={isChatting}
            hideCiteIcon={true}
            data-testid="core-chat-chat-container-chat-box-components-assistant--35"
          />
        );
      })}
    </Flex>
  );
});

const ChatItem = (props: Props) => {
  const {
    type,
    statusBoxData,
    children,
    isLastChild,
    chat,
    onCorrectError,
    datasetReadPerMap = {}
  } = props;

  const styleMap: BoxProps = {
    ...(type === ChatRoleEnum.Human
      ? {
          order: 0,
          borderRadius: '8px',
          justifyContent: 'flex-start',
          textAlign: 'left',
          bg: 'primary.600',
          color: '#fffff'
        }
      : {
          order: 1,
          borderRadius: '0 8px 8px 8px',
          justifyContent: 'flex-start',
          textAlign: 'left',
          padding: 0
        }),
    fontSize: 'mini',
    fontWeight: '400',
    color: 'myGray.500'
  };
  const { t } = useTranslation();

  const isChatting = useContextSelector(ChatBoxContext, (v) => v.isChatting);
  const showNodeStatus = useContextSelector(ChatItemContext, (v) => v.showRunningStatus);
  const isShowCite = useContextSelector(ChatItemContext, (v) => v.isShowCite);

  const chatStatusMap = useMemo(() => {
    if (!statusBoxData?.status) return;
    return colorMap[statusBoxData.status];
  }, [statusBoxData?.status]);

  /* 
    1. The interactive node is divided into n dialog boxes.
    2. Auto-complete the last textnode
  */
  const splitAiResponseResults = useMemo(() => {
    if (chat.obj !== ChatRoleEnum.AI) return [chat.value];

    // Remove empty text node
    const filterList = chat.value.filter((item) => {
      if (
        'text' in item &&
        item.text &&
        !item.text?.content?.trim() &&
        !('interactive' in item && item.interactive)
      ) {
        return false;
      }
      return true;
    });

    const groupedValues: AIChatItemValueItemType[][] = [];
    let currentGroup: AIChatItemValueItemType[] = [];

    filterList.forEach((value) => {
      if ('interactive' in value && value.interactive) {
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
    if (isChatting || groupedValues.length === 0) {
      if (
        (lastGroup &&
          lastGroup[lastGroup.length - 1] &&
          'interactive' in lastGroup[lastGroup.length - 1] &&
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
    }

    return groupedValues;
  }, [chat.obj, chat.value, isChatting]);

  const cardStyle = useMemo(
    () =>
      type === ChatRoleEnum.AI
        ? {
            ...MessageCardStyle,
            px: 0,
            py: 0,
            w: '100%'
          }
        : { ...MessageCardStyle, w: 'fit-content' },
    [type]
  );

  return (
    <Box
      _hover={{
        '& .time-label': {
          display: 'block'
        }
      }}
      data-testid="core-chat-chat-container-chat-box-components-assistant--36"
    >
      {/* control icon */}
      <Flex
        w={'100%'}
        alignItems={'center'}
        gap={2}
        justifyContent={styleMap.justifyContent}
        data-testid="core-chat-chat-container-chat-box-components-assistant--37"
      >
        {isChatting && type === ChatRoleEnum.AI && isLastChild ? null : (
          <Flex
            w={'100%'}
            order={styleMap.order}
            ml={styleMap.ml}
            align={'center'}
            gap={'0.62rem'}
            data-testid="core-chat-chat-container-chat-box-components-assistant--38"
          >
            <ChatItemController
              chat={chat}
              isLastChild={isLastChild}
              onCorrectError={onCorrectError ? () => onCorrectError(chat.dataId) : undefined}
              data-testid="core-chat-chat-container-chat-box-components-assistant--39"
            />
          </Flex>
        )}

        {/* Workflow status */}
        {!!chatStatusMap && statusBoxData && isLastChild && showNodeStatus && (
          <Flex
            alignItems={'center'}
            px={3}
            py={'1.5px'}
            borderRadius="md"
            bg={chatStatusMap.bg}
            fontSize={'sm'}
            data-testid="core-chat-chat-container-chat-box-components-assistant--40"
          >
            <Box
              className={styles.statusAnimation}
              bg={chatStatusMap.color}
              w="8px"
              h="8px"
              borderRadius={'50%'}
              mt={'1px'}
              data-testid="core-chat-chat-container-chat-box-components-assistant--41"
            />
            <Box
              ml={2}
              color={'myGray.600'}
              data-testid="core-chat-chat-container-chat-box-components-assistant--42"
            >
              {statusBoxData.name}
            </Box>
          </Flex>
        )}
      </Flex>
      {/* content */}
      {splitAiResponseResults.map((value, i) => (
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
          data-testid="core-chat-chat-container-chat-box-components-assistant--43"
        >
          <Card
            {...cardStyle}
            bg={styleMap.bg}
            borderRadius={styleMap.borderRadius}
            textAlign={'left'}
            maxW={'100%'}
            data-testid="core-chat-chat-container-chat-box-components-assistant--44"
          >
            {type === ChatRoleEnum.Human && (
              <>
                <HumanContentCard
                  chatValue={value}
                  data-testid="core-chat-chat-container-chat-box-components-assistant--45"
                />
              </>
            )}
            {type === ChatRoleEnum.AI && (
              <>
                <AIContentCard
                  chatValue={value}
                  dataId={chat.dataId}
                  isLastChild={isLastChild && i === splitAiResponseResults.length - 1}
                  isChatting={isChatting}
                  data-testid="core-chat-chat-container-chat-box-components-assistant--46"
                />
                <SimpleCitationDisplay
                  historyItem={chat}
                  datasetReadPerMap={datasetReadPerMap}
                  isShowCite={isShowCite}
                  data-testid="core-chat-chat-container-chat-box-components-assistant--47"
                />
                <Box
                  color={'myWhite.700'}
                  mt={2}
                  fontSize={'0.85rem'}
                  data-testid="core-chat-chat-container-chat-box-components-assistant--48"
                >
                  {t('app:chat_item_cost_time')} {chat.durationSeconds}s
                </Box>
              </>
            )}
            {/* Example: Response tags. A set of dialogs only needs to be displayed once*/}
            {i === splitAiResponseResults.length - 1 && (
              <>
                {/* error message */}
                {!!chat.errorMsg && (
                  <Box
                    mt={2}
                    data-testid="core-chat-chat-container-chat-box-components-assistant--49"
                  >
                    <ChatBoxDivider
                      icon={'common/errorFill'}
                      text={t('chat:error_message')}
                      data-testid="core-chat-chat-container-chat-box-components-assistant--50"
                    />
                    <Box
                      fontSize={'xs'}
                      color={'myGray.500'}
                      data-testid="core-chat-chat-container-chat-box-components-assistant--51"
                    >
                      {chat.errorMsg}
                    </Box>
                  </Box>
                )}
                {children}
              </>
            )}
          </Card>
          {type === ChatRoleEnum.Human &&
            chat.rewriteStandardizedQuery &&
            formatChatValue2InputType(chat.value).text !== chat.rewriteStandardizedQuery && (
              <Box
                color="myGray.500"
                fontSize={'0.8rem'}
                mt={2}
                bg={'primary.50'}
                p={[2, 3]}
                w={'fit-content'}
                maxW={'100%'}
                borderRadius={'0px 8px 8px 8px'}
                data-testid="core-chat-chat-container-chat-box-components-assistant--52"
              >
                {t('app:chat_item_rewrite')}：{chat.rewriteStandardizedQuery}
              </Box>
            )}
        </Box>
      ))}
    </Box>
  );
};

export default React.memo(ChatItem);
