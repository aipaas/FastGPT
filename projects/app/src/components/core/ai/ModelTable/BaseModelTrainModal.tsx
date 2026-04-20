import React, { memo, useCallback, type ChangeEvent } from 'react';
import {
  Box,
  Button,
  Checkbox,
  Flex,
  Grid,
  HStack,
  IconButton,
  Input,
  ModalBody,
  ModalFooter,
  VStack
} from '@chakra-ui/react';
import { ChevronRightIcon, CloseIcon } from '@chakra-ui/icons';
import { useTranslation } from 'next-i18next';
import dynamic from 'next/dynamic';
import MySelect from '@fastgpt/web/components/common/MySelect';
import SearchInput from '@fastgpt/web/components/common/Input/SearchInput';
import Avatar from '@fastgpt/web/components/common/Avatar';
import QuestionTip from '@fastgpt/web/components/common/MyTooltip/QuestionTip';
import EmptyTip from '@fastgpt/web/components/common/EmptyTip';
import { useSystemStore } from '@/web/common/system/useSystemStore';
import type { DatasetListItemWithChildrenType } from '@fastgpt/global/core/dataset/type';
import { DatasetTypeEnum } from '@fastgpt/global/core/dataset/constants';
import { useBaseModelTrainModal } from './hooks/useBaseModelTrainModal';
import type { TreeSelectionState } from './helpers/trainDatasetTree';
import type { BaseModelTrainDefaultBaseModel } from './types';

const MyModal = dynamic(() => import('@fastgpt/web/components/common/MyModal'));

type BaseModelTrainModalProps = {
  onClose: () => void;
  defaultBaseModel?: BaseModelTrainDefaultBaseModel;
  onSuccess?: () => void;
};

const labelStyles = {
  fontSize: 'sm' as const,
  color: 'myGray.900',
  mb: 1,
  fontWeight: 'medium' as const
};

type DatasetTreeItemProps = {
  item: DatasetListItemWithChildrenType;
  depth: number;
  selectedLeafIds: Set<string>;
  selectionStateMap: Map<string, TreeSelectionState>;
  expandedIds: Set<string>;
  onToggleExpand: (id: string) => void;
  onToggleItem: (item: DatasetListItemWithChildrenType, checked: boolean) => void;
};

const DatasetTreeItem = memo(function DatasetTreeItem({
  item,
  depth,
  selectedLeafIds,
  selectionStateMap,
  expandedIds,
  onToggleExpand,
  onToggleItem
}: DatasetTreeItemProps) {
  const { t } = useTranslation();
  const itemId = String(item._id);
  const isFolder = item.type === DatasetTypeEnum.folder;
  const isExpanded = expandedIds.has(itemId);
  const folderState = selectionStateMap.get(itemId);
  const isChecked = isFolder ? !!folderState?.checked : selectedLeafIds.has(itemId);
  const isIndeterminate = isFolder ? !!folderState?.indeterminate : false;

  const handleToggleChecked = useCallback(
    (checked: boolean) => {
      onToggleItem(item, checked);
    },
    [item, onToggleItem]
  );

  return (
    <Box>
      <Flex
        align={'center'}
        pr={2}
        pl={`${depth * 20 + 12}px`}
        py={1.5}
        borderRadius={'md'}
        _hover={{ bg: 'myGray.50' }}
        cursor={'pointer'}
        userSelect={'none'}
        onClick={() => {
          if (isFolder) {
            onToggleExpand(itemId);
            return;
          }
          handleToggleChecked(!isChecked);
        }}
      >
        <Flex
          w={5}
          justifyContent={'center'}
          alignItems={'center'}
          onClick={(e: React.MouseEvent) => e.stopPropagation()}
        >
          <Checkbox
            isChecked={isChecked}
            isIndeterminate={isIndeterminate}
            onChange={(e: ChangeEvent<HTMLInputElement>) => handleToggleChecked(e.target.checked)}
            colorScheme={'blue'}
            size={'sm'}
          />
        </Flex>

        <Flex
          w={5}
          ml={1}
          mr={1}
          justifyContent={'center'}
          alignItems={'center'}
          visibility={isFolder ? 'visible' : 'hidden'}
          onClick={(e: React.MouseEvent) => {
            e.stopPropagation();
            if (isFolder) {
              onToggleExpand(itemId);
            }
          }}
        >
          <ChevronRightIcon
            w={5}
            h={5}
            color={'myGray.500'}
            transform={isExpanded ? 'rotate(90deg)' : undefined}
          />
        </Flex>

        <Avatar src={item.avatar} w={7} h={7} borderRadius={'sm'} mr={2.5} />

        <Box flex={1} minW={0}>
          <Box fontSize={'sm'} color={'myGray.900'} lineHeight={1} className={'textEllipsis'}>
            {item.name}
          </Box>
          <Box fontSize={'xs'} color={'myGray.500'} mt={0.5} className={'textEllipsis'}>
            {isFolder ? t('common:Folder') : item.vectorModel?.name}
          </Box>
        </Box>
      </Flex>

      {isFolder && isExpanded && (item.children?.length ?? 0) > 0 && (
        <VStack align={'stretch'} spacing={1}>
          {item.children?.map((child) => (
            <DatasetTreeItem
              key={String(child._id)}
              item={child}
              depth={depth + 1}
              selectedLeafIds={selectedLeafIds}
              selectionStateMap={selectionStateMap}
              expandedIds={expandedIds}
              onToggleExpand={onToggleExpand}
              onToggleItem={onToggleItem}
            />
          ))}
        </VStack>
      )}
    </Box>
  );
});

