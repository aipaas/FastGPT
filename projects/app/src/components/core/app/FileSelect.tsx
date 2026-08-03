import MyIcon from '@fastgpt/web/components/common/Icon';
import MyTooltip from '@fastgpt/web/components/common/MyTooltip';
import {
  Box,
  Button,
  Flex,
  ModalBody,
  useDisclosure,
  HStack,
  ModalFooter,
  type BoxProps,
  // Checkbox,
  VStack
} from '@chakra-ui/react';
import React, { useState } from 'react';
import { useTranslation } from 'next-i18next';
import type { AppFileSelectConfigType } from '@fastgpt/global/core/app/type/config.schema';
import MyModal from '@fastgpt/web/components/common/MyModal';
import ChatFunctionTip from './Tip';
import FormLabel from '@fastgpt/web/components/common/MyBox/FormLabel';
import { useMount } from 'ahooks';
import { useSystemStore } from '@/web/common/system/useSystemStore';
import { useUserStore } from '@/web/support/user/useUserStore';
import QuestionTip from '@fastgpt/web/components/common/MyTooltip/QuestionTip';
// import MyTag from '@fastgpt/web/components/common/Tag/index';
import { defaultAppSelectFileConfig } from '@fastgpt/global/core/app/constants';
import InputSlider from '@fastgpt/web/components/common/MySlider/InputSlider';
import { FileTypeSelectorPanel } from '@fastgpt/web/components/core/app/FileTypeSelector';

