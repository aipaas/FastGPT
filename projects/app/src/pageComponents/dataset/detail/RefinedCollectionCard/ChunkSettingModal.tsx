import React, { useCallback, useEffect, useState } from 'react';
import { Box, Button, HStack, ModalBody, ModalFooter } from '@chakra-ui/react';
import { useTranslation } from 'next-i18next';
import MyModal from '@fastgpt/web/components/common/MyModal';
import MyIcon from '@fastgpt/web/components/common/Icon';
import { useConfirm } from '@fastgpt/web/hooks/useConfirm';
import { useToast } from '@fastgpt/web/hooks/useToast';
import { getErrText } from '@fastgpt/global/common/error/utils';
import { getDatasetCollectionById } from '@/web/core/dataset/api/collection';
import { postReTrainingDatasetFileCollection } from '@/web/core/dataset/api';
import {
  ChunkSettingModeEnum,
  DataChunkSplitModeEnum,
  ParagraphChunkAIModeEnum
} from '@fastgpt/global/core/dataset/constants';
import { chunkAutoChunkSize, getAutoIndexSize } from '@fastgpt/global/core/dataset/training/utils';
import ChunkSettingFields, { type ChunkSettingFieldsValue } from './ChunkSettingFields';

export const defaultChunkSettingValue: ChunkSettingFieldsValue = {
  chunkSettingMode: ChunkSettingModeEnum.auto,
  chunkSplitMode: DataChunkSplitModeEnum.paragraph,
  paragraphChunkAIMode: ParagraphChunkAIModeEnum.forbid,
  paragraphChunkDeep: 5,
  paragraphChunkMinSize: 100,
  chunkSize: chunkAutoChunkSize,
  chunkSplitter: '',
  indexSize: getAutoIndexSize()
};

export type ChunkSettingModalProps = {
  isOpen: boolean;
  onClose: () => void;
  datasetId: string;
  collectionId: string;
  onSuccess: (collectionId: string) => void | Promise<void>;
};

const ChunkSettingModal = ({
  isOpen,
  onClose,
  datasetId,
  collectionId,
  onSuccess
}: ChunkSettingModalProps) => {
  const { t } = useTranslation();
  const { toast } = useToast();
  const [value, setValue] = useState<ChunkSettingFieldsValue>(defaultChunkSettingValue);
  const [loading, setLoading] = useState(false);

  const { openConfirm, ConfirmModal } = useConfirm({
    type: 'common',
    content: t('dataset:chunk_setting_reconfirm')
  });

  // 打开时拉取集合详情回显当前分块配置
  useEffect(() => {
    if (!isOpen || !collectionId) return;
    (async () => {
      setLoading(true);
      try {
        const collection = await getDatasetCollectionById(collectionId);
        setValue({
          chunkSettingMode:
            collection.chunkSettingMode || defaultChunkSettingValue.chunkSettingMode,
          chunkSplitMode: collection.chunkSplitMode || defaultChunkSettingValue.chunkSplitMode,
          paragraphChunkAIMode:
            collection.paragraphChunkAIMode || defaultChunkSettingValue.paragraphChunkAIMode,
          paragraphChunkDeep:
            collection.paragraphChunkDeep || defaultChunkSettingValue.paragraphChunkDeep,
          paragraphChunkMinSize:
            collection.paragraphChunkMinSize || defaultChunkSettingValue.paragraphChunkMinSize,
          chunkSize: collection.chunkSize || defaultChunkSettingValue.chunkSize,
          chunkSplitter: collection.chunkSplitter || defaultChunkSettingValue.chunkSplitter,
          indexSize: collection.indexSize || defaultChunkSettingValue.indexSize
        });
      } catch (error) {
        toast({ title: getErrText(error), status: 'error' });
      } finally {
        setLoading(false);
      }
    })();
  }, [isOpen, collectionId, toast]);

  const handleConfirm = useCallback(() => {
    openConfirm({
      onConfirm: async () => {
        setLoading(true);
        try {
          const { collectionId: newCollectionId } = await postReTrainingDatasetFileCollection({
            datasetId,
            collectionId,
            ...value
          });
          toast({ title: t('common:Success'), status: 'success' });
          await onSuccess(newCollectionId);
          onClose();
        } catch (error) {
          toast({ title: getErrText(error), status: 'error' });
        } finally {
          setLoading(false);
        }
      }
    })();
  }, [openConfirm, datasetId, collectionId, value, toast, t, onSuccess, onClose]);

  return (
    <>
      <MyModal
        isOpen={isOpen}
        onClose={onClose}
        title={t('dataset:chunk_setting')}
        w={'640px'}
        maxW={'640px'}
        data-testid="dataset-detail-refined-collection-card-chunk-setting-modal-modal"
      >
        <ModalBody
          pt={4}
          px={8}
          pb={2}
          data-testid="dataset-detail-refined-collection-card-chunk-setting-modal-body"
        >
          <ChunkSettingFields value={value} onChange={setValue} />
          <HStack
            mt={3}
            px={3}
            py={2}
            bg={'#F5F9FF'}
            borderRadius={'md'}
            spacing={2}
            align={'center'}
            data-testid="dataset-detail-refined-collection-card-chunk-setting-modal-tip"
          >
            <MyIcon
              name={'common/info'}
              w={'16px'}
              flexShrink={0}
              color={'#1464CC'}
              mt={'1px'}
              data-testid="dataset-detail-refined-collection-card-chunk-setting-modal-tip-icon"
            />
            <Box
              fontSize={'12px'}
              color={'#1464CC'}
              data-testid="dataset-detail-refined-collection-card-chunk-setting-modal-tip-text"
            >
              {t('dataset:chunk_setting_file_tip')}
            </Box>
          </HStack>
        </ModalBody>
        <ModalFooter data-testid="dataset-detail-refined-collection-card-chunk-setting-modal-footer">
          <Button
            variant={'whiteBase'}
            mr={3}
            onClick={onClose}
            data-testid="dataset-detail-refined-collection-card-chunk-setting-modal-cancel"
          >
            {t('common:Cancel')}
          </Button>
          <Button
            isLoading={loading}
            onClick={handleConfirm}
            data-testid="dataset-detail-refined-collection-card-chunk-setting-modal-confirm"
          >
            {t('common:Confirm')}
          </Button>
        </ModalFooter>
      </MyModal>
      <ConfirmModal data-testid="dataset-detail-refined-collection-card-chunk-setting-modal-confirmmodal" />
    </>
  );
};

export default ChunkSettingModal;
