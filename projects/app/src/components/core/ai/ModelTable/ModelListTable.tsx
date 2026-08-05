import {
  Box,
  Button,
  Checkbox,
  HStack,
  Table,
  TableContainer,
  Tbody,
  Td,
  Th,
  Thead,
  Tr
} from '@chakra-ui/react';
import Avatar from '@fastgpt/web/components/common/Avatar';
import CopyBox from '@fastgpt/web/components/common/String/CopyBox';
import MyTag from '@fastgpt/web/components/common/Tag';
import TableHeaderFilter from '@fastgpt/web/components/common/TableHeaderFilter';
import MyTooltip from '@fastgpt/web/components/common/MyTooltip';
import MyIcon from '@fastgpt/web/components/common/Icon';
import EllipsisTooltip from '@fastgpt/web/components/common/EllipsisTooltip';
import { LazyCollaboratorProvider } from '@/components/support/permission/MemberManager/context';
import { ReadRoleVal } from '@fastgpt/global/support/permission/constant';
import { getModelCollaborators, updateModelCollaborators } from '@/web/common/system/api';
import { clientInitData } from '@/web/common/system/staticData';
import { getDatasetsWithChildren } from '@/web/core/dataset/api';
import { DatasetTypeEnum } from '@fastgpt/global/core/dataset/constants';
import { formatTime2YMDHMS } from '@fastgpt/global/common/string/time';
import { useRequest } from '@fastgpt/web/hooks/useRequest';
import { useToast } from '@fastgpt/web/hooks/useToast';
import type { Dispatch, SetStateAction } from 'react';
import { useState, useEffect, useMemo } from 'react';
import type { DatasetListItemType } from '@fastgpt/global/core/dataset/type';
import type { ModelTypeEnum } from '@fastgpt/global/core/ai/model';
import type { ModelReference } from '@fastgpt/service/support/permission/model/reference';
import type {
  ModelTabType,
  I18nT,
  ModelRow,
  OpenTrainModelHandler,
  TeamPermission,
  TrainDetailModel
} from './types';
import { modelTableTabValues } from './types';
import { hasErrorTrainTask, hasRunningTrainTask } from './helpers/trainStatus';
import ModelReferenceModal from './ModelReferenceModal';

export type ModelListTableProps = {
  t: I18nT;
  tabType: ModelTabType;
  modelList: ModelRow[];
  permissionConfig: boolean;
  hasManagePer: boolean;
  userPermission: TeamPermission;
  selectedItems: ModelRow[];
  toggleSelect: (item: ModelRow) => void;
  isSelected: (item: ModelRow) => boolean;
  isSelecteAll: boolean;
  selectAllTrigger: () => void;
  trainTaskCountSortOrder?: 'asc' | 'desc';
  toggleTrainTaskCountSort: () => void;
  trainTimeSortOrder?: 'asc' | 'desc';
  toggleTrainTimeSort?: () => void;
  handleOpenTrainDrawer: OpenTrainModelHandler;
  setTrainDetailDrawer: Dispatch<SetStateAction<TrainDetailModel | null>>;
  modelType: ModelTypeEnum | '';
  onModelTypeChange: (val: ModelTypeEnum | '') => void;
  modelTypeList: { label: string; value: ModelTypeEnum | '' }[];
};

type DatasetInfo = {
  datasetNameMap: Record<string, string>;
  allDatasetIds: string[];
};

type ModelTableRowProps = {
  item: ModelRow;
  tabType: ModelTabType;
  t: I18nT;
  permissionConfig: boolean;
  hasManagePer: boolean;
  userPermission: TeamPermission;
  toggleSelect: (item: ModelRow) => void;
  isSelected: (item: ModelRow) => boolean;
  handleOpenTrainDrawer: OpenTrainModelHandler;
  setTrainDetailDrawer: Dispatch<SetStateAction<TrainDetailModel | null>>;
  datasetInfo: DatasetInfo;
  showModelId: boolean;
  handleCollaboratorError: (references: ModelReference[]) => void;
};