const FileSelect = ({
  forbidVision = false,
  hideMaxFiles = false,
  value = defaultAppSelectFileConfig,
  onChange,
  ...labelStyle
}: Omit<BoxProps, 'onChange'> & {
  forbidVision?: boolean;
  hideMaxFiles?: boolean;
  value?: AppFileSelectConfigType;
  onChange: (e: AppFileSelectConfigType) => void;
}) => {
  const { t } = useTranslation();
  const { feConfigs } = useSystemStore();
  const { teamPlanStatus } = useUserStore();
  const { isOpen, onOpen, onClose } = useDisclosure();

  // 文件数量限制：团队套餐 || 系统配置 || 默认值（这里是指对话中，最多上传多少文件）
  const maxSelectFiles = Math.min(
    teamPlanStatus?.standard?.maxUploadFileCount || feConfigs.uploadFileMaxAmount,
    50
  );

  const [localValue, setLocalValue] = useState(value);

  const canUploadFile =
    value.canSelectFile ||
    value.canSelectImg ||
    value.canSelectVideo ||
    value.canSelectAudio ||
    value.canSelectCustomFileExtension;
  const formLabel = canUploadFile
    ? t('common:core.app.whisper.Open')
    : t('common:core.app.whisper.Close');

  // Close select img switch when vision is forbidden
  useMount(() => {
    if (forbidVision) {
      onChange({
        ...value,
        canSelectImg: false
      });
    }
  });

  return (
    <Flex alignItems={'center'} data-testid="core-app-file-select-flex-1">
      <MyIcon
        name={'core/app/simpleMode/file'}
        mr={2}
        w={'20px'}
        data-testid="core-app-file-select-icon-1"
      />
      <FormLabel {...labelStyle} data-testid="core-app-file-select-form-label-1">
        {t('app:file_upload')}
      </FormLabel>
      <ChatFunctionTip type={'file'} data-testid="core-app-file-select-chatfunctiontip-el-1" />
      <Box flex={1} data-testid="core-app-file-select-box-1" />
      <MyTooltip label={t('app:config_file_upload')} data-testid="core-app-file-select-tooltip-1">
        <Button
          variant={'transparentBase'}
          iconSpacing={1}
          size={'sm'}
          mr={'-5px'}
          color={'myGray.600'}
          onClick={() => {
            setLocalValue(value);
            onOpen();
          }}
          data-testid="core-app-file-select-btn-1"
        >
          {formLabel}
        </Button>
      </MyTooltip>
      <MyModal
        iconSrc="core/app/simpleMode/file"
        title={t('app:file_upload')}
        isOpen={isOpen}
        onClose={onClose}
        w={'500px'}
        data-testid="core-app-file-select-modal-1"
      >
        <ModalBody data-testid="core-app-file-select-modal-body-1">
          {!hideMaxFiles && (
            <Box data-testid="core-app-file-select-box-2">
              <HStack spacing={1} data-testid="core-app-file-select-hstack-1">
                <FormLabel data-testid="core-app-file-select-form-label-2">
                  {t('app:upload_file_max_amount')}
                </FormLabel>
                <QuestionTip
                  label={t('app:upload_file_max_amount_tip')}
                  data-testid="core-app-file-select-question-tip-1"
                />
              </HStack>

              <Box mt={2} alignItems={'center'} gap={5} data-testid="core-app-file-select-box-3">
                <InputSlider
                  min={1}
                  max={maxSelectFiles}
                  step={1}
                  value={localValue.maxFiles ?? 5}
                  onChange={(e) => {
                    setLocalValue((state) => ({
                      ...state,
                      maxFiles: e
                    }));
                  }}
                  data-testid="core-app-file-select-inputslider-input-1"
                />
              </Box>
            </Box>
          )}

          <VStack
            spacing={2}
            alignItems={'flex-start'}
            mt={hideMaxFiles ? 0 : 6}
            data-testid="core-app-file-select-vstack-1"
          >
            <FormLabel data-testid="core-app-file-select-form-label-3">
              {t('app:upload_file_extension_types')}
            </FormLabel>

            <VStack
              w="full"
              spacing={3}
              alignItems={'flex-start'}
              border="1px solid"
              borderColor="myGray.200"
              borderRadius="md"
              p={4}
              data-testid="core-app-file-select-vstack-2"
            >
              <FileTypeSelectorPanel
                value={localValue}
                onChange={(newValue) => {
                  setLocalValue({
                    ...newValue,
                    customPdfParse: newValue.canSelectFile
                  });
                }}
                data-testid="core-app-file-select-filetypeselectorpanel-select-1"
              />
            </VStack>
          </VStack>

          {/* localValue.canSelectFile && feConfigs?.showCustomPdfParse && (
            <HStack justifyContent={'flex-start'} spacing={1} mt={2} data-testid="core-app-file-select-hstack-2">
              <Checkbox
                isChecked={localValue.customPdfParse}
                onChange={(e) => {
                  setLocalValue((state) => ({
                    ...state,
                    customPdfParse: e.target.checked
                  }));
                }} data-testid="core-app-file-select-checkbox-1">
                <FormLabel data-testid="core-app-file-select-form-label-4">{t('app:pdf_enhance_parse')}</FormLabel>
              </Checkbox>
              <QuestionTip label={t('app:pdf_enhance_parse_tips')}  data-testid="core-app-file-select-question-tip-2"/>
              {feConfigs?.show_pay && (
                <MyTag
                  type={'borderSolid'}
                  borderColor={'myGray.200'}
                  bg={'myGray.100'}
                  color={'primary.600'}
                  py={1.5}
                  borderRadius={'md'}
                  px={3}
                  whiteSpace={'wrap'}
                  ml={1}
                 data-testid="core-app-file-select-tag-1">
                  {t('app:pdf_enhance_parse_price', {
                    price: feConfigs.customPdfParsePrice || 0
                  })}
                </MyTag>
              )}
            </HStack>
          ) */}
        </ModalBody>
        <ModalFooter data-testid="core-app-file-select-modal-footer-1">
          <Button
            onClick={() => {
              onChange(localValue);
              onClose();
            }}
            px={8}
            data-testid="core-app-file-select-btn-2"
          >
            {t('common:Confirm')}
          </Button>
        </ModalFooter>
      </MyModal>
    </Flex>
  );
};

export default FileSelect;
