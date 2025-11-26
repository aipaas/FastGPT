import { Box, Flex, HStack, Text } from '@chakra-ui/react';
import { type SearchDataResponseItemType } from '@fastgpt/global/core/dataset/type';
import { getSourceNameIcon } from '@fastgpt/global/core/dataset/utils';
import MyIcon from '@fastgpt/web/components/common/Icon';
import { useRouter } from 'next/router';
import { useTranslation } from 'next-i18next';
import { useRequest2 } from '@fastgpt/web/hooks/useRequest';
import { useMemo } from 'react';
import { getDatasetDataPermission } from '@/web/core/dataset/api';
import { type GetCollectionQuoteDataProps } from '@/web/core/chat/context/chatItemContext';
import { useUserStore } from '@/web/support/user/useUserStore';
import { getSqlQuote } from '@/web/core/chat/api';
import MyIconButton from '@fastgpt/web/components/common/Icon/button';
import MyBox from '@fastgpt/web/components/common/MyBox';

const DatabaseQuoteItem = ({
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

  const { datasetId, chatItemDataId, sourceId, sourceName } = metadata;

  // Get dataset permission
  const { data: datasetData } = useRequest2(async () => await getDatasetDataPermission(datasetId), {
    manual: !userInfo || !datasetId,
    refreshDeps: [datasetId, userInfo]
  });

  // Get SQL quote data
  const sqlQuoteParams = useMemo(
    () => ({
      datasetId,
      chatItemDataId,
      chatId: metadata.chatId,
      appId: metadata.appId,
      ...metadata.outLinkAuthData
    }),
    [datasetId, chatItemDataId, metadata.appId, metadata.chatId, metadata.outLinkAuthData]
  );

  const { data: sqlQuoteData, loading: isSqlLoading } = useRequest2(
    () => getSqlQuote(sqlQuoteParams),
    {
      manual: !datasetId || !chatItemDataId,
      refreshDeps: [sqlQuoteParams]
    }
  );

  return (
    <MyBox display={'flex'} flexDirection={'column'} h={'full'} isLoading={isSqlLoading}>
      {/* title */}
      <Box borderBottom={'1px solid'} borderBottomColor={'myGray.150'} px={3} py={2}>
        {/* name */}
        <HStack>
          <Flex alignItems={'center'} flex={'1 0 0'} w={0} h="32px">
            <MyIcon
              name={getSourceNameIcon({ sourceId, sourceName }) as any}
              w={['1rem', '1.25rem']}
              color={'primary.600'}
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
                    router.push(`/dataset/detail?datasetId=${datasetId}`);
                  }
                })}
            >
              {sourceName || t('common:unknow_source')}
            </Box>
          </Flex>
          <MyIconButton
            icon={'common/closeLight'}
            size={'1.25rem'}
            color={'myGray.900'}
            onClick={onClose}
          />
        </HStack>
      </Box>
      {/* quote list */}
      {sqlQuoteData || isSqlLoading ? (
        <Box flex={'1 0 0'} mt={2} px={5} py={1}>
          {sqlQuoteData && (
            <Box py={2} color={'myGray.600'}>
              <Box>
                <Text mb={2} fontWeight={600} fontSize={'1.5rem'}>
                  {t('common:database_sql_query')}
                </Text>
                <Text whiteSpace={'pre-wrap'} wordBreak={'break-all'}>
                  {sqlQuoteData.q || '-'}
                </Text>
              </Box>
              <Box mt={4}>
                <Text mb={2} fontWeight={600} fontSize={'1.5rem'}>
                  {t('common:search_result')}
                </Text>
                <Text whiteSpace={'pre-wrap'} wordBreak={'break-all'}>
                  {sqlQuoteData.a || '-'}
                </Text>
              </Box>
            </Box>
          )}
        </Box>
      ) : (
        <Flex
          flex={'1 0 0'}
          flexDirection={'column'}
          gap={1}
          justifyContent={'center'}
          alignItems={'center'}
        >
          <Box border={'1px dashed'} borderColor={'myGray.400'} p={2} borderRadius={'full'}>
            <MyIcon name="common/fileNotFound" />
          </Box>
          <Box fontSize={'sm'} color={'myGray.500'}>
            {t('chat:chat.quote.No Data')}
          </Box>
        </Flex>
      )}
    </MyBox>
  );
};

export default DatabaseQuoteItem;
