import {
  Box,
  Button,
  Flex,
  ModalBody,
  Table,
  TableContainer,
  Tbody,
  Td,
  Th,
  Thead,
  Tr
} from '@chakra-ui/react';
import MyModal from '@fastgpt/web/components/common/MyModal';
import { useTranslation } from 'next-i18next';
import MyTag from '@fastgpt/web/components/common/Tag/index';
import FillRowTabs from '@fastgpt/web/components/common/Tabs/FillRowTabs';
import { useMemo, useState } from 'react';
import { useRequest } from '@fastgpt/web/hooks/useRequest';
import { getDatasetCollectionTrainingDetail } from '@/web/core/dataset/api/collection';
import {
  getTrainingDataDetail,
  getTrainingError,
  updateTrainingData
} from '@/web/core/dataset/api/training';
import { DatasetCollectionDataProcessModeEnum } from '@fastgpt/global/core/dataset/constants';
import { TrainingModeEnum } from '@fastgpt/global/core/dataset/constants';
import MyIcon from '@fastgpt/web/components/common/Icon';
import MyTooltip from '@fastgpt/web/components/common/MyTooltip';
import { type GetTrainingDataDetailResponse } from '@fastgpt/global/openapi/core/dataset/training/api';
import MyTextarea from '@/components/common/Textarea/MyTextarea';
import { TrainingProcess } from '@/web/core/dataset/constants';
import { useForm } from 'react-hook-form';
import type { GetCollectionTrainingDetailResponseType } from '@fastgpt/global/openapi/core/dataset/collection/api';
import { useScrollPagination } from '@fastgpt/web/hooks/useScrollPagination';
import EmptyTip from '@fastgpt/web/components/common/EmptyTip';
import MyImage from '@/components/MyImage';
import FormLabel from '@fastgpt/web/components/common/MyBox/FormLabel';
import React from 'react';

enum TrainingStatus {
  NotStart = 'NotStart',
  Queued = 'Queued', // wait count>0
  Parsing = 'Parsing', // parse is running
  Indexing = 'Indexing', // chunk/vector is running
  Ready = 'Ready',
  Error = 'Error'
}

