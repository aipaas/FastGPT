import React, { useEffect, useMemo, useState } from 'react';
import { Box, Flex, Switch, Input } from '@chakra-ui/react';
import { useConfirm } from '@fastgpt/web/hooks/useConfirm';
import { useForm } from 'react-hook-form';
import type { DatasetItemType } from '@fastgpt/global/core/dataset/type';
import Avatar from '@fastgpt/web/components/common/Avatar';
import { useTranslation } from 'next-i18next';
import { useSystemStore } from '@/web/common/system/useSystemStore';
import { useRequest } from '@fastgpt/web/hooks/useRequest';
import AIModelSelector from '@/components/Select/AIModelSelector';
import { postRebuildEmbedding } from '@/web/core/dataset/api/training';
import type { EmbeddingModelItemType } from '@fastgpt/global/core/ai/model.schema';
import { useContextSelector } from 'use-context-selector';
import { DatasetPageContext } from '@/web/core/dataset/context/datasetPageContext';
import MyDivider from '@fastgpt/web/components/common/MyDivider/index';
import { DatasetTypeEnum, DatasetTypeMap } from '@fastgpt/global/core/dataset/constants';
import QuestionTip from '@fastgpt/web/components/common/MyTooltip/QuestionTip';
import FormLabel from '@fastgpt/web/components/common/MyBox/FormLabel';
import MyIcon from '@fastgpt/web/components/common/Icon';
import { DatasetRoleList } from '@fastgpt/global/support/permission/dataset/constant';
import MemberManager from '../../MemberManager';
import {
  getCollaboratorList,
  postUpdateDatasetCollaborators,
  deleteDatasetCollaborators
} from '@/web/core/dataset/api/collaborator';
import DatasetTypeTag from '@/components/core/dataset/DatasetTypeTag';
import dynamic from 'next/dynamic';
import type { EditAPIDatasetInfoFormType } from './components/EditApiServiceModal';
import { type EditResourceInfoFormType } from '@/components/common/Modal/EditResourceModal';
import MyTooltip from '@fastgpt/web/components/common/MyTooltip';
import { isDatabaseDataset } from '@/pageComponents/dataset/utils/index';
import { getDatabaseTypeConfig } from '@/pageComponents/dataset/detail/Import/components/databaseTypeConfig';
import { ReadRoleVal } from '@fastgpt/global/support/permission/constant';

const EditResourceModal = dynamic(() => import('@/components/common/Modal/EditResourceModal'));
const EditAPIDatasetInfoModal = dynamic(() => import('./components/EditApiServiceModal'));

