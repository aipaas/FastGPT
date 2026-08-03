import React, { useCallback } from 'react';
import { Grid, Flex, Box, Checkbox, VStack, IconButton } from '@chakra-ui/react';
import { ChevronRightIcon, CloseIcon } from '@chakra-ui/icons';
import Avatar from '@fastgpt/web/components/common/Avatar';
import type { SelectedDatasetType } from '@fastgpt/global/core/workflow/type/io';
import type { DatasetListItemType } from '@fastgpt/global/core/dataset/type';
import type { ParentTreePathItemType } from '@fastgpt/global/common/parentFolder/type';
import { useToast } from '@fastgpt/web/hooks/useToast';
import MyIcon from '@fastgpt/web/components/common/Icon';
import { DatasetTypeEnum } from '@fastgpt/global/core/dataset/constants';
import { useTranslation } from 'next-i18next';
import SearchInput from '@fastgpt/web/components/common/Input/SearchInput';
import EmptyTip from '@fastgpt/web/components/common/EmptyTip';
import MyTooltip from '@fastgpt/web/components/common/MyTooltip';
import FolderPath from '@/components/common/folder/Path';

interface DatasetSelectProps {
  paths: ParentTreePathItemType[];
  setParentId: (id: string) => void;
  searchKey: string;
  setSearchKey: (key: string) => void;
  datasets: DatasetListItemType[];
  isFetching: boolean;
  selectedDatasets: SelectedDatasetType[];
  setSelectedDatasets: (
    datasets: SelectedDatasetType[] | ((prev: SelectedDatasetType[]) => SelectedDatasetType[])
  ) => void;
  scene?: string;
}

