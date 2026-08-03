import React, { useRef } from 'react';
import { ModalFooter, ModalBody, Button } from '@chakra-ui/react';
import MyModal from '@fastgpt/web/components/common/MyModal';
import { useTranslation } from 'next-i18next';
import MyTextarea from '@/components/common/Textarea/MyTextarea';

interface ConfigPromptModalProps {
  isOpen: boolean;
  onClose: () => void;
  defaultValue?: string;
  onConfirm: (content: string) => void | Promise<void>;
}

const ConfigPromptModal = ({
  isOpen,
  onClose,
  defaultValue = '',
  onConfirm
}: ConfigPromptModalProps) => {
  const { t } = useTranslation();
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);

  const onClickConfirm = () => {
    if (!textareaRef.current) return;
    const val = textareaRef.current.value;

    onConfirm(val);
    onClose();
  };

  return (
    <MyModal
      isOpen={isOpen}
      onClose={onClose}
      iconSrc="common/setting"
      iconColor="primary.600"
      title={t('dataset:config_prompt')}
      w={'700px'}
      data-testid="dataset-detail-config-prompt-modal-modal-1"
    >
      <ModalBody data-testid="dataset-detail-config-prompt-modal-modal-body-1">
        <MyTextarea
          ref={textareaRef}
          defaultValue={defaultValue}
          h={'400px'}
          data-testid="dataset-detail-config-prompt-modal-mytextarea-el-1"
        />
      </ModalBody>
      <ModalFooter data-testid="dataset-detail-config-prompt-modal-modal-footer-1">
        <Button
          mr={3}
          variant={'whiteBase'}
          onClick={onClose}
          data-testid="dataset-detail-config-prompt-modal-close-btn"
        >
          {t('common:Cancel')}
        </Button>
        <Button
          onClick={onClickConfirm}
          data-testid="dataset-detail-config-prompt-modal-click-confirm-btn"
        >
          {t('common:Confirm')}
        </Button>
      </ModalFooter>
    </MyModal>
  );
};

export default ConfigPromptModal;
