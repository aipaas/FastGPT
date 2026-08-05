import React, { useState, useCallback, useMemo, useEffect, useRef } from 'react';
import {
  Box,
  Button,
  Drawer,
  DrawerBody,
  DrawerCloseButton,
  DrawerContent,
  DrawerHeader,
  DrawerOverlay,
  Flex,
  HStack,
  Table,
  Tbody,
  Td,
  Text,
  Th,
  Thead,
  Tr
} from '@chakra-ui/react';
import MyIcon from '@fastgpt/web/components/common/Icon';
import MyTag from '@fastgpt/web/components/common/Tag';
import MyTooltip from '@fastgpt/web/components/common/MyTooltip';
import QuestionTip from '@fastgpt/web/components/common/MyTooltip/QuestionTip';
import MyMenu from '@fastgpt/web/components/common/MyMenu';
import { useScrollPagination } from '@fastgpt/web/hooks/useScrollPagination';
import { useRequest } from '@fastgpt/web/hooks/useRequest';
import { useTranslation } from 'next-i18next';
import { ModelTypeEnum } from '@fastgpt/global/core/ai/model';
import { EmbeddingTrainTaskStatusEnum } from '@fastgpt/global/core/train/embedding/constants';
import { formatTime2YMDHMS } from '@fastgpt/global/common/string/time';
import type {
  RerankTrainTaskListItem,
  ListRerankTrainTasksRequest
} from '@fastgpt/global/core/train/rerank/api';
import type {
  EmbeddingTrainTaskListItem,
  ListEmbeddingTrainTasksRequest
} from '@fastgpt/global/core/train/embedding/api';
import type { EnhancedErrorMessage as RerankEnhancedErrorMessage } from '@fastgpt/global/core/train/rerank/error';
import type { EnhancedErrorMessage as EmbeddingEnhancedErrorMessage } from '@fastgpt/global/core/train/embedding/error';
import TrainExceptionModal from './TrainExceptionModal';
import TableHeaderFilter, {
  type TableHeaderFilterOption
} from '@fastgpt/web/components/common/TableHeaderFilter';
import { getDatasetsWithChildren } from '@/web/core/dataset/api';
import { DatasetTypeEnum } from '@fastgpt/global/core/dataset/constants';
import type { DatasetListItemType } from '@fastgpt/global/core/dataset/type';
import { getEmbeddingTrainTaskList, getRerankTrainTaskList } from '@/web/core/app/api/train';
import type { ModelTabType } from './types';
import { modelTableTabValues } from './types';
import {
  getTrainTaskStatusText,
  isFailedTrainTaskStatus,
  isRunningTrainTaskStatus,
  isPendingTrainTaskStatus,
  isCompletedTrainTaskStatus
} from './helpers/trainStatus';
import { useTrainTask } from './hooks/useTrainTask';

type TrainTaskItem = RerankTrainTaskListItem | EmbeddingTrainTaskListItem;
type TrainTaskErrorMessage = RerankEnhancedErrorMessage | EmbeddingEnhancedErrorMessage;
type TrainSortField = 'createTime';
type TrainTaskStatusStyle = {
  color: string;
  bg: string;
};
const trainTaskStatusStyleMap: Record<string, TrainTaskStatusStyle> = {
  [EmbeddingTrainTaskStatusEnum.pending]: {
    color: '#667085',
    bg: '#F2F4F7'
  },
  [EmbeddingTrainTaskStatusEnum.running]: {
    color: '#3370FF',
    bg: '#F0F4FF'
  },
  [EmbeddingTrainTaskStatusEnum.failed]: {
    color: '#F04438',
    bg: '#FEF3F2'
  },
  [EmbeddingTrainTaskStatusEnum.completed]: {
    color: '#039855',
    bg: '#EDFBF3'
  }
};

type DatasetInfo = {
  datasetNameMap: Record<string, string>;
  allDatasetIds: string[];
};