const ProgressView = ({
  trainingDetail
}: {
  trainingDetail: GetCollectionTrainingDetailResponseType;
}) => {
  const { t } = useTranslation();

  const isQA = trainingDetail?.trainingType === DatasetCollectionDataProcessModeEnum.qa;
  const isImageParse =
    trainingDetail?.trainingType === DatasetCollectionDataProcessModeEnum.imageParse;

  const isDatabaseParse =
    trainingDetail?.trainingType === DatasetCollectionDataProcessModeEnum.databaseSchema;

  /* 
    状态计算
    1. 暂时没有内容解析的状态
    2. 完全没有训练数据时候，已就绪
    3. 有训练数据，中间过程全部是进行中
  */
  const statesArray = useMemo(() => {
    const isReady =
      Object.values(trainingDetail.queuedCounts).every((count) => count === 0) &&
      Object.values(trainingDetail.trainingCounts).every((count) => count === 0) &&
      Object.values(trainingDetail.errorCounts).every((count) => count === 0);

    const isContentParsing = trainingDetail.trainingCounts.parse > 0;

    const getTrainingStatus = ({
      errorCount,
      mode
    }: {
      errorCount: number;
      mode: TrainingModeEnum;
    }) => {
      if (isContentParsing) {
        return mode === TrainingModeEnum.parse ? TrainingStatus.Parsing : TrainingStatus.NotStart;
      }
      if (isReady) return TrainingStatus.Ready;
      if (errorCount > 0) {
        return TrainingStatus.Error;
      }
      return TrainingStatus.Indexing;
    };

    // 只显示排队和处理中的数量
    const getStatusText = (mode: TrainingModeEnum) => {
      if (isReady) return;

      if (trainingDetail.queuedCounts[mode] > 0) {
        return t('dataset:dataset.Training_Waiting', {
          count: trainingDetail.queuedCounts[mode]
        });
      }
      if (trainingDetail.trainingCounts[mode] > 0) {
        return t('dataset:dataset.Training_Count', {
          count: trainingDetail.trainingCounts[mode]
        });
      }
      return;
    };

    const states: {
      label: string;
      statusText?: string;
      status: TrainingStatus;
      errorCount: number;
    }[] = [
      ...(!isDatabaseParse
        ? [
            {
              label: t(TrainingProcess.parsing.label),
              statusText: getStatusText(TrainingModeEnum.parse),
              status: getTrainingStatus({
                errorCount: trainingDetail.errorCounts.parse,
                mode: TrainingModeEnum.parse
              }),
              errorCount: trainingDetail.errorCounts.parse
            }
          ]
        : []),
      ...(isImageParse
        ? [
            {
              errorCount: trainingDetail.errorCounts.imageParse,
              label: t(TrainingProcess.parseImage.label),
              statusText: getStatusText(TrainingModeEnum.imageParse),
              status: getTrainingStatus({
                errorCount: trainingDetail.errorCounts.imageParse,
                mode: TrainingModeEnum.imageParse
              })
            }
          ]
        : []),
      ...(isQA
        ? [
            {
              label: t(TrainingProcess.getQA.label),
              statusText: getStatusText(TrainingModeEnum.qa),
              status: getTrainingStatus({
                errorCount: trainingDetail.errorCounts.qa,
                mode: TrainingModeEnum.qa
              }),
              errorCount: trainingDetail.errorCounts.qa
            }
          ]
        : []),
      ...(trainingDetail?.advancedTraining.small2bigIndexes
        ? [
            {
              errorCount: trainingDetail.errorCounts.small2Big,
              label: t(TrainingProcess.small2bigIndex.label),
              statusText: getStatusText(TrainingModeEnum.small2Big),
              status: getTrainingStatus({
                errorCount: trainingDetail.errorCounts.small2Big,
                mode: TrainingModeEnum.small2Big
              })
            }
          ]
        : []),
      ...(trainingDetail?.advancedTraining.imageIndex
        ? [
            {
              errorCount: trainingDetail.errorCounts.image,
              label: t(TrainingProcess.imageIndex.label),
              statusText: getStatusText(TrainingModeEnum.image),
              status: getTrainingStatus({
                errorCount: trainingDetail.errorCounts.image,
                mode: TrainingModeEnum.image
              })
            }
          ]
        : []),
      ...(trainingDetail?.advancedTraining.autoIndexes
        ? [
            {
              errorCount: trainingDetail.errorCounts.auto,
              label: t(TrainingProcess.autoIndex.label),
              statusText: getStatusText(TrainingModeEnum.auto),
              status: getTrainingStatus({
                errorCount: trainingDetail.errorCounts.auto,
                mode: TrainingModeEnum.auto
              })
            }
          ]
        : []),
      {
        errorCount: trainingDetail.errorCounts.chunk,
        label: t(TrainingProcess.vectorizing.label),
        statusText: getStatusText(TrainingModeEnum.chunk),
        status: getTrainingStatus({
          errorCount: trainingDetail.errorCounts.chunk,
          mode: TrainingModeEnum.chunk
        })
      },
      ...(trainingDetail?.advancedTraining.hypeIndexes
        ? [
            {
              errorCount: trainingDetail.errorCounts.hype,
              label: t(TrainingProcess.hypeIndex.label),
              statusText: getStatusText(TrainingModeEnum.hype),
              status: getTrainingStatus({
                errorCount: trainingDetail.errorCounts.hype,
                mode: TrainingModeEnum.hype
              })
            }
          ]
        : []),
      {
        errorCount: 0,
        label: t('dataset:process.Is_Ready'),
        status: isReady ? TrainingStatus.Ready : TrainingStatus.NotStart,
        statusText: isReady
          ? undefined
          : t('dataset:training_ready', {
              count: trainingDetail.trainedCount
            })
      }
    ];

    return states;
  }, [
    trainingDetail.queuedCounts,
    trainingDetail.trainingCounts,
    trainingDetail.errorCounts,
    trainingDetail?.advancedTraining.imageIndex,
    trainingDetail?.advancedTraining.autoIndexes,
    trainingDetail.trainedCount,
    isDatabaseParse,
    t,
    isImageParse,
    isQA
  ]);

  return (
    <Flex
      flexDirection={'column'}
      gap={6}
      data-testid="dataset-detail-collection-card-training-states-flex-1"
    >
      {statesArray.map((item, index) => (
        <Flex
          alignItems={'center'}
          pl={4}
          key={index}
          data-testid="dataset-detail-collection-card-training-states-flex-2"
        >
          {/* Status round */}
          <Box
            w={'14px'}
            h={'14px'}
            borderWidth={'2px'}
            borderRadius={'50%'}
            position={'relative'}
            display={'flex'}
            alignItems={'center'}
            justifyContent={'center'}
            {...((item.status === TrainingStatus.Parsing ||
              item.status === TrainingStatus.Indexing ||
              item.status === TrainingStatus.Error) && {
              bg: 'primary.600',
              borderColor: 'primary.600',
              boxShadow: '0 0 0 4px var(--Royal-Blue-100, #E1EAFF)'
            })}
            {...(item.status === TrainingStatus.Ready && {
              bg: 'primary.600',
              borderColor: 'primary.600'
            })}
            // Line
            {...(index !== statesArray.length - 1 && {
              _after: {
                content: '""',
                height: '59px',
                width: '2px',
                bgColor: 'myGray.250',
                position: 'absolute',
                top: '14px',
                left: '4px'
              }
            })}
            data-testid="dataset-detail-collection-card-training-states-box-1"
          >
            {item.status === TrainingStatus.Ready && (
              <MyIcon
                name="common/check"
                w={3}
                color={'white'}
                data-testid="dataset-detail-collection-card-training-states-commoncheck-i"
              />
            )}
          </Box>
          {/* Card */}
          <Flex
            alignItems={'center'}
            w={'full'}
            bg={
              item.status === TrainingStatus.Parsing || item.status === TrainingStatus.Indexing
                ? 'primary.50'
                : item.status === TrainingStatus.Error
                  ? 'red.50'
                  : 'myGray.50'
            }
            py={2.5}
            px={3}
            ml={5}
            borderRadius={'8px'}
            flex={1}
            h={'53px'}
            data-testid="dataset-detail-collection-card-training-states-flex-3"
          >
            <Box
              fontSize={'14px'}
              fontWeight={'medium'}
              color={item.status === TrainingStatus.NotStart ? 'myGray.400' : 'myGray.900'}
              mr={2}
              data-testid="dataset-detail-collection-card-training-states-box-2"
            >
              {t(item.label as any)}
            </Box>
            {item.status === TrainingStatus.Error && (
              <MyTag
                showDot
                type={'borderSolid'}
                px={1}
                fontSize={'mini'}
                borderRadius={'md'}
                h={5}
                colorSchema={'red'}
                data-testid="dataset-detail-collection-card-training-states-tag-1"
              >
                {t('dataset:training.Error', { count: item.errorCount })}
              </MyTag>
            )}
            <Box flex={1} data-testid="dataset-detail-collection-card-training-states-box-3" />
            {!!item.statusText && (
              <Flex
                fontSize={'sm'}
                alignItems={'center'}
                data-testid="dataset-detail-collection-card-training-states-flex-4"
              >
                {item.statusText}
              </Flex>
            )}
          </Flex>
        </Flex>
      ))}
    </Flex>
  );
};

