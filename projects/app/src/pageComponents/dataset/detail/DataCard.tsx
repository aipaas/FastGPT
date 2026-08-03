import React, { useState, useMemo } from 'react';
import { Box, Card, IconButton, Flex, Button, useTheme, Image } from '@chakra-ui/react';
import { getDatasetCollectionById } from '@/web/core/dataset/api/collection';
import { getDatasetDataList, delOneDatasetDataById } from '@/web/core/dataset/api/data';
import { useToast } from '@fastgpt/web/hooks/useToast';
import { getErrText } from '@fastgpt/global/common/error/utils';
import { useTranslation } from 'next-i18next';
import { useRouter } from 'next/router';
import MyIcon from '@fastgpt/web/components/common/Icon';
import MyInput from '@/components/MyInput';
import InputDataModal from './InputDataModal';
import RawSourceBox from '@/components/core/dataset/RawSourceBox';
import { getCollectionSourceData } from '@fastgpt/global/core/dataset/collection/utils';
import EmptyTip from '@fastgpt/web/components/common/EmptyTip';
import { DatasetPageContext } from '@/web/core/dataset/context/datasetPageContext';
import { useContextSelector } from 'use-context-selector';
import MyTag from '@fastgpt/web/components/common/Tag/index';
import MyBox from '@fastgpt/web/components/common/MyBox';
import { useSystem } from '@fastgpt/web/hooks/useSystem';
import TagsPopOver from './CollectionCard/TagsPopOver';
import { useSystemStore } from '@/web/common/system/useSystemStore';
import MyDivider from '@fastgpt/web/components/common/MyDivider';
import Markdown from '@/components/Markdown';
import { useBoolean, useMemoizedFn } from 'ahooks';
import { useScrollPagination } from '@fastgpt/web/hooks/useScrollPagination';
import { TabEnum } from './NavBar';
import {
  DatasetCollectionTypeEnum,
  ImportDataSourceEnum
} from '@fastgpt/global/core/dataset/constants';
import { useRequest } from '@fastgpt/web/hooks/useRequest';
import TrainingStates from './CollectionCard/TrainingStates';
import { getTextValidLength } from '@fastgpt/global/common/string/utils';
import PopoverConfirm from '@fastgpt/web/components/common/MyPopover/PopoverConfirm';
import { formatFileSize } from '@fastgpt/global/common/file/tools';
import MyImage from '@fastgpt/web/components/common/Image/MyImage';
import dynamic from 'next/dynamic';
import { downloadFetch } from '@/web/common/system/utils';

const InsertImagesModal = dynamic(() => import('./data/InsertImageModal'), {
  ssr: false
});