type TableActionCellProps = {
  item: ModelRow;
  tabType: ModelTabType;
  t: I18nT;
  permissionConfig: boolean;
  hasManagePer: boolean;
  userPermission: TeamPermission;
  handleOpenTrainDrawer: OpenTrainModelHandler;
  handleCollaboratorError: (references: ModelReference[]) => void;
};

const ModelListTable = ({
  t,
  tabType,
  modelList,
  permissionConfig,
  hasManagePer,
  userPermission,
  toggleSelect,
  isSelected,
  isSelecteAll,
  selectAllTrigger,
  trainTaskCountSortOrder,
  toggleTrainTaskCountSort,
  trainTimeSortOrder,
  toggleTrainTimeSort,
  handleOpenTrainDrawer,
  setTrainDetailDrawer,
  modelType,
  onModelTypeChange,
  modelTypeList
}: ModelListTableProps) => {
  const showTrainedModelColumns = tabType === modelTableTabValues.custom;
  const showTrainTaskColumn = tabType === modelTableTabValues.base;
  const [showModelId, setShowModelId] = useState(false);
  const hasSelectableModel = useMemo(
    () => modelList.some((item) => item.permission.hasManagePer),
    [modelList]
  );

  // Reference warning dialog state
  const [referenceDialog, setReferenceDialog] = useState<{
    isOpen: boolean;
    references: ModelReference[];
  }>({ isOpen: false, references: [] });

  const handleCollaboratorError = (references: ModelReference[]) => {
    setReferenceDialog({ isOpen: true, references });
  };

  const [datasetInfo, setDatasetInfo] = useState<DatasetInfo>({
    datasetNameMap: {},
    allDatasetIds: []
  });

  const { runAsync: loadDatasets } = useRequest(
    async () => {
      const datasets = await getDatasetsWithChildren({ parentId: null });

      type DatasetTreeItem = DatasetListItemType & {
        children?: DatasetTreeItem[];
      };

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
      }
    }
  );

  useEffect(() => {
    if (showTrainedModelColumns) {
      loadDatasets();
    }
  }, [showTrainedModelColumns, loadDatasets]);

  return (
    <>
      <TableContainer
        mt={4}
        flex={'1 0 0'}
        h={0}
        overflowY={'auto'}
        data-testid="core-ai-model-table-model-list-table-table-container-1"
      >
        <Table data-testid="core-ai-model-table-model-list-table-table-1">
          <Thead data-testid="core-ai-model-table-model-list-table-thead-1">
            <Tr color={'myGray.600'} data-testid="core-ai-model-table-model-list-table-tr-1">
              <Th
                fontSize={'xs'}
                w={showTrainedModelColumns ? '180px' : undefined}
                data-testid="core-ai-model-table-model-list-table-th-1"
              >
                <HStack data-testid="core-ai-model-table-model-list-table-hstack-1">
                  {permissionConfig && hasManagePer && (
                    <Box w="20px" mr={1} data-testid="core-ai-model-table-model-list-table-box-1">
                      {hasSelectableModel && (
                        <Checkbox
                          isChecked={isSelecteAll}
                          onChange={selectAllTrigger}
                          data-testid="core-ai-model-table-model-list-table-checkbox-1"
                        ></Checkbox>
                      )}
                    </Box>
                  )}
                  <HStack
                    spacing={1}
                    cursor={'pointer'}
                    onClick={() => setShowModelId(!showModelId)}
                    data-testid="core-ai-model-table-model-list-table-hstack-2"
                  >
                    <Box data-testid="core-ai-model-table-model-list-table-box-2">
                      {showModelId ? t('account:model.model_id') : t('common:model.name')}
                    </Box>
                    <MyIcon
                      name={'modal/changePer'}
                      w={'1rem'}
                      data-testid="core-ai-model-table-model-list-table-icon-1"
                    />
                  </HStack>
                </HStack>
              </Th>
              <Th
                fontSize={'xs'}
                w={showTrainedModelColumns ? '132px' : undefined}
                data-testid="core-ai-model-table-model-list-table-th-2"
              >
                <TableHeaderFilter
                  value={modelType || undefined}
                  onChange={(val) => onModelTypeChange((val as ModelTypeEnum) || '')}
                  options={modelTypeList
                    .filter((item) => item.value !== '')
                    .map((item) => ({ key: item.value, label: item.label }))}
                  label={t('common:model.model_type')}
                  allLabel={t('common:model.all_type')}
                  data-testid="core-ai-model-table-model-list-table-tableheaderfilter-tab-1"
                />
              </Th>
              {showTrainedModelColumns ? (
                <>
                  <Th
                    fontSize={'xs'}
                    w={'250px'}
                    cursor={'pointer'}
                    userSelect={'none'}
                    onClick={() => toggleTrainTimeSort?.()}
                    data-testid="core-ai-model-table-model-list-table-th-3"
                  >
                    <HStack spacing={1} data-testid="core-ai-model-table-model-list-table-hstack-3">
                      <Box data-testid="core-ai-model-table-model-list-table-box-3">
                        {t('account_model:train_detail_train_time')}
                      </Box>
                      {trainTimeSortOrder ? (
                        <MyIcon
                          name={
                            trainTimeSortOrder === 'asc' ? 'common/table/asc' : 'common/table/desc'
                          }
                          w={'12px'}
                          cursor={'pointer'}
                          color={'primary.600'}
                          data-testid="core-ai-model-table-model-list-table-icon-2"
                        />
                      ) : (
                        <MyIcon
                          name={'common/table/sort'}
                          w={'12px'}
                          cursor={'pointer'}
                          color={'myGray.400'}
                          _hover={{ color: 'primary.600' }}
                          data-testid="core-ai-model-table-model-list-table-icon-3"
                        />
                      )}
                    </HStack>
                  </Th>
                  <Th
                    fontSize={'xs'}
                    w={'150px'}
                    data-testid="core-ai-model-table-model-list-table-th-4"
                  >
                    {t('account_model:train_detail_trainer')}
                  </Th>
                  <Th
                    fontSize={'xs'}
                    w={'80px'}
                    data-testid="core-ai-model-table-model-list-table-th-5"
                  >
                    {t('account_model:train_data')}
                  </Th>
                </>
              ) : (
                <Th fontSize={'xs'} data-testid="core-ai-model-table-model-list-table-th-6">
                  {t('common:model.billing')}
                </Th>
              )}
              {showTrainTaskColumn && (
                <Th
                  fontSize={'xs'}
                  cursor={'pointer'}
                  userSelect={'none'}
                  onClick={toggleTrainTaskCountSort}
                  data-testid="core-ai-model-table-model-list-table-th-7"
                >
                  <HStack spacing={1} data-testid="core-ai-model-table-model-list-table-hstack-4">
                    <Box data-testid="core-ai-model-table-model-list-table-box-4">
                      {t('account_model:train_task_count')}
                    </Box>
                    {trainTaskCountSortOrder ? (
                      <MyIcon
                        name={
                          trainTaskCountSortOrder === 'asc'
                            ? 'common/table/asc'
                            : 'common/table/desc'
                        }
                        w={'12px'}
                        cursor={'pointer'}
                        color={'primary.600'}
                        data-testid="core-ai-model-table-model-list-table-icon-4"
                      />
                    ) : (
                      <MyIcon
                        name={'common/table/sort'}
                        w={'12px'}
                        cursor={'pointer'}
                        color={'myGray.400'}
                        _hover={{ color: 'primary.600' }}
                        data-testid="core-ai-model-table-model-list-table-icon-5"
                      />
                    )}
                  </HStack>
                </Th>
              )}
              {permissionConfig && (
                <>
                  <Th fontSize={'xs'} data-testid="core-ai-model-table-model-list-table-th-8">
                    {t('account:model.creator')}
                  </Th>
                  <Th fontSize={'xs'} data-testid="core-ai-model-table-model-list-table-th-9">
                    {t('account:model.permission_label')}
                  </Th>
                </>
              )}
              <Th
                fontSize={'xs'}
                w={showTrainedModelColumns ? '240px' : undefined}
                data-testid="core-ai-model-table-model-list-table-th-10"
              >
                {t('account_model:action')}
              </Th>
            </Tr>
          </Thead>
          <Tbody data-testid="core-ai-model-table-model-list-table-tbody-1">
            {modelList.map((item) => (
              <ModelTableRow
                key={item.id}
                item={item}
                tabType={tabType}
                t={t}
                permissionConfig={permissionConfig}
                hasManagePer={hasManagePer}
                userPermission={userPermission}
                toggleSelect={toggleSelect}
                isSelected={isSelected}
                handleOpenTrainDrawer={handleOpenTrainDrawer}
                setTrainDetailDrawer={setTrainDetailDrawer}
                datasetInfo={datasetInfo}
                showModelId={showModelId}
                handleCollaboratorError={handleCollaboratorError}
                data-testid="core-ai-model-table-model-list-table-modeltablerow-tab-1"
              />
            ))}
          </Tbody>
        </Table>
      </TableContainer>

      {/* Reference warning dialog — shown when model permission update is blocked */}
      <ModelReferenceModal
        isOpen={referenceDialog.isOpen}
        references={referenceDialog.references}
        onClose={() => setReferenceDialog({ isOpen: false, references: [] })}
        data-testid="core-ai-model-table-model-list-table-modelreferencemodal-mod"
      />
    </>
  );
};

