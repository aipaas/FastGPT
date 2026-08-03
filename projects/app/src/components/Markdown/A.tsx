import { eventBus, EventNameEnum } from '@/web/common/utils/eventbus';
import {
  Button,
  Link,
  Popover,
  PopoverTrigger,
  PopoverContent,
  PopoverBody,
  PopoverArrow,
  Box,
  Flex,
  useDisclosure,
  chakra
} from '@chakra-ui/react';
import MyIcon from '@fastgpt/web/components/common/Icon';
import MyTooltip from '@fastgpt/web/components/common/MyTooltip';
import { useRequest } from '@fastgpt/web/hooks/useRequest';
import { useTranslation } from 'next-i18next';
import React, { useMemo } from 'react';
import { getQuoteData } from '@/web/core/dataset/api/data';
import MyBox from '@fastgpt/web/components/common/MyBox';
import { getCollectionSourceData } from '@fastgpt/global/core/dataset/collection/utils';
import Markdown from '.';
import { getSourceNameIcon } from '@fastgpt/global/core/dataset/utils';
import { isObjectId } from '@fastgpt/global/common/string/utils';
import type { OutLinkChatAuthProps } from '@fastgpt/global/support/permission/chat';
import { isDatabaseSource } from '@fastgpt/global/core/dataset/utils';
import { isCorrectionRecord } from '@/global/core/chat/utils';
import { ChatTypeEnum } from '@/components/core/chat/ChatContainer/ChatBox/constants';

export type CiteSourceInfo = { sourceName: string; datasetId: string; collectionId: string };

export type AProps = {
  chatAuthData?: {
    appId: string;
    chatId: string;
    chatItemDataId: string;
  } & OutLinkChatAuthProps;
  onOpenCiteModal?: (e?: {
    collectionId?: string;
    sourceId?: string;
    sourceName?: string;
    datasetId?: string;
    quoteId?: string;
  }) => void;
  hideCiteIcon?: boolean;
  citeStyle?: 'icon' | 'index';
  citeIndexMap?: Map<string, number>;
  citeSourceMap?: Map<string, CiteSourceInfo>;
  chatType?: ChatTypeEnum;
  isShowFullText?: boolean;
};

const EmptyHrefLink = function EmptyHrefLink({ content }: { content: string }) {
  const { t } = useTranslation();
  return (
    <MyTooltip
      label={t('common:core.chat.markdown.Quick Question')}
      data-testid="markdown-a-tooltip-1"
    >
      <Button
        variant={'whitePrimary'}
        size={'xs'}
        borderRadius={'md'}
        my={1}
        onClick={() => eventBus.emit(EventNameEnum.sendQuestion, { text: content })}
        data-testid="markdown-a-btn-1"
      >
        {content}
      </Button>
    </MyTooltip>
  );
};

const CiteLinkIndex = React.memo(function CiteLinkIndex({
  id,
  index,
  citeSourceMap,
  onOpenCiteModal,
  chatType,
  isShowFullText
}: {
  id: string;
  index: number;
  citeSourceMap?: AProps['citeSourceMap'];
  onOpenCiteModal?: AProps['onOpenCiteModal'];
  chatType?: ChatTypeEnum;
  isShowFullText?: boolean;
}) {
  const sourceInfo = citeSourceMap?.get(id);

  if (!isObjectId(id) || index === 0) {
    return <></>;
  }

  const handleClick = () => {
    if (!sourceInfo?.datasetId || isDatabaseSource(id) || isCorrectionRecord(id)) return;

    if (chatType === ChatTypeEnum.share && isShowFullText && onOpenCiteModal) {
      onOpenCiteModal({
        quoteId: id,
        collectionId: sourceInfo.collectionId,
        sourceId: '',
        sourceName: sourceInfo.sourceName,
        datasetId: sourceInfo.datasetId
      });
      return;
    }

    window.open(
      `/dataset/detail?datasetId=${sourceInfo.datasetId}&collectionId=${sourceInfo.collectionId}&currentTab=dataCard&activeId=${id}`,
      '_blank'
    );
  };

  return (
    <MyTooltip label={sourceInfo?.sourceName} data-testid="markdown-a-tooltip-2">
      <chakra.span
        display={'inline-flex'}
        alignItems={'center'}
        justifyContent={'center'}
        verticalAlign={'1px'}
        borderRadius={'50%'}
        bg={'myGray.150'}
        borderColor={'myGray.200'}
        px={'3px'}
        w={'16px'}
        h={'16px'}
        fontSize={'10px'}
        fontWeight={500}
        color={'#6C6F73'}
        mx={'2px'}
        cursor={sourceInfo?.datasetId ? 'pointer' : 'default'}
        onClick={handleClick}
      >
        {index}
      </chakra.span>
    </MyTooltip>
  );
});

