import React from 'react';
import { ModalBody, ModalFooter, Button, Box, HStack, VStack } from '@chakra-ui/react';
import { useTranslation } from 'next-i18next';
import MyModal from '@fastgpt/web/components/common/MyModal';

interface DuplicateConfirmModalProps {
  isOpen: boolean;
  onClose: () => void;
  duplicateFiles: string[];
  onSkipDuplicates: () => void;
  onContinueUpload: () => void;
  onReplaceFiles: () => void;
}

const DuplicateConfirmModal: React.FC<DuplicateConfirmModalProps> = ({
  isOpen,
  onClose,
  duplicateFiles,
  onSkipDuplicates,
  onContinueUpload,
  onReplaceFiles
}) => {
  const { t } = useTranslation();

  return (
    <MyModal
      iconSrc="common/warn"
      iconColor={'yellow.600'}
      title={t('dataset:file_duplicate')}
      isOpen={isOpen}
      w={'400px'}
      onClose={onClose}
      data-testid="dataset-detail-refined-collection-card-duplicate-confirm-mod"
    >
      <ModalBody data-testid="dataset-detail-refined-collection-card-duplicate-confir-2">
        <VStack
          spacing={3}
          alignItems="stretch"
          data-testid="dataset-detail-refined-collection-card-duplicate-confir-3"
        >
          <Box
            fontSize={'14px'}
            lineHeight={'20px'}
            color={'myGray.900'}
            data-testid="dataset-detail-refined-collection-card-duplicate-confir-4"
          >
            {t('dataset:duplicate_files_exist')}
          </Box>
          <VStack
            spacing={1}
            alignItems="stretch"
            data-testid="dataset-detail-refined-collection-card-duplicate-confir-5"
          >
            {duplicateFiles.map((fileName, index) => (
              <Box
                key={index}
                fontSize={'14px'}
                lineHeight={'20px'}
                color={'myGray.600'}
                data-testid="dataset-detail-refined-collection-card-duplicate-confir-6"
              >
                {fileName}
              </Box>
            ))}
          </VStack>
        </VStack>
      </ModalBody>
      <ModalFooter data-testid="dataset-detail-refined-collection-card-duplicate-confir-7">
        <HStack
          spacing={3}
          w={'100%'}
          justifyContent={'flex-end'}
          data-testid="dataset-detail-refined-collection-card-duplicate-confir-8"
        >
          <Button
            variant="whiteBase"
            onClick={onSkipDuplicates}
            data-testid="dataset-detail-refined-collection-card-duplicate-confir-9"
          >
            {t('dataset:skip_duplicate_files')}
          </Button>
          <Button
            variant="whiteBase"
            onClick={onContinueUpload}
            data-testid="dataset-detail-refined-collection-card-duplicate-confir-10"
          >
            {t('dataset:continue_upload')}
          </Button>
          <Button
            variant="primary"
            onClick={onReplaceFiles}
            data-testid="dataset-detail-refined-collection-card-duplicate-confir-11"
          >
            {t('dataset:replace_duplicate_files')}
          </Button>
        </HStack>
      </ModalFooter>
    </MyModal>
  );
};

export default DuplicateConfirmModal;
