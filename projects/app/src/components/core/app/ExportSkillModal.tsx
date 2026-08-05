import React from 'react';
import {
  ModalFooter,
  ModalBody,
  Input,
  Button,
  Box,
  Textarea,
  FormControl,
  FormErrorMessage,
  Flex
} from '@chakra-ui/react';
import MyModal from '@fastgpt/web/components/common/MyModal/index';
import { useTranslation } from 'next-i18next';
import { useRequest } from '@fastgpt/web/hooks/useRequest';
import FormLabel from '@fastgpt/web/components/common/MyBox/FormLabel';
import { useForm } from 'react-hook-form';
import { postExportSkill } from '@/web/core/app/api';
import MyTooltip from '@fastgpt/web/components/common/MyTooltip';
import QuestionTip from '@fastgpt/web/components/common/MyTooltip/QuestionTip';

interface ExportSkillModalProps {
  appId: string;
  appName: string;
  appIntro?: string;
  onClose: () => void;
}

interface ExportSkillFormType {
  skillName: string;
  skillDescription: string;
}

const ExportSkillModal = ({ appId, appIntro, onClose }: ExportSkillModalProps) => {
  const { t } = useTranslation();
  const {
    register,
    handleSubmit,
    formState: { errors }
  } = useForm<ExportSkillFormType>({
    mode: 'onChange',
    defaultValues: {
      skillName: '',
      skillDescription: appIntro || ''
    }
  });

  const { runAsync: onExport, loading } = useRequest(
    async (data: ExportSkillFormType) => {
      const response = await postExportSkill({
        appId,
        skillName: data.skillName,
        skillDescription: data.skillDescription
      });

      // Validate response type before downloading
      if (!response.type.includes('zip')) {
        throw new Error(t('skill:archive_error'));
      }

      // Handle file download
      const url = window.URL.createObjectURL(response);
      try {
        const link = document.createElement('a');
        link.href = url;
        link.download = `${data.skillName}.zip`;
        document.body.appendChild(link);
        link.click();
        document.body.removeChild(link);
      } finally {
        // Always revoke the Blob URL to prevent memory leak
        window.URL.revokeObjectURL(url);
      }

      return response;
    },
    {
      onSuccess: () => {
        onClose();
      },
      successToast: t('skill:export_skill_success'),
      errorToast: t('skill:export_skill_failed')
    }
  );

  return (
    <MyModal
      isOpen
      onClose={onClose}
      w="600px"
      title={
        <Flex alignItems={'center'} gap={2} data-testid="core-app-export-skill-modal-flex-1">
          <Box data-testid="core-app-export-skill-modal-box-1">
            {t('skill:export_skill_modal_title')}
          </Box>
          <QuestionTip
            label={t('skill:export_skill_modal_hint')}
            data-testid="core-app-export-skill-modal-question-tip-1"
          />
        </Flex>
      }
      data-testid="core-app-export-skill-modal-modal-1"
    >
      <ModalBody data-testid="core-app-export-skill-modal-modal-body-1">
        <FormControl
          isInvalid={!!errors.skillName}
          mb={4}
          data-testid="core-app-export-skill-modal-form-control-1"
        >
          <Flex alignItems={'center'} gap={4} data-testid="core-app-export-skill-modal-flex-2">
            <FormLabel
              mb={0}
              minW={'80px'}
              required
              data-testid="core-app-export-skill-modal-form-label-1"
            >
              {t('skill:export_skill_name_label')}
            </FormLabel>
            <Box flex={1} data-testid="core-app-export-skill-modal-box-2">
              <MyTooltip
                label={t('skill:export_skill_name_helper')}
                shouldWrapChildren={false}
                data-testid="core-app-export-skill-modal-tooltip-1"
              >
                <Input
                  {...register('skillName', {
                    required: t('skill:field_required'),
                    maxLength: {
                      value: 64,
                      message: t('skill:export_skill_name_length_error')
                    },
                    pattern: {
                      value: /^[a-z0-9-]+$/,
                      message: t('skill:export_skill_name_error')
                    }
                  })}
                  bg={'myGray.50'}
                  w={'100%'}
                  autoFocus
                  data-testid="core-app-export-skill-modal-input-el-1"
                />
              </MyTooltip>
              <FormErrorMessage data-testid="core-app-export-skill-modal-form-error-1">
                {errors.skillName?.message}
              </FormErrorMessage>
            </Box>
          </Flex>
        </FormControl>

        <FormControl
          isInvalid={!!errors.skillDescription}
          data-testid="core-app-export-skill-modal-form-control-2"
        >
          <Flex alignItems={'flex-start'} gap={4} data-testid="core-app-export-skill-modal-flex-3">
            <FormLabel
              mb={0}
              minW={'80px'}
              pt={2}
              required
              data-testid="core-app-export-skill-modal-form-label-2"
            >
              {t('skill:export_skill_description_label')}
            </FormLabel>

            <Box flex={1} data-testid="core-app-export-skill-modal-box-3">
              <MyTooltip
                label={t('skill:export_skill_description_helper')}
                shouldWrapChildren={false}
                data-testid="core-app-export-skill-modal-tooltip-2"
              >
                <Textarea
                  {...register('skillDescription', {
                    required: t('skill:field_required'),
                    maxLength: {
                      value: 1024,
                      message: t('skill:export_skill_description_length_error')
                    }
                  })}
                  bg={'myGray.50'}
                  w={'100%'}
                  rows={4}
                  data-testid="core-app-export-skill-modal-textarea-el-1"
                />
              </MyTooltip>
              <FormErrorMessage data-testid="core-app-export-skill-modal-form-error-2">
                {errors.skillDescription?.message}
              </FormErrorMessage>
            </Box>
          </Flex>
        </FormControl>
      </ModalBody>
      <ModalFooter data-testid="core-app-export-skill-modal-modal-footer-1">
        <Button
          variant={'whiteBase'}
          mr={3}
          onClick={onClose}
          data-testid="core-app-export-skill-modal-close-btn"
        >
          {t('common:Cancel')}
        </Button>
        <Button
          isLoading={loading}
          loadingText={t('skill:export_skill_downloading')}
          onClick={handleSubmit(onExport)}
          data-testid="core-app-export-skill-modal-submit-btn"
        >
          {t('common:Export')}
        </Button>
      </ModalFooter>
    </MyModal>
  );
};

export default ExportSkillModal;
