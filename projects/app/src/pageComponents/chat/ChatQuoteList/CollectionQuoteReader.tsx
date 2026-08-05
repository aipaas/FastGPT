import { Box, Flex, HStack } from '@chakra-ui/react';
import { type SearchDataResponseItemType } from '@fastgpt/global/core/dataset/type';
import { getSourceNameIcon } from '@fastgpt/global/core/dataset/utils';
import MyIcon from '@fastgpt/web/components/common/Icon';
import { useRouter } from 'next/router';
import { useTranslation } from 'next-i18next';
import DownloadButton from './DownloadButton';
import { useRequest } from '@fastgpt/web/hooks/useRequest';
import { downloadFetch } from '@/web/common/system/utils';
import { useMemo, useState } from 'react';
import { getDatasetPermission } from '@/web/core/dataset/api';
import ScoreTag from './ScoreTag';
import { formatScore } from '@/components/core/dataset/QuoteItem';
import NavButton from './NavButton';
import { useLinkedScroll } from '@fastgpt/web/hooks/useLinkedScroll';
import CollectionQuoteItem from './CollectionQuoteItem';
import { type GetCollectionQuoteDataProps } from '@/web/core/chat/context/chatItemContext';
import { useUserStore } from '@/web/support/user/useUserStore';
import { getCollectionQuote } from '@/web/core/chat/record/api';
import MyIconButton from '@fastgpt/web/components/common/Icon/button';
import MyBox from '@fastgpt/web/components/common/MyBox';
import { getCollectionSourceAndOpen } from '@/web/core/dataset/hooks/readCollectionSource';
import { useContextSelector } from 'use-context-selector';
import { ChatItemContext } from '@/web/core/chat/context/chatItemContext';