const ErrorView = ({
  datasetId,
  collectionId,
  refreshTrainingDetail
}: {
  datasetId: string;
  collectionId: string;
  refreshTrainingDetail: () => void;
}) => {
  const { t } = useTranslation();
  const TrainingText = {
    [TrainingModeEnum.parse]: t('dataset:process.Parsing'),
    [TrainingModeEnum.chunk]: t('dataset:process.Vectorizing'),
    [TrainingModeEnum.qa]: t('dataset:process.Get QA'),
    [TrainingModeEnum.imageParse]: t('dataset:process.Image_Index'),
    [TrainingModeEnum.image]: t('dataset:process.Image_Index'),
    [TrainingModeEnum.auto]: t('dataset:process.Auto_Index'),
    [TrainingModeEnum.hype]: t('dataset:process.Hype_Index'),
    [TrainingModeEnum.databaseSchema]: t('dataset:process.databaseSchema'),
    [TrainingModeEnum.small2Big]: t('dataset:process.segment_enhanced_index'),
    [TrainingModeEnum.synonymStandardize]: t('dataset:process.Synonym_Standardize'),
    [TrainingModeEnum.synonymRestore]: t('dataset:process.Synonym_Restore')
  };

  const [editChunk, setEditChunk] = useState<GetTrainingDataDetailResponse>();

  const {
    data: errorList,
    ScrollData,
    isLoading,
    refreshList
  } = useScrollPagination(getTrainingError, {
    pageSize: 15,
    params: {
      collectionId
    },
    EmptyTip: <EmptyTip data-testid="dataset-detail-collection-card-training-states-empty-tip-1" />
  });

  const { runAsync: getData, loading: getDataLoading } = useRequest(
    (data: { datasetId: string; collectionId: string; dataId: string }) => {
      return getTrainingDataDetail(data);
    },
    {
      manual: true,
      onSuccess: (data) => {
        setEditChunk(data);
      }
    }
  );
  const { runAsync: updateData, loading: updateLoading } = useRequest(
    (data: { datasetId: string; collectionId: string; dataId: string; q?: string; a?: string }) => {
      return updateTrainingData(data);
    },
    {
      manual: true,
      onSuccess: () => {
        refreshList();
        refreshTrainingDetail();
        setEditChunk(undefined);
      }
    }
  );

  if (editChunk) {
    return (
      <EditView
        loading={updateLoading}
        editChunk={editChunk}
        onCancel={() => setEditChunk(undefined)}
        onSave={(data) => {
          updateData({
            datasetId,
            collectionId,
            dataId: editChunk._id,
            ...data
          });
        }}
        data-testid="dataset-detail-collection-card-training-states-editview-el-1"
      />
    );
  }

  return (
    <ScrollData
      h={'400px'}
      isLoading={isLoading || updateLoading || getDataLoading}
      data-testid="dataset-detail-collection-card-training-states-scroll-data-1"
    >
      <TableContainer
        overflowY={'auto'}
        fontSize={'12px'}
        data-testid="dataset-detail-collection-card-training-states-table-contain"
      >
        <Table
          variant={'simple'}
          data-testid="dataset-detail-collection-card-training-states-table-1"
        >
          <Thead data-testid="dataset-detail-collection-card-training-states-thead-1">
            <Tr data-testid="dataset-detail-collection-card-training-states-tr-1">
              <Th pr={0} data-testid="dataset-detail-collection-card-training-states-th-1">
                {t('dataset:dataset.Chunk_Number')}
              </Th>
              <Th pr={0} data-testid="dataset-detail-collection-card-training-states-th-2">
                {t('dataset:dataset.Training_Status')}
              </Th>
              <Th data-testid="dataset-detail-collection-card-training-states-th-3">
                {t('dataset:dataset.Error_Message')}
              </Th>
              <Th w={'220px'} data-testid="dataset-detail-collection-card-training-states-th-4">
                {t('dataset:dataset.Operation')}
              </Th>
            </Tr>
          </Thead>
          <Tbody data-testid="dataset-detail-collection-card-training-states-tbody-1">
            {errorList.map((item, index) => (
              <Tr key={index} data-testid="dataset-detail-collection-card-training-states-tr-2">
                <Td data-testid="dataset-detail-collection-card-training-states-td-1">
                  {item.chunkIndex}
                </Td>
                <Td data-testid="dataset-detail-collection-card-training-states-td-2">
                  {TrainingText[item.mode]}
                </Td>
                <Td maxW={50} data-testid="dataset-detail-collection-card-training-states-td-3">
                  <MyTooltip
                    shouldWrapChildren={false}
                    placement={'auto'}
                    label={t(item.errorMsg)}
                    data-testid="dataset-detail-collection-card-training-states-tooltip-1"
                  >
                    {t(item.errorMsg)}
                  </MyTooltip>
                </Td>
                <Td
                  w={'220px'}
                  px={3}
                  data-testid="dataset-detail-collection-card-training-states-td-4"
                >
                  <Flex
                    alignItems={'center'}
                    data-testid="dataset-detail-collection-card-training-states-flex-5"
                  >
                    <Button
                      variant={'ghost'}
                      size={'sm'}
                      color={'myGray.600'}
                      leftIcon={
                        <MyIcon
                          name={'common/confirm/restoreTip'}
                          w={4}
                          data-testid="dataset-detail-collection-card-training-states-icon-1"
                        />
                      }
                      fontSize={'mini'}
                      onClick={() => updateData({ datasetId, collectionId, dataId: item._id })}
                      data-testid="dataset-detail-collection-card-training-states-btn-1"
                    >
                      {t('dataset:dataset.ReTrain')}
                    </Button>
                    <Box
                      w={'1px'}
                      height={'16px'}
                      bg={'myGray.200'}
                      data-testid="dataset-detail-collection-card-training-states-box-4"
                    />
                    <Button
                      variant={'ghost'}
                      size={'sm'}
                      color={'myGray.600'}
                      leftIcon={
                        <MyIcon
                          name={'edit'}
                          w={4}
                          data-testid="dataset-detail-collection-card-training-states-icon-2"
                        />
                      }
                      fontSize={'mini'}
                      onClick={() => getData({ datasetId, collectionId, dataId: item._id })}
                      data-testid="dataset-detail-collection-card-training-states-btn-2"
                    >
                      {t('dataset:dataset.Edit_Chunk')}
                    </Button>
                  </Flex>
                </Td>
              </Tr>
            ))}
          </Tbody>
        </Table>
      </TableContainer>
    </ScrollData>
  );
};