type DatasetTreeItem = DatasetListItemType & {
  children?: DatasetTreeItem[];
};

type Props = {
  onClose: () => void;
  onSuccess?: () => void;
  modelId: string;
  modelName: string;
  baseModelType: ModelTypeEnum.embedding | ModelTypeEnum.rerank;
  tabType: ModelTabType;
};

const TrainDetailDrawer = ({
  onClose,
  onSuccess,
  modelId,
  modelName,
  baseModelType,
  tabType
}: Props) => {
  const { t } = useTranslation();
  const [sortBy, setSortBy] = useState<TrainSortField | undefined>(undefined);
  const [sortOrder, setSortOrder] = useState<'asc' | 'desc'>('desc');
  const [selectedStatus, setSelectedStatus] = useState<string | undefined>(undefined);
  const [selectedError, setSelectedError] = useState<{
    taskId: string;
    errorMsg: TrainTaskErrorMessage;
  } | null>(null);
  const [datasetInfo, setDatasetInfo] = useState<DatasetInfo>({
    datasetNameMap: {},
    allDatasetIds: []
  });
  const [isDatasetReady, setIsDatasetReady] = useState(false);

  const isRerank = baseModelType === ModelTypeEnum.rerank;
  const isPollingRef = useRef(false);
  const isPollingRefreshingRef = useRef(false);

  const requestParams = useMemo(
    () => ({
      pageSize: 20,
      baseModelId: modelId,
      sortField: 'createTime' as const,
      sortOrder,
      ...(selectedStatus ? { status: selectedStatus } : {})
    }),
    [modelId, sortOrder, selectedStatus]
  );

  const {
    data: trainTasks,
    isLoading,
    ScrollData,
    refreshList
  } = isRerank
    ? useScrollPagination<
        ListRerankTrainTasksRequest,
        { list: RerankTrainTaskListItem[]; total: number }
      >(getRerankTrainTaskList, {
        pageSize: 20,
        params: requestParams as Omit<ListRerankTrainTasksRequest, 'offset' | 'pageSize'>,
        refreshDeps: [modelId, sortOrder, isRerank, selectedStatus],
        showNoMore: false
      })
    : useScrollPagination<
        ListEmbeddingTrainTasksRequest,
        { list: EmbeddingTrainTaskListItem[]; total: number }
      >(getEmbeddingTrainTaskList, {
        pageSize: 20,
        params: requestParams as Omit<ListEmbeddingTrainTasksRequest, 'offset' | 'pageSize'>,
        refreshDeps: [modelId, sortOrder, isRerank, selectedStatus],
        showNoMore: false
      });

  const {
    DeleteConfirmModal,
    retryingTaskIds,
    deletingTaskIds,
    downloadingTaskIds,
    onRetryTask,
    onDownloadData,
    handleDeleteTask
  } = useTrainTask({
    t,
    baseModelType,
    onSuccess,
    refreshList
  });

  const hasRunningTasks = useMemo(
    () => trainTasks.some((task) => isRunningTrainTaskStatus(task.status)),
    [trainTasks]
  );

  useEffect(() => {
    if (!hasRunningTasks) return;

    const timer = window.setInterval(async () => {
      if (isPollingRefreshingRef.current) return;

      isPollingRefreshingRef.current = true;
      isPollingRef.current = true;
      try {
        await refreshList({ silent: true });
      } finally {
        isPollingRef.current = false;
        isPollingRefreshingRef.current = false;
      }
    }, 15000);

    return () => {
      window.clearInterval(timer);
      isPollingRef.current = false;
      isPollingRefreshingRef.current = false;
    };
  }, [hasRunningTasks, refreshList]);

  const actualIsLoading = isLoading && !isPollingRef.current;

  const statusOptions = useMemo<TableHeaderFilterOption[]>(
    () =>
      Object.keys(trainTaskStatusStyleMap).map((status) => ({
        key: status,
        label: getTrainTaskStatusText(status, t)
      })),
    [t]
  );

  const { runAsync: loadDatasets } = useRequest(
    async () => {
      const datasets = await getDatasetsWithChildren({
        parentId: null
      });

      const reduceDatasets = (items: DatasetTreeItem[], acc: DatasetInfo): DatasetInfo => {
        items.forEach((dataset) => {
          if (dataset.type === DatasetTypeEnum.folder) {
            if (dataset.children?.length) {
              reduceDatasets(dataset.children as DatasetTreeItem[], acc);
            }
            return;
          }

          acc.allDatasetIds.push(dataset._id);
          acc.datasetNameMap[dataset._id] = dataset.name;

          if (dataset.children?.length) {
            reduceDatasets(dataset.children as DatasetTreeItem[], acc);
          }
        });

        return acc;
      };

      return reduceDatasets(datasets as DatasetTreeItem[], {
        datasetNameMap: {},
        allDatasetIds: []
      });
    },
    {
      errorToast: '',
      onSuccess: (res) => {
        setDatasetInfo(res);
        setIsDatasetReady(true);
      },
      onError: () => {
        setDatasetInfo({
          datasetNameMap: {},
          allDatasetIds: []
        });
        setIsDatasetReady(true);
      }
    }
  );

  useEffect(() => {
    setIsDatasetReady(false);
    loadDatasets();
  }, [modelId, loadDatasets]);

  const toggleSort = useCallback(() => {
    setSortBy((prev) => {
      if (prev === 'createTime') {
        setSortOrder((prevOrder) => (prevOrder === 'asc' ? 'desc' : 'asc'));
        return 'createTime';
      }
      setSortOrder('asc');
      return 'createTime';
    });
  }, []);

  const renderSortIcon = useCallback(
    (field: TrainSortField) => {
      if (sortBy !== field) {
        return (
          <MyIcon
            name={'common/table/sort'}
            w={'12px'}
            cursor={'pointer'}
            color={'myGray.400'}
            _hover={{ color: 'primary.600' }}
            data-testid="core-ai-model-table-train-detail-drawer-icon-1"
          />
        );
      }

      return (
        <MyIcon
          name={sortOrder === 'asc' ? 'common/table/asc' : 'common/table/desc'}
          w={'12px'}
          cursor={'pointer'}
          color={'primary.600'}
          data-testid="core-ai-model-table-train-detail-drawer-icon-2"
        />
      );
    },
    [sortBy, sortOrder]
  );

  const handleCloseErrorModal = useCallback(() => {
    setSelectedError(null);
  }, []);

  const handleRetryErrorTask = useCallback(() => {
    if (!selectedError?.taskId) return;
    void onRetryTask(selectedError.taskId);
    handleCloseErrorModal();
  }, [handleCloseErrorModal, onRetryTask, selectedError]);

  const getTaskMetrics = useCallback(
    (task: TrainTaskItem) => {
      const baseDetailed = task.result?.baseModelEvalResult?.detailed_results;
      const tunedDetailed = task.result?.tunedModelEvalResult?.detailed_results;
      const prefix = isRerank ? 'rerank' : 'embed';
      const k = isRerank ? 10 : 20;

      return {
        k,
        precisionBefore: baseDetailed?.[`${prefix}_top${k}_precision`],
        precisionAfter: tunedDetailed?.[`${prefix}_top${k}_precision`],
        mrrBefore: baseDetailed?.[`${prefix}_top${k}_mrr`],
        mrrAfter: tunedDetailed?.[`${prefix}_top${k}_mrr`]
      };
    },
    [isRerank]
  );

  const getTrainDatasetDisplay = useCallback(
    (item: TrainTaskItem) => {
      const currentDatasetIds = Array.from(new Set((item.datasetIds || []).filter(Boolean)));
      const { allDatasetIds, datasetNameMap } = datasetInfo;

      if (
        allDatasetIds.length > 0 &&
        currentDatasetIds.length === allDatasetIds.length &&
        allDatasetIds.every((datasetId) => currentDatasetIds.includes(datasetId))
      ) {
        return t('account_model:all_datasets');
      }

      const names = currentDatasetIds
        .map((datasetId) => datasetNameMap[datasetId])
        .filter((name): name is string => Boolean(name));

      if (names.length > 0) {
        return names.join('、');
      }

      if (!isDatasetReady && currentDatasetIds.length > 0) {
        return '-';
      }

      return '-';
    },
    [datasetInfo, isDatasetReady, t]
  );

  const renderStatus = useCallback(
    (item: TrainTaskItem) => {
      const statusText = getTrainTaskStatusText(item.status, t);
      const statusStyle = trainTaskStatusStyleMap[item.status];
      const tagProps = {
        type: 'fill' as const,
        h: '22px',
        fontSize: '10px',
        lineHeight: '10px',
        color: statusStyle.color,
        bg: statusStyle.bg,
        borderColor: 'transparent'
      };

      if (isFailedTrainTaskStatus(item.status) && item.errorMsg) {
        return (
          <MyTooltip
            label={t('common:Click_to_expand')}
            data-testid="core-ai-model-table-train-detail-drawer-tooltip-1"
          >
            <MyTag
              {...tagProps}
              cursor={'pointer'}
              onClick={(e) => {
                e.stopPropagation();
                setSelectedError({
                  taskId: item._id,
                  errorMsg: item.errorMsg as TrainTaskErrorMessage
                });
              }}
              data-testid="core-ai-model-table-train-detail-drawer-tag-1"
            >
              <Flex
                fontWeight={'medium'}
                alignItems={'center'}
                gap={1}
                data-testid="core-ai-model-table-train-detail-drawer-flex-1"
              >
                {statusText}
                <MyIcon
                  name={'common/maximize'}
                  w={'11px'}
                  color={statusStyle.color}
                  data-testid="core-ai-model-table-train-detail-drawer-icon-3"
                />
              </Flex>
            </MyTag>
          </MyTooltip>
        );
      }

      return (
        <MyTag {...tagProps} data-testid="core-ai-model-table-train-detail-drawer-tag-2">
          {statusText}
        </MyTag>
      );
    },
    [t]
  );

  const renderMetricRow = useCallback(
    (label: string, before?: number, after?: number, isPercent = true) => {
      if (before === undefined && after === undefined) return null;

      // 先按显示精度四舍五入，再比较，避免因多余小数位导致显示一致但箭头变红
      const round = (v: number) =>
        isPercent ? Math.round(v * 1000) / 1000 : Math.round(v * 100) / 100;
      const roundedBefore = before !== undefined ? round(before) : undefined;
      const roundedAfter = after !== undefined ? round(after) : undefined;
      const isWorse =
        roundedAfter !== undefined && roundedBefore !== undefined && roundedAfter < roundedBefore;

      const formatVal = (v?: number) => {
        if (v === undefined) return '-';
        return isPercent ? `${(v * 100).toFixed(1)}%` : v.toFixed(2);
      };

      return (
        <HStack
          spacing={1}
          key={label}
          data-testid="core-ai-model-table-train-detail-drawer-hstack-1"
        >
          <Text
            color={'myGray.500'}
            fontSize={'xs'}
            minW={'88px'}
            data-testid="core-ai-model-table-train-detail-drawer-text-1"
          >
            {label}:
          </Text>
          <Text
            color={'myGray.700'}
            fontSize={'xs'}
            data-testid="core-ai-model-table-train-detail-drawer-text-2"
          >
            {formatVal(before)}
          </Text>
          <MyIcon
            name={'common/arrowRight'}
            w={'14px'}
            color={isWorse ? 'red.500' : '#039855'}
            data-testid="core-ai-model-table-train-detail-drawer-icon-4"
          />
          <Text
            color={'myGray.700'}
            fontSize={'xs'}
            data-testid="core-ai-model-table-train-detail-drawer-text-3"
          >
            {formatVal(after)}
          </Text>
          {isWorse && tabType !== modelTableTabValues.base && (
            <MyTooltip
              label={t('account_model:train_detail_result_worse_tip')}
              data-testid="core-ai-model-table-train-detail-drawer-tooltip-2"
            >
              <MyIcon
                name={'infoRounded'}
                w={'14px'}
                color={'red.500'}
                cursor={'pointer'}
                data-testid="core-ai-model-table-train-detail-drawer-icon-5"
              />
            </MyTooltip>
          )}
        </HStack>
      );
    },
    [t, tabType]
  );

  const renderResult = useCallback(
    (item: TrainTaskItem) => {
      const metrics = getTaskMetrics(item);
      const hasData = Object.values(metrics).some((value) => value !== undefined);

      if (!hasData) {
        return (
          <Text color={'myGray.500'} data-testid="core-ai-model-table-train-detail-drawer-text-4">
            -
          </Text>
        );
      }

      const { k, precisionBefore, precisionAfter, mrrBefore, mrrAfter } = metrics;

      return (
        <Flex
          flexDirection={'column'}
          gap={1}
          data-testid="core-ai-model-table-train-detail-drawer-flex-2"
        >
          {renderMetricRow(`Hit@${k}`, precisionBefore, precisionAfter, true)}
          {renderMetricRow(`MRR@${k}`, mrrBefore, mrrAfter, false)}
        </Flex>
      );
    },
    [getTaskMetrics, renderMetricRow]
  );

  const renderOperations = useCallback(
    (item: TrainTaskItem) => {
      const menuButton = (
        <Button
          variant={'outline'}
          size={'xs'}
          minW={'36px'}
          h={'28px'}
          px={0}
          borderRadius={'8px'}
          borderColor={'myGray.200'}
          bg={'white'}
          _hover={{ bg: 'myGray.50', borderColor: 'myGray.300' }}
          _active={{ bg: 'myGray.100' }}
          data-testid="core-ai-model-table-train-detail-drawer-button-el-1"
        >
          <MyIcon
            name={'more'}
            w={'16px'}
            color={'myGray.500'}
            data-testid="core-ai-model-table-train-detail-drawer-icon-6"
          />
        </Button>
      );

      if (isPendingTrainTaskStatus(item.status)) {
        const isDeleting = deletingTaskIds.has(item._id);

        return (
          <MyMenu
            trigger={'click'}
            Button={menuButton}
            menuList={[
              {
                children: [
                  {
                    type: 'danger',
                    icon: isDeleting ? 'common/loading' : 'common/trash',
                    label: t('common:Delete'),
                    onClick: () => handleDeleteTask(item._id),
                    menuItemStyles: isDeleting
                      ? { isDisabled: true, opacity: 0.6, cursor: 'not-allowed' }
                      : undefined
                  }
                ]
              }
            ]}
            data-testid="core-ai-model-table-train-detail-drawer-mymenu-menu-1"
          />
        );
      }

      if (isRunningTrainTaskStatus(item.status)) {
        return (
          <MyMenu
            trigger={'click'}
            Button={menuButton}
            menuList={[
              {
                children: [
                  {
                    type: 'danger',
                    icon: 'common/trash',
                    label: t('common:Delete'),
                    onClick: () => handleDeleteTask(item._id),
                    menuItemStyles: deletingTaskIds.has(item._id)
                      ? { isDisabled: true, opacity: 0.6, cursor: 'not-allowed' }
                      : undefined
                  }
                ]
              }
            ]}
            data-testid="core-ai-model-table-train-detail-drawer-mymenu-menu-2"
          />
        );
      }

      if (isFailedTrainTaskStatus(item.status)) {
        const isRetrying = retryingTaskIds.has(item._id);
        const isDeleting = deletingTaskIds.has(item._id);

        return (
          <MyMenu
            trigger={'click'}
            Button={menuButton}
            menuList={[
              {
                children: [
                  {
                    icon: isRetrying ? 'common/loading' : 'common/retryLight',
                    label: t('app:retry'),
                    onClick: () => onRetryTask(item._id),
                    menuItemStyles: isRetrying
                      ? { isDisabled: true, opacity: 0.6, cursor: 'not-allowed' }
                      : undefined
                  },
                  {
                    type: 'danger',
                    icon: isDeleting ? 'common/loading' : 'common/trash',
                    label: t('common:Delete'),
                    onClick: () => handleDeleteTask(item._id),
                    menuItemStyles: isDeleting
                      ? { isDisabled: true, opacity: 0.6, cursor: 'not-allowed' }
                      : undefined
                  }
                ]
              }
            ]}
            data-testid="core-ai-model-table-train-detail-drawer-mymenu-menu-3"
          />
        );
      }

      if (isCompletedTrainTaskStatus(item.status)) {
        const isDownloading = downloadingTaskIds.has(item._id);
        const isDeleting = deletingTaskIds.has(item._id);

        return (
          <MyMenu
            trigger={'click'}
            Button={menuButton}
            menuList={[
              {
                children: [
                  {
                    icon: isDownloading ? 'common/loading' : 'common/download',
                    label: t('account_model:train_detail_download_data'),
                    onClick: () => onDownloadData(item._id),
                    menuItemStyles: isDownloading
                      ? { isDisabled: true, opacity: 0.6, cursor: 'not-allowed' }
                      : undefined
                  },
                  {
                    type: 'danger',
                    icon: isDeleting ? 'common/loading' : 'common/trash',
                    label: t('common:Delete'),
                    onClick: () => handleDeleteTask(item._id, true),
                    menuItemStyles: isDeleting
                      ? { isDisabled: true, opacity: 0.6, cursor: 'not-allowed' }
                      : undefined
                  }
                ]
              }
            ]}
            data-testid="core-ai-model-table-train-detail-drawer-mymenu-menu-4"
          />
        );
      }

      return null;
    },
    [
      deletingTaskIds,
      downloadingTaskIds,
      handleDeleteTask,
      onDownloadData,
      onRetryTask,
      retryingTaskIds,
      t
    ]
  );

  const resultTipLabel = useMemo(
    () => (
      <Box
        fontSize={'xs'}
        whiteSpace={'pre-wrap'}
        maxW={'300px'}
        data-testid="core-ai-model-table-train-detail-drawer-box-1"
      >
        {baseModelType === ModelTypeEnum.rerank
          ? t('account_model:train_detail_rerank_result_tip')
          : t('account_model:train_detail_embedding_result_tip')}
      </Box>
    ),
    [t, baseModelType]
  );

  return (
    <>
      <Drawer
        isOpen
        placement="right"
        onClose={onClose}
        size="full"
        data-testid="core-ai-model-table-train-detail-drawer-drawer-drawer-1"
      >
        <DrawerOverlay data-testid="core-ai-model-table-train-detail-drawer-draweroverlay-drawer" />
        <DrawerContent
          maxW={'1000px'}
          data-testid="core-ai-model-table-train-detail-drawer-drawercontent-drawer"
        >
          <DrawerHeader
            borderBottomWidth={'1px'}
            borderColor={'myGray.200'}
            bg={'myGray.50'}
            py={3}
            px={5}
            data-testid="core-ai-model-table-train-detail-drawer-drawerheader-drawer-"
          >
            <Flex
              alignItems={'center'}
              justifyContent={'space-between'}
              data-testid="core-ai-model-table-train-detail-drawer-flex-3"
            >
              {tabType === modelTableTabValues.base ? (
                <Text
                  fontWeight={'semibold'}
                  fontSize={'md'}
                  data-testid="core-ai-model-table-train-detail-drawer-text-5"
                >
                  {modelName}
                </Text>
              ) : (
                <HStack spacing={2} data-testid="core-ai-model-table-train-detail-drawer-hstack-2">
                  <Text
                    fontWeight={'semibold'}
                    fontSize={'md'}
                    data-testid="core-ai-model-table-train-detail-drawer-text-6"
                  >
                    {modelName}
                  </Text>
                  <Box
                    fontSize={'xs'}
                    color={'myGray.500'}
                    bg={'myGray.100'}
                    px={2}
                    py={0.5}
                    borderRadius={'sm'}
                    fontWeight={'normal'}
                    data-testid="core-ai-model-table-train-detail-drawer-box-2"
                  >
                    {t('account_model:train_detail_base')}: {baseModelType}
                  </Box>
                </HStack>
              )}
              <DrawerCloseButton
                position={'relative'}
                top={0}
                right={0}
                data-testid="core-ai-model-table-train-detail-drawer-drawerclosebutton-dr"
              />
            </Flex>
          </DrawerHeader>
          <DrawerBody
            p={0}
            overflowY={'auto'}
            data-testid="core-ai-model-table-train-detail-drawer-drawerbody-drawer-1"
          >
            <ScrollData
              isLoading={actualIsLoading}
              data-testid="core-ai-model-table-train-detail-drawer-scroll-data-1"
            >
              <Table
                variant={'simple'}
                data-testid="core-ai-model-table-train-detail-drawer-table-1"
              >
                <Thead
                  bg={'myGray.50'}
                  position={'sticky'}
                  top={0}
                  zIndex={1}
                  data-testid="core-ai-model-table-train-detail-drawer-thead-1"
                >
                  <Tr data-testid="core-ai-model-table-train-detail-drawer-tr-1">
                    <Th data-testid="core-ai-model-table-train-detail-drawer-th-1">
                      <HStack
                        spacing={1}
                        cursor={'pointer'}
                        userSelect={'none'}
                        onClick={toggleSort}
                        data-testid="core-ai-model-table-train-detail-drawer-hstack-3"
                      >
                        <Text data-testid="core-ai-model-table-train-detail-drawer-text-7">
                          {t('account_model:train_detail_train_time')}
                        </Text>
                        {renderSortIcon('createTime')}
                      </HStack>
                    </Th>
                    <Th data-testid="core-ai-model-table-train-detail-drawer-th-2">
                      {t('account_model:train_detail_new_model')}
                    </Th>
                    <Th data-testid="core-ai-model-table-train-detail-drawer-th-3">
                      {t('account_model:train_detail_trainer')}
                    </Th>
                    <Th data-testid="core-ai-model-table-train-detail-drawer-th-4">
                      <TableHeaderFilter
                        label={t('account_model:train_detail_status')}
                        value={selectedStatus}
                        onChange={setSelectedStatus}
                        options={statusOptions}
                        data-testid="core-ai-model-table-train-detail-drawer-tableheaderfilter-ta"
                      />
                    </Th>
                    <Th data-testid="core-ai-model-table-train-detail-drawer-th-5">
                      {t('account_model:train_data')}
                    </Th>
                    <Th data-testid="core-ai-model-table-train-detail-drawer-th-6">
                      <HStack
                        spacing={1}
                        data-testid="core-ai-model-table-train-detail-drawer-hstack-4"
                      >
                        <Text data-testid="core-ai-model-table-train-detail-drawer-text-8">
                          {t('account_model:train_detail_train_result')}
                        </Text>
                        <QuestionTip
                          label={resultTipLabel}
                          maxW={'320px'}
                          data-testid="core-ai-model-table-train-detail-drawer-question-tip-1"
                        />
                      </HStack>
                    </Th>
                    <Th data-testid="core-ai-model-table-train-detail-drawer-th-7">
                      {t('account_model:action')}
                    </Th>
                  </Tr>
                </Thead>
                <Tbody data-testid="core-ai-model-table-train-detail-drawer-tbody-1">
                  {trainTasks.map((item) => (
                    <Tr
                      key={item._id}
                      _hover={{ bg: 'myGray.50' }}
                      data-testid="core-ai-model-table-train-detail-drawer-tr-2"
                    >
                      <Td
                        fontSize={'sm'}
                        whiteSpace={'nowrap'}
                        data-testid="core-ai-model-table-train-detail-drawer-td-1"
                      >
                        <Text
                          color={'myGray.700'}
                          data-testid="core-ai-model-table-train-detail-drawer-text-9"
                        >
                          {formatTime2YMDHMS(item.createTime)}
                        </Text>
                      </Td>
                      <Td
                        fontSize={'sm'}
                        maxW={'180px'}
                        w={'180px'}
                        className="tdTooltipFix"
                        data-testid="core-ai-model-table-train-detail-drawer-td-2"
                      >
                        <MyTooltip
                          label={item.newModelName}
                          data-testid="core-ai-model-table-train-detail-drawer-tooltip-3"
                        >
                          <Text
                            color={'myGray.700'}
                            overflow={'hidden'}
                            textOverflow={'ellipsis'}
                            whiteSpace={'nowrap'}
                            maxW={'160px'}
                            data-testid="core-ai-model-table-train-detail-drawer-text-10"
                          >
                            {item.newModelName || '-'}
                          </Text>
                        </MyTooltip>
                      </Td>
                      <Td
                        fontSize={'sm'}
                        color={'myGray.700'}
                        data-testid="core-ai-model-table-train-detail-drawer-td-3"
                      >
                        {item.creatorName || '-'}
                      </Td>
                      <Td data-testid="core-ai-model-table-train-detail-drawer-td-4">
                        {renderStatus(item)}
                      </Td>
                      <Td
                        fontSize={'sm'}
                        maxW={'150px'}
                        w={'150px'}
                        className="tdTooltipFix"
                        data-testid="core-ai-model-table-train-detail-drawer-td-5"
                      >
                        <MyTooltip
                          label={getTrainDatasetDisplay(item)}
                          data-testid="core-ai-model-table-train-detail-drawer-tooltip-4"
                        >
                          <Text
                            color={'myGray.700'}
                            overflow={'hidden'}
                            textOverflow={'ellipsis'}
                            whiteSpace={'nowrap'}
                            maxW={'130px'}
                            data-testid="core-ai-model-table-train-detail-drawer-text-11"
                          >
                            {getTrainDatasetDisplay(item)}
                          </Text>
                        </MyTooltip>
                      </Td>
                      <Td data-testid="core-ai-model-table-train-detail-drawer-td-6">
                        {renderResult(item)}
                      </Td>
                      <Td data-testid="core-ai-model-table-train-detail-drawer-td-7">
                        {renderOperations(item)}
                      </Td>
                    </Tr>
                  ))}
                </Tbody>
              </Table>
            </ScrollData>
          </DrawerBody>
        </DrawerContent>
      </Drawer>

      <TrainExceptionModal
        error={
          selectedError
            ? {
                taskId: selectedError.taskId,
                errorMsg: selectedError.errorMsg as RerankEnhancedErrorMessage
              }
            : null
        }
        onClose={handleCloseErrorModal}
        onRetry={handleRetryErrorTask}
        isRetrying={selectedError ? retryingTaskIds.has(selectedError.taskId) : false}
        data-testid="core-ai-model-table-train-detail-drawer-trainexceptionmodal-"
      />

      <DeleteConfirmModal data-testid="core-ai-model-table-train-detail-drawer-deleteconfirmmodal-m" />
    </>
  );
};

export default TrainDetailDrawer;
