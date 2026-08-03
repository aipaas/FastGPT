import React, { useState } from 'react';
import MyModal from '@fastgpt/web/components/common/MyModal';
import { useTranslation } from 'next-i18next';
import { Box, Button, HStack, ModalBody, ModalFooter, VStack } from '@chakra-ui/react';
import MyIcon from '@fastgpt/web/components/common/Icon';
import MyIconButton from '@fastgpt/web/components/common/Icon/button';
import { postBackupDatasetCollection } from '@/web/core/dataset/api/collection';
import { useRequest } from '@fastgpt/web/hooks/useRequest';
import { DatasetPageContext } from '@/web/core/dataset/context/datasetPageContext';
import { useContextSelector } from 'use-context-selector';
import LightTip from '@fastgpt/web/components/common/LightTip';
import FileSelectorBox, { type SelectFileItemType } from '@/components/Select/FileSelectorBox';

const BackupImportModal = ({
  onFinish,
  onClose
}: {
  onFinish: () => void;
  onClose: () => void;
}) => {
  const { t } = useTranslation();
  const datasetId = useContextSelector(DatasetPageContext, (v) => v.datasetId);

  const [selectFiles, setSelectFiles] = useState<SelectFileItemType[]>([]);
  const [percent, setPercent] = useState(0);

  const { runAsync: onBackupImport, loading: isBackupLoading } = useRequest(
    async () => {
      await postBackupDatasetCollection({
        datasetId,
        file: selectFiles[0].file,
        percentListen: setPercent
      });
    },
    {
      onSuccess() {
        onFinish();
        onClose();
      },
      successToast: t('dataset:backup_dataset_success')
    }
  );

  return (
    <MyModal
      iconSrc="backup"
      iconColor={'primary.600'}
      isOpen
      title={t('dataset:backup_dataset')}
      data-testid="dataset-detail-collection-card-backup-import-modal-modal-1"
    >
      <ModalBody data-testid="dataset-detail-collection-card-backup-import-modal-modal-bod">
        <LightTip
          mb={3}
          icon="common/info"
          text={t('dataset:backup_dataset_tip')}
          data-testid="dataset-detail-collection-card-backup-import-modal-lighttip-"
        />

        <FileSelectorBox
          maxCount={1}
          fileType=".csv"
          selectFiles={selectFiles}
          setSelectFiles={(e) => setSelectFiles(e)}
          data-testid="dataset-detail-collection-card-backup-import-modal-fileselec"
        />
        {/* File render */}
        {selectFiles.length > 0 && (
          <VStack
            mt={4}
            gap={2}
            data-testid="dataset-detail-collection-card-backup-import-modal-vstack-1"
          >
            {selectFiles.map((item, index) => (
              <HStack
                key={index}
                w={'100%'}
                data-testid="dataset-detail-collection-card-backup-import-modal-hstack-1"
              >
                <MyIcon
                  name={item.icon as any}
                  w={'1rem'}
                  data-testid="dataset-detail-collection-card-backup-import-modal-icon-1"
                />
                <Box
                  color={'myGray.900'}
                  data-testid="dataset-detail-collection-card-backup-import-modal-box-1"
                >
                  {item.name}
                </Box>
                <Box
                  fontSize={'xs'}
                  color={'myGray.500'}
                  flex={1}
                  data-testid="dataset-detail-collection-card-backup-import-modal-box-2"
                >
                  {item.size}
                </Box>
                <MyIconButton
                  icon="delete"
                  hoverColor="red.500"
                  hoverBg="red.50"
                  onClick={() => {
                    setSelectFiles(selectFiles.filter((_, i) => i !== index));
                  }}
                  data-testid="dataset-detail-collection-card-backup-import-modal-delete-ic"
                />
              </HStack>
            ))}
          </VStack>
        )}
      </ModalBody>
      <ModalFooter data-testid="dataset-detail-collection-card-backup-import-modal-modal-foo">
        <Button
          isLoading={isBackupLoading}
          variant="whiteBase"
          mr={2}
          onClick={onClose}
          data-testid="dataset-detail-collection-card-backup-import-modal-close-btn"
        >
          {t('common:Close')}
        </Button>
        <Button
          onClick={onBackupImport}
          isDisabled={selectFiles.length === 0 || isBackupLoading}
          data-testid="dataset-detail-collection-card-backup-import-modal-backup-im"
        >
          {isBackupLoading
            ? percent === 100
              ? t('dataset:data_parsing')
              : t('dataset:data_uploading', { num: percent })
            : t('common:Import')}
        </Button>
      </ModalFooter>
    </MyModal>
  );
};

export default BackupImportModal;