const EditView = ({
  loading,
  editChunk,
  onCancel,
  onSave
}: {
  loading: boolean;
  editChunk: GetTrainingDataDetailResponse;
  onCancel: () => void;
  onSave: (data: { q: string; a?: string }) => void;
}) => {
  const { t } = useTranslation();
  const { register, handleSubmit } = useForm({
    defaultValues: {
      q: editChunk?.q || '',
      a: editChunk?.a || ''
    }
  });

  return (
    <Flex
      flexDirection={'column'}
      gap={4}
      data-testid="dataset-detail-collection-card-training-states-flex-6"
    >
      {editChunk?.imagePreviewUrl && (
        <Box data-testid="dataset-detail-collection-card-training-states-box-5">
          <FormLabel data-testid="dataset-detail-collection-card-training-states-form-label-1">
            {t('file:image')}
          </FormLabel>
          <Box
            w={'100%'}
            h={'200px'}
            border={'base'}
            borderRadius={'md'}
            data-testid="dataset-detail-collection-card-training-states-box-6"
          >
            <MyImage
              src={editChunk.imagePreviewUrl}
              alt="image"
              w={'100%'}
              h={'100%'}
              data-testid="dataset-detail-collection-card-training-states-image-1"
            />
          </Box>
        </Box>
      )}

      <Box data-testid="dataset-detail-collection-card-training-states-box-7">
        {(editChunk?.a || editChunk?.imagePreviewUrl) && (
          <FormLabel data-testid="dataset-detail-collection-card-training-states-form-label-2">
            {editChunk?.a
              ? t('common:dataset_data_input_chunk_content')
              : t('common:dataset_data_input_q')}
          </FormLabel>
        )}
        <MyTextarea
          {...register('q', { required: true })}
          minH={editChunk?.a || editChunk?.imagePreviewUrl ? 200 : 400}
          data-testid="dataset-detail-collection-card-training-states-mytextarea-el"
        />
      </Box>

      {editChunk?.a && (
        <Box data-testid="dataset-detail-collection-card-training-states-box-8">
          <Box data-testid="dataset-detail-collection-card-training-states-box-9">
            {t('common:dataset_data_input_a')}
          </Box>
          <MyTextarea
            {...register('a')}
            minH={200}
            data-testid="dataset-detail-collection-card-training-states-mytextar-2"
          />
        </Box>
      )}
      <Flex
        justifyContent={'flex-end'}
        gap={4}
        data-testid="dataset-detail-collection-card-training-states-flex-7"
      >
        <Button
          variant={'outline'}
          onClick={onCancel}
          data-testid="dataset-detail-collection-card-training-states-cancel-btn"
        >
          {t('common:Cancel')}
        </Button>
        <Button
          isLoading={loading}
          variant={'primary'}
          onClick={handleSubmit(onSave)}
          data-testid="dataset-detail-collection-card-training-states-submit-btn"
        >
          {t('common:Confirm')}
        </Button>
      </Flex>
    </Flex>
  );
};