const DataCard = () => {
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

  const scrollParams = useMemo(
    () => ({
      collectionId,
      searchText
    }),
    [collectionId, searchText]
  );
  const EmptyTipDom = useMemo(
    () => (
      <EmptyTip
        text={t('common:core.dataset.data.Empty Tip')}
        data-testid="dataset-detail-data-card-empty-tip-1"
      />
    ),
    [t]
  );
  const {
    data: datasetDataList,
    ScrollData,
    total,
    refreshList,
    setData: setDatasetDataList
  } = useScrollPagination(getDatasetDataList, {
    pageSize: 15,
    params: scrollParams,
    refreshDeps: [searchText, collectionId],
    EmptyTip: EmptyTipDom
  });

  const [editDataId, setEditDataId] = useState<string>();

  // Get collection info
  const { data: collection, runAsync: reloadCollection } = useRequest(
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

  const [
    isInsertImagesModalOpen,
    { setTrue: openInsertImagesModal, setFalse: closeInsertImagesModal }
  ] = useBoolean();
  const isImageCollection = collection?.type === DatasetCollectionTypeEnum.images;

  const onDeleteOneData = useMemoizedFn(async (dataId: string) => {
    try {
      await delOneDatasetDataById(dataId);
      setDatasetDataList((prev) => {
        return prev.filter((data) => data._id !== dataId);
      });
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

  const { runAsync: onExportAllChunks, loading: isExportChunksLoading } = useRequest(
    async (collectionId: string) => {
      await downloadFetch({
        url: '/api/core/dataset/collection/export',
        filename: `${collection?.name}.csv`,
        body: {
          collectionId
        }
      });
    },
    {
      manual: true
    }
  );

  return (
    <MyBox py={[1, 0]} h={'100%'} data-testid="dataset-detail-data-card-box-1">
      <Flex flexDirection={'column'} h={'100%'} data-testid="dataset-detail-data-card-flex-1">
        {/* Header */}
        <Flex alignItems={'center'} px={6} data-testid="dataset-detail-data-card-flex-2">
          <Box
            flex={'1 0 0'}
            mr={[3, 5]}
            alignItems={'center'}
            data-testid="dataset-detail-data-card-box-1-1"
          >
            <Box
              className="textEllipsis"
              alignItems={'center'}
              gap={2}
              display={isPc ? 'flex' : ''}
              data-testid="dataset-detail-data-card-box-2"
            >
              {collection?._id && (
                <RawSourceBox
                  collectionType={collection.type}
                  collectionId={collection._id}
                  {...getCollectionSourceData(collection)}
                  fontSize={['sm', 'md']}
                  color={'black'}
                  textDecoration={'none'}
                  data-testid="dataset-detail-data-card-rawsourcebox-box-1"
                />
              )}
            </Box>
            {feConfigs?.isPlus && !!collection?.tags?.length && (
              <TagsPopOver
                currentCollection={collection}
                data-testid="dataset-detail-data-card-tagspopover-popover-1"
              />
            )}
          </Box>

          <Button
            variant={'whitePrimary'}
            size={['sm', 'md']}
            isDisabled={!collection}
            isLoading={isExportChunksLoading}
            onClick={() => {
              onExportAllChunks(collection?._id!);
            }}
            data-testid="dataset-detail-data-card-btn-1"
          >
            {t('dataset:collection.export_all_chunks')}
          </Button>

          {datasetDetail.type !== 'websiteDataset' &&
            !!collection?.chunkSize &&
            collection.permission?.hasWritePer && (
              <Button
                ml={2}
                variant={'whitePrimary'}
                size={['sm', 'md']}
                onClick={() => {
                  router.push({
                    query: {
                      datasetId,
                      currentTab: TabEnum.import,
                      source: ImportDataSourceEnum.reTraining,
                      collectionId
                    }
                  });
                }}
                data-testid="dataset-detail-data-card-btn-2"
              >
                {t('dataset:retain_collection')}
              </Button>
            )}
          {canWrite && !isImageCollection && (
            <Button
              ml={2}
              variant={'whitePrimary'}
              size={['sm', 'md']}
              isDisabled={!collection}
              onClick={() => {
                setEditDataId('');
              }}
              data-testid="dataset-detail-data-card-btn-3"
            >
              {t('common:dataset.Insert Data')}
            </Button>
          )}
          {canWrite && isImageCollection && (
            <Button
              ml={2}
              variant={'whitePrimary'}
              size={['sm', 'md']}
              isDisabled={!collection}
              onClick={openInsertImagesModal}
              data-testid="dataset-detail-data-card-open-insert-images-moda-btn"
            >
              {t('dataset:insert_images')}
            </Button>
          )}
        </Flex>
        <Box
          justifyContent={'center'}
          px={6}
          pos={'relative'}
          w={'100%'}
          data-testid="dataset-detail-data-card-box-3"
        >
          <MyDivider my={'17px'} w={'100%'} data-testid="dataset-detail-data-card-divider-1" />
        </Box>
        <Flex alignItems={'center'} px={6} pb={4} data-testid="dataset-detail-data-card-flex-3">
          <Flex
            alignItems={'center'}
            color={'myGray.500'}
            data-testid="dataset-detail-data-card-flex-4"
          >
            <MyIcon
              name="common/list"
              mr={2}
              w={'18px'}
              data-testid="dataset-detail-data-card-commonlist-icon"
            />
            <Box
              as={'span'}
              fontSize={['sm', '14px']}
              fontWeight={'500'}
              data-testid="dataset-detail-data-card-box-4"
            >
              {t('dataset:data_amount', {
                dataAmount: total,
                indexAmount: collection?.indexAmount ?? '-'
              })}
            </Box>
            {!!collection?.errorCount && (
              <MyTag
                colorSchema={'red'}
                type={'fill'}
                cursor={'pointer'}
                rounded={'full'}
                ml={2}
                onClick={() => {
                  setErrorModalId(collection._id);
                }}
                data-testid="dataset-detail-data-card-tag-1"
              >
                <Flex
                  fontWeight={'medium'}
                  alignItems={'center'}
                  gap={1}
                  data-testid="dataset-detail-data-card-flex-5"
                >
                  {t('dataset:data_error_amount', {
                    errorAmount: collection?.errorCount
                  })}
                  <MyIcon
                    name={'common/maximize'}
                    w={'11px'}
                    data-testid="dataset-detail-data-card-icon-1"
                  />
                </Flex>
              </MyTag>
            )}
          </Flex>
          <Box flex={1} mr={1} data-testid="dataset-detail-data-card-box-5" />
          <MyInput
            leftIcon={
              <MyIcon
                name="common/searchLight"
                position={'absolute'}
                w={'14px'}
                color={'myGray.600'}
                data-testid="dataset-detail-data-card-commonsearch-light-icon"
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
        {/* data */}
        <ScrollData px={5} pb={5} data-testid="dataset-detail-data-card-scroll-data-1">
          <Flex flexDir={'column'} gap={2} data-testid="dataset-detail-data-card-flex-6">
            {datasetDataList.map((item, index) => (
              <Card
                key={item._id}
                cursor={'pointer'}
                p={3}
                userSelect={'none'}
                boxShadow={'none'}
                bg={index % 2 === 1 ? 'myGray.50' : 'blue.50'}
                border={'sm'}
                position={'relative'}
                overflow={'hidden'}
                _hover={{
                  borderColor: 'blue.600',
                  boxShadow: 'lg',
                  '& .header': { visibility: 'visible' },
                  '& .footer': { visibility: 'visible' },
                  bg: index % 2 === 1 ? 'myGray.200' : 'blue.100'
                }}
                onClick={(e) => {
                  e.stopPropagation();
                  setEditDataId(item._id);
                }}
                data-testid="dataset-detail-data-card-card-1"
              >
                {/* Data tag */}
                <Flex
                  position={'absolute'}
                  zIndex={1}
                  alignItems={'center'}
                  visibility={'hidden'}
                  className="header"
                  data-testid="dataset-detail-data-card-flex-7"
                >
                  <MyTag
                    px={2}
                    type="borderFill"
                    borderRadius={'sm'}
                    border={'1px'}
                    color={'myGray.200'}
                    bg={'white'}
                    fontWeight={'500'}
                    data-testid="dataset-detail-data-card-tag-2"
                  >
                    <Box color={'blue.600'} data-testid="dataset-detail-data-card-box-6">
                      #{item.chunkIndex ?? '-'}{' '}
                    </Box>
                    <Box
                      ml={1.5}
                      className={'textEllipsis'}
                      fontSize={'mini'}
                      textAlign={'right'}
                      color={'myGray.500'}
                      data-testid="dataset-detail-data-card-box-7"
                    >
                      ID:{item._id}
                    </Box>
                  </MyTag>
                </Flex>

                {/* Data content */}
                {item.imagePreviewUrl ? (
                  <Box
                    display={['block', 'flex']}
                    alignItems={'center'}
                    gap={[3, 6]}
                    data-testid="dataset-detail-data-card-box-8"
                  >
                    <Box flex="1 0 0" data-testid="dataset-detail-data-card-box-9">
                      <MyImage
                        src={item.imagePreviewUrl}
                        alt={''}
                        w={'100%'}
                        h="100%"
                        maxH={'300px'}
                        objectFit="contain"
                        data-testid="dataset-detail-data-card-image-1"
                      />
                    </Box>
                    <Box
                      flex="1 0 0"
                      maxH={'300px'}
                      overflow={'hidden'}
                      fontSize="sm"
                      data-testid="dataset-detail-data-card-box-10"
                    >
                      <Markdown
                        source={item.q}
                        isDisabled
                        data-testid="dataset-detail-data-card-markdown-1"
                      />
                    </Box>
                  </Box>
                ) : (
                  <Box
                    wordBreak={'break-all'}
                    fontSize={'sm'}
                    data-testid="dataset-detail-data-card-box-11"
                  >
                    <Markdown
                      source={item.q}
                      isDisabled
                      data-testid="dataset-detail-data-card-markdown-2"
                    />
                    {!!item.a && (
                      <>
                        <MyDivider data-testid="dataset-detail-data-card-divider-2" />
                        <Markdown
                          source={item.a}
                          isDisabled
                          data-testid="dataset-detail-data-card-markdown-3"
                        />
                      </>
                    )}
                  </Box>
                )}

                {/* Footer */}
                <Flex
                  className="footer"
                  position={'absolute'}
                  bottom={2}
                  right={2}
                  overflow={'hidden'}
                  alignItems={'flex-end'}
                  visibility={'hidden'}
                  fontSize={'mini'}
                  data-testid="dataset-detail-data-card-flex-8"
                >
                  <Flex
                    alignItems={'center'}
                    bg={'white'}
                    color={'myGray.600'}
                    borderRadius={'sm'}
                    border={'1px'}
                    borderColor={'myGray.200'}
                    h={'24px'}
                    px={2}
                    fontSize={'mini'}
                    boxShadow={'1'}
                    py={1}
                    mr={2}
                    data-testid="dataset-detail-data-card-flex-9"
                  >
                    {item.imageSize ? (
                      <>{formatFileSize(item.imageSize)}</>
                    ) : (
                      <>
                        <MyIcon
                          bg={'white'}
                          color={'myGray.600'}
                          borderRadius={'sm'}
                          border={'1px'}
                          borderColor={'myGray.200'}
                          name="common/text/t"
                          w={'14px'}
                          mr={1}
                          data-testid="dataset-detail-data-card-commontextt-icon"
                        />
                        {getTextValidLength((item?.q || '') + (item?.a || ''))}
                      </>
                    )}
                  </Flex>

                  {canWrite && (
                    <PopoverConfirm
                      Trigger={
                        <IconButton
                          display={'flex'}
                          p={1}
                          boxShadow={'1'}
                          icon={
                            <MyIcon
                              name={'common/trash'}
                              w={'14px'}
                              data-testid="dataset-detail-data-card-icon-2"
                            />
                          }
                          variant={'whiteDanger'}
                          size={'xsSquare'}
                          aria-label={''}
                          onClick={(e) => {
                            e.stopPropagation();
                          }}
                          data-testid="dataset-detail-data-card-icon-btn-1"
                        />
                      }
                      content={t('common:dataset.Confirm to delete the data')}
                      type="delete"
                      onConfirm={() => onDeleteOneData(item._id)}
                    />
                  )}
                </Flex>
              </Card>
            ))}
          </Flex>
        </ScrollData>
      </Flex>

      {editDataId !== undefined && collection && (
        <InputDataModal
          collectionId={collection._id}
          dataId={editDataId}
          onClose={() => setEditDataId(undefined)}
          onSuccess={(data: any) => {
            if (editDataId === '') {
              refreshList();
              return;
            }
            setDatasetDataList((prev) => {
              return prev.map((item) => {
                if (item._id === editDataId) {
                  return {
                    ...item,
                    ...data
                  };
                }
                return item;
              });
            });
          }}
          data-testid="dataset-detail-data-card-inputdatamodal-modal-1"
        />
      )}
      {errorModalId && (
        <TrainingStates
          datasetId={datasetId}
          defaultTab={'errors'}
          collectionId={errorModalId}
          onClose={() => {
            setErrorModalId('');
            refreshList();
            reloadCollection();
          }}
          data-testid="dataset-detail-data-card-trainingstates-el-1"
        />
      )}
      {isInsertImagesModalOpen && (
        <InsertImagesModal
          collectionId={collectionId}
          onClose={closeInsertImagesModal}
          data-testid="dataset-detail-data-card-insertimagesmodal-modal-1"
        />
      )}
    </MyBox>
  );
};

export default React.memo(DataCard);
