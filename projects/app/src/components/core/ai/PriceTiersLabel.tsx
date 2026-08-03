import React, { useMemo } from 'react';
import { Box, Flex, Table, Tbody, Td, Th, Thead, Tr } from '@chakra-ui/react';
import { useTranslation } from 'next-i18next';
import type { ModelPriceTierType, PriceType } from '@fastgpt/global/core/ai/model.schema';
import MyTooltip from '@fastgpt/web/components/common/MyTooltip';

const getTierLowerBoundLabel = (tier: ModelPriceTierType) => String(tier.minInputTokens ?? 0);

const formatPriceSummary = ({
  tiers,
  priceKey,
  unitLabel
}: {
  tiers: ModelPriceTierType[];
  priceKey: 'inputPrice' | 'outputPrice';
  unitLabel: string;
}) => {
  const prices = tiers.map((tier) => tier[priceKey] ?? 0);
  const minPrice = Math.min(...prices);
  const maxPrice = Math.max(...prices);
  const compactUnitLabel = unitLabel.replace(/\s*\/\s*/g, '/').trim();

  if (tiers.length === 1) {
    return (
      <Box data-testid="core-ai-price-tiers-label-box-1">
        <Box as="span" fontWeight={'bold'} data-testid="core-ai-price-tiers-label-box-2">
          {prices[0]}
        </Box>
        {` ${compactUnitLabel}`}
      </Box>
    );
  }

  return (
    <Box
      sx={{
        textDecorationLine: 'underline',
        textDecorationStyle: 'dotted',
        textDecorationSkipInk: 'none',
        textDecorationThickness: 'auto',
        textUnderlineOffset: 'auto',
        textUnderlinePosition: 'from-font'
      }}
      data-testid="core-ai-price-tiers-label-box-3"
    >
      <Box as="span" fontWeight={'bold'} data-testid="core-ai-price-tiers-label-box-4">
        {`${minPrice}~${maxPrice}`}
      </Box>
      {` ${compactUnitLabel}`}
    </Box>
  );
};

