import React, { useState, useMemo } from 'react';
import {
  Box,
  Card,
  Flex,
  Button,
  useTheme,
  Table,
  Thead,
  Tbody,
  Tr,
  Th,
  Td
} from '@chakra-ui/react';
import { getDatasetCollectionById, delOneDatasetDataById } from '@/web/core/dataset/api';
import { useToast } from '@fastgpt/web/hooks/useToast';
import { getErrText } from '@fastgpt/global/common/error/utils';
import { useTranslation } from 'next-i18next';
import { useRouter } from 'next/router';
import MyIcon from '@fastgpt/web/components/common/Icon';
import MyInput from '@/components/MyInput';
import RawSourceBox from '@/components/core/dataset/RawSourceBox';
import { getCollectionSourceData } from '@fastgpt/global/core/dataset/collection/utils';
import EmptyTip from '@fastgpt/web/components/common/EmptyTip';
import { DatasetPageContext } from '@/web/core/dataset/context/datasetPageContext';
import { useContextSelector } from 'use-context-selector';
import MyBox from '@fastgpt/web/components/common/MyBox';
import { useSystem } from '@fastgpt/web/hooks/useSystem';
import TagsPopOver from './CollectionCard/TagsPopOver';
import { useSystemStore } from '@/web/common/system/useSystemStore';
import MyDivider from '@fastgpt/web/components/common/MyDivider';
import { useBoolean, useMemoizedFn } from 'ahooks';
import { useScrollPagination } from '@fastgpt/web/hooks/useScrollPagination';
import { TabEnum } from './NavBar';
import {
  DatasetCollectionTypeEnum,
  ImportDataSourceEnum,
  DatasetCollectionDataProcessModeEnum
} from '@fastgpt/global/core/dataset/constants';
import { useRequest2 } from '@fastgpt/web/hooks/useRequest';
import TrainingStates from './CollectionCard/TrainingStates';
import { getTextValidLength } from '@fastgpt/global/common/string/utils';
import PopoverConfirm from '@fastgpt/web/components/common/MyPopover/PopoverConfirm';
import { formatFileSize } from '@fastgpt/global/common/file/tools';
import { formatTime2YMDHM } from '@fastgpt/global/common/string/time';

/**
 * @file - 文件数据详情组件
 * 用于展示文件数据库类型知识库的数据详情，包括表格形式的数据展示和右侧信息面板
 */
