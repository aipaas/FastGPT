import { getDatasets, getDatasetPaths } from '@/web/core/dataset/api';
import MyModal from '@fastgpt/web/components/common/MyModal';
import React, { type Dispatch, useState } from 'react';
import { useTranslation } from 'next-i18next';
import { Box } from '@chakra-ui/react';
import FolderPath from '@/components/common/folder/Path';
import MyBox from '@fastgpt/web/components/common/MyBox';
import { useRequest } from '@fastgpt/web/hooks/useRequest';
import type {
  ParentIdType,
  ParentTreePathItemType
} from '@fastgpt/global/common/parentFolder/type';
import type { DatasetListItemType } from '@fastgpt/global/core/dataset/type';

export const buildDatasetSelectRequest = ({
  parentId,
  searchKey,
  scene
}: {
  parentId: ParentIdType;
  searchKey: string;
  scene?: string;
}) => ({
  parentId,
  searchKey,
  ...(scene !== undefined && { scene })
});

export const formatDatasetSelectData = (
  datasets: DatasetListItemType[],
  formatResData?: (datasetList: DatasetListItemType[]) => DatasetListItemType[]
) => (formatResData ? formatResData(datasets) : datasets);

const DatasetSelectContainer = ({
  isOpen,
  setParentId,
  paths,
  onClose,
  tips,
  isLoading,
  children
}: {
  isOpen: boolean;
  setParentId: Dispatch<ParentIdType>;
  paths: ParentTreePathItemType[];
  onClose: () => void;
  tips?: string | null;
  isLoading?: boolean;
  children: React.ReactNode;
}) => {
  const { t } = useTranslation();

  return (
    <MyModal
      iconSrc="/imgs/workflow/db.png"
      title={
        <Box fontWeight={'normal'} data-testid="core-dataset-select-modal-box-1">
          <FolderPath
            paths={paths.map((path, i) => ({
              parentId: path.parentId,
              parentName: path.parentName
            }))}
            FirstPathDom={t('common:core.chat.Select dataset')}
            onClick={(e) => {
              setParentId(e);
            }}
            data-testid="core-dataset-select-modal-folder-path-1"
          />
          {!!tips && (
            <Box
              fontSize={'sm'}
              color={'myGray.500'}
              fontWeight={'normal'}
              data-testid="core-dataset-select-modal-box-2"
            >
              {tips}
            </Box>
          )}
        </Box>
      }
      isOpen={isOpen}
      onClose={onClose}
      h={'80vh'}
      w={'100%'}
      maxW={['90vw', '900px']}
      isCentered
      data-testid="core-dataset-select-modal-tips-modal"
    >
      <MyBox isLoading={isLoading} h={'100%'} data-testid="core-dataset-select-modal-box-1-1">
        {children}
      </MyBox>
    </MyModal>
  );
};

export function useDatasetSelect({
  scene,
  formatResData
}: {
  scene?: string;
  formatResData?: (datasetList: DatasetListItemType[]) => DatasetListItemType[];
} = {}) {
  const [parentId, setParentId] = useState<ParentIdType>('');
  const [searchKey, setSearchKey] = useState('');

  const {
    data = {
      datasets: [],
      paths: []
    },
    loading: isFetching,
    runAsync: loadDatasets
  } = useRequest(
    async () => {
      const result = await Promise.all([
        getDatasets(buildDatasetSelectRequest({ parentId, searchKey, scene })),
        // Only get paths when not searching
        searchKey.trim()
          ? Promise.resolve([])
          : getDatasetPaths({ sourceId: parentId, type: 'current' })
      ]);
      return {
        datasets: formatDatasetSelectData(result[0], formatResData),
        paths: result[1]
      };
    },
    {
      manual: false,
      refreshDeps: [parentId, searchKey, scene, formatResData]
    }
  );

  return {
    parentId,
    setParentId,
    searchKey,
    setSearchKey,
    datasets: data.datasets,
    paths: data.paths,
    isFetching,
    loadDatasets
  };
}

export default DatasetSelectContainer;
