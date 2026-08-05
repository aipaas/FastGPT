import { useSystemStore } from '@/web/common/system/useSystemStore';
import { Flex, Table, Thead, Tbody, Tr, Th, Td, TableContainer } from '@chakra-ui/react';
import {
  DatasetSearchModeEnum,
  DatasetSearchModeMap
} from '@fastgpt/global/core/dataset/constants';
import { useTranslation } from 'next-i18next';
import React, { useEffect, useMemo } from 'react';
import MyIcon from '@fastgpt/web/components/common/Icon';
import { getWebLLMModel } from '@/web/common/system/utils';

const SearchParamsTip = ({
  searchMode,
  similarity = 0,
  limit = 5000,
  responseEmptyText,
  usingReRank = false,
  usingExtensionQuery,
  queryExtensionModel,
  hasDatabaseKnowledge = false,
  hasOtherKnowledge = true,
  generateSqlModelId
}: {
  searchMode: `${DatasetSearchModeEnum}`;
  similarity?: number;
  limit?: number;
  responseEmptyText?: string;
  usingReRank?: boolean;
  usingExtensionQuery?: boolean;
  queryExtensionModel?: string;
  hasDatabaseKnowledge?: boolean;
  hasOtherKnowledge?: boolean;
  generateSqlModelId?: string;
}) => {
  const { t } = useTranslation();
  const { reRankModelList } = useSystemStore();

  const hasReRankModel = reRankModelList.length > 0;
  const hasEmptyResponseMode = responseEmptyText !== undefined;
  const hasSimilarityMode = usingReRank || searchMode === DatasetSearchModeEnum.embedding;

  const extensionModelName = useMemo(
    () => (usingExtensionQuery ? getWebLLMModel(queryExtensionModel)?.name : ''),
    [usingExtensionQuery, queryExtensionModel]
  );

  const onlyDatabase = useMemo(
    () => hasDatabaseKnowledge && !hasOtherKnowledge,
    [hasDatabaseKnowledge, hasOtherKnowledge]
  );

  return (
    <TableContainer
      bg={'primary.50'}
      borderRadius={'lg'}
      borderWidth={'1px'}
      borderColor={'primary.1'}
      sx={{
        '&::-webkit-scrollbar': {
          height: '6px',
          borderRadius: '4px'
        },
        '&::-webkit-scrollbar-thumb': {
          backgroundColor: 'myGray.250 !important',
          '&:hover': {
            backgroundColor: 'myGray.300 !important'
          }
        }
      }}
      data-testid="core-dataset-search-params-tip-table-container-1"
    >
      <Table
        fontSize={'xs'}
        overflow={'overlay'}
        sx={{ 'th, td': { textAlign: 'center' } }}
        data-testid="core-dataset-search-params-tip-table-1"
      >
        <Thead data-testid="core-dataset-search-params-tip-thead-1">
          <Tr bg={'transparent !important'} data-testid="core-dataset-search-params-tip-tr-1">
            {!onlyDatabase && (
              <>
                <Th fontSize={'mini'} data-testid="core-dataset-search-params-tip-th-1">
                  {t('common:core.dataset.search.search mode')}
                </Th>
                <Th fontSize={'mini'} data-testid="core-dataset-search-params-tip-th-2">
                  {t('common:max_quote_tokens')}
                </Th>
                <Th fontSize={'mini'} data-testid="core-dataset-search-params-tip-th-3">
                  {t('common:min_similarity')}
                </Th>
                {hasReRankModel && (
                  <Th fontSize={'mini'} data-testid="core-dataset-search-params-tip-th-4">
                    {t('common:core.dataset.search.ReRank')}
                  </Th>
                )}
                <Th fontSize={'mini'} data-testid="core-dataset-search-params-tip-th-5">
                  {t('common:core.module.template.Query extension')}
                </Th>
                {hasEmptyResponseMode && (
                  <Th fontSize={'mini'} data-testid="core-dataset-search-params-tip-th-6">
                    {t('common:core.dataset.search.Empty result response')}
                  </Th>
                )}
              </>
            )}
            {hasDatabaseKnowledge && (
              <Th fontSize={'mini'} data-testid="core-dataset-search-params-tip-th-7">
                {t('common:core.dataset.search.Database search')}
              </Th>
            )}
          </Tr>
        </Thead>
        <Tbody data-testid="core-dataset-search-params-tip-tbody-1">
          <Tr color={'myGray.800'} data-testid="core-dataset-search-params-tip-tr-2">
            {!onlyDatabase && (
              <>
                <Td pt={0} pb={2} data-testid="core-dataset-search-params-tip-td-1">
                  {t(DatasetSearchModeMap[searchMode]?.title as any)}
                </Td>
                <Td pt={0} pb={2} data-testid="core-dataset-search-params-tip-td-2">
                  {limit}
                </Td>
                <Td pt={0} pb={2} data-testid="core-dataset-search-params-tip-td-3">
                  {hasSimilarityMode ? similarity : t('common:core.dataset.search.Nonsupport')}
                </Td>
                {hasReRankModel && (
                  <Td pt={0} pb={2} data-testid="core-dataset-search-params-tip-td-4">
                    {usingReRank ? (
                      <MyIcon
                        name={'check'}
                        w={'14px'}
                        data-testid="core-dataset-search-params-tip-icon-1"
                      />
                    ) : (
                      <MyIcon
                        name={'close'}
                        w={'14px'}
                        data-testid="core-dataset-search-params-tip-icon-2"
                      />
                    )}
                  </Td>
                )}
                <Td
                  pt={0}
                  pb={2}
                  fontSize={'mini'}
                  data-testid="core-dataset-search-params-tip-td-5"
                >
                  {extensionModelName ? (
                    extensionModelName
                  ) : (
                    <MyIcon
                      name={'close'}
                      w={'14px'}
                      data-testid="core-dataset-search-params-tip-icon-3"
                    />
                  )}
                </Td>
                {hasEmptyResponseMode && (
                  <Th data-testid="core-dataset-search-params-tip-th-8">
                    {responseEmptyText !== '' ? (
                      <MyIcon
                        name={'check'}
                        w={'14px'}
                        data-testid="core-dataset-search-params-tip-icon-4"
                      />
                    ) : (
                      <MyIcon
                        name={'close'}
                        w={'14px'}
                        data-testid="core-dataset-search-params-tip-icon-5"
                      />
                    )}
                  </Th>
                )}
              </>
            )}
            {hasDatabaseKnowledge && (
              <Td pt={0} pb={2} data-testid="core-dataset-search-params-tip-td-6">
                {getWebLLMModel(generateSqlModelId)?.name || '-'}
              </Td>
            )}
          </Tr>
        </Tbody>
      </Table>
    </TableContainer>
  );
};

export default React.memo(SearchParamsTip);
