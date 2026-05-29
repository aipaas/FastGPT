import React, { useMemo, useState, useEffect, useCallback } from 'react';
import { Box, Flex, Text, Menu, MenuButton, MenuList, MenuItem } from '@chakra-ui/react';
import { type SearchDataResponseItemType } from '@fastgpt/global/core/dataset/type';
import { DatasetCollectionTypeEnum } from '@fastgpt/global/core/dataset/constants';
import MyIcon from '@fastgpt/web/components/common/Icon';
import MyBox from '@fastgpt/web/components/common/MyBox';
import { useTranslation } from 'next-i18next';
import { useRequest } from '@fastgpt/web/hooks/useRequest';
import { useCreation } from 'ahooks';
import { useContextSelector } from 'use-context-selector';
import { ChatItemContext } from '@/web/core/chat/context/chatItemContext';
import { type GetCollectionQuoteDataProps } from '@/web/core/chat/context/chatItemContext';
import { getCollectionSource } from '@/web/core/dataset/api';
import { useToast } from '@fastgpt/web/hooks/useToast';
import { useSystemStore } from '@/web/common/system/useSystemStore';
import { getErrText } from '@fastgpt/global/common/error/utils';
import DocumentViewer from './DocumentViewer';

type Props = {
  rawSearch: SearchDataResponseItemType[];
  metadata: GetCollectionQuoteDataProps;
  onClose: () => void;
};

