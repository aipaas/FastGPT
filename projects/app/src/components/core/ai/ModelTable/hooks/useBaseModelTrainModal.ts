import {
  useCallback,
  useDeferredValue,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import type { Dispatch, SetStateAction, MutableRefObject } from 'react';
import { useRequest } from '@fastgpt/web/hooks/useRequest';
import { ModelTypeEnum } from '@fastgpt/global/core/ai/model';
import type { EmbeddingModelItemType, RerankModelItemType } from '@fastgpt/global/core/ai/model.d';
import type { I18nT } from '../types';
import type { DatasetListItemWithChildrenType } from '@fastgpt/global/core/dataset/type';
import type { SelectedDatasetType } from '@fastgpt/global/core/workflow/type/io';
import { DatasetTypeEnum } from '@fastgpt/global/core/dataset/constants';
import { getDatasetsWithChildren } from '@/web/core/dataset/api';
import { createEmbeddingTrainTask, createRerankTrainTask } from '@/web/core/app/api/train';
import type { BaseModelTrainDefaultBaseModel } from '../types';
import {
  buildTreeMeta,
  collectVisibleTreeSelectionMeta,
  computeSelectionStateMap,
  filterTree,
  type TreeSelectionState
} from '../helpers/trainDatasetTree';

type TrainableModelType = ModelTypeEnum.rerank | ModelTypeEnum.embedding;

type BaseModelOption = EmbeddingModelItemType | RerankModelItemType;

type UseBaseModelTrainModalProps = {
  t: I18nT;
  defaultBaseModel?: BaseModelTrainDefaultBaseModel;
  embeddingModelList: EmbeddingModelItemType[];
  reRankModelList: RerankModelItemType[];
  onClose: () => void;
  onSuccess?: () => void;
};

type UseBaseModelTrainModalResponse = {
  baseModelType: TrainableModelType | '';
  selectedBaseModel: string;
  modelName: string;
  setModelName: Dispatch<SetStateAction<string>>;
  isModelNameManuallyEdited: MutableRefObject<boolean>;
  baseModelTypeOptions: { label: string; value: TrainableModelType }[];
  modelOptions: { label: string; value: string }[];
  isFetching: boolean;
  searchKey: string;
  setSearchKey: Dispatch<SetStateAction<string>>;
  filteredTree: DatasetListItemWithChildrenType[];
  selectedDatasets: SelectedDatasetType[];
  selectedLeafIds: Set<string>;
  selectionStateMap: Map<string, TreeSelectionState>;
  mergedExpandedIds: Set<string>;
  visibleLeafIds: string[];
  isAllSelected: boolean;
  isSubmitting: boolean;
  isSubmitDisabled: boolean;
  handleBaseModelTypeChange: (type: string) => void;
  handleBaseModelChange: (model: string) => void;
  handleToggleLeafId: (id: string, checked: boolean) => void;
  handleToggleItem: (item: DatasetListItemWithChildrenType, checked: boolean) => void;
  handleToggleExpand: (id: string) => void;
  handleSelectAll: (checked: boolean) => void;
  handleConfirm: () => void;
};

export const useBaseModelTrainModal = ({
  t,
  defaultBaseModel,
  embeddingModelList,
  reRankModelList,
  onClose,
  onSuccess
}: UseBaseModelTrainModalProps): UseBaseModelTrainModalResponse => {
  const baseModelTypeOptions = useMemo<UseBaseModelTrainModalResponse['baseModelTypeOptions']>(
    () => [
      { label: t('common:model.type.reRank'), value: ModelTypeEnum.rerank as TrainableModelType },
      {
        label: t('common:model.type.embedding'),
        value: ModelTypeEnum.embedding as TrainableModelType
      }
    ],
    [t]
  );

  const [baseModelType, setBaseModelType] = useState<TrainableModelType | ''>(
    defaultBaseModel?.type ?? ModelTypeEnum.rerank
  );
  const [selectedBaseModel, setSelectedBaseModel] = useState<string>(defaultBaseModel?.model ?? '');
  const [modelName, setModelName] = useState('');
  const [treeData, setTreeData] = useState<DatasetListItemWithChildrenType[]>([]);
  const [searchKey, setSearchKey] = useState('');
  const [selectedLeafIds, setSelectedLeafIds] = useState<Set<string>>(new Set());
  const [selectedEmptyFolderIds, setSelectedEmptyFolderIds] = useState<Set<string>>(new Set());
  const [expandedIds, setExpandedIds] = useState<Set<string>>(new Set());
  const isModelNameManuallyEdited = useRef(false);
  const hasInitializedSelection = useRef(false);

  const availableBaseModelList = useMemo(
    () => ({
      rerank: reRankModelList.filter((item) => item.isTuned !== true),
      embedding: embeddingModelList.filter((item) => item.isTuned !== true)
    }),
    [reRankModelList, embeddingModelList]
  );

  const modelOptions = useMemo(() => {
    if (baseModelType === ModelTypeEnum.rerank) {
      return availableBaseModelList.rerank.map((item: BaseModelOption) => ({
        label: item.name,
        value: item.model
      }));
    }
    if (baseModelType === ModelTypeEnum.embedding) {
      return availableBaseModelList.embedding.map((item: BaseModelOption) => ({
        label: item.name,
        value: item.model
      }));
    }
    return [];
  }, [baseModelType, availableBaseModelList]);

  const autoFillModelName = useCallback(
    (modelId: string) => {
      if (isModelNameManuallyEdited.current) return;

      const allModels: BaseModelOption[] = [
        ...availableBaseModelList.rerank,
        ...availableBaseModelList.embedding
      ];
      const found = allModels.find((m) => m.model === modelId);
      if (!found) return;

      const now = new Date();
      const dateStr = `${now.getFullYear()}${String(now.getMonth() + 1).padStart(2, '0')}${String(now.getDate()).padStart(2, '0')}`;
      const randomNum = Math.floor(Math.random() * 900 + 100).toString();
      setModelName(`${found.name}-${dateStr}-${randomNum}`);
    },
    [availableBaseModelList]
  );

  const { runAsync: loadDatasets, loading: isFetching } = useRequest(
    async () => getDatasetsWithChildren({ 
      parentId: null,
    }),
    {
      manual: true,
      onSuccess: (data: DatasetListItemWithChildrenType[]) => {
        setTreeData(data);
      }
    }
  );

  useEffect(() => {
    loadDatasets();
  }, [loadDatasets]);

  useEffect(() => {
    if (defaultBaseModel?.model) {
      autoFillModelName(defaultBaseModel.model);
    }
  }, [autoFillModelName, defaultBaseModel]);

  const { folderLeafIdsMap, allLeafIds, allLeafDatasetMap, emptyFolderIds } = useMemo(
    () => buildTreeMeta(treeData),
    [treeData]
  );

  useEffect(() => {
    if (hasInitializedSelection.current) return;
    if (allLeafIds.length === 0 && emptyFolderIds.length === 0) return;

    setSelectedLeafIds(new Set(allLeafIds));
    setSelectedEmptyFolderIds(new Set(emptyFolderIds));
    hasInitializedSelection.current = true;
  }, [allLeafIds, emptyFolderIds]);

  const deferredSearchKey = useDeferredValue(searchKey);

  const { tree: filteredTree, expandedIds: matchedExpandedIds } = useMemo(
    () => filterTree(treeData, deferredSearchKey),
    [treeData, deferredSearchKey]
  );

  const { leafIds: visibleLeafIds, emptyFolderIds: visibleEmptyFolderIds } = useMemo(
    () => collectVisibleTreeSelectionMeta(filteredTree),
    [filteredTree]
  );

  const mergedExpandedIds = useMemo(() => {
    const ids = new Set(expandedIds);
    matchedExpandedIds.forEach((id) => ids.add(id));
    return ids;
  }, [expandedIds, matchedExpandedIds]);

  const selectionStateMap = useMemo(
    () => computeSelectionStateMap(treeData, selectedLeafIds, selectedEmptyFolderIds),
    [treeData, selectedLeafIds, selectedEmptyFolderIds]
  );

  const selectedDatasets = useMemo(
    () =>
      allLeafIds
        .filter((id) => selectedLeafIds.has(id))
        .map((id) => allLeafDatasetMap.get(id))
        .filter(Boolean),
    [allLeafDatasetMap, allLeafIds, selectedLeafIds]
  );

  const isAllSelected = useMemo(() => {
    if (visibleLeafIds.length === 0 && visibleEmptyFolderIds.length === 0) return false;
    return (
      visibleLeafIds.every((id) => selectedLeafIds.has(id)) &&
      visibleEmptyFolderIds.every((id) => selectedEmptyFolderIds.has(id))
    );
  }, [visibleEmptyFolderIds, visibleLeafIds, selectedEmptyFolderIds, selectedLeafIds]);

  const handleBaseModelTypeChange = useCallback((type: string) => {
    setBaseModelType(type as TrainableModelType);
    setSelectedBaseModel('');
  }, []);

  const handleBaseModelChange = useCallback(
    (model: string) => {
      setSelectedBaseModel(model);
      autoFillModelName(model);
    },
    [autoFillModelName]
  );

  const updateSelectedLeafIds = useCallback((ids: string[], checked: boolean) => {
    setSelectedLeafIds((prev) => {
      const next = new Set(prev);
      ids.forEach((id) => {
        if (checked) {
          next.add(id);
        } else {
          next.delete(id);
        }
      });
      return next;
    });
  }, []);

  const updateSelectedEmptyFolderIds = useCallback((ids: string[], checked: boolean) => {
    setSelectedEmptyFolderIds((prev) => {
      const next = new Set(prev);
      ids.forEach((id) => {
        if (checked) {
          next.add(id);
        } else {
          next.delete(id);
        }
      });
      return next;
    });
  }, []);

  const handleToggleLeafId = useCallback(
    (id: string, checked: boolean) => {
      updateSelectedLeafIds([id], checked);
    },
    [updateSelectedLeafIds]
  );

  const handleToggleItem = useCallback(
    (item: DatasetListItemWithChildrenType, checked: boolean) => {
      if (item.type === DatasetTypeEnum.folder) {
        const itemId = String(item._id);
        const folderLeafIds = folderLeafIdsMap.get(itemId) ?? [];

        if (folderLeafIds.length === 0) {
          updateSelectedEmptyFolderIds([itemId], checked);
          return;
        }

        updateSelectedLeafIds(folderLeafIds, checked);
        return;
      }

      updateSelectedLeafIds([String(item._id)], checked);
    },
    [folderLeafIdsMap, updateSelectedEmptyFolderIds, updateSelectedLeafIds]
  );

  const handleToggleExpand = useCallback((id: string) => {
    setExpandedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) {
        next.delete(id);
      } else {
        next.add(id);
      }
      return next;
    });
  }, []);

  const handleSelectAll = useCallback(
    (checked: boolean) => {
      updateSelectedLeafIds(visibleLeafIds, checked);
      updateSelectedEmptyFolderIds(visibleEmptyFolderIds, checked);
    },
    [updateSelectedEmptyFolderIds, updateSelectedLeafIds, visibleEmptyFolderIds, visibleLeafIds]
  );

  const { runAsync: submitTrainTask, loading: isSubmitting } = useRequest(
    async () => {
      const data = {
        baseModelId: selectedBaseModel,
        datasetIds: selectedDatasets.map((item) => item.datasetId),
        newModelName: modelName.trim()
      };

      if (baseModelType === ModelTypeEnum.embedding) {
        return createEmbeddingTrainTask(data);
      }

      return createRerankTrainTask(data);
    },
    {
      manual: true,
      errorToast: t('app:operation_failed'),
      successToast: t('app:operation_success'),
      onSuccess: () => {
        onSuccess?.();
        onClose();
      }
    }
  );

  const handleConfirm = useCallback(() => {
    submitTrainTask();
  }, [submitTrainTask]);

  return {
    baseModelType,
    selectedBaseModel,
    modelName,
    setModelName,
    isModelNameManuallyEdited,
    baseModelTypeOptions,
    modelOptions,
    isFetching,
    searchKey,
    setSearchKey,
    filteredTree,
    selectedDatasets,
    selectedLeafIds,
    selectionStateMap,
    mergedExpandedIds,
    visibleLeafIds,
    isAllSelected,
    isSubmitting,
    isSubmitDisabled: !selectedBaseModel || !modelName.trim() || selectedDatasets.length === 0,
    handleBaseModelTypeChange,
    handleBaseModelChange,
    handleToggleLeafId,
    handleToggleItem,
    handleToggleExpand,
    handleSelectAll,
    handleConfirm
  };
};