const CollectionReader = ({
  rawSearch,
  metadata,
  onClose
}: {
  rawSearch: SearchDataResponseItemType[];
  metadata: GetCollectionQuoteDataProps;
  onClose: () => void;
}) => {
  const { t } = useTranslation();
  const router = useRouter();
  const { userInfo } = useUserStore();

  const canDownloadSource = useContextSelector(ChatItemContext, (v) => v.canDownloadSource);

  const { collectionId, datasetId, chatItemDataId, sourceId, sourceName, quoteId } = metadata;
  const [quoteIndex, setQuoteIndex] = useState(0);

  // Get dataset permission
  const { data: datasetData } = useRequest(async () => await getDatasetPermission(datasetId), {
    manual: !userInfo || !datasetId,
    refreshDeps: [datasetId, userInfo]
  });

  const filterResults = useMemo(() => {
    const res = rawSearch
      .filter((item) => item.collectionId === collectionId)
      .sort((a, b) => {
        const chunkDiff = (a.chunkIndex || 0) - (b.chunkIndex || 0);
        if (chunkDiff !== 0) return chunkDiff;

        return a.id.localeCompare(b.id);
      });

    if (quoteId) {
      setQuoteIndex(res.findIndex((item) => item.id === quoteId));
    } else {
      setQuoteIndex(0);
    }

    return res;
  }, [collectionId, quoteId, rawSearch]);

  const currentQuoteItem = useMemo(() => {
    const item = filterResults[quoteIndex];
    if (item) {
      return {
        id: item.id,
        anchor: item.chunkIndex,
        score: item.score
      };
    }
  }, [filterResults, quoteIndex]);

  // Get quote list
  const params = useMemo(
    () => ({
      collectionId,
      chatItemDataId,
      chatId: metadata.chatId,
      appId: metadata.appId,
      ...metadata.outLinkAuthData
    }),
    [chatItemDataId, collectionId, metadata.appId, metadata.chatId, metadata.outLinkAuthData]
  );

  const {
    dataList: datasetDataList,
    isLoading,
    ScrollData,
    itemRefs,
    loadInitData
  } = useLinkedScroll(getCollectionQuote, {
    params,
    currentData: currentQuoteItem
  });

  const isDeleted = useMemo(
    () => !isLoading && !datasetDataList.find((item) => item._id === currentQuoteItem?.id),
    [datasetDataList, currentQuoteItem?.id, isLoading]
  );

  const formatedDataList = useMemo(
    () =>
      datasetDataList.map((item) => {
        const isCurrentSelected = currentQuoteItem?.id === item._id;
        const quoteIndex = filterResults.findIndex((res) => res.id === item._id);

        return {
          ...item,
          isCurrentSelected,
          quoteIndex
        };
      }),
    [currentQuoteItem?.id, datasetDataList, filterResults]
  );

  const { runAsync: handleDownload } = useRequest(async () => {
    await downloadFetch({
      url: '/api/core/dataset/collection/export',
      filename: 'data.csv',
      body: {
        appId: metadata.appId,
        chatId: metadata.chatId,
        chatItemDataId,
        collectionId,
        ...metadata.outLinkAuthData
      }
    });
  });

  const handleRead = getCollectionSourceAndOpen({
    appId: metadata.appId,
    chatId: metadata.chatId,
    chatItemDataId,
    collectionId,
    ...metadata.outLinkAuthData
  });

  return (
    <MyBox
      display={'flex'}
      flexDirection={'column'}
      h={'full'}
      data-testid="chat-chat-quote-list-collection-quote-reader-box-1"
    >
      {/* title */}
      <Box
        borderBottom={'1px solid'}
        borderBottomColor={'myGray.150'}
        px={3}
        py={2}
        data-testid="chat-chat-quote-list-collection-quote-reader-box-1-1"
      >
        {/* name */}
        <HStack data-testid="chat-chat-quote-list-collection-quote-reader-hstack-1">
          <Flex
            alignItems={'center'}
            flex={'1 0 0'}
            w={0}
            data-testid="chat-chat-quote-list-collection-quote-reader-flex-1"
          >
            <MyIcon
              name={getSourceNameIcon({ sourceId, sourceName }) as any}
              w={['1rem', '1.25rem']}
              color={'primary.600'}
              data-testid="chat-chat-quote-list-collection-quote-reader-icon-1"
            />
            <Box
              ml={1}
              maxW={['200px', '220px']}
              className={'textEllipsis'}
              wordBreak={'break-all'}
              fontSize={'sm'}
              color={'myGray.900'}
              fontWeight={'medium'}
              {...(!!userInfo &&
                datasetData?.permission?.hasReadPer && {
                  cursor: 'pointer',
                  _hover: { color: 'primary.600', textDecoration: 'underline' },
                  onClick: () => {
                    router.push(
                      `/dataset/detail?datasetId=${datasetId}&currentTab=dataCard&collectionId=${collectionId}`
                    );
                  }
                })}
              data-testid="chat-chat-quote-list-collection-quote-reader-box-2"
            >
              {sourceName || t('common:unknow_source')}
            </Box>
            <Box ml={3} data-testid="chat-chat-quote-list-collection-quote-reader-box-3">
              {canDownloadSource && (
                <DownloadButton
                  canAccessRawData={true}
                  onDownload={handleDownload}
                  onRead={handleRead}
                  data-testid="chat-chat-quote-list-collection-quote-reader-downloadbutton-"
                />
              )}
            </Box>
          </Flex>
          <MyIconButton
            icon={'common/closeLight'}
            size={'1.25rem'}
            color={'myGray.900'}
            onClick={onClose}
            data-testid="chat-chat-quote-list-collection-quote-reader-close-icon-btn"
          />
        </HStack>
        {datasetData?.permission?.hasReadPer && (
          <Box
            fontSize={'mini'}
            color={'myGray.500'}
            {...(!!userInfo
              ? {
                  cursor: 'pointer',
                  _hover: { color: 'primary.600', textDecoration: 'underline' },
                  onClick: () => {
                    router.push(`/dataset/detail?datasetId=${datasetId}`);
                  }
                }
              : {})}
            data-testid="chat-chat-quote-list-collection-quote-reader-box-4"
          >
            {t('chat:data_source', {
              name: datasetData.datasetName
            })}
          </Box>
        )}
      </Box>

      {/* header control */}
      {datasetDataList.length > 0 && (
        <Box data-testid="chat-chat-quote-list-collection-quote-reader-box-5">
          <Flex
            w={'full'}
            px={4}
            py={2}
            alignItems={'center'}
            borderBottom={'1px solid'}
            borderColor={'myGray.150'}
            data-testid="chat-chat-quote-list-collection-quote-reader-flex-2"
          >
            {/* 引用序号 */}
            <Flex
              fontSize={'mini'}
              mr={3}
              alignItems={'center'}
              gap={1}
              data-testid="chat-chat-quote-list-collection-quote-reader-flex-3"
            >
              <Box
                as={'span'}
                color={'myGray.900'}
                data-testid="chat-chat-quote-list-collection-quote-reader-box-6"
              >
                {t('common:core.chat.Quote')} {quoteIndex + 1}
              </Box>
              <Box
                as={'span'}
                color={'myGray.500'}
                data-testid="chat-chat-quote-list-collection-quote-reader-box-7"
              >
                /
              </Box>
              <Box
                as={'span'}
                color={'myGray.500'}
                data-testid="chat-chat-quote-list-collection-quote-reader-box-8"
              >
                {filterResults.length}
              </Box>
            </Flex>

            {/* 检索分数 */}
            {currentQuoteItem?.score ? (
              <ScoreTag
                {...formatScore(currentQuoteItem?.score)}
                data-testid="chat-chat-quote-list-collection-quote-reader-scoretag-el-1"
              />
            ) : isDeleted ? (
              <Flex
                borderRadius={'sm'}
                py={1}
                px={2}
                color={'red.600'}
                bg={'red.50'}
                alignItems={'center'}
                fontSize={'11px'}
                data-testid="chat-chat-quote-list-collection-quote-reader-flex-4"
              >
                <MyIcon
                  name="common/info"
                  w={'14px'}
                  mr={1}
                  color={'red.600'}
                  data-testid="chat-chat-quote-list-collection-quote-reader-commoninfo-icon"
                />
                {t('chat:chat.quote.deleted')}
              </Flex>
            ) : null}

            <Box flex={1} data-testid="chat-chat-quote-list-collection-quote-reader-box-9" />

            {/* 检索按钮 */}
            <Flex gap={1} data-testid="chat-chat-quote-list-collection-quote-reader-flex-5">
              <NavButton
                direction="up"
                isDisabled={quoteIndex === 0}
                onClick={() => setQuoteIndex(quoteIndex - 1)}
                data-testid="chat-chat-quote-list-collection-quote-reader-navbutton-btn-1"
              />
              <NavButton
                direction="down"
                isDisabled={quoteIndex === filterResults.length - 1}
                onClick={() => setQuoteIndex(quoteIndex + 1)}
                data-testid="chat-chat-quote-list-collection-quote-reader-navbutton-btn-2"
              />
            </Flex>
          </Flex>
          <Box
            fontSize={'mini'}
            color={'myGray.500'}
            bg={'myGray.25'}
            px={4}
            py={1}
            data-testid="chat-chat-quote-list-collection-quote-reader-box-10"
          >
            {t('common:core.chat.quote.Quote Tip')}
          </Box>
        </Box>
      )}

      {/* quote list */}
      {isLoading || datasetDataList.length > 0 ? (
        <ScrollData
          flex={'1 0 0'}
          mt={2}
          px={5}
          py={1}
          data-testid="chat-chat-quote-list-collection-quote-reader-scroll-data-1"
        >
          <Flex
            flexDir={'column'}
            data-testid="chat-chat-quote-list-collection-quote-reader-flex-6"
          >
            {formatedDataList.map((item, index) => (
              <CollectionQuoteItem
                key={item._id}
                quoteRefs={itemRefs as React.MutableRefObject<Map<string, HTMLDivElement | null>>}
                quoteIndex={item.quoteIndex}
                setQuoteIndex={setQuoteIndex}
                refreshList={() => loadInitData({ scrollWhenFinish: false, refresh: true })}
                updated={item.updated}
                isCurrentSelected={item.isCurrentSelected}
                q={item.q}
                a={item.a}
                dataId={item._id}
                collectionId={collectionId}
                canEdit={!!userInfo && !!datasetData?.permission?.hasWritePer}
                data-testid="chat-chat-quote-list-collection-quote-reader-collectionquote"
              />
            ))}
          </Flex>
        </ScrollData>
      ) : (
        <Flex
          flex={'1 0 0'}
          flexDirection={'column'}
          gap={1}
          justifyContent={'center'}
          alignItems={'center'}
          data-testid="chat-chat-quote-list-collection-quote-reader-flex-7"
        >
          <Box
            border={'1px dashed'}
            borderColor={'myGray.400'}
            p={2}
            borderRadius={'full'}
            data-testid="chat-chat-quote-list-collection-quote-reader-box-11"
          >
            <MyIcon
              name="common/fileNotFound"
              data-testid="chat-chat-quote-list-collection-quote-reader-commonfile-not-"
            />
          </Box>
          <Box
            fontSize={'sm'}
            color={'myGray.500'}
            data-testid="chat-chat-quote-list-collection-quote-reader-box-12"
          >
            {t('chat:chat.quote.No Data')}
          </Box>
        </Flex>
      )}
    </MyBox>
  );
};

export default CollectionReader;
