/**
 * @file - 文件数据详情组件
 * 用于展示文件数据库类型知识库的数据详情，包括表格形式的数据展示和右侧信息面板
 */
import React, { useMemo } from 'react';
import {
  Box,
  Flex,
  TableContainer,
  Table,
  Thead,
  Tbody,
  Tr,
  Th,
  Td,
  Text,
  IconButton
} from '@chakra-ui/react';
import { getStructureCollectionPreview, getDatasetCollectionById } from '@/web/core/dataset/api';
import { useTranslation } from 'next-i18next';
import { useRouter } from 'next/router';
import MyIcon from '@fastgpt/web/components/common/Icon';
import EmptyTip from '@fastgpt/web/components/common/EmptyTip';
import MyBox from '@fastgpt/web/components/common/MyBox';
import { useRequest } from '@fastgpt/web/hooks/useRequest';
import MyTooltip from '@fastgpt/web/components/common/MyTooltip';
import { TabEnum } from './NavBar';

const FileDataCard = () => {
  const router = useRouter();

  const { collectionId = '', datasetId = '' } = router.query as {
    collectionId: string;
    datasetId: string;
  };

  const { t } = useTranslation();

  // Get collection info
  const { data: collection } = useRequest(() => getDatasetCollectionById(collectionId), {
    refreshDeps: [collectionId],
    manual: false,
    onError: () => {
      router.replace({
        query: {
          datasetId
        }
      });
    }
  });

  // 获取预览数据
  const { data: previewData, loading: isLoading } = useRequest(
    () => getStructureCollectionPreview({ collectionId }),
    {
      refreshDeps: [collectionId],
      manual: false,
      onError: () => {
        router.replace({
          query: {
            datasetId
          }
        });
      }
    }
  );

  // 处理预览数据
  const tableData = useMemo(() => {
    if (!previewData?.cols || !previewData?.data) {
      return { cols: [], rows: [], totalRows: 0, totalCols: 0 };
    }

    const cols = previewData.cols;
    const rows = previewData.data;

    // 只显示前20行
    return {
      cols,
      rows: rows.slice(0, 20),
      totalCols: previewData.columnCount,
      totalRows: previewData.rowCount
    };
  }, [previewData]);

  return (
    <MyBox
      py={[1, 0]}
      h={'100%'}
      isLoading={isLoading}
      data-testid="dataset-detail-file-data-card-box-1"
    >
      <Flex
        flexDirection={'column'}
        h={'100%'}
        p={4}
        data-testid="dataset-detail-file-data-card-flex-1"
      >
        {/* Back Button */}
        <Flex
          alignItems={'center'}
          cursor={'pointer'}
          py={'0.38rem'}
          pr={2}
          ml={0}
          borderRadius={'md'}
          _hover={{ bg: 'myGray.05' }}
          fontSize={'sm'}
          fontWeight={500}
          w={'fit-content'}
          flexShrink={0}
          onClick={() => {
            router.replace({
              query: {
                datasetId: router.query.datasetId,
                parentId: router.query.parentId,
                currentTab: TabEnum.collectionCard
              }
            });
          }}
          data-testid="dataset-detail-file-data-card-flex-2"
        >
          <IconButton
            p={2}
            mr={2}
            border={'1px solid'}
            borderColor={'myGray.200'}
            boxShadow={'1'}
            icon={
              <MyIcon
                name={'common/arrowLeft'}
                w={'16px'}
                color={'myGray.500'}
                data-testid="dataset-detail-file-data-card-icon-1"
              />
            }
            bg={'white'}
            size={'xsSquare'}
            borderRadius={'50%'}
            aria-label={''}
            _hover={'none'}
          />
          <Box
            fontWeight={500}
            color={'myGray.600'}
            fontSize={'sm'}
            data-testid="dataset-detail-file-data-card-box-1-1"
          >
            {collection?.sourceName || ''}
          </Box>
        </Flex>

        <Flex alignItems={'center'} data-testid="dataset-detail-file-data-card-flex-3">
          <Flex
            alignItems={'center'}
            color={'myGray.500'}
            data-testid="dataset-detail-file-data-card-flex-4"
          >
            <MyIcon
              name="common/list"
              mr={2}
              w={'18px'}
              data-testid="dataset-detail-file-data-card-commonlist-icon"
            />
            <Box
              as={'span'}
              fontSize={['sm', '14px']}
              fontWeight={'500'}
              py={4}
              data-testid="dataset-detail-file-data-card-box-2"
            >
              {t('dataset:file_data_preview_info', {
                rows: tableData.totalRows,
                cols: tableData.totalCols
              })}
            </Box>
          </Flex>
          <Box flex={1} mr={1} data-testid="dataset-detail-file-data-card-box-3" />
        </Flex>
        <TableContainer
          overflowY={'auto'}
          fontSize={'sm'}
          flex={'1 0 0'}
          h={0}
          data-testid="dataset-detail-file-data-card-table-container-1"
        >
          <Table
            variant={'simple'}
            draggable={false}
            sx={{ tableLayout: 'fixed', width: '100%' }}
            data-testid="dataset-detail-file-data-card-table-1"
          >
            <Thead draggable={false} data-testid="dataset-detail-file-data-card-thead-1">
              <Tr color={'myGray.600'} data-testid="dataset-detail-file-data-card-tr-1">
                {tableData.cols.map((col: string, index: number) => (
                  <Th
                    bg="myGray.100"
                    borderLeftRadius={index === 0 ? 'md' : ''}
                    borderRightRadius={index === tableData.cols.length - 1 ? 'md' : ''}
                    key={index}
                    w={`${100 / tableData.cols.length}%`}
                    data-testid="dataset-detail-file-data-card-th-1"
                  >
                    <MyTooltip
                      label={col || ''}
                      shouldWrapChildren={false}
                      data-testid="dataset-detail-file-data-card-tooltip-1"
                    >
                      <Text
                        className={'textEllipsis'}
                        data-testid="dataset-detail-file-data-card-text-1"
                      >
                        {col}
                      </Text>
                    </MyTooltip>
                  </Th>
                ))}
              </Tr>
            </Thead>
            <Tbody data-testid="dataset-detail-file-data-card-tbody-1">
              {tableData.rows.map((row: any[], rowIndex: number) => (
                <Tr
                  key={rowIndex}
                  _hover={{ bg: 'myGray.50' }}
                  data-testid="dataset-detail-file-data-card-tr-2"
                >
                  {row.map((cell: any, cellIndex: number) => (
                    <Td key={cellIndex} py={4} data-testid="dataset-detail-file-data-card-td-1">
                      <MyTooltip
                        label={cell || ''}
                        shouldWrapChildren={false}
                        data-testid="dataset-detail-file-data-card-tooltip-2"
                      >
                        <Text
                          className={'textEllipsis'}
                          data-testid="dataset-detail-file-data-card-text-2"
                        >
                          {cell || '-'}
                        </Text>
                      </MyTooltip>
                    </Td>
                  ))}
                </Tr>
              ))}
            </Tbody>
          </Table>
          {!isLoading && tableData.cols.length === 0 && (
            <EmptyTip
              text={t('common:core.dataset.data.Empty Tip')}
              data-testid="dataset-detail-file-data-card-empty-tip-1"
            />
          )}
        </TableContainer>
      </Flex>
    </MyBox>
  );
};

export default React.memo(FileDataCard);