const ReferencePanel = ({ rawSearch, metadata, onClose }: Props) => {
  const { t } = useTranslation();
  const { toast } = useToast();
  const { setLoading } = useSystemStore();
  const canDownloadSource = useContextSelector(ChatItemContext, (v) => v.canDownloadSource);

  const { collectionId, chatItemDataId, sourceName, quoteId } = metadata;

  // 按文档分组：每个 collectionId 对应一个引用文档，包含其所有分块
  const groupedCollections = useMemo(() => {
    const map = new Map<
      string,
      {
        collectionId: string;
        sourceName: string;
        sourceId: string;
        chunks: SearchDataResponseItemType[];
      }
    >();

    rawSearch.forEach((item) => {
      const existing = map.get(item.collectionId);
      if (existing) {
        existing.chunks.push(item);
      } else {
        map.set(item.collectionId, {
          collectionId: item.collectionId,
          sourceName: item.sourceName || '',
          sourceId: item.sourceId || '',
          chunks: [item]
        });
      }
    });

    // 每个文档内部分块按 chunkIndex 排序
    for (const col of map.values()) {
      col.chunks.sort((a, b) => {
        const chunkDiff = (a.chunkIndex || 0) - (b.chunkIndex || 0);
        if (chunkDiff !== 0) return chunkDiff;
        return a.id.localeCompare(b.id);
      });
    }

    return Array.from(map.values());
  }, [rawSearch]);

  // 定位到用户点击的文档
  const initialCollectionIndex = useMemo(() => {
    const idx = groupedCollections.findIndex((c) => c.collectionId === collectionId);
    return idx >= 0 ? idx : 0;
  }, [groupedCollections, collectionId]);

  const [currentCollectionIndex, setCurrentCollectionIndex] = useState(0);

  useEffect(() => {
    setCurrentCollectionIndex(initialCollectionIndex);
  }, [initialCollectionIndex]);

  const currentCollection = groupedCollections[currentCollectionIndex];
  const totalCollectionCount = groupedCollections.length;

  // 高亮块：优先定位到用户点击的 quoteId，切换文档时高亮该文档第一个被引用的分块
  const currentQuoteId = useMemo(() => {
    if (!currentCollection?.chunks.length) return undefined;
    if (quoteId) {
      const found = currentCollection.chunks.find((c) => c.id === quoteId);
      if (found) return quoteId;
    }
    return currentCollection.chunks[0].id;
  }, [currentCollection, quoteId]);

  const initialQuoteData = useMemo(() => {
    if (!currentCollection?.chunks.length) return undefined;
    if (quoteId) {
      const quote = currentCollection.chunks.find((c) => c.id === quoteId);
      if (quote) return { id: quote.id, anchor: quote.chunkIndex };
    }
    const first = currentCollection.chunks[0];
    return { id: first.id, anchor: first.chunkIndex };
  }, [currentCollection, quoteId]);

  const handlePrev = () => {
    if (currentCollectionIndex > 0) {
      setCurrentCollectionIndex(currentCollectionIndex - 1);
    }
  };

  const handleNext = () => {
    if (currentCollectionIndex < totalCollectionCount - 1) {
      setCurrentCollectionIndex(currentCollectionIndex + 1);
    }
  };

  // 当前文档的 sourceName（标题显示用）
  const currentSourceName = currentCollection?.sourceName || sourceName;

  // 当前文档 ID，用于获取 collection 类型信息和 DocumentViewer
  const currentCollectionId = currentCollection?.collectionId;

  const sourceParams = useCreation(
    () => ({
      collectionId: currentCollectionId || '',
      appId: metadata.appId,
      chatId: metadata.chatId,
      chatItemDataId,
      ...metadata.outLinkAuthData
    }),
    [currentCollectionId, metadata.appId, metadata.chatId, chatItemDataId, metadata.outLinkAuthData]
  );

  const handleRead = useCallback(async () => {
    try {
      setLoading(true);
      const res = await getCollectionSource(sourceParams);
      if (!res?.value) {
        throw new Error('No file found');
      }
      if (res.isApiDataset && res.apiDatasetBaseUrl) {
        const fullUrl = `${res.apiDatasetBaseUrl.replace(/\/+$/, '')}${res.value}`;
        window.open(fullUrl, '_blank');
      } else if (res.value.startsWith('/')) {
        window.open(`${location.origin}${res.value}`, '_blank');
      } else {
        window.open(res.value, '_blank');
      }
    } catch (error) {
      toast({
        title: t(getErrText(error, t('common:error.fileNotFound'))),
        status: 'error'
      });
    }
    setLoading(false);
  }, [sourceParams, setLoading, toast, t]);

  const { data: collectionInfo } = useRequest(
    async () => {
      if (!canDownloadSource || !currentCollectionId) return undefined;
      return getCollectionSource(sourceParams);
    },
    {
      manual: false,
      refreshDeps: [canDownloadSource, currentCollectionId],
      errorToast: ''
    }
  );

  const collectionType = collectionInfo?.collectionType;
  const isApiDataset = collectionInfo?.isApiDataset;
  const isLink = collectionType === DatasetCollectionTypeEnum.link;

  const showSourceItem = collectionType !== DatasetCollectionTypeEnum.images;

  const sourceLabel = useMemo(() => {
    if (!collectionType) return t('chat:read_raw_source');
    if (isApiDataset) return t('dataset:view_original');
    if (isLink || currentSourceName?.toLowerCase().endsWith('.txt'))
      return t('dataset:view_original');
    return t('dataset:download_file');
  }, [collectionType, isApiDataset, isLink, currentSourceName, t]);

  const sourceIcon = isLink ? 'common/routePushLight' : 'common/download';

  const btnHoverStyle = {
    borderRadius: 'sm',
    _hover: { bg: 'myGray.100' }
  };

  // 前后切换是否可用
  const canPrev = currentCollectionIndex > 0;
  const canNext = currentCollectionIndex < totalCollectionCount - 1;

  return (
    <MyBox display={'flex'} flexDirection={'column'} h={'full'} bg={'white'}>
      {/* Header */}
      <Flex
        px={4}
        py={3}
        alignItems={'center'}
        borderBottom={'1px solid'}
        borderBottomColor={'myGray.150'}
      >
        {/* 左侧：文档间导航 */}
        <Flex alignItems={'center'} gap={1} flexShrink={0}>
          <Flex
            w={6}
            h={6}
            alignItems={'center'}
            justifyContent={'center'}
            borderRadius={'sm'}
            cursor={canPrev ? 'pointer' : 'not-allowed'}
            opacity={canPrev ? 1 : 0.4}
            _hover={canPrev ? { bg: 'myGray.100' } : undefined}
            onClick={handlePrev}
          >
            <MyIcon name={'common/leftArrow2'} w={'16px'} display={'block'} />
          </Flex>

          <Text fontSize={'xs'} color={'myGray.700'} whiteSpace={'nowrap'} mx={1}>
            {currentCollectionIndex + 1}/{totalCollectionCount}
          </Text>

          <Flex
            w={6}
            h={6}
            alignItems={'center'}
            justifyContent={'center'}
            borderRadius={'sm'}
            cursor={canNext ? 'pointer' : 'not-allowed'}
            opacity={canNext ? 1 : 0.4}
            _hover={canNext ? { bg: 'myGray.100' } : undefined}
            onClick={handleNext}
          >
            <MyIcon name={'common/rightArrow2'} w={'16px'} display={'block'} />
          </Flex>
        </Flex>

        {/* 竖线分隔 */}
        <Box w={'1px'} h={'16px'} bg={'myGray.200'} mx={3} flexShrink={0} />

        {/* 原文标题 */}
        <Text
          flex={'1 0 0'}
          fontSize={'sm'}
          color={'myGray.900'}
          fontWeight={'medium'}
          className={'textEllipsis'}
          wordBreak={'break-all'}
          minW={0}
        >
          {currentSourceName || t('common:unknow_source')}
        </Text>

        {/* 右侧：更多菜单 + 关闭 */}
        <Flex alignItems={'center'} gap={1} flexShrink={0} ml={2}>
          {canDownloadSource && showSourceItem && (
            <Menu autoSelect={false} placement="bottom-end" offset={[0, 4]}>
              <MenuButton
                w={'24px'}
                h={'24px'}
                minW={'24px'}
                display={'inline-flex'}
                alignItems={'center'}
                justifyContent={'center'}
                cursor={'pointer'}
                borderRadius={'sm'}
                bg={'transparent'}
                border={'none'}
                p={0}
                _hover={{ bg: 'myGray.100' }}
              >
                <MyIcon name={'common/ellipsis'} w={'16px'} color={'myGray.700'} display={'block'} />
              </MenuButton>
              <MenuList p={'6px'} border={'1px solid #fff'} boxShadow={'3'} minW={'120px'}>
                <MenuItem onClick={handleRead} fontSize={'sm'} borderRadius={'sm'}>
                  <Flex alignItems={'center'}>
                    <MyIcon name={sourceIcon} w={'0.9rem'} mr={2} />
                    {sourceLabel}
                  </Flex>
                </MenuItem>
              </MenuList>
            </Menu>
          )}
          <Flex
            w={'24px'}
            h={'24px'}
            alignItems={'center'}
            justifyContent={'center'}
            cursor={'pointer'}
            {...btnHoverStyle}
            onClick={onClose}
          >
            <MyIcon name={'common/closeLight'} w={'16px'} color={'myGray.900'} display={'block'} />
          </Flex>
        </Flex>
      </Flex>

      {/* Document content */}
      {currentCollection && (
        <DocumentViewer
          key={currentCollectionId || collectionId}
          collectionId={currentCollectionId || collectionId}
          chatItemDataId={chatItemDataId}
          currentQuoteId={currentQuoteId}
          initialQuoteData={initialQuoteData}
          queryParams={{
            appId: metadata.appId,
            chatId: metadata.chatId,
            chatItemDataId,
            outLinkAuthData: metadata.outLinkAuthData
          }}
        />
      )}
    </MyBox>
  );
};

export default React.memo(ReferencePanel);