const CiteLinkIcon = React.memo(function CiteLinkIcon({
  id,
  chatAuthData,
  onOpenCiteModal,
  showAnimation
}: { id: string; showAnimation?: boolean } & AProps) {
  const { t } = useTranslation();
  const { isOpen, onOpen, onClose } = useDisclosure();

  const {
    data: datasetCiteData,
    loading,
    runAsync: getQuoteDataById
  } = useRequest((id: string) => getQuoteData({ id, ...chatAuthData }), {
    manual: true
  });
  const sourceData = useMemo(
    () => getCollectionSourceData(datasetCiteData?.collection),
    [datasetCiteData?.collection]
  );
  const icon = useMemo(
    () => getSourceNameIcon({ sourceId: sourceData.sourceId, sourceName: sourceData.sourceName }),
    [sourceData]
  );

  if (!isObjectId(id)) {
    return <></>;
  }

  return (
    <Popover
      isLazy
      direction="rtl"
      placement="bottom"
      strategy={'fixed'}
      isOpen={isOpen}
      onClose={onClose}
      onOpen={() => {
        onOpen();
        if (showAnimation) return;
        getQuoteDataById(id);
      }}
      trigger={'hover'}
      gutter={4}
      data-testid="markdown-a-popover-1"
    >
      <PopoverTrigger data-testid="markdown-a-popover-trigger-1">
        <Button
          variant={'unstyled'}
          minH={0}
          minW={0}
          h={'auto'}
          data-testid="markdown-a-button-el-1"
        >
          <MyIcon
            name={'core/chat/quoteSign'}
            w={'1rem'}
            color={'primary.700'}
            cursor={'pointer'}
            data-testid="markdown-a-icon-1"
          />
        </Button>
      </PopoverTrigger>
      <PopoverContent
        boxShadow={'lg'}
        w={'500px'}
        maxW={'90vw'}
        py={4}
        data-testid="markdown-a-popover-content-1"
      >
        <MyBox isLoading={loading || showAnimation} data-testid="markdown-a-box-1">
          <PopoverArrow data-testid="markdown-a-popover-arrow-1" />
          <PopoverBody py={0} px={0} fontSize={'sm'} data-testid="markdown-a-popover-body-1">
            <Flex px={4} pb={1} justifyContent={'space-between'} data-testid="markdown-a-flex-1">
              <Box
                alignItems={'center'}
                fontSize={'xs'}
                border={'sm'}
                borderRadius={'sm'}
                overflow={'hidden'}
                display={'inline-flex'}
                height={6}
                mr={1}
                data-testid="markdown-a-box-1-1"
              >
                <Flex px={1.5} data-testid="markdown-a-flex-2">
                  <MyIcon
                    name={icon as any}
                    mr={1}
                    flexShrink={0}
                    w={'12px'}
                    data-testid="markdown-a-icon-2"
                  />
                  <Box
                    className={'textEllipsis'}
                    wordBreak={'break-all'}
                    flex={'1 0 0'}
                    fontSize={'mini'}
                    color={'myGray.900'}
                    data-testid="markdown-a-box-2"
                  >
                    {sourceData.sourceName}
                  </Box>
                </Flex>
              </Box>
              <Button
                variant={'ghost'}
                color={'primary.600'}
                size={'xs'}
                onClick={() => {
                  onClose();
                  onOpenCiteModal?.({
                    quoteId: id,
                    sourceId: sourceData.sourceId,
                    sourceName: sourceData.sourceName,
                    datasetId: datasetCiteData?.collection.datasetId,
                    collectionId: datasetCiteData?.collection._id
                  });
                }}
                data-testid="markdown-a-btn-2"
              >
                {t('common:all_quotes')}
              </Button>
            </Flex>
            <Box h={'300px'} overflow={'auto'} px={4} data-testid="markdown-a-box-3">
              <Markdown source={datasetCiteData?.q} data-testid="markdown-a-markdown-1" />
              {datasetCiteData?.a && (
                <Markdown source={datasetCiteData?.a} data-testid="markdown-a-markdown-2" />
              )}
            </Box>
          </PopoverBody>
        </MyBox>
      </PopoverContent>
    </Popover>
  );
});

const A = ({
  children,
  chatAuthData,
  onOpenCiteModal,
  showAnimation,
  hideCiteIcon,
  citeStyle,
  citeIndexMap,
  citeSourceMap,
  chatType,
  isShowFullText,
  ...props
}: AProps & {
  children: any;
  showAnimation: boolean;
  [key: string]: any;
}) => {
  const content = useMemo(() => (children === undefined ? '' : String(children)), [children]);

  // empty href link
  if (!props.href && typeof children?.[0] === 'string') {
    return <EmptyHrefLink content={content} data-testid="markdown-a-emptyhreflink-el-1" />;
  }

  // Cite
  if (
    (props.href?.startsWith('CITE') || props.href?.startsWith('QUOTE')) &&
    typeof content === 'string'
  ) {
    if (hideCiteIcon) return null;
    if (citeStyle === 'index') {
      return (
        <CiteLinkIndex
          id={content}
          index={citeIndexMap?.get(content) ?? 0}
          citeSourceMap={citeSourceMap}
          onOpenCiteModal={onOpenCiteModal}
          chatType={chatType}
          isShowFullText={isShowFullText}
          data-testid="markdown-a-citelinkindex-el-1"
        />
      );
    }
    return (
      <CiteLinkIcon
        id={content}
        chatAuthData={chatAuthData}
        onOpenCiteModal={onOpenCiteModal}
        showAnimation={showAnimation}
        data-testid="markdown-a-citelinkicon-icon-1"
      />
    );
  }

  return (
    <Link {...props} data-testid="markdown-a-link-1">
      {children || props?.href}
    </Link>
  );
};

export default React.memo(A);
