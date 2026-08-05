import React from 'react';
import { Box, Flex, Grid, Link } from '@chakra-ui/react';
import { useTranslation } from 'next-i18next';
import { useSystemStore } from '@/web/common/system/useSystemStore';
import ModelTable from '@/components/core/ai/ModelTable';

const Points = () => {
  const { t } = useTranslation();

  return (
    <Flex
      mt={['40px', '100px']}
      flexDirection={'column'}
      alignItems={'center'}
      position={'relative'}
      data-testid="price-points-flex-1"
    >
      <Box
        id="point-card"
        fontWeight={'bold'}
        fontSize={['24px', '36px']}
        color={'myGray.900'}
        data-testid="price-points-box-1"
      >
        {t('common:support.wallet.subscription.Ai points')}
      </Box>
      <Link
        href="https://tiktokenizer.vercel.app/"
        target="_blank"
        mb={['30px', 10]}
        data-testid="price-points-link-1"
      >
        {t('common:support.wallet.subscription.token_compute')}
      </Link>
      <Box
        p={[3, 5]}
        w={'100%'}
        h={'666px'}
        bg={'white'}
        borderRadius={'lg'}
        boxShadow={'md'}
        overflow={'hidden'}
        data-testid="price-points-box-2"
      >
        <ModelTable data-testid="price-points-modeltable-tab-1" />
      </Box>
    </Flex>
  );
};

export default React.memo(Points);

export const AiPointsTable = () => {
  const { t } = useTranslation();
  const { llmModelList, ttsModelList, embeddingModelList, sttModelList } = useSystemStore();

  return (
    <Grid gap={6} w={'100%'} color={'myGray.900'} data-testid="price-points-grid-1">
      <Box
        display={['block', 'flex']}
        borderRadius={'xl'}
        borderWidth={'1px'}
        borderColor={'myGray.150'}
        bg={'rgba(255,255,255,0.9)'}
        overflow={'hidden'}
        data-testid="price-points-box-3"
      >
        <Box
          flex={1}
          borderRightWidth={'1px'}
          borderRightColor={'myGray.150'}
          py={8}
          pl={10}
          fontSize={'md'}
          fontWeight={'bold'}
          color={'myGray.900'}
          data-testid="price-points-box-4"
        >
          {t('common:support.wallet.subscription.ai_model')}
        </Box>
        <Box flex={4} textAlign={'center'} data-testid="price-points-box-5">
          {llmModelList?.map((item, i) => (
            <Flex
              key={item.model}
              py={4}
              bg={i % 2 !== 0 ? 'myGray.100' : ''}
              data-testid="price-points-flex-2"
            >
              <Box flex={'1 0 0'} data-testid="price-points-box-6">
                {item.name}
              </Box>
              <Box flex={'1 0 0'} data-testid="price-points-box-7">
                {item.charsPointsPrice +
                  t('common:support.wallet.subscription.point') +
                  ' / 1000 Tokens'}
              </Box>
            </Flex>
          ))}
        </Box>
      </Box>
      <Box
        display={['block', 'flex']}
        borderRadius={'xl'}
        borderWidth={'1px'}
        borderColor={'myGray.150'}
        bg={'rgba(255,255,255,0.9)'}
        overflow={'hidden'}
        data-testid="price-points-box-8"
      >
        <Box
          flex={1}
          borderRightWidth={'1px'}
          borderRightColor={'myGray.150'}
          py={8}
          pl={10}
          data-testid="price-points-box-9"
        >
          <Box fontSize={'md'} fontWeight={'bold'} data-testid="price-points-box-10">
            {t('common:core.ai.model.Vector Model')}
          </Box>
          <Box fontSize={'sm'} mt={1} color={'myGray.600'} data-testid="price-points-box-11">
            {t('common:core.ai.model.doc_index_and_dialog')}
          </Box>
        </Box>
        <Box flex={4} textAlign={'center'} data-testid="price-points-box-12">
          {embeddingModelList?.map((item, i) => (
            <Flex
              key={item.model}
              py={4}
              bg={i % 2 !== 0 ? 'myGray.100' : ''}
              data-testid="price-points-flex-3"
            >
              <Box flex={'1 0 0'} data-testid="price-points-box-13">
                {item.name}
              </Box>
              <Box flex={'1 0 0'} data-testid="price-points-box-14">
                {item.charsPointsPrice +
                  t('common:support.wallet.subscription.point') +
                  ' / 1000 Tokens'}
              </Box>
            </Flex>
          ))}
        </Box>
      </Box>
      <Box
        display={['block', 'flex']}
        borderRadius={'xl'}
        borderWidth={'1px'}
        borderColor={'myGray.150'}
        bg={'rgba(255,255,255,0.9)'}
        overflow={'hidden'}
        data-testid="price-points-box-15"
      >
        <Box
          flex={1}
          borderRightWidth={'1px'}
          borderRightColor={'myGray.150'}
          py={8}
          pl={10}
          data-testid="price-points-box-16"
        >
          <Box fontSize={'md'} fontWeight={'bold'} data-testid="price-points-box-17">
            {t('common:core.app.TTS')}
          </Box>
        </Box>
        <Box flex={4} textAlign={'center'} data-testid="price-points-box-18">
          {ttsModelList?.map((item, i) => (
            <Flex
              key={item.model}
              py={4}
              bg={i % 2 !== 0 ? 'myGray.50' : ''}
              data-testid="price-points-flex-4"
            >
              <Box flex={'1 0 0'} data-testid="price-points-box-19">
                {item.name}
              </Box>
              <Box flex={'1 0 0'} data-testid="price-points-box-20">
                {item.charsPointsPrice +
                  t('common:support.wallet.subscription.point') +
                  ' / 1000' +
                  t('common:unit.character')}
              </Box>
            </Flex>
          ))}
        </Box>
      </Box>
      <Box
        display={['block', 'flex']}
        borderRadius={'xl'}
        borderWidth={'1px'}
        borderColor={'myGray.150'}
        bg={'rgba(255,255,255,0.9)'}
        overflow={'hidden'}
        data-testid="price-points-box-21"
      >
        <Box
          flex={1}
          borderRightWidth={'1px'}
          borderRightColor={'myGray.150'}
          py={4}
          pl={10}
          data-testid="price-points-box-22"
        >
          <Box fontSize={'md'} fontWeight={'bold'} data-testid="price-points-box-23">
            {t('common:core.app.Whisper')}
          </Box>
        </Box>
        <Box flex={4} textAlign={'center'} h={'100%'} data-testid="price-points-box-24">
          {sttModelList.map((item) => (
            <Flex key={item.model} py={4} data-testid="price-points-flex-5">
              <Box flex={'1 0 0'} data-testid="price-points-box-25">
                {item.name}
              </Box>
              <Box flex={'1 0 0'} data-testid="price-points-box-26">
                {item.charsPointsPrice +
                  t('common:support.wallet.subscription.point') +
                  ' / 60' +
                  t('common:unit.seconds')}
              </Box>
            </Flex>
          ))}
        </Box>
      </Box>
    </Grid>
  );
};