const ModelTableRow = ({
  item,
  tabType,
  t,
  permissionConfig,
  hasManagePer,
  userPermission,
  toggleSelect,
  isSelected,
  handleOpenTrainDrawer,
  setTrainDetailDrawer,
  datasetInfo,
  showModelId,
  handleCollaboratorError
}: ModelTableRowProps) => {
  const showTrainedModelColumns = tabType === modelTableTabValues.custom;
  const showTrainTaskColumn = tabType === modelTableTabValues.base;
  const trainTaskCount = item.trainTaskSummary?.totalCount || 0;
  const showRunningTask = hasRunningTrainTask(item.trainTaskSummary);
  const showErrorTask = hasErrorTrainTask(item.trainTaskSummary);

  const onClickTrainTaskCell = () => {
    if (trainTaskCount === 0 || !item.trainableModelType) return;
    setTrainDetailDrawer({
      id: item.id,
      model: item.model,
      name: item.name,
      baseModelType: item.trainableModelType
    });
  };

  const latestTask = useMemo(() => {
    return showTrainedModelColumns ? item.trainTaskSummary?.latestTask : undefined;
  }, [showTrainedModelColumns, item.trainTaskSummary]);

  const trainDatasetDisplay = useMemo(() => {
    if (!showTrainedModelColumns || !latestTask) return '-';

    const currentDatasetIds = Array.from(new Set((latestTask.datasetIds || []).filter(Boolean)));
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

    return '-';
  }, [showTrainedModelColumns, latestTask, datasetInfo, t]);

  return (
    <Tr _hover={{ bg: 'myGray.50' }} data-testid="core-ai-model-table-model-list-table-tr-2">
      <Td fontSize={'sm'} data-testid="core-ai-model-table-model-list-table-td-1">
        <HStack data-testid="core-ai-model-table-model-list-table-hstack-5">
          {permissionConfig && (
            <Box w="20px" mr={1} data-testid="core-ai-model-table-model-list-table-box-5">
              {item.permission.hasManagePer && (
                <Checkbox
                  isChecked={isSelected(item)}
                  onChange={() => toggleSelect(item)}
                  data-testid="core-ai-model-table-model-list-table-checkbox-2"
                ></Checkbox>
              )}
            </Box>
          )}
          <Avatar
            src={item.avatar}
            w={'1.2rem'}
            data-testid="core-ai-model-table-model-list-table-avatar-1"
          />
          <CopyBox
            value={showModelId ? item.id : item.name}
            color={'myGray.900'}
            fontWeight={'500'}
            data-testid="core-ai-model-table-model-list-table-copybox-box-1"
          >
            {showModelId ? item.id : item.name}
          </CopyBox>
        </HStack>
      </Td>
      <Td data-testid="core-ai-model-table-model-list-table-td-2">
        <MyTag
          colorSchema={item.tagColor as any}
          data-testid="core-ai-model-table-model-list-table-tag-1"
        >
          {item.typeLabel}
        </MyTag>
      </Td>
      {showTrainedModelColumns ? (
        <>
          <Td
            fontSize={'sm'}
            color={'myGray.700'}
            data-testid="core-ai-model-table-model-list-table-td-3"
          >
            {latestTask?.createTime ? formatTime2YMDHMS(latestTask.createTime) : '-'}
          </Td>
          <Td
            fontSize={'sm'}
            color={'myGray.700'}
            data-testid="core-ai-model-table-model-list-table-td-4"
          >
            {latestTask?.creatorName || '-'}
          </Td>
          <Td fontSize={'sm'} data-testid="core-ai-model-table-model-list-table-td-5">
            <EllipsisTooltip
              label={trainDatasetDisplay}
              color={'myGray.700'}
              data-testid="core-ai-model-table-model-list-table-ellipsistooltip-el-1"
            />
          </Td>
        </>
      ) : (
        <Td fontSize={'sm'} data-testid="core-ai-model-table-model-list-table-td-6">
          {item.priceLabel}
        </Td>
      )}
      {showTrainTaskColumn && (
        <Td
          fontSize={'sm'}
          cursor={trainTaskCount > 0 && item.trainableModelType ? 'pointer' : 'default'}
          onClick={onClickTrainTaskCell}
          data-testid="core-ai-model-table-model-list-table-td-7"
        >
          {trainTaskCount > 0 ? (
            <HStack spacing={1} data-testid="core-ai-model-table-model-list-table-hstack-6">
              <Box
                color={'blue.500'}
                _hover={item.trainableModelType ? { textDecoration: 'underline' } : undefined}
                data-testid="core-ai-model-table-model-list-table-box-6"
              >
                {trainTaskCount}
              </Box>
              {showErrorTask && (
                <MyTooltip
                  label={t('account_model:has_error_train_task')}
                  data-testid="core-ai-model-table-model-list-table-tooltip-1"
                >
                  <MyIcon
                    name={'infoRounded'}
                    w={'16px'}
                    h={'16px'}
                    color={'red.500'}
                    cursor={'pointer'}
                    data-testid="core-ai-model-table-model-list-table-icon-6"
                  />
                </MyTooltip>
              )}
              {showRunningTask && (
                <MyTooltip
                  label={t('account_model:has_running_train_task')}
                  data-testid="core-ai-model-table-model-list-table-tooltip-2"
                >
                  <Box
                    cursor={'pointer'}
                    display={'flex'}
                    alignItems={'center'}
                    justifyContent={'center'}
                    sx={{
                      '@keyframes modelTrainTaskSpin': {
                        from: {
                          transform: 'rotate(0deg)'
                        },
                        to: {
                          transform: 'rotate(360deg)'
                        }
                      },
                      animation: 'modelTrainTaskSpin 1s linear infinite'
                    }}
                    data-testid="core-ai-model-table-model-list-table-box-7"
                  >
                    <MyIcon
                      name={'common/running'}
                      w={'16px'}
                      h={'16px'}
                      transform={'scaleX(-1)'}
                      data-testid="core-ai-model-table-model-list-table-icon-7"
                    />
                  </Box>
                </MyTooltip>
              )}
            </HStack>
          ) : (
            <Box color={'myGray.500'} data-testid="core-ai-model-table-model-list-table-box-8">
              -
            </Box>
          )}
        </Td>
      )}
      {permissionConfig && (
        <>
          <Td
            fontSize={'sm'}
            color={'myGray.700'}
            data-testid="core-ai-model-table-model-list-table-td-8"
          >
            {item.sourceMember?.name || (item.isCustom ? '-' : 'System')}
          </Td>
          <Td fontSize={'sm'} data-testid="core-ai-model-table-model-list-table-td-9">
            <MyTag
              type="borderFill"
              colorSchema={item.isShared ? 'blue' : 'gray'}
              data-testid="core-ai-model-table-model-list-table-tag-2"
            >
              {item.isShared
                ? t('account:model.permission_public')
                : t('account:model.permission_private')}
            </MyTag>
          </Td>
        </>
      )}
      <Td fontSize={'sm'} data-testid="core-ai-model-table-model-list-table-td-10">
        <ModelTableActionCell
          item={item}
          tabType={tabType}
          t={t}
          permissionConfig={permissionConfig}
          hasManagePer={hasManagePer}
          userPermission={userPermission}
          handleOpenTrainDrawer={handleOpenTrainDrawer}
          handleCollaboratorError={handleCollaboratorError}
          data-testid="core-ai-model-table-model-list-table-modeltableactioncell-ta"
        />
      </Td>
    </Tr>
  );
};

