import { Box, Flex, useTheme, Text } from '@chakra-ui/react';
import { type SearchDataResponseItemType } from '@fastgpt/global/core/dataset/type';
import MyIcon from '@fastgpt/web/components/common/Icon';
import MyBox from '@fastgpt/web/components/common/MyBox';
import { useTranslation } from 'next-i18next';
import { useRequest } from '@fastgpt/web/hooks/useRequest';
import QuoteItem from './QuoteItem';
import { useMemo } from 'react';
import { getSourceNameIcon } from '@fastgpt/global/core/dataset/utils';
import { formatScore } from '@/components/core/dataset/QuoteItem';
import { type GetAllQuoteDataProps } from '@/web/core/chat/context/chatItemContext';
import { getQuoteDataList } from '@/web/core/chat/record/api';
import { isDatabaseSource } from '@fastgpt/global/core/dataset/utils';

const QuoteReader = ({
  rawSearch,
  metadata,
  onClose
}: {
  rawSearch: SearchDataResponseItemType[];
  metadata: GetAllQuoteDataProps;
  onClose: () => void;
}) => {
  const { t } = useTranslation();

  const filterRawSearch = useMemo(() => {
    return rawSearch.filter((item) => metadata.collectionIdList.includes(item.collectionId));
  }, [rawSearch, metadata.collectionIdList]);

  const datasetDataIdList = useMemo(
    () => filterRawSearch.map((item) => item.id).filter((v) => v && !isDatabaseSource(v)),
    [filterRawSearch]
  );
  const collectionIdList = useMemo(
    () => metadata.collectionIdList?.filter((v) => v && !isDatabaseSource(v)),
    [metadata.collectionIdList]
  );

  const hasDatabase = useMemo(
    () => rawSearch.some((item) => isDatabaseSource(item.id)),
    [rawSearch]
  );
  const hasOtherKnowledgeBase = useMemo(
    () => rawSearch.some((item) => !isDatabaseSource(item.id)),
    [rawSearch]
  );

  const { data: quoteList, loading } = useRequest(
    async () =>
      await getQuoteDataList({
        datasetDataIdList,
        collectionIdList,
        chatItemDataId: metadata.chatItemDataId,
        appId: metadata.appId,
        chatId: metadata.chatId,
        ...metadata.outLinkAuthData
      }),
    {
      refreshDeps: [metadata, filterRawSearch],
      manual: false
    }
  );

  const formatedDataList = useMemo(() => {
    return filterRawSearch
      .map((searchItem) => {
        const dataItem = quoteList?.find((item) => item._id === searchItem.id);

        return {
          id: searchItem.id,
          q: dataItem?.q || 'Can not find Data',
          a: dataItem?.a || '',
          score: formatScore(searchItem.score),
          sourceName: searchItem?.sourceName || '',
          icon: getSourceNameIcon({
            sourceId: searchItem.sourceId,
            sourceName: searchItem.sourceName
          })
        };
      })
      .sort((a, b) => {
        return (b.score.primaryScore?.value || 0) - (a.score.primaryScore?.value || 0);
      });
  }, [quoteList, filterRawSearch]);

  const otherKnowledgeBaseDataList = useMemo(
    () => formatedDataList.filter((v) => !isDatabaseSource(v.id)),
    [formatedDataList]
  );
  const databaseDataList = useMemo(
    () => formatedDataList.filter((v) => isDatabaseSource(v.id)),
    [formatedDataList]
  );

  const theme = useTheme();
  const borderSty = useMemo(
    () =>
      hasDatabase && hasOtherKnowledgeBase
        ? { border: theme.borders.base, borderRadius: 'sm' }
        : {},
    [hasDatabase, hasOtherKnowledgeBase, theme.borders.base]
  );

  const otherKnowledgeQuote = useMemo(() => {
    return (
      <>
        <Flex flexDir={'column'} gap={3} data-testid="chat-chat-quote-list-quote-reader-flex-1">
          {otherKnowledgeBaseDataList?.map((item, index) => (
            <QuoteItem
              key={item.id}
              index={index}
              icon={item.icon}
              sourceName={item.sourceName}
              score={item.score}
              q={item.q}
              a={item.a}
              data-testid="chat-chat-quote-list-quote-reader-quoteitem-item-1"
            />
          ))}
        </Flex>
      </>
    );
  }, [otherKnowledgeBaseDataList]);

  const dataBaseKnowledgeQuote = useMemo(() => {
    return (
      <>
        {databaseDataList.map((v, i) => (
          <Box
            p={2}
            border={'1px solid transparent'}
            borderBottomColor={'myGray.150'}
            wordBreak={'break-all'}
            key={i}
            fontSize={'sm'}
            _hover={{
              bg: 'linear-gradient(180deg,  #FBFBFC 7.61%, #F0F1F6 100%)',
              borderTopColor: 'myGray.50',
              '& .hover-data': { visibility: 'visible' }
            }}
            data-testid="chat-chat-quote-list-quote-reader-box-1"
          >
            <Box
              alignItems={'center'}
              fontSize={'xs'}
              border={'sm'}
              borderRadius={'sm'}
              _hover={{
                '.controller': {
                  display: 'flex'
                }
              }}
              overflow={'hidden'}
              display={'inline-flex'}
              height={6}
              data-testid="chat-chat-quote-list-quote-reader-box-2"
            >
              <Flex
                color={'myGray.500'}
                bg={'myGray.150'}
                w={4}
                justifyContent={'center'}
                fontSize={'10px'}
                h={'full'}
                alignItems={'center'}
                mr={1}
                flexShrink={0}
                data-testid="chat-chat-quote-list-quote-reader-flex-2"
              >
                {i + 1}
              </Flex>
              <Flex px={1.5} data-testid="chat-chat-quote-list-quote-reader-flex-3">
                <MyIcon
                  name="core/dataset/databaseColor"
                  color={'myGray.600'}
                  mr={1}
                  flexShrink={0}
                  w={'12px'}
                  data-testid="chat-chat-quote-list-quote-reader-coredatasetdatabas-icon"
                />
                <Box
                  className={'textEllipsis'}
                  wordBreak={'break-all'}
                  flex={'1 0 0'}
                  fontSize={'mini'}
                  color={'myGray.900'}
                  data-testid="chat-chat-quote-list-quote-reader-box-3"
                >
                  {v.sourceName}
                </Box>
              </Flex>
            </Box>
            <Box py={2} color={'myGray.600'} data-testid="chat-chat-quote-list-quote-reader-box-4">
              <Box data-testid="chat-chat-quote-list-quote-reader-box-5">
                <Text
                  mb={2}
                  fontWeight={600}
                  fontSize={'1.5rem'}
                  data-testid="chat-chat-quote-list-quote-reader-text-1"
                >
                  {t('common:database_sql_query')}
                </Text>
                <Text data-testid="chat-chat-quote-list-quote-reader-text-2">{v.a || '-'}</Text>
              </Box>
              <Box mt={4} data-testid="chat-chat-quote-list-quote-reader-box-6">
                <Text
                  mb={2}
                  fontWeight={600}
                  fontSize={'1.5rem'}
                  data-testid="chat-chat-quote-list-quote-reader-text-3"
                >
                  {t('common:search_result')}
                </Text>
                <Text data-testid="chat-chat-quote-list-quote-reader-text-4">{v.q || '-'}</Text>
              </Box>
            </Box>
          </Box>
        ))}
      </>
    );
  }, [databaseDataList, t]);

  const renderOtherKnowledgeQuote = useMemo(
    () =>
      hasDatabase ? (
        <Box data-testid="chat-chat-quote-list-quote-reader-box-7">
          <Text mb={1} fontSize={'0.875rem'} data-testid="chat-chat-quote-list-quote-reader-text-5">
            {t('common:other_knowledge_base')}
          </Text>
          <Box {...borderSty} data-testid="chat-chat-quote-list-quote-reader-box-8">
            {otherKnowledgeQuote}
          </Box>
        </Box>
      ) : (
        otherKnowledgeQuote
      ),
    [borderSty, otherKnowledgeQuote, t, hasDatabase]
  );

  const renderDataBaseKnowledgeQuote = useMemo(() => {
    return hasOtherKnowledgeBase ? (
      <Box mb={4} data-testid="chat-chat-quote-list-quote-reader-box-9">
        <Text mb={1} fontSize={'0.875rem'} data-testid="chat-chat-quote-list-quote-reader-text-6">
          {t('common:core.app.workflow.search_knowledge.database')}
        </Text>
        <Box {...borderSty} data-testid="chat-chat-quote-list-quote-reader-box-10">
          {dataBaseKnowledgeQuote}
        </Box>
      </Box>
    ) : (
      dataBaseKnowledgeQuote
    );
  }, [dataBaseKnowledgeQuote, borderSty, hasOtherKnowledgeBase, t, otherKnowledgeQuote]);

  return (
    <Flex
      flexDirection={'column'}
      h={'full'}
      data-testid="chat-chat-quote-list-quote-reader-flex-4"
    >
      {/* title */}
      <Flex
        w={'full'}
        alignItems={'center'}
        px={5}
        borderBottom={'1px solid'}
        borderColor={'myGray.150'}
        data-testid="chat-chat-quote-list-quote-reader-flex-5"
      >
        <Box flex={1} py={4} data-testid="chat-chat-quote-list-quote-reader-box-11">
          <Flex gap={2} mr={2} mb={1} data-testid="chat-chat-quote-list-quote-reader-flex-6">
            {metadata.sourceId ? (
              <>
                <MyIcon
                  name={
                    getSourceNameIcon({
                      sourceId: metadata.sourceId,
                      sourceName: metadata.sourceName || ''
                    }) as any
                  }
                  w={['1rem', '1.25rem']}
                  color={'primary.600'}
                  data-testid="chat-chat-quote-list-quote-reader-icon-1"
                />
                <Box
                  ml={1}
                  maxW={['200px', '220px']}
                  className={'textEllipsis'}
                  wordBreak={'break-all'}
                  fontSize={'sm'}
                  color={'myGray.900'}
                  fontWeight={'medium'}
                  data-testid="chat-chat-quote-list-quote-reader-box-12"
                >
                  {metadata.sourceName || t('common:unknow_source')}
                </Box>
              </>
            ) : (
              <>
                <MyIcon
                  name={'core/chat/quoteFill'}
                  w={['1rem', '1.25rem']}
                  color={'primary.600'}
                  data-testid="chat-chat-quote-list-quote-reader-icon-2"
                />
                <Box
                  maxW={['200px', '300px']}
                  className={'textEllipsis'}
                  wordBreak={'break-all'}
                  color={'myGray.900'}
                  fontWeight={'medium'}
                  data-testid="chat-chat-quote-list-quote-reader-box-13"
                >
                  {t('common:core.chat.Quote Amount', { amount: filterRawSearch.length })}
                </Box>
              </>
            )}
          </Flex>
          <Box
            fontSize={'mini'}
            color={'myGray.500'}
            data-testid="chat-chat-quote-list-quote-reader-box-14"
          >
            {t('common:core.chat.quote.Quote Tip')}
          </Box>
        </Box>
        <Box
          cursor={'pointer'}
          borderRadius={'sm'}
          p={1}
          _hover={{
            bg: 'myGray.100'
          }}
          onClick={onClose}
          data-testid="chat-chat-quote-list-quote-reader-box-15"
        >
          <MyIcon
            name="common/closeLight"
            color={'myGray.900'}
            w={6}
            data-testid="chat-chat-quote-list-quote-reader-commonclose-light-icon"
          />
        </Box>
      </Flex>

      {/* quote list */}
      <MyBox
        flex={'1 0 0'}
        mt={2}
        px={5}
        py={1}
        overflow={'auto'}
        isLoading={loading}
        data-testid="chat-chat-quote-list-quote-reader-box-1-1"
      >
        {!loading && hasDatabase && renderDataBaseKnowledgeQuote}
        {!loading && hasOtherKnowledgeBase && renderOtherKnowledgeQuote}
      </MyBox>
    </Flex>
  );
};

export default QuoteReader;
