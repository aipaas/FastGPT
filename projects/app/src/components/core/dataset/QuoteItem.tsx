import React, { useMemo, useState } from 'react';
import { Box, Flex, Link, Progress } from '@chakra-ui/react';
import RawSourceBox from '@/components/core/dataset/RawSourceBox';
import type { SearchDataResponseItemType } from '@fastgpt/global/core/dataset/type';
import NextLink from 'next/link';
import MyIcon from '@fastgpt/web/components/common/Icon';
import { useTranslation } from 'next-i18next';
import MyTooltip from '@fastgpt/web/components/common/MyTooltip';
import dynamic from 'next/dynamic';
import MyBox from '@fastgpt/web/components/common/MyBox';
import { SearchScoreTypeEnum, SearchScoreTypeMap } from '@fastgpt/global/core/dataset/constants';
import type { ReadCollectionSourceBodyType } from '@fastgpt/global/openapi/core/dataset/collection/api';
import Markdown from '@/components/Markdown';

const InputDataModal = dynamic(() => import('@/pageComponents/dataset/detail/InputDataModal'));

export type ScoreItemType = SearchDataResponseItemType['score'][0];
export const scoreTheme: Record<
  string,
  {
    color: string;
    bg: string;
    borderColor: string;
    colorScheme: string;
  }
> = {
  '0': {
    color: '#6F5DD7',
    bg: '#F0EEFF',
    borderColor: '#D3CAFF',
    colorScheme: 'purple'
  },
  '1': {
    color: '#9E53C1',
    bg: '#FAF1FF',
    borderColor: '#ECF',
    colorScheme: 'pink'
  },
  '2': {
    color: '#0884DD',
    bg: '#F0FBFF',
    borderColor: '#BCE7FF',
    colorScheme: 'blue'
  }
};

export const formatScore = (score: ScoreItemType[]) => {
  if (!Array.isArray(score)) {
    return {
      primaryScore: undefined,
      secondaryScore: []
    };
  }

  // rrf -> rerank -> embedding -> fullText 优先级
  let rrfScore: ScoreItemType | undefined = undefined;
  let reRankScore: ScoreItemType | undefined = undefined;
  let embeddingScore: ScoreItemType | undefined = undefined;
  let fullTextScore: ScoreItemType | undefined = undefined;

  score.forEach((item) => {
    if (item.type === SearchScoreTypeEnum.rrf) {
      rrfScore = item;
    } else if (item.type === SearchScoreTypeEnum.reRank) {
      reRankScore = item;
    } else if (item.type === SearchScoreTypeEnum.embedding) {
      embeddingScore = item;
    } else if (item.type === SearchScoreTypeEnum.fullText) {
      fullTextScore = item;
    }
  });

  const primaryScore = (rrfScore ||
    reRankScore ||
    embeddingScore ||
    fullTextScore) as unknown as ScoreItemType;
  const secondaryScore = [rrfScore, reRankScore, embeddingScore, fullTextScore].filter(
    // @ts-ignore
    (item) => item && primaryScore && item.type !== primaryScore.type
  ) as unknown as ScoreItemType[];

  return {
    primaryScore,
    secondaryScore
  };
};