const BaseModelTrainModal = ({
  onClose,
  defaultBaseModel,
  onSuccess
}: BaseModelTrainModalProps) => {
  const { t } = useTranslation();
  const { embeddingModelList, reRankModelList } = useSystemStore();
  const {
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
    isSubmitDisabled,
    handleBaseModelTypeChange,
    handleBaseModelChange,
    handleToggleLeafId,
    handleToggleItem,
    handleToggleExpand,
    handleSelectAll,
    handleConfirm
  } = useBaseModelTrainModal({
    t,
    defaultBaseModel,
    embeddingModelList,
    reRankModelList,
    onClose,
    onSuccess
  });

  return (
    <MyModal
      isOpen
      onClose={onClose}
      title={t('account_model:train_model_generate_new')}
      w={'720px'}
      maxW={'720px'}
      h={'90vh'}
      maxH={'750px'}
      isCentered
      isLoading={isFetching}
    >
      <ModalBody flex={1} h={0} overflowY={'auto'} display={'flex'} flexDirection={'column'}>
        <Box mb={4}>
          <Flex {...labelStyles} alignItems={'center'}>
            <Box mr={0.5} color={'red.500'}>
              *
            </Box>
            <Box mr={1}>{t('account_model:train_base_model')}</Box>
            <QuestionTip label={t('account_model:train_base_model_tip')} />
          </Flex>
          <HStack w={'100%'}>
            <MySelect
              flexShrink={0}
              w={'160px'}
              value={baseModelType}
              onChange={handleBaseModelTypeChange}
              list={baseModelTypeOptions}
              placeholder={t('account_model:select_base_model_type')}
            />
            <Box flex={1} minW={0}>
              <MySelect
                w={'100%'}
                value={selectedBaseModel}
                onChange={handleBaseModelChange}
                list={modelOptions}
                placeholder={t('account_model:please_select')}
                isDisabled={!baseModelType}
              />
            </Box>
          </HStack>
        </Box>

        <Box mb={4}>
          <Flex {...labelStyles} alignItems={'center'}>
            <Box mr={0.5} color={'red.500'}>
              *
            </Box>
            <Box>{t('account_model:train_new_model_name')}</Box>
          </Flex>
          <Input
            value={modelName}
            onChange={(e: ChangeEvent<HTMLInputElement>) => {
              isModelNameManuallyEdited.current = true;
              setModelName(e.target.value);
            }}
            bg={'myGray.50'}
          />
        </Box>

        <Box flex={1} display={'flex'} flexDirection={'column'} minH={0}>
          <Flex {...labelStyles} alignItems={'center'}>
            <Box mr={0.5} color={'red.500'}>
              *
            </Box>
            <Box>{t('account_model:train_data')}</Box>
          </Flex>
          <Grid
            border={'1px solid'}
            borderColor={'myGray.200'}
            borderRadius={'md'}
            gridTemplateColumns={'1fr 1fr'}
            flex={1}
            minH={'260px'}
            overflow={'hidden'}
          >
            <Flex
              h={'100%'}
              direction={'column'}
              borderRight={'1px solid'}
              borderColor={'myGray.200'}
              py={3}
              overflow={'hidden'}
            >
              <Box mb={2} px={3}>
                <SearchInput
                  placeholder={t('app:Search_dataset')}
                  value={searchKey}
                  onChange={(e: ChangeEvent<HTMLInputElement>) => setSearchKey(e.target.value)}
                  size={'md'}
                />
              </Box>

              <VStack
                align={'stretch'}
                spacing={1}
                flex={1}
                px={3}
                overflowY={'auto'}
                h={0}
                minH={0}
              >
                {filteredTree.length === 0 && !isFetching && (
                  <EmptyTip text={t('common:folder.empty')} />
                )}

                {filteredTree.map((item) => (
                  <DatasetTreeItem
                    key={String(item._id)}
                    item={item}
                    depth={0}
                    selectedLeafIds={selectedLeafIds}
                    selectionStateMap={selectionStateMap}
                    expandedIds={mergedExpandedIds}
                    onToggleExpand={handleToggleExpand}
                    onToggleItem={handleToggleItem}
                  />
                ))}
              </VStack>

              {visibleLeafIds.length > 0 && (
                <Flex mt={2} px={3} align={'center'}>
                  <Checkbox
                    isChecked={isAllSelected}
                    onChange={(e: ChangeEvent<HTMLInputElement>) =>
                      handleSelectAll(e.target.checked)
                    }
                    colorScheme={'blue'}
                    size={'sm'}
                  >
                    <Box fontSize={'sm'}>{t('common:Select_all')}</Box>
                  </Checkbox>
                </Flex>
              )}
            </Flex>

            <Flex h={'100%'} py={3} direction={'column'} overflow={'hidden'} minH={0}>
              <Box mb={2} px={4} fontSize={'sm'} color={'myGray.600'}>
                {t('app:Selected')}: {selectedDatasets.length}
              </Box>
              <VStack
                align={'stretch'}
                overflowY={'auto'}
                spacing={1}
                flex={1}
                px={4}
                h={0}
                minH={0}
              >
                {selectedDatasets.length === 0 && <EmptyTip text={t('app:No_selected_dataset')} />}
                {selectedDatasets.map((item) => (
                  <Flex
                    key={item.datasetId}
                    px={2}
                    py={1.5}
                    borderRadius={'md'}
                    _hover={{ bg: 'myGray.50' }}
                    alignItems={'center'}
                  >
                    <Avatar src={item.avatar} w={6} h={6} borderRadius={'sm'} mr={3} />
                    <Box flex={1} minW={0}>
                      <Box fontSize={'sm'} className={'textEllipsis'}>
                        {item.name}
                      </Box>
                    </Box>
                    <IconButton
                      aria-label={'Remove'}
                      icon={<CloseIcon w={2.5} h={2.5} />}
                      size={'xs'}
                      variant={'ghost'}
                      _hover={{ bg: 'myGray.200' }}
                      onClick={() => handleToggleLeafId(item.datasetId, false)}
                    />
                  </Flex>
                ))}
              </VStack>
            </Flex>
          </Grid>
        </Box>
      </ModalBody>

      <ModalFooter>
        <Button variant={'whiteBase'} mr={3} onClick={onClose}>
          {t('common:Cancel')}
        </Button>
        <Button isDisabled={isSubmitDisabled} isLoading={isSubmitting} onClick={handleConfirm}>
          {t('common:Confirm')}
        </Button>
      </ModalFooter>
    </MyModal>
  );
};

export default BaseModelTrainModal;
