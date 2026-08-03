import React from 'react';
import { ModalBody, ModalFooter, Button, Box, HStack, VStack } from '@chakra-ui/react';
import { useTranslation } from 'next-i18next';
import MyModal from '@fastgpt/web/components/common/MyModal';

interface MoveCollectionDuplicateModalProps {
  isOpen: boolean;
  onClose: () => void;
  duplicateFiles: string[];
  onSkip: () => void;
  onContinueMove: () => void;
  onReplaceFiles: () => void;
}

const MoveCollectionDuplicateModal: React.FC<MoveCollectionDuplicateModalProps> = ({
  isOpen,
  onClose,
  duplicateFiles,
  onSkip,
  onContinueMove,
  onReplaceFiles
}) => {
  const { t } = useTranslation();

  return (
    <MyModal
      iconSrc="common/warn"
      iconColor={'yellow.600'}
      title={t('dataset:move_file_duplicate')}
      isOpen={isOpen}
      w={'400px'}
      onClose={onClose}
      data-testid="dataset-detail-refined-collection-card-move-collection-dupli"
    >
      <ModalBody data-testid="dataset-detail-refined-collection-card-move-collection--2">
        <VStack
          spacing={3}
          alignItems="stretch"
          data-testid="dataset-detail-refined-collection-card-move-collection--3"
        >
          <Box
            fontSize={'14px'}
            lineHeight={'20px'}
            color={'myGray.900'}
            data-testid="dataset-detail-refined-collection-card-move-collection--4"
          >
            {t('dataset:move_duplicate_files_exist')}
          </Box>
        </VStack>
      </ModalBody>
      <ModalFooter data-testid="dataset-detail-refined-collection-card-move-collection--5">
        <HStack
          spacing={3}
          w={'100%'}
          justifyContent={'flex-end'}
          data-testid="dataset-detail-refined-collection-card-move-collection--6"
        >
          <Button
            variant="whiteBase"
            onClick={onSkip}
            data-testid="dataset-detail-refined-collection-card-move-collection--7"
          >
            {t('dataset:skip_move')}
          </Button>
          <Button
            variant="whiteBase"
            onClick={onContinueMove}
            data-testid="dataset-detail-refined-collection-card-move-collection--8"
          >
            {t('dataset:continue_move')}
          </Button>
          <Button
            variant="primary"
            onClick={onReplaceFiles}
            data-testid="dataset-detail-refined-collection-card-move-collection--9"
          >
            {t('dataset:replace_duplicate_files')}
          </Button>
        </HStack>
      </ModalFooter>
    </MyModal>
  );
};

export default MoveCollectionDuplicateModal;