const QuoteItem = ({
  quoteItem,
  canDownloadSource,
  canEditData,
  canEditDataset,
  ...RawSourceBoxProps
}: {
  quoteItem: SearchDataResponseItemType;
  canDownloadSource?: boolean;
  canEditData?: boolean;
  canEditDataset?: boolean;
} & Omit<ReadCollectionSourceBodyType, 'collectionId'>) => {
  const { t } = useTranslation();
  const [editInputData, setEditInputData] = useState<{ dataId: string; collectionId: string }>();

  const score = useMemo(() => {
    return formatScore(quoteItem.score);
  }, [quoteItem.score]);

  return (
    <>
      <MyBox
        position={'relative'}
        overflow={'hidden'}
        fontSize={'sm'}
        whiteSpace={'pre-wrap'}
        wordBreak={'break-all'}
        _hover={{ '& .hover-data': { visibility: 'visible' } }}
        h={'100%'}
        display={'flex'}
        flexDirection={'column'}
        data-testid="core-dataset-quote-item-box-1"
      >
        <Flex
          alignItems={'center'}
          mb={3}
          flexWrap={'wrap'}
          gap={3}
          data-testid="core-dataset-quote-item-flex-1"
        >
          {score?.primaryScore && (
            <MyTooltip
              label={t(SearchScoreTypeMap[score.primaryScore.type]?.desc as any)}
              data-testid="core-dataset-quote-item-tooltip-1"
            >
              <Flex
                px={'12px'}
                py={'5px'}
                borderRadius={'md'}
                color={'primary.700'}
                bg={'primary.50'}
                borderWidth={'1px'}
                borderColor={'primary.200'}
                alignItems={'center'}
                fontSize={'sm'}
                data-testid="core-dataset-quote-item-flex-2"
              >
                <Box data-testid="core-dataset-quote-item-box-1-1">
                  #{score.primaryScore.index + 1}
                </Box>
                <Box
                  borderRightColor={'primary.700'}
                  borderRightWidth={'1px'}
                  h={'14px'}
                  mx={2}
                  data-testid="core-dataset-quote-item-box-2"
                />
                <Box data-testid="core-dataset-quote-item-box-3">
                  {t(SearchScoreTypeMap[score.primaryScore.type]?.label as any)}
                  {SearchScoreTypeMap[score.primaryScore.type]?.showScore
                    ? ` ${score.primaryScore.value?.toFixed(4)}`
                    : ''}
                </Box>
              </Flex>
            </MyTooltip>
          )}
          {score.secondaryScore.map((item, i) => (
            <MyTooltip
              key={item.type}
              label={t(SearchScoreTypeMap[item.type]?.desc as any)}
              data-testid="core-dataset-quote-item-tooltip-2"
            >
              <Box fontSize={'xs'} data-testid="core-dataset-quote-item-box-4">
                <Flex
                  alignItems={'flex-start'}
                  lineHeight={1.2}
                  mb={1}
                  data-testid="core-dataset-quote-item-flex-3"
                >
                  <Box
                    px={'5px'}
                    borderWidth={'1px'}
                    borderRadius={'sm'}
                    mr={'2px'}
                    {...(scoreTheme[i] && scoreTheme[i])}
                    data-testid="core-dataset-quote-item-box-5"
                  >
                    <Box transform={'scale(0.9)'} data-testid="core-dataset-quote-item-box-6">
                      #{item.index + 1}
                    </Box>
                  </Box>
                  <Box transform={'scale(0.9)'} data-testid="core-dataset-quote-item-box-7">
                    {t(SearchScoreTypeMap[item.type]?.label as any)}: {item.value.toFixed(4)}
                  </Box>
                </Flex>
                <Box h={'4px'} data-testid="core-dataset-quote-item-box-8">
                  {SearchScoreTypeMap[item.type]?.showScore && (
                    <Progress
                      value={item.value * 100}
                      h={'4px'}
                      w={'100%'}
                      size="sm"
                      borderRadius={'20px'}
                      {...(scoreTheme[i] && {
                        colorScheme: scoreTheme[i].colorScheme
                      })}
                      bg="#E8EBF0"
                      data-testid="core-dataset-quote-item-progress-el-1"
                    />
                  )}
                </Box>
              </Box>
            </MyTooltip>
          ))}
        </Flex>

        <Box flex={'1 0 0'} data-testid="core-dataset-quote-item-box-9">
          <Markdown source={quoteItem.q} data-testid="core-dataset-quote-item-markdown-1" />
          <Markdown source={quoteItem.a} data-testid="core-dataset-quote-item-markdown-2" />
        </Box>

        <Flex
          alignItems={'center'}
          flexWrap={'wrap'}
          mt={3}
          gap={4}
          color={'myGray.500'}
          fontSize={'xs'}
          data-testid="core-dataset-quote-item-flex-4"
        >
          <MyTooltip
            label={t('common:core.dataset.Quote Length')}
            data-testid="core-dataset-quote-item-tooltip-3"
          >
            <Flex alignItems={'center'} data-testid="core-dataset-quote-item-flex-5">
              <MyIcon
                name="common/text/t"
                w={'14px'}
                mr={1}
                color={'myGray.500'}
                data-testid="core-dataset-quote-item-commontextt-icon"
              />
              {quoteItem.q.length + (quoteItem.a?.length || 0)}
            </Flex>
          </MyTooltip>
          <RawSourceBox
            fontWeight={'bold'}
            color={'black'}
            collectionId={quoteItem.collectionId}
            sourceName={quoteItem.sourceName}
            sourceId={quoteItem.sourceId}
            canView={canDownloadSource}
            {...RawSourceBoxProps}
            data-testid="core-dataset-quote-item-rawsourcebox-box-1"
          />
          <Box flex={1} data-testid="core-dataset-quote-item-box-10" />
          {quoteItem.id && canEditData && (
            <MyTooltip
              label={t('common:core.dataset.data.Edit')}
              data-testid="core-dataset-quote-item-tooltip-4"
            >
              <Box
                className="hover-data"
                visibility={'hidden'}
                display={'flex'}
                alignItems={'center'}
                justifyContent={'center'}
                data-testid="core-dataset-quote-item-box-11"
              >
                <MyIcon
                  name={'edit'}
                  w={['16px', '18px']}
                  h={['16px', '18px']}
                  cursor={'pointer'}
                  color={'myGray.600'}
                  _hover={{
                    color: 'primary.600'
                  }}
                  onClick={() =>
                    setEditInputData({
                      dataId: quoteItem.id,
                      collectionId: quoteItem.collectionId
                    })
                  }
                  data-testid="core-dataset-quote-item-icon-1"
                />
              </Box>
            </MyTooltip>
          )}
          {canEditDataset && (
            <Link
              as={NextLink}
              className="hover-data"
              display={'flex'}
              alignItems={'center'}
              visibility={'hidden'}
              color={'primary.500'}
              href={`/dataset/detail?datasetId=${quoteItem.datasetId}&currentTab=dataCard&collectionId=${quoteItem.collectionId}`}
              data-testid="core-dataset-quote-item-link-1"
            >
              {t('common:to_dataset')}
              <MyIcon
                name={'common/rightArrowLight'}
                w={'10px'}
                data-testid="core-dataset-quote-item-icon-2"
              />
            </Link>
          )}
        </Flex>
      </MyBox>

      {editInputData && (
        <InputDataModal
          onClose={() => setEditInputData(undefined)}
          onSuccess={() => {
            console.log('更新引用成功');
          }}
          dataId={editInputData.dataId}
          collectionId={editInputData.collectionId}
          data-testid="core-dataset-quote-item-inputdatamodal-modal-1"
        />
      )}
    </>
  );
};

export default React.memo(QuoteItem);