const ModelTableActionCell = ({
  item,
  tabType,
  t,
  permissionConfig,
  hasManagePer,
  userPermission,
  handleOpenTrainDrawer,
  handleCollaboratorError
}: TableActionCellProps) => {
  const showPermissionButton = permissionConfig && item.permission.hasManagePer;
  const showTrainButton = tabType === modelTableTabValues.base && !!item.trainableModelType;
  const { toast } = useToast();

  if (!showPermissionButton && !showTrainButton) {
    return null;
  }

  const trainButton = showTrainButton ? (
    <Button
      size={'sm'}
      variant={'whiteBase'}
      fontSize={'12px'}
      onClick={() => handleOpenTrainDrawer(item.trainableModelType!, item.id, item.model)}
      data-testid="core-ai-model-table-model-list-table-btn-1"
    >
      {t('account_model:train')}
    </Button>
  ) : null;

  return (
    <HStack spacing={2} data-testid="core-ai-model-table-model-list-table-hstack-7">
      {showPermissionButton && (
        <LazyCollaboratorProvider
          selectedHint={item.isShared ? t('account_model:model_permission_public_hint') : undefined}
          defaultRole={ReadRoleVal}
          onGetCollaboratorList={() => getModelCollaborators(item.id)}
          onUpdateCollaborators={async ({ collaborators }) => {
            try {
              await updateModelCollaborators({
                collaborators,
                modelIds: [item.id]
              });
            } catch (err: any) {
              const refs = err?.data?.references;
              if (err?.code === 409 && refs?.length > 0) {
                handleCollaboratorError(refs);
                throw err;
              }
              if (err?.code === 409 && err?.message) {
                toast({
                  title: t(err.message as any),
                  status: 'error'
                });
                return;
              }
              throw err;
            }
          }}
          refetchResource={() => clientInitData()}
          permission={userPermission}
          data-testid="core-ai-model-table-model-list-table-lazycollaboratorprovide"
        >
          {({ onOpenManageModal }) => (
            <Button
              size={'sm'}
              variant={'whiteBase'}
              fontSize={'12px'}
              onClick={onOpenManageModal}
              data-testid="core-ai-model-table-model-list-table-open-manage-modal-btn"
            >
              {t('common:permission.Permission')}
            </Button>
          )}
        </LazyCollaboratorProvider>
      )}
      {showTrainButton && (
        <MyTooltip
          label={t('account_model:base_model_train_tip')}
          data-testid="core-ai-model-table-model-list-table-tooltip-3"
        >
          {trainButton}
        </MyTooltip>
      )}
    </HStack>
  );
};

export default ModelListTable;
