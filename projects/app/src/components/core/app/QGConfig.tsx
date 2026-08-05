import MyIcon from '@fastgpt/web/components/common/Icon';
import MyTooltip from '@fastgpt/web/components/common/MyTooltip';
import {
  Box,
  Button,
  Flex,
  ModalBody,
  useDisclosure,
  Switch,
  type BoxProps
} from '@chakra-ui/react';

import React from 'react';
import { useTranslation } from 'next-i18next';
import type { AppQGConfigType } from '@fastgpt/global/core/app/type';
import MyModal from '@fastgpt/web/components/common/MyModal';
import QuestionTip from '@fastgpt/web/components/common/MyTooltip/QuestionTip';
import { defaultQGConfig } from '@fastgpt/global/core/app/constants';
import ChatFunctionTip from './Tip';
import FormLabel from '@fastgpt/web/components/common/MyBox/FormLabel';
import { useSystemStore } from '@/web/common/system/useSystemStore';
import AIModelSelector from '@/components/Select/AIModelSelector';
import CustomPromptEditor from '@fastgpt/web/components/common/Textarea/CustomPromptEditor';
import {
  QuestionGuideFooterPrompt,
  QuestionGuidePrompt
} from '@fastgpt/global/core/ai/prompt/agent';

// question generator config
const QGConfig = ({
  value = defaultQGConfig,
  onChange
}: {
  value?: AppQGConfigType;
  onChange: (e: AppQGConfigType) => void;
}) => {
  const { t } = useTranslation();
  const { isOpen, onOpen, onClose } = useDisclosure();

  const isOpenQG = value.open;

  const formLabel = isOpenQG
    ? t('common:core.app.whisper.Open')
    : t('common:core.app.whisper.Close');

  return (
    <Flex alignItems={'center'} data-testid="core-app-qgconfig-flex-1">
      <MyIcon name={'core/chat/QGFill'} mr={2} w={'20px'} data-testid="core-app-qgconfig-icon-1" />
      <FormLabel data-testid="core-app-qgconfig-form-label-1">
        {t('common:core.app.Question Guide')}
      </FormLabel>
      <ChatFunctionTip type={'nextQuestion'} data-testid="core-app-qgconfig-chatfunctiontip-el-1" />
      <Box flex={1} data-testid="core-app-qgconfig-box-1" />
      <MyTooltip label={t('app:config_question_guide')} data-testid="core-app-qgconfig-tooltip-1">
        <Button
          variant={'transparentBase'}
          size={'sm'}
          mr={'-5px'}
          color={'myGray.600'}
          onClick={onOpen}
          data-testid="core-app-qgconfig-open-btn"
        >
          {formLabel}
        </Button>
      </MyTooltip>

      {isOpen && (
        <QGConfigModal
          value={value}
          onChange={onChange}
          onClose={onClose}
          data-testid="core-app-qgconfig-qgconfigmodal-modal-1"
        />
      )}
    </Flex>
  );
};

export default QGConfig;

const LabelStyles: BoxProps = {
  display: 'flex',
  alignItems: 'center',
  fontSize: 'sm',
  color: 'myGray.900',
  width: ['6rem', '8rem']
};
const QGConfigModal = ({
  value,
  onClose,
  onChange
}: {
  value: AppQGConfigType;
  onChange: (e: AppQGConfigType) => void;
  onClose: () => void;
}) => {
  const { t } = useTranslation();
  const { llmModelList } = useSystemStore();

  const customPrompt = value.customPrompt;
  const isOpenQG = value.open;
  const modelId = value?.modelId || llmModelList?.[0]?.id;

  const {
    isOpen: isOpenCustomPrompt,
    onOpen: onOpenCustomPrompt,
    onClose: onCloseCustomPrompt
  } = useDisclosure();

  return (
    <>
      <MyModal
        title={t('common:core.chat.Question Guide')}
        iconSrc="core/chat/QGFill"
        isOpen
        onClose={onClose}
        width="500px"
        data-testid="core-app-qgconfig-modal-1"
      >
        <ModalBody
          px={[5, 10]}
          py={[4, 8]}
          pb={[4, 12]}
          data-testid="core-app-qgconfig-modal-body-1"
        >
          <Flex
            justifyContent={'space-between'}
            alignItems={'center'}
            data-testid="core-app-qgconfig-flex-2"
          >
            <FormLabel flex={'0 0 100px'} data-testid="core-app-qgconfig-form-label-2">
              {t('app:core.app.QG.Switch')}
            </FormLabel>
            <Switch
              isChecked={isOpenQG}
              onChange={(e) => {
                onChange({
                  ...value,
                  open: e.target.checked
                });
              }}
              data-testid="core-app-qgconfig-switch-1"
            />
          </Flex>
          {isOpenQG && (
            <>
              <Flex alignItems={'center'} mt={4} data-testid="core-app-qgconfig-flex-3">
                <Box {...LabelStyles} mr={2} data-testid="core-app-qgconfig-box-2">
                  {t('common:core.ai.Model')}
                </Box>
                <Box flex={'1 0 0'} data-testid="core-app-qgconfig-box-3">
                  <AIModelSelector
                    width={'100%'}
                    value={modelId}
                    list={llmModelList.map((item) => ({
                      value: item.id,
                      label: item.name
                    }))}
                    onChange={(e) => {
                      onChange({
                        ...value,
                        modelId: e
                      });
                    }}
                    data-testid="core-app-qgconfig-model-selector-1"
                  />
                </Box>
              </Flex>

              <Box mt={4} data-testid="core-app-qgconfig-box-4">
                <Flex alignItems={'center'} mb={1} data-testid="core-app-qgconfig-flex-4">
                  <FormLabel data-testid="core-app-qgconfig-form-label-3">
                    {t('app:core.dataset.import.Custom prompt')}
                  </FormLabel>
                  <QuestionTip
                    ml={1}
                    label={t('common:core.app.QG.Custom prompt tip')}
                    data-testid="core-app-qgconfig-question-tip-1"
                  />
                  <Box flex={1} data-testid="core-app-qgconfig-box-5" />
                  <Button
                    size="xs"
                    variant={'transparentBase'}
                    leftIcon={
                      <MyIcon name={'edit'} w={'14px'} data-testid="core-app-qgconfig-icon-2" />
                    }
                    onClick={onOpenCustomPrompt}
                    data-testid="core-app-qgconfig-open-custom-prompt-btn"
                  >
                    {t('common:Edit')}
                  </Button>
                </Flex>
                <Box
                  position={'relative'}
                  bg={'myGray.50'}
                  border={'1px'}
                  borderColor={'borderColor.base'}
                  borderRadius={'md'}
                  maxH={'200px'}
                  overflow={'auto'}
                  px={3}
                  py={2}
                  fontSize={'sm'}
                  textAlign={'justify'}
                  whiteSpace={'pre-wrap'}
                  _hover={{
                    '& .mask': {
                      display: 'block'
                    }
                  }}
                  data-testid="core-app-qgconfig-box-6"
                >
                  {customPrompt || QuestionGuidePrompt}
                </Box>
              </Box>
            </>
          )}
        </ModalBody>
      </MyModal>
      {isOpenCustomPrompt && (
        <CustomPromptEditor
          defaultValue={customPrompt}
          defaultPrompt={QuestionGuidePrompt}
          footerPrompt={QuestionGuideFooterPrompt}
          onChange={(e) => {
            onChange({
              ...value,
              customPrompt: e
            });
          }}
          onClose={onCloseCustomPrompt}
          data-testid="core-app-qgconfig-customprompteditor-editor-1"
        />
      )}
    </>
  );
};