export const DatasetSelect = ({
  paths,
  setParentId,
  searchKey,
  setSearchKey,
  datasets,
  isFetching,
  selectedDatasets,
  setSelectedDatasets,
  scene = ''
}: DatasetSelectProps) => {
  const { t } = useTranslation();
  const { toast } = useToast();

  const isSmartGenerateScene = scene === 'smartGenerate';

  // The vector model of the first selected dataset
  const activeVectorModelId = selectedDatasets[0]?.vectorModel?.id;
  const activeVectorModelName = selectedDatasets[0]?.vectorModel?.name;

  // Check if a dataset is selected
  const isDatasetSelected = useCallback(
    (datasetId: string) => {
      return selectedDatasets.some((dataset) => dataset.datasetId === datasetId);
    },
    [selectedDatasets]
  );

  const isEmptyDatabase = (item: DatasetListItemType) => isSmartGenerateScene && !item.dataCount;

  // Check if a dataset is disabled (vector model mismatch)
  const isDatasetDisabled = (item: DatasetListItemType) => {
    if (item.type === DatasetTypeEnum.structureDocument && !isSmartGenerateScene) {
      return false;
    }
    return isSmartGenerateScene
      ? isEmptyDatabase(item)
      : !!activeVectorModelId && activeVectorModelId !== item.vectorModel?.id;
  };

  const getDisableTip = (item: DatasetListItemType) => {
    if (isSmartGenerateScene && isDatasetDisabled(item)) {
      return t('app:no_data_for_smart_generate');
    }

    // 如果知识库被禁用且向量模型不匹配，显示详细的向量模型信息
    if (isDatasetDisabled(item) && activeVectorModelId && item.vectorModel?.id) {
      return t('app:vector_model_mismatch', {
        model1: item.vectorModel.name,
        model2: activeVectorModelName
      });
    }

    return '';
  };

  const onSelect = (item: DatasetListItemType, checked: boolean) => {
    if (checked) {
      if (isDatasetDisabled(item)) {
        return (
          !isSmartGenerateScene &&
          toast({
            status: 'warning',
            title: t('common:dataset.Select Dataset Tips')
          })
        );
      }
      setSelectedDatasets((prev) => [
        ...prev,
        {
          datasetId: item._id,
          avatar: item.avatar,
          name: item.name,
          vectorModel: item.vectorModel,
          datasetType: item.type,
          dataCount: item.dataCount
        }
      ]);
    } else {
      setSelectedDatasets((prev) => prev.filter((dataset) => dataset.datasetId !== item._id));
    }
  };

  return (
    <Grid
      border="1px solid"
      borderColor="myGray.200"
      borderRadius="md"
      gridTemplateColumns="1fr 1fr"
      h="100%"
      overflow="hidden"
      minH={0}
      data-testid="core-app-dataset-select-grid-1"
    >
      {/* Left: search and dataset list */}
      <Flex
        h="100%"
        direction="column"
        borderRight="1px solid"
        borderColor="myGray.200"
        py={4}
        overflow="hidden"
        minH={0}
        data-testid="core-app-dataset-select-flex-1"
      >
        {/* Search box */}
        <Box mb={2} px={4} data-testid="core-app-dataset-select-box-1">
          <SearchInput
            placeholder={t('app:search_placeholder')}
            value={searchKey}
            onChange={(e) => setSearchKey(e.target.value?.trim())}
            size="md"
            data-testid="core-app-dataset-select-search-1"
          />
        </Box>

        {/* Path display area - always occupies space, content changes based on search state */}
        <Box
          mb={2}
          py={1}
          px={4}
          fontSize="sm"
          minH={8}
          display="flex"
          alignItems="center"
          data-testid="core-app-dataset-select-box-2"
        >
          {searchKey && (
            <Box
              w="100%"
              minH={6}
              display="flex"
              alignItems="center"
              fontSize="sm"
              color="myGray.500"
              data-testid="core-app-dataset-select-box-3"
            >
              {t('app:chat_search_results')}
            </Box>
          )}
          {!searchKey && paths.length === 0 && (
            // Root directory path
            <Flex flex={1} alignItems="center" data-testid="core-app-dataset-select-flex-2">
              <Box
                fontSize={'12px'}
                py={0.5}
                px={1.5}
                borderRadius="sm"
                maxW={['45vw', '250px']}
                className="textEllipsis"
                color="myGray.500"
                cursor="pointer"
                _hover={{ bg: 'myGray.100' }}
                onClick={() => setParentId('')}
                data-testid="core-app-dataset-select-box-4"
              >
                {t('common:root_folder')}
              </Box>
              <MyIcon
                name="common/line"
                color="myGray.500"
                mx={1}
                w="5px"
                data-testid="core-app-dataset-select-commonline-icon"
              />
            </Flex>
          )}
          {!searchKey && paths.length > 0 && (
            // Subdirectory path
            <FolderPath
              paths={paths.map((path: ParentTreePathItemType) => ({
                parentId: path.parentId,
                parentName: path.parentName
              }))}
              isSxfDesign={true}
              fontSize={'12px'}
              FirstPathDom={t('common:root_folder')}
              onClick={(e) => setParentId(e || '')}
              data-testid="core-app-dataset-select-folder-path-1"
            />
          )}
        </Box>

        {/* Dataset list */}
        <VStack
          align="stretch"
          spacing={1.5}
          flex={1}
          px={4}
          overflowY="auto"
          h={0}
          minH={0}
          data-testid="core-app-dataset-select-vstack-1"
        >
          {datasets.length === 0 && !isFetching && (
            <EmptyTip
              text={t('common:folder.empty')}
              data-testid="core-app-dataset-select-empty-tip-1"
            />
          )}
          {datasets.map((item: DatasetListItemType) => (
            <Box key={item._id} userSelect={'none'} data-testid="core-app-dataset-select-box-5">
              <Flex
                align="center"
                pr={2}
                pl={4}
                py={1.5}
                borderRadius="md"
                _hover={{ bg: 'myGray.50' }}
                cursor="pointer"
                onClick={() => {
                  if (item.type === DatasetTypeEnum.folder) {
                    if (searchKey) {
                      setSearchKey('');
                    }
                    setParentId(item._id);
                  } else {
                    onSelect(item, !isDatasetSelected(item._id));
                  }
                }}
                data-testid="core-app-dataset-select-flex-3"
              >
                <Flex
                  w={'5'}
                  align="center"
                  justify="center"
                  onClick={(e) => e.stopPropagation()} // Prevent parent click when clicking checkbox
                  data-testid="core-app-dataset-select-flex-4"
                >
                  {item.type !== DatasetTypeEnum.folder && (
                    <MyTooltip
                      label={getDisableTip(item)}
                      data-testid="core-app-dataset-select-tooltip-1"
                    >
                      <Checkbox
                        isChecked={isDatasetSelected(item._id)}
                        isDisabled={isDatasetDisabled(item)}
                        onChange={(e) => {
                          const checked = e.target.checked;
                          onSelect(item, checked);
                        }}
                        colorScheme="blue"
                        size="sm"
                        data-testid="core-app-dataset-select-checkbox-1"
                      />
                    </MyTooltip>
                  )}
                </Flex>

                {/* Avatar */}
                <Avatar
                  src={item.avatar}
                  w={7}
                  h={7}
                  borderRadius="sm"
                  ml={3}
                  mr={2.5}
                  data-testid="core-app-dataset-select-avatar-1"
                />

                {/* Name and type */}
                <Flex flex={1} minW={0} align="center" data-testid="core-app-dataset-select-flex-5">
                  <Box
                    fontSize="sm"
                    color={'myGray.900'}
                    lineHeight={1}
                    data-testid="core-app-dataset-select-box-6"
                  >
                    {item.name}
                  </Box>
                </Flex>

                {/* Folder expand arrow */}
                {item.type === DatasetTypeEnum.folder && (
                  <Flex mr={10} align="center" data-testid="core-app-dataset-select-flex-6">
                    <ChevronRightIcon
                      w={5}
                      h={5}
                      color="myGray.500"
                      strokeWidth="1px"
                      data-testid="core-app-dataset-select-chevron-right-icon-1"
                    />
                  </Flex>
                )}
              </Flex>
            </Box>
          ))}
        </VStack>
      </Flex>
      {/* Right: selected datasets display */}
      <Flex
        h="100%"
        py={4}
        direction="column"
        overflow="hidden"
        minH={0}
        data-testid="core-app-dataset-select-flex-7"
      >
        {/* Selected count display */}
        <Box
          mb={3}
          px={4}
          fontSize="sm"
          color="myGray.600"
          data-testid="core-app-dataset-select-box-7"
        >
          {t('app:Selected')}: {selectedDatasets.length}
        </Box>
        {/* Selected dataset list */}
        <VStack
          align="stretch"
          spacing={1}
          flex={1}
          px={4}
          overflowY="auto"
          h={0}
          minH={0}
          data-testid="core-app-dataset-select-vstack-2"
        >
          {selectedDatasets.length === 0 && !isFetching && (
            <EmptyTip
              text={t('app:No_selected_dataset')}
              data-testid="core-app-dataset-select-empty-tip-2"
            />
          )}
          {selectedDatasets.map((item) => (
            <Flex
              key={item.datasetId}
              px={2}
              py={1.5}
              borderRadius="md"
              _hover={{ bg: 'myGray.50' }}
              cursor="pointer"
              alignItems="center"
              data-testid="core-app-dataset-select-flex-8"
            >
              <Avatar
                src={item.avatar}
                w={6}
                h={6}
                borderRadius="sm"
                mr={3}
                data-testid="core-app-dataset-select-avatar-2"
              />
              <Box flex={1} minW={0} data-testid="core-app-dataset-select-box-8">
                <Box fontSize="sm" data-testid="core-app-dataset-select-box-9">
                  {item.name}
                </Box>
              </Box>
              <IconButton
                aria-label="Remove"
                icon={
                  <CloseIcon w={2.5} h={2.5} data-testid="core-app-dataset-select-close-icon-1" />
                }
                size="xs"
                variant="ghost"
                color="black"
                _hover={{ bg: 'myGray.200' }}
                onClick={() =>
                  setSelectedDatasets((prev) =>
                    prev.filter((dataset) => dataset.datasetId !== item.datasetId)
                  )
                }
                data-testid="core-app-dataset-select-remove-icon-btn"
              />
            </Flex>
          ))}
        </VStack>
      </Flex>
    </Grid>
  );
};

export default DatasetSelect;