const TrainingStates = ({
  datasetId,
  collectionId,
  defaultTab = 'states',
  onClose
}: {
  datasetId: string;
  collectionId: string;
  defaultTab?: 'states' | 'errors';
  onClose: () => void;
}) => {
  const { t } = useTranslation();
  const [tab, setTab] = useState<typeof defaultTab>(defaultTab);

  const {
    data: trainingDetail,
    loading,
    runAsync: refreshTrainingDetail
  } = useRequest(() => getDatasetCollectionTrainingDetail(collectionId), {
    pollingInterval: 5000,
    pollingWhenHidden: false,
    manual: false
  });

  // All retry logic
  const { runAsync: handleRetryAll, loading: retrying } = useRequest(
    () => updateTrainingData({ datasetId, collectionId }),
    {
      manual: true,
      onSuccess: () => {
        refreshTrainingDetail();
      },
      errorToast: t('dataset:retry_failed')
    }
  );

  const errorCounts = Object.values(trainingDetail?.errorCounts || {}).reduce(
    (acc, count) => acc + count,
    0
  );

  return (
    <MyModal
      isOpen
      onClose={onClose}
      iconSrc="common/running"
      title={t('dataset:dataset.Training Process')}
      minW={['90vw', '712px']}
      isLoading={!trainingDetail && loading && tab === 'states'}
      data-testid="dataset-detail-collection-card-training-states-modal-1"
    >
      <ModalBody
        px={9}
        minH={['90vh', '500px']}
        data-testid="dataset-detail-collection-card-training-states-modal-body-1"
      >
        <Flex
          align="center"
          justify="space-between"
          mb={4}
          data-testid="dataset-detail-collection-card-training-states-flex-8"
        >
          <FillRowTabs
            py={1}
            value={tab}
            onChange={(e) => setTab(e as 'states' | 'errors')}
            list={[
              { label: t('dataset:dataset.Training Process'), value: 'states' },
              {
                label: t('dataset:dataset.Training_Errors', { count: errorCounts }),
                value: 'errors'
              }
            ]}
            data-testid="dataset-detail-collection-card-training-states-row-tabs-1"
          />
          {tab === 'errors' && errorCounts > 0 && (
            <Button
              variant={'whiteBase'}
              size="sm"
              isLoading={retrying}
              onClick={handleRetryAll}
              data-testid="dataset-detail-collection-card-training-states-retry-all-btn"
            >
              {t('dataset:retry_all')}
            </Button>
          )}
        </Flex>
        {tab === 'states' && trainingDetail && (
          <ProgressView
            trainingDetail={trainingDetail}
            data-testid="dataset-detail-collection-card-training-states-progressview-"
          />
        )}
        {tab === 'errors' && (
          <ErrorView
            datasetId={datasetId}
            collectionId={collectionId}
            refreshTrainingDetail={refreshTrainingDetail}
            data-testid="dataset-detail-collection-card-training-states-errorview-el-"
          />
        )}
      </ModalBody>
    </MyModal>
  );
};

export default TrainingStates;