const FileDataCard = () => {
  const router = useRouter();
  const { isPc } = useSystem();
  const { feConfigs } = useSystemStore();

  const { collectionId = '' } = router.query as {
    collectionId: string;
    datasetId: string;
  };
  const datasetDetail = useContextSelector(DatasetPageContext, (v) => v.datasetDetail);
  const datasetId = useContextSelector(DatasetPageContext, (v) => v.datasetId);

  const { t } = useTranslation();
  const [searchText, setSearchText] = useState('');
  const [errorModalId, setErrorModalId] = useState('');
  const { toast } = useToast();

  // 模拟数据 - 实际应该从API获取
  const mockData = useMemo(
    () => [
      { id: '1', name: '数据项1', time: '2024-01-01 10:00:00' },
      { id: '2', name: '数据项2', time: '2024-01-01 11:00:00' },
      { id: '3', name: '数据项3', time: '2024-01-01 12:00:00' },
      { id: '4', name: '数据项4', time: '2024-01-01 13:00:00' },
      { id: '5', name: '数据项5', time: '2024-01-01 14:00:00' },
      { id: '6', name: '数据项6', time: '2024-01-01 15:00:00' },
      { id: '7', name: '数据项7', time: '2024-01-01 16:00:00' },
      { id: '8', name: '数据项8', time: '2024-01-01 17:00:00' },
      { id: '9', name: '数据项9', time: '2024-01-01 18:00:00' },
      { id: '10', name: '数据项10', time: '2024-01-01 19:00:00' },
      { id: '11', name: '数据项11', time: '2024-01-01 20:00:00' },
      { id: '12', name: '数据项12', time: '2024-01-01 21:00:00' },
      { id: '13', name: '数据项13', time: '2024-01-01 22:00:00' },
      { id: '14', name: '数据项14', time: '2024-01-01 23:00:00' },
      { id: '15', name: '数据项15', time: '2024-01-02 00:00:00' },
      { id: '16', name: '数据项16', time: '2024-01-02 01:00:00' },
      { id: '17', name: '数据项17', time: '2024-01-02 02:00:00' },
      { id: '18', name: '数据项18', time: '2024-01-02 03:00:00' },
      { id: '19', name: '数据项19', time: '2024-01-02 04:00:00' },
      { id: '20', name: '数据项20', time: '2024-01-02 05:00:00' }
    ],
    []
  );

  const filteredData = useMemo(() => {
    if (!searchText) return mockData.slice(0, 20); // 只显示前20行
    return mockData
      .filter(
        (item) =>
          item.name.toLowerCase().includes(searchText.toLowerCase()) ||
          item.time.includes(searchText)
      )
      .slice(0, 20);
  }, [mockData, searchText]);

  // Get collection info
  const { data: collection, runAsync: reloadCollection } = useRequest2(
    () => getDatasetCollectionById(collectionId),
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

  const canWrite = useMemo(() => datasetDetail.permission.hasWritePer, [datasetDetail]);

  const onDeleteOneData = useMemoizedFn(async (dataId: string) => {
    try {
      await delOneDatasetDataById(dataId);
      toast({
        title: t('common:delete_success'),
        status: 'success'
      });
    } catch (error) {
      toast({
        title: getErrText(error),
        status: 'error'
      });
    }
  });

  return (
    <MyBox py={[1, 0]} h={'100%'}>
      <Flex flexDirection={'column'} h={'100%'}>
        {/* Header */}
        <Flex alignItems={'center'} px={6}>
          <Box flex={'1 0 0'} mr={[3, 5]} alignItems={'center'}>
            <Box
              className="textEllipsis"
              alignItems={'center'}
              gap={2}
              display={isPc ? 'flex' : ''}
            >
              {collection?._id && (
                <RawSourceBox
                  collectionType={collection.type}
                  collectionId={collection._id}
                  {...getCollectionSourceData(collection)}
                  fontSize={['sm', 'md']}
                  color={'black'}
                  textDecoration={'none'}
                />
              )}
            </Box>
            {feConfigs?.isPlus && !!collection?.tags?.length && (
              <TagsPopOver currentCollection={collection} />
            )}
          </Box>
        </Flex>
        <Box justifyContent={'center'} px={6} pos={'relative'} w={'100%'}>
          <MyDivider my={'17px'} w={'100%'} />
        </Box>
        <Flex alignItems={'center'} px={6} pb={4}>
          <Flex alignItems={'center'} color={'myGray.500'}>
            <MyIcon name="common/list" mr={2} w={'18px'} />
            <Box as={'span'} fontSize={['sm', '14px']} fontWeight={'500'}>
              共 {filteredData.length} 行，2 列，仅支持预览前20行
            </Box>
          </Flex>
          <Box flex={1} mr={1} />
          <MyInput
            leftIcon={
              <MyIcon
                name="common/searchLight"
                position={'absolute'}
                w={'14px'}
                color={'myGray.600'}
              />
            }
            bg={'myGray.25'}
            borderColor={'myGray.200'}
            color={'myGray.500'}
            w={['200px', '300px']}
            placeholder={t('common:core.dataset.data.Search data placeholder')}
            value={searchText}
            onChange={(e) => {
              setSearchText(e.target.value);
            }}
          />
        </Flex>

        {/* Data Table */}
        <Box px={6} pb={5} flex={1} overflowY={'auto'}>
          {filteredData.length === 0 ? (
            <EmptyTip text={t('common:core.dataset.data.Empty Tip')} />
          ) : (
            <Table variant={'simple'} size={'sm'}>
              <Thead>
                <Tr>
                  <Th>名称</Th>
                  <Th>时间</Th>
                </Tr>
              </Thead>
              <Tbody>
                {filteredData.map((item) => (
                  <Tr key={item.id} _hover={{ bg: 'myGray.50' }}>
                    <Td>{item.name}</Td>
                    <Td>{item.time}</Td>
                  </Tr>
                ))}
              </Tbody>
            </Table>
          )}
        </Box>
      </Flex>

      {errorModalId && (
        <TrainingStates
          datasetId={datasetId}
          defaultTab={'errors'}
          collectionId={errorModalId}
          onClose={() => {
            setErrorModalId('');
            reloadCollection();
          }}
        />
      )}
    </MyBox>
  );
};

export default React.memo(FileDataCard);