const PriceTiersLabel = ({ config, unitLabel }: { config: PriceType; unitLabel: string }) => {
  const { t } = useTranslation();
  const tiers = useMemo(() => config.priceTiers || [], [config]);

  if (tiers.length === 0) {
    return <Box data-testid="core-ai-price-tiers-label-box-5">-</Box>;
  }

  return (
    <MyTooltip
      label={
        tiers.length > 1 ? (
          <Box
            p={2}
            sx={{
              '&, & *': {
                fontSize: '12px'
              }
            }}
            data-testid="core-ai-price-tiers-label-box-6"
          >
            <Box
              borderRadius={'md'}
              overflow={'hidden'}
              border={'base'}
              data-testid="core-ai-price-tiers-label-box-7"
            >
              <Table
                size={'sm'}
                boxShadow={'none'}
                sx={{
                  tableLayout: 'fixed',
                  th: {
                    borderBottom: 'none',
                    verticalAlign: 'middle'
                  },
                  td: {
                    borderBottom: 'none',
                    verticalAlign: 'middle'
                  }
                }}
                data-testid="core-ai-price-tiers-label-table-1"
              >
                <Thead data-testid="core-ai-price-tiers-label-thead-1">
                  <Tr bg={'#F8FAFC'} data-testid="core-ai-price-tiers-label-tr-1">
                    <Th
                      textTransform={'none'}
                      w={'210px'}
                      py={2}
                      textAlign={'center'}
                      borderRight={'1px solid'}
                      borderColor={'myGray.200'}
                      whiteSpace={'nowrap'}
                      data-testid="core-ai-price-tiers-label-th-1"
                    >
                      {t('common:model.price_tier_range')}
                    </Th>
                    <Th
                      textTransform={'none'}
                      p={2}
                      py={2}
                      textAlign={'center'}
                      borderRight={'1px solid'}
                      borderColor={'myGray.200'}
                      whiteSpace={'nowrap'}
                      data-testid="core-ai-price-tiers-label-th-2"
                    >
                      {t('common:model.input_price')}
                    </Th>
                    <Th
                      textTransform={'none'}
                      p={2}
                      py={2}
                      textAlign={'center'}
                      borderColor={'myGray.200'}
                      whiteSpace={'nowrap'}
                      data-testid="core-ai-price-tiers-label-th-3"
                    >
                      {t('common:model.output_price')}
                    </Th>
                  </Tr>
                </Thead>
                <Tbody data-testid="core-ai-price-tiers-label-tbody-1">
                  {tiers.map((tier, index) => (
                    <Tr
                      key={`${tier.minInputTokens ?? 1}-${tier.maxInputTokens ?? 'open'}-${index}`}
                      data-testid="core-ai-price-tiers-label-tr-2"
                    >
                      <Td
                        px={3}
                        py={2}
                        color={'myGray.700'}
                        borderTop={'1px solid'}
                        borderRight={'1px solid'}
                        borderColor={'myGray.200'}
                        whiteSpace={'nowrap'}
                        data-testid="core-ai-price-tiers-label-td-1"
                      >
                        <Flex
                          gap={1}
                          alignItems={'center'}
                          justifyContent={'center'}
                          color={'myGray.700'}
                          whiteSpace={'nowrap'}
                          data-testid="core-ai-price-tiers-label-flex-1"
                        >
                          <Box data-testid="core-ai-price-tiers-label-box-8">{`${getTierLowerBoundLabel(tier)} < `}</Box>
                          <Box data-testid="core-ai-price-tiers-label-box-9">
                            {t('common:Input')}
                          </Box>
                          {typeof tier.maxInputTokens === 'number' ? (
                            <Box data-testid="core-ai-price-tiers-label-box-10">{` <= ${tier.maxInputTokens}`}</Box>
                          ) : null}
                        </Flex>
                      </Td>
                      <Td
                        px={3}
                        py={2}
                        textAlign={'center'}
                        borderTop={'1px solid'}
                        borderRight={'1px solid'}
                        borderColor={'myGray.200'}
                        whiteSpace={'nowrap'}
                        data-testid="core-ai-price-tiers-label-td-2"
                      >
                        {`${tier.inputPrice} ${t('common:support.wallet.subscription.point')}`}
                      </Td>
                      <Td
                        px={3}
                        py={2}
                        textAlign={'center'}
                        borderTop={'1px solid'}
                        borderColor={'myGray.200'}
                        whiteSpace={'nowrap'}
                        data-testid="core-ai-price-tiers-label-td-3"
                      >
                        {`${tier.outputPrice} ${t('common:support.wallet.subscription.point')}`}
                      </Td>
                    </Tr>
                  ))}
                </Tbody>
              </Table>
            </Box>
          </Box>
        ) : null
      }
      px={0}
      py={0}
      maxW={'420px'}
    >
      <Box cursor={'default'} data-testid="core-ai-price-tiers-label-box-11">
        <Flex
          fontSize={'sm'}
          color={'myGray.700'}
          lineHeight={1.5}
          gap={0.5}
          data-testid="core-ai-price-tiers-label-flex-2"
        >
          <Box data-testid="core-ai-price-tiers-label-box-12">{t('common:Input')}:</Box>
          {formatPriceSummary({
            tiers,
            priceKey: 'inputPrice',
            unitLabel
          })}
        </Flex>
        <Flex
          fontSize={'sm'}
          color={'myGray.700'}
          lineHeight={1.5}
          gap={0.5}
          data-testid="core-ai-price-tiers-label-flex-3"
        >
          <Box data-testid="core-ai-price-tiers-label-box-13">{t('common:Output')}:</Box>
          {formatPriceSummary({
            tiers,
            priceKey: 'outputPrice',
            unitLabel
          })}
        </Flex>
      </Box>
    </MyTooltip>
  );
};

export default React.memo(PriceTiersLabel);
