import { Box, Button, Flex, ModalBody, Switch, Textarea, useDisclosure } from '@chakra-ui/react';
import { defaultAutoExecuteConfig } from '@fastgpt/global/core/app/constants';
import { type AppAutoExecuteConfigType } from '@fastgpt/global/core/app/type';
import MyIcon from '@fastgpt/web/components/common/Icon';
import FormLabel from '@fastgpt/web/components/common/MyBox/FormLabel';
import { useTranslation } from 'next-i18next';
import ChatFunctionTip from './Tip';
import MyTooltip from '@fastgpt/web/components/common/MyTooltip';
import MyModal from '@fastgpt/web/components/common/MyModal';

const AutoExecConfig = ({
  value = defaultAutoExecuteConfig,
  onChange
}: {
  value?: AppAutoExecuteConfigType;
  onChange: (e: AppAutoExecuteConfigType) => void;
}) => {
  const { t } = useTranslation();
  const { isOpen, onOpen, onClose } = useDisclosure();
  const isOpenAutoExec = value.open;
  const defaultPrompt = value.defaultPrompt;

  const formLabel = isOpenAutoExec
    ? t('common:core.app.whisper.Open')
    : t('common:core.app.whisper.Close');

  return (
    <Flex alignItems={'center'} data-testid="core-app-auto-exec-config-flex-1">
      <MyIcon
        name={'core/app/simpleMode/autoExec'}
        mr={2}
        w={'20px'}
        data-testid="core-app-auto-exec-config-icon-1"
      />
      <FormLabel color={'myGray.600'} data-testid="core-app-auto-exec-config-form-label-1">
        {t('app:auto_execute')}
      </FormLabel>
      <ChatFunctionTip
        type={'autoExec'}
        data-testid="core-app-auto-exec-config-chatfunctiontip-el-1"
      />
      <Box flex={1} data-testid="core-app-auto-exec-config-box-1" />
      <MyTooltip
        label={t('common:core.app.Config_auto_execute')}
        data-testid="core-app-auto-exec-config-tooltip-1"
      >
        <Button
          variant={'transparentBase'}
          iconSpacing={1}
          size={'sm'}
          mr={'-5px'}
          onClick={onOpen}
          color={'myGray.600'}
          data-testid="core-app-auto-exec-config-open-btn"
        >
          {formLabel}
        </Button>
      </MyTooltip>
      <MyModal
        title={t('common:core.app.Auto execute')}
        iconSrc="core/app/simpleMode/autoExec"
        isOpen={isOpen}
        onClose={onClose}
        data-testid="core-app-auto-exec-config-modal-1"
      >
        <ModalBody data-testid="core-app-auto-exec-config-modal-body-1">
          <Flex
            justifyContent={'space-between'}
            alignItems={'center'}
            data-testid="core-app-auto-exec-config-flex-2"
          >
            <FormLabel flex={'0 0 100px'} data-testid="core-app-auto-exec-config-form-label-2">
              {t('app:open_auto_execute')}
            </FormLabel>
            <Switch
              isChecked={isOpenAutoExec}
              onChange={(e) => {
                onChange({
                  ...value,
                  open: e.target.checked
                });
              }}
              data-testid="core-app-auto-exec-config-switch-1"
            />
          </Flex>
          {isOpenAutoExec && (
            <Box mt={4} data-testid="core-app-auto-exec-config-box-2">
              <FormLabel mb={1} data-testid="core-app-auto-exec-config-form-label-3">
                {t('common:core.app.schedule.Default prompt')}
              </FormLabel>
              <Textarea
                value={defaultPrompt}
                rows={8}
                bg={'myGray.50'}
                placeholder={t('app:auto_execute_default_prompt_placeholder')}
                onChange={(e) => {
                  onChange({
                    ...value,
                    defaultPrompt: e.target.value
                  });
                }}
                data-testid="core-app-auto-exec-config-textarea-1"
              />
            </Box>
          )}
        </ModalBody>
      </MyModal>
    </Flex>
  );
};

export default AutoExecConfig;
