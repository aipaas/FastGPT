import React, { useEffect, useRef } from 'react';
import { Box, Flex } from '@chakra-ui/react';
import { useLinkedScroll } from '@fastgpt/web/hooks/useLinkedScroll';
import { getCollectionQuote } from '@/web/core/chat/record/api';
import MyBox from '@fastgpt/web/components/common/MyBox';
import Markdown from '@/components/Markdown';
import { type GetQuoteDataBasicProps } from '@/web/core/chat/context/chatItemContext';
import { useCreation } from 'ahooks';

type Props = {
  collectionId: string;
  chatItemDataId: string;
  currentQuoteId?: string;
  initialQuoteData?: { id: string; anchor: number };
  queryParams: GetQuoteDataBasicProps;
};

const DocumentViewer = ({ collectionId, chatItemDataId, currentQuoteId, initialQuoteData, queryParams }: Props) => {
  const linkedScrollParams = useCreation(() => {
    return {
      collectionId,
      chatItemDataId,
      chatId: queryParams.chatId,
      appId: queryParams.appId,
      ...queryParams.outLinkAuthData
    };
  }, [collectionId, chatItemDataId, queryParams.appId, queryParams.chatId, queryParams.outLinkAuthData]);

  const currentData = useCreation(() => {
    return initialQuoteData;
  }, [initialQuoteData]);

  const { dataList, isLoading, ScrollData, itemRefs } = useLinkedScroll(getCollectionQuote, {
    params: linkedScrollParams,
    currentData
  });

  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (currentQuoteId && !isLoading) {
      const timer = setTimeout(() => {
        const el = itemRefs.current.get(currentQuoteId);
        if (el) {
          el.scrollIntoView({ behavior: 'smooth', block: 'center' });
        }
      }, 150);
      return () => clearTimeout(timer);
    }
  }, [currentQuoteId, isLoading]);

  return (
    <ScrollData flex={'1 0 0'} mt={2} px={5} py={1} ScrollContainerRef={containerRef}>
      {isLoading ? (
        <MyBox isLoading h={'200px'} />
      ) : (
        <Flex flexDir={'column'}>
          {dataList.map((item) => {
            const isCurrentSelected = currentQuoteId === item._id;
            return (
              <Box
                key={item._id}
                ref={(el: HTMLDivElement | null) => {
                  itemRefs.current.set(item._id, el);
                }}
                px={4}
                py={3}
                mb={0}
                bg={isCurrentSelected ? '#FFF5E6' : 'transparent'}
                borderLeft={isCurrentSelected ? '3px solid #FF9500' : '3px solid transparent'}
                transition="background 0.2s ease, border-color 0.2s ease"
                fontSize={'sm'}
                color={'myGray.800'}
                lineHeight={'1.6'}
                wordBreak={'break-all'}
              >
                <Markdown source={item.q} />
                {item.a && (
                  <Box>
                    <Markdown source={item.a} />
                  </Box>
                )}
              </Box>
            );
          })}
        </Flex>
      )}
    </ScrollData>
  );
};

export default React.memo(DocumentViewer);