const Info = ({ datasetId }: { datasetId: string }) => {
  const { t } = useTranslation();
  const {
    datasetDetail,
    loadDatasetDetail,
    updateDataset,
    rebuildingCount,
    trainingCount,
    isDatabaseType: isDatabase
  } = useContextSelector(DatasetPageContext, (v) => v);
  const { feConfigs, llmModelList, embeddingModelList, getVlmModelList } = useSystemStore();

  const [editedDataset, setEditedDataset] = useState<EditResourceInfoFormType>();
  const [editedAPIDataset, setEditedAPIDataset] = useState<EditAPIDatasetInfoFormType>();
  const refetchDatasetTraining = useContextSelector(
    DatasetPageContext,
    (v) => v.refetchDatasetTraining
  );
  const { setValue, register, handleSubmit, watch, reset } = useForm<DatasetItemType>({
    defaultValues: datasetDetail
  });

  const vectorModel = watch('vectorModel');
  const agentModel = watch('agentModel');

  const vllmModelList = useMemo(() => getVlmModelList(), [getVlmModelList]);
  const filteredEmbeddingModelList = useMemo(
    () =>
      embeddingModelList
        .filter((item) => !item.isTuned)
        .map((item) => ({
          label: item.name,
          value: item.id
        })),
    [embeddingModelList]
  );
  const llmModelSelectList = useMemo(
    () =>
      llmModelList.map((item) => ({
        label: item.name,
        value: item.id
      })),
    [llmModelList]
  );
  const vlmModelSelectList = useMemo(
    () =>
      vllmModelList.map((item) => ({
        label: item.name,
        value: item.id
      })),
    [vllmModelList]
  );
  const vlmModel = watch('vlmModel');

  const { openConfirm: onOpenConfirmRebuild, ConfirmModal: ConfirmRebuildModal } = useConfirm({
    title: t('common:action_confirm'),
    content: t('dataset:confirm_to_rebuild_embedding_tip'),
    type: 'delete'
  });
  const { openConfirm: onOpenConfirmSyncSchedule, ConfirmModal: ConfirmSyncScheduleModal } =
    useConfirm({
      title: t('common:action_confirm')
    });

  const { runAsync: onSave } = useRequest(
    (data: DatasetItemType) => {
      return updateDataset({
        id: datasetId,
        agentModelId: data.agentModel?.id,
        vlmModelId: data.vlmModel?.id ?? null,
        externalReadUrl: data.externalReadUrl
      });
    },
    {
      successToast: t('common:update_success'),
      errorToast: t('common:update_failed')
    }
  );

  const { runAsync: onRebuilding } = useRequest(
    (vectorModel: EmbeddingModelItemType) => {
      return postRebuildEmbedding({
        datasetId,
        vectorModelId: vectorModel?.id
      });
    },
    {
      onSuccess() {
        refetchDatasetTraining();
        loadDatasetDetail(datasetId);
      },
      successToast: t('dataset:rebuild_embedding_start_tip'),
      errorToast: t('common:update_failed')
    }
  );

  const { runAsync: onEditBaseInfo } = useRequest(updateDataset, {
    onSuccess() {
      setEditedDataset(undefined);
    },
    successToast: t('common:update_success'),
    errorToast: t('common:update_failed')
  });

  useEffect(() => {
    reset(datasetDetail);
  }, [datasetDetail, datasetDetail._id, reset]);

  const isTraining = rebuildingCount > 0 || trainingCount > 0;

  const {
    agentModel: showAgentModelConfig,
    vectorModel: showVectorModel,
    vlmModel: showVlmModel
  } = DatasetTypeMap[datasetDetail.type]?.formConfig || {};

  const isStructureDocument = datasetDetail?.type === DatasetTypeEnum.structureDocument;

  return (
    <Box w={'100%'} h={'100%'} p={6} data-testid="dataset-detail-info-index-box-1">
      <Box data-testid="dataset-detail-info-index-box-2">
        <Flex mb={2} alignItems={'center'} data-testid="dataset-detail-info-index-flex-1">
          <Avatar
            src={datasetDetail.avatar}
            w={'20px'}
            h={'20px'}
            borderRadius={'xs'}
            data-testid="dataset-detail-info-index-avatar-1"
          />
          <Box ml={1.5} data-testid="dataset-detail-info-index-box-3">
            <MyTooltip label={datasetDetail.name} data-testid="dataset-detail-info-index-tooltip-1">
              <Box
                fontWeight={'bold'}
                color={'myGray.900'}
                className={'textEllipsis'}
                maxW={'180px'}
                lineHeight={'20px'}
                data-testid="dataset-detail-info-index-box-4"
              >
                {datasetDetail.name}
              </Box>
            </MyTooltip>
          </Box>
          {datasetDetail.permission.hasManagePer && (
            <MyIcon
              pl={1.5}
              name={'edit'}
              _hover={{ color: 'primary.600' }}
              w={'0.875rem'}
              cursor={'pointer'}
              onClick={() =>
                setEditedDataset({
                  id: datasetDetail._id,
                  name: datasetDetail.name,
                  avatar: datasetDetail.avatar,
                  intro: datasetDetail.intro
                })
              }
              data-testid="dataset-detail-info-index-icon-1"
            />
          )}
        </Flex>
        {DatasetTypeMap[datasetDetail.type] && (
          <Flex
            alignItems={'center'}
            justifyContent={'space-between'}
            data-testid="dataset-detail-info-index-flex-2"
          >
            <DatasetTypeTag
              type={datasetDetail.type}
              data-testid="dataset-detail-info-index-datasettypetag-el-1"
            />
          </Flex>
        )}
        <MyTooltip
          label={datasetDetail.intro || t('common:core.dataset.Intro Placeholder')}
          data-testid="dataset-detail-info-index-tooltip-2"
        >
          <Box
            lineHeight={'20px'}
            className={'textEllipsis3'}
            pt={3}
            wordBreak={'break-all'}
            fontSize={'xs'}
            color={'myGray.500'}
            data-testid="dataset-detail-info-index-box-5"
          >
            {datasetDetail.intro || t('common:core.dataset.Intro Placeholder')}
          </Box>
        </MyTooltip>
      </Box>

      <MyDivider
        mt={3}
        mb={4}
        h={'2px'}
        maxW={'500px'}
        data-testid="dataset-detail-info-index-divider-1"
      />

      <Box data-testid="dataset-detail-info-index-box-6">
        <Flex w={'100%'} flexDir={'column'} data-testid="dataset-detail-info-index-flex-3">
          <FormLabel
            fontSize={'mini'}
            fontWeight={'500'}
            data-testid="dataset-detail-info-index-form-label-1"
          >
            {t('common:core.dataset.Dataset ID')}
          </FormLabel>
          <Box fontSize={'mini'} data-testid="dataset-detail-info-index-box-7">
            {datasetDetail._id}
          </Box>
        </Flex>

        {isDatabase && datasetDetail.databaseConfig?.clientType && (
          <Flex w={'100%'} flexDir={'column'} mt={5} data-testid="dataset-detail-info-index-flex-4">
            <FormLabel
              fontSize={'mini'}
              fontWeight={'500'}
              data-testid="dataset-detail-info-index-form-label-2"
            >
              {t('dataset:database_type')}
            </FormLabel>
            <Box fontSize={'mini'} data-testid="dataset-detail-info-index-box-8">
              {getDatabaseTypeConfig(datasetDetail.databaseConfig.clientType)?.name ||
                datasetDetail.databaseConfig.clientType}
            </Box>
          </Flex>
        )}

        {!showVectorModel?.isHidden && !isStructureDocument && (
          <Box mt={5} w={'100%'} data-testid="dataset-detail-info-index-box-9">
            <Flex alignItems={'center'} data-testid="dataset-detail-info-index-flex-5">
              <FormLabel
                fontWeight={'500'}
                flex={'1 0 0'}
                fontSize={'mini'}
                data-testid="dataset-detail-info-index-form-label-3"
              >
                {t('common:core.ai.model.Vector Model')}
              </FormLabel>
              {!isDatabase && (
                <MyTooltip
                  label={t('dataset:vector_model_max_tokens_tip')}
                  data-testid="dataset-detail-info-index-tooltip-3"
                >
                  <Box fontSize={'mini'} data-testid="dataset-detail-info-index-box-10">
                    {t('dataset:chunk_max_tokens')}: {vectorModel?.maxToken || 0}
                  </Box>
                </MyTooltip>
              )}
            </Flex>
            <Box pt={2} data-testid="dataset-detail-info-index-box-11">
              <AIModelSelector
                w={'100%'}
                value={vectorModel?.id}
                fontSize={'mini'}
                disableTip={
                  isTraining
                    ? t(
                        'dataset:the_knowledge_base_has_indexes_that_are_being_trained_or_being_rebuilt'
                      )
                    : undefined
                }
                list={filteredEmbeddingModelList}
                onChange={(e) => {
                  const vectorModel = embeddingModelList.find((item) => item.id === e);
                  if (!vectorModel) return;
                  return onOpenConfirmRebuild({
                    onConfirm: async () => {
                      await onRebuilding(vectorModel);
                      setValue('vectorModel', vectorModel);
                    }
                  })();
                }}
                data-testid="dataset-detail-info-index-model-selector-1"
              />
            </Box>
          </Box>
        )}

        {!showAgentModelConfig?.isHidden && (
          <Box pt={5} data-testid="dataset-detail-info-index-box-12">
            <FormLabel
              fontSize={'mini'}
              fontWeight={'500'}
              data-testid="dataset-detail-info-index-form-label-4"
            >
              {t('common:core.ai.model.Dataset Agent Model')}
            </FormLabel>
            <Box pt={2} data-testid="dataset-detail-info-index-box-13">
              <AIModelSelector
                w={'100%'}
                value={agentModel.id}
                list={llmModelSelectList}
                fontSize={'mini'}
                onChange={(e) => {
                  const agentModel = llmModelList.find((item) => item.id === e);
                  if (!agentModel) return;
                  setValue('agentModel', agentModel);
                  return handleSubmit((data) => onSave({ ...data, agentModel: agentModel }))();
                }}
                data-testid="dataset-detail-info-index-model-selector-2"
              />
            </Box>
          </Box>
        )}

        {!showVlmModel?.isHidden && (
          <Box pt={5} data-testid="dataset-detail-info-index-box-14">
            <FormLabel
              fontSize={'mini'}
              fontWeight={'500'}
              data-testid="dataset-detail-info-index-form-label-5"
            >
              {t('dataset:vllm_model')}
            </FormLabel>
            <Box pt={2} data-testid="dataset-detail-info-index-box-15">
              <AIModelSelector
                w={'100%'}
                clearable
                value={vlmModel?.model}
                list={vlmModelSelectList}
                fontSize={'mini'}
                onChange={(e) => {
                  const vlmModel = vllmModelList.find((item) => item.id === e);
                  setValue('vlmModel', vlmModel);
                  return handleSubmit((data) => onSave({ ...data, vlmModel }))();
                }}
                data-testid="dataset-detail-info-index-model-selector-3"
              />
            </Box>
          </Box>
        )}

        {feConfigs?.isPlus && !isDatabaseDataset(datasetDetail?.type || '') && (
          <Flex alignItems={'center'} pt={5} data-testid="dataset-detail-info-index-flex-6">
            <FormLabel
              fontSize={'mini'}
              fontWeight={'500'}
              data-testid="dataset-detail-info-index-form-label-6"
            >
              {t('dataset:sync_schedule')}
            </FormLabel>
            <QuestionTip
              ml={1}
              label={t('dataset:sync_schedule_tip')}
              data-testid="dataset-detail-info-index-question-tip-1"
            />
            <Box flex={1} data-testid="dataset-detail-info-index-box-16" />
            <Switch
              isChecked={!!datasetDetail.autoSync}
              onChange={(e) => {
                e.preventDefault();
                const autoSync = e.target.checked;
                const text = autoSync ? t('dataset:open_auto_sync') : t('dataset:close_auto_sync');

                onOpenConfirmSyncSchedule({
                  onConfirm: async () => {
                    return updateDataset({
                      id: datasetId,
                      autoSync
                    });
                  },
                  customContent: text
                })();
              }}
              data-testid="dataset-detail-info-index-switch-1"
            />
          </Flex>
        )}

        {datasetDetail.type === DatasetTypeEnum.externalFile && (
          <>
            <Box
              w={'100%'}
              alignItems={'center'}
              pt={4}
              data-testid="dataset-detail-info-index-box-17"
            >
              <FormLabel
                display={'flex'}
                pb={2}
                fontSize={'mini'}
                fontWeight={'500'}
                data-testid="dataset-detail-info-index-form-label-7"
              >
                <Box data-testid="dataset-detail-info-index-box-18">
                  {t('dataset:external_read_url')}
                </Box>
                <QuestionTip
                  label={t('dataset:external_read_url_tip')}
                  data-testid="dataset-detail-info-index-question-tip-2"
                />
              </FormLabel>
              <Input
                fontSize={'mini'}
                flex={[1, '0 0 320px']}
                placeholder="https://test.com/read?fileId={{fileId}}"
                {...register('externalReadUrl')}
                onBlur={handleSubmit((data) => onSave(data))}
                data-testid="dataset-detail-info-index-httpstestcomrea-input"
              />
            </Box>
          </>
        )}

        {datasetDetail.type === DatasetTypeEnum.apiDataset && (
          <>
            <Box
              w={'100%'}
              alignItems={'center'}
              pt={4}
              data-testid="dataset-detail-info-index-box-19"
            >
              <Flex
                justifyContent={'space-between'}
                mb={1}
                data-testid="dataset-detail-info-index-flex-7"
              >
                <FormLabel
                  fontSize={'mini'}
                  fontWeight={'500'}
                  data-testid="dataset-detail-info-index-form-label-8"
                >
                  {t('dataset:api_url')}
                </FormLabel>
                <MyIcon
                  name={'edit'}
                  w={'14px'}
                  _hover={{ color: 'primary.600' }}
                  cursor={'pointer'}
                  onClick={() =>
                    setEditedAPIDataset({
                      id: datasetDetail._id,
                      apiDatasetServer: datasetDetail.apiDatasetServer
                    })
                  }
                  data-testid="dataset-detail-info-index-icon-2"
                />
              </Flex>
              <Box fontSize={'mini'} data-testid="dataset-detail-info-index-box-20">
                {datasetDetail.apiDatasetServer?.apiServer?.baseUrl}
              </Box>
            </Box>
          </>
        )}

        {datasetDetail.type === DatasetTypeEnum.yuque && (
          <>
            <Box
              w={'100%'}
              alignItems={'center'}
              pt={4}
              data-testid="dataset-detail-info-index-box-21"
            >
              <Flex
                justifyContent={'space-between'}
                mb={1}
                data-testid="dataset-detail-info-index-flex-8"
              >
                <FormLabel
                  fontSize={'mini'}
                  fontWeight={'500'}
                  data-testid="dataset-detail-info-index-form-label-9"
                >
                  {t('dataset:yuque_dataset_config')}
                </FormLabel>
                <MyIcon
                  name={'edit'}
                  w={'14px'}
                  _hover={{ color: 'primary.600' }}
                  cursor={'pointer'}
                  onClick={() =>
                    setEditedAPIDataset({
                      id: datasetDetail._id,
                      apiDatasetServer: datasetDetail.apiDatasetServer
                    })
                  }
                  data-testid="dataset-detail-info-index-icon-3"
                />
              </Flex>
              <Box fontSize={'mini'} data-testid="dataset-detail-info-index-box-22">
                {datasetDetail.apiDatasetServer?.yuqueServer?.userId}
              </Box>
            </Box>
          </>
        )}

        {datasetDetail.type === DatasetTypeEnum.feishu && (
          <>
            <Box
              w={'100%'}
              alignItems={'center'}
              pt={4}
              data-testid="dataset-detail-info-index-box-23"
            >
              <Flex
                justifyContent={'space-between'}
                mb={1}
                data-testid="dataset-detail-info-index-flex-9"
              >
                <FormLabel
                  fontSize={'mini'}
                  fontWeight={'500'}
                  data-testid="dataset-detail-info-index-form-label-10"
                >
                  {t('dataset:feishu_dataset_config')}
                </FormLabel>
                <MyIcon
                  name={'edit'}
                  w={'14px'}
                  _hover={{ color: 'primary.600' }}
                  cursor={'pointer'}
                  onClick={() =>
                    setEditedAPIDataset({
                      id: datasetDetail._id,
                      apiDatasetServer: datasetDetail.apiDatasetServer
                    })
                  }
                  data-testid="dataset-detail-info-index-icon-4"
                />
              </Flex>
              <Box fontSize={'mini'} data-testid="dataset-detail-info-index-box-24">
                {datasetDetail.apiDatasetServer?.feishuServer?.folderToken}
              </Box>
            </Box>
          </>
        )}
      </Box>

      {datasetDetail.permission.hasManagePer && (
        <>
          <MyDivider
            my={4}
            h={'2px'}
            maxW={'500px'}
            data-testid="dataset-detail-info-index-divider-2"
          />
          <Box data-testid="dataset-detail-info-index-box-25">
            <MemberManager
              managePer={{
                defaultRole: ReadRoleVal,
                permission: datasetDetail.permission,
                onGetCollaboratorList: () => getCollaboratorList(datasetId),
                roleList: DatasetRoleList,
                onUpdateCollaborators: (body) =>
                  postUpdateDatasetCollaborators({
                    ...body,
                    datasetId
                  }),
                onDelOneCollaborator: async ({ groupId, tmbId, orgId }) => {
                  if (tmbId) {
                    return deleteDatasetCollaborators({
                      datasetId,
                      tmbId
                    });
                  } else if (groupId) {
                    return deleteDatasetCollaborators({
                      datasetId,
                      groupId
                    });
                  } else if (orgId) {
                    return deleteDatasetCollaborators({
                      datasetId,
                      orgId
                    });
                  }
                }
              }}
              data-testid="dataset-detail-info-index-membermanager-el-1"
            />
          </Box>
        </>
      )}

      <ConfirmRebuildModal
        countDown={10}
        data-testid="dataset-detail-info-index-confirmrebuildmodal-modal-1"
      />
      <ConfirmSyncScheduleModal data-testid="dataset-detail-info-index-confirmsyncschedulemodal-modal" />
      {editedDataset && (
        <EditResourceModal
          {...editedDataset}
          title={t('common:dataset.Edit Info')}
          onClose={() => setEditedDataset(undefined)}
          onEdit={(data) =>
            onEditBaseInfo({
              id: editedDataset.id,
              name: data.name,
              intro: data.intro,
              avatar: data.avatar
            })
          }
          data-testid="dataset-detail-info-index-editresourcemodal-modal-1"
        />
      )}
      {editedAPIDataset && (
        <EditAPIDatasetInfoModal
          {...editedAPIDataset}
          title={t('dataset:edit_dataset_config')}
          onClose={() => setEditedAPIDataset(undefined)}
          onEdit={(data) =>
            updateDataset({
              id: datasetId,
              apiDatasetServer: data.apiDatasetServer
            })
          }
          data-testid="dataset-detail-info-index-editapidatasetinfomodal-modal-"
        />
      )}
    </Box>
  );
};

export default React.memo(Info);
