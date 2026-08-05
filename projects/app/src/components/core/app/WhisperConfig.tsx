import MyIcon from '@fastgpt/web/components/common/Icon';
import MyTooltip from '@fastgpt/web/components/common/MyTooltip';
import { Box, Button, Flex, ModalBody, useDisclosure, Switch } from '@chakra-ui/react';
import React from 'react';
import { useTranslation } from 'next-i18next';
import type { AppWhisperConfigType } from '@fastgpt/global/core/app/type';
import MyModal from '@fastgpt/web/components/common/MyModal';
import QuestionTip from '@fastgpt/web/components/common/MyTooltip/QuestionTip';
import { defaultWhisperConfig } from '@fastgpt/global/core/app/constants';
import FormLabel from '@fastgpt/web/components/common/MyBox/FormLabel';

const WhisperConfig = ({
  isOpenAudio,
  value = defaultWhisperConfig,
  onChange
}: {
  isOpenAudio: boolean;
  value?: AppWhisperConfigType;
  onChange: (e: AppWhisperConfigType) => void;
}) => {
  const { t } = useTranslation();
  const { isOpen, onOpen, onClose } = useDisclosure();

  const isOpenWhisper = value.open;
  const isAutoSend = value.autoSend;

  const formLabel = isOpenWhisper
    ? t('common:core.app.whisper.Open')
    : t('common:core.app.whisper.Close');

  return (
    <Flex alignItems={'center'} data-testid="core-app-whisper-config-flex-1">
      <MyIcon
        name={'core/app/simpleMode/whisper'}
        mr={2}
        w={'20px'}
        data-testid="core-app-whisper-config-icon-1"
      />
      <FormLabel data-testid="core-app-whisper-config-form-label-1">
        {t('common:core.app.Whisper')}
      </FormLabel>
      <Box flex={1} data-testid="core-app-whisper-config-box-1" />
      <MyTooltip
        label={t('common:core.app.Config whisper')}
        data-testid="core-app-whisper-config-tooltip-1"
      >
        <Button
          variant={'transparentBase'}
          iconSpacing={1}
          size={'sm'}
          mr={'-5px'}
          color={'myGray.600'}
          onClick={onOpen}
          data-testid="core-app-whisper-config-open-btn"
        >
          {formLabel}
        </Button>
      </MyTooltip>
      <MyModal
        title={t('common:core.app.Whisper config')}
        iconSrc="core/app/simpleMode/whisper"
        isOpen={isOpen}
        onClose={onClose}
        data-testid="core-app-whisper-config-modal-1"
      >
        <ModalBody px={[5, 16]} py={[4, 8]} data-testid="core-app-whisper-config-modal-body-1">
          <Flex
            justifyContent={'space-between'}
            alignItems={'center'}
            data-testid="core-app-whisper-config-flex-2"
          >
            <FormLabel data-testid="core-app-whisper-config-form-label-2">
              {t('common:core.app.whisper.Switch')}
            </FormLabel>
            <Switch
              isChecked={isOpenWhisper}
              onChange={(e) => {
                onChange({
                  ...value,
                  open: e.target.checked
                });
              }}
              data-testid="core-app-whisper-config-switch-1"
            />
          </Flex>
          {isOpenWhisper && (
            <Flex mt={8} alignItems={'center'} data-testid="core-app-whisper-config-flex-3">
              <FormLabel data-testid="core-app-whisper-config-form-label-3">
                {t('common:core.app.whisper.Auto send')}
              </FormLabel>
              <QuestionTip
                label={t('common:core.app.whisper.Auto send tip')}
                data-testid="core-app-whisper-config-question-tip-1"
              />
              <Box flex={'1 0 0'} data-testid="core-app-whisper-config-box-2" />
              <Switch
                isChecked={value.autoSend}
                onChange={(e) => {
                  onChange({
                    ...value,
                    autoSend: e.target.checked
                  });
                }}
                data-testid="core-app-whisper-config-switch-2"
              />
            </Flex>
          )}
          {isOpenWhisper && isAutoSend && (
            <>
              <Flex mt={8} alignItems={'center'} data-testid="core-app-whisper-config-flex-4">
                <FormLabel data-testid="core-app-whisper-config-form-label-4">
                  {t('common:core.app.whisper.Auto tts response')}
                </FormLabel>
                <QuestionTip
                  label={t('common:core.app.whisper.Auto tts response tip')}
                  data-testid="core-app-whisper-config-question-tip-2"
                />
                <Box flex={'1 0 0'} data-testid="core-app-whisper-config-box-3" />
                <Switch
                  isChecked={value.autoTTSResponse}
                  onChange={(e) => {
                    onChange({
                      ...value,
                      autoTTSResponse: e.target.checked
                    });
                  }}
                  data-testid="core-app-whisper-config-switch-3"
                />
              </Flex>
              {!isOpenAudio && (
                <Box
                  mt={1}
                  color={'myGray.600'}
                  fontSize={'sm'}
                  data-testid="core-app-whisper-config-box-4"
                >
                  {t('common:core.app.whisper.Not tts tip')}
                </Box>
              )}
            </>
          )}
        </ModalBody>
      </MyModal>
    </Flex>
  );
};

export default React.memo(WhisperConfig);
