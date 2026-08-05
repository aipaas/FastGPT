import MyIcon from '@fastgpt/web/components/common/Icon';
import MyTooltip from '@fastgpt/web/components/common/MyTooltip';
import { Box, Button, Flex, ModalBody, useDisclosure, Image, HStack } from '@chakra-ui/react';
import React, { useCallback, useMemo } from 'react';
import { useTranslation } from 'next-i18next';
import { TTSTypeEnum } from '@/web/core/app/constants';
import type { AppTTSConfigType } from '@fastgpt/global/core/app/type';
import { useAudioPlay } from '@/web/common/utils/voice';
import { useSystemStore } from '@/web/common/system/useSystemStore';
import MyModal from '@fastgpt/web/components/common/MyModal';
import MySlider from '@/components/Slider';
import { defaultTTSConfig } from '@fastgpt/global/core/app/constants';
import ChatFunctionTip from './Tip';
import FormLabel from '@fastgpt/web/components/common/MyBox/FormLabel';
import MyImage from '@fastgpt/web/components/common/Image/MyImage';
import { useContextSelector } from 'use-context-selector';
import { AppContext } from '@/pageComponents/app/detail/context';
import Avatar from '@fastgpt/web/components/common/Avatar';
import MultipleRowSelect from '@fastgpt/web/components/common/MySelect/MultipleRowSelect';

const TTSSelect = ({
  value = defaultTTSConfig,
  onChange
}: {
  value?: AppTTSConfigType;
  onChange: (e: AppTTSConfigType) => void;
}) => {
  const { t, i18n } = useTranslation();
  const { ttsModelList, getModelProvider } = useSystemStore();
  const { isOpen, onOpen, onClose } = useDisclosure();

  const appId = useContextSelector(AppContext, (v) => v.appId);

  const selectorList = useMemo(
    () => [
      { label: t('app:tts_close'), value: TTSTypeEnum.none, children: [] },
      { label: t('app:tts_browser'), value: TTSTypeEnum.web, children: [] },
      ...ttsModelList.map((model) => {
        const providerData = getModelProvider(model.provider, i18n.language);
        return {
          label: (
            <HStack data-testid="core-app-ttsselect-hstack-1">
              <Avatar
                borderRadius={'0'}
                w={'1.25rem'}
                src={providerData.avatar}
                data-testid="core-app-ttsselect-avatar-1"
              />
              <Box data-testid="core-app-ttsselect-box-1">{t(model.name as any)}</Box>
            </HStack>
          ),
          value: model.id,
          children:
            model.voices?.map((voice) => ({
              label: voice.label,
              value: voice.value
            })) || []
        };
      })
    ],
    [ttsModelList, t]
  );

  const formatValue = useMemo(() => {
    if (!value || !value.type) {
      return [TTSTypeEnum.none, undefined];
    }
    if (value.type === TTSTypeEnum.none || value.type === TTSTypeEnum.web) {
      return [value.type, undefined];
    }

    return [value.modelId, value.voice];
  }, [value]);
  const formLabel = useMemo(() => {
    const provider = selectorList.find((item) => item.value === formatValue[0]) || selectorList[0];
    const voice = provider.children.find((item) => item.value === formatValue[1]);
    return (
      <Box data-testid="core-app-ttsselect-box-2">
        {voice ? (
          <Flex
            maxW={['200px', '250px']}
            overflow={'hidden'}
            alignItems={'center'}
            data-testid="core-app-ttsselect-flex-1"
          >
            <Box data-testid="core-app-ttsselect-box-3">{provider.label}</Box>
            <Box data-testid="core-app-ttsselect-box-4">/</Box>
            <Box data-testid="core-app-ttsselect-box-5">{voice.label}</Box>
          </Flex>
        ) : (
          provider.label
        )}
      </Box>
    );
  }, [formatValue, selectorList]);

  const { playAudioByText, cancelAudio, audioLoading, audioPlaying } = useAudioPlay({
    appId,
    ttsConfig: value
  });

  const onclickChange = useCallback(
    (e: string[]) => {
      console.log(e, '-=');
      if (e[0] === TTSTypeEnum.none || e[0] === TTSTypeEnum.web) {
        onChange({ type: e[0] });
      } else {
        onChange({
          ...value,
          type: TTSTypeEnum.model,
          modelId: e[0],
          voice: e[1]
        });
      }
    },
    [ttsModelList, onChange, value]
  );

  const onCloseTTSModal = useCallback(() => {
    cancelAudio();
    onClose();
  }, [cancelAudio, onClose]);

  return (
    <Flex alignItems={'center'} data-testid="core-app-ttsselect-flex-2">
      <MyIcon
        name={'core/app/simpleMode/tts'}
        mr={2}
        w={'20px'}
        data-testid="core-app-ttsselect-icon-1"
      />
      <FormLabel data-testid="core-app-ttsselect-form-label-1">
        {t('common:core.app.TTS')}
      </FormLabel>
      <ChatFunctionTip type={'tts'} data-testid="core-app-ttsselect-chatfunctiontip-el-1" />
      <Box flex={1} data-testid="core-app-ttsselect-box-6" />
      <MyTooltip label={t('common:core.app.Select TTS')} data-testid="core-app-ttsselect-tooltip-1">
        <Button
          variant={'transparentBase'}
          iconSpacing={1}
          size={'sm'}
          mr={'-5px'}
          onClick={onOpen}
          color={'myGray.600'}
          data-testid="core-app-ttsselect-open-btn"
        >
          {formLabel}
        </Button>
      </MyTooltip>
      <MyModal
        iconSrc="core/app/simpleMode/tts"
        title={t('common:core.app.TTS')}
        isOpen={isOpen}
        onClose={onCloseTTSModal}
        w={'500px'}
        data-testid="core-app-ttsselect-modal-1"
      >
        <ModalBody px={[5, 16]} py={[4, 8]} data-testid="core-app-ttsselect-modal-body-1">
          <Flex
            justifyContent={'space-between'}
            alignItems={'center'}
            data-testid="core-app-ttsselect-flex-3"
          >
            <FormLabel data-testid="core-app-ttsselect-form-label-2">
              {t('common:core.app.tts.Speech model')}
            </FormLabel>
            <MultipleRowSelect
              rowMinWidth="160px"
              label={
                <Box minW={'150px'} data-testid="core-app-ttsselect-box-7">
                  {formLabel}
                </Box>
              }
              value={formatValue}
              list={selectorList}
              onSelect={onclickChange}
            />
          </Flex>
          <Flex mt={8} justifyContent={'space-between'} data-testid="core-app-ttsselect-flex-4">
            <FormLabel data-testid="core-app-ttsselect-form-label-3">
              {t('common:core.app.tts.Speech speed')}
            </FormLabel>
            <MySlider
              markList={[
                { label: '0.3', value: 0.3 },
                { label: '2', value: 2 }
              ]}
              width={'220px'}
              min={0.3}
              max={2}
              step={0.1}
              value={value.speed || 1}
              onChange={(e) => {
                onChange({
                  ...value,
                  speed: e
                });
              }}
              data-testid="core-app-ttsselect-myslider-el-1"
            />
          </Flex>
          {formatValue[0] !== TTSTypeEnum.none && (
            <Flex mt={10} justifyContent={'end'} data-testid="core-app-ttsselect-flex-5">
              {audioPlaying ? (
                <Flex data-testid="core-app-ttsselect-flex-6">
                  <MyImage
                    src="/icon/speaking.gif"
                    w={'24px'}
                    alt={''}
                    data-testid="core-app-ttsselect-image-1"
                  />
                  <Button
                    ml={2}
                    variant={'grayBase'}
                    color={'primary.600'}
                    isLoading={audioLoading}
                    leftIcon={
                      <MyIcon
                        name={'core/chat/stopSpeech'}
                        w={'16px'}
                        data-testid="core-app-ttsselect-icon-2"
                      />
                    }
                    onClick={cancelAudio}
                    data-testid="core-app-ttsselect-cancel-audio-btn"
                  >
                    {t('common:core.chat.tts.Stop Speech')}
                  </Button>
                </Flex>
              ) : (
                <Button
                  isLoading={audioLoading}
                  leftIcon={
                    <MyIcon
                      name={'core/app/headphones'}
                      w={'16px'}
                      data-testid="core-app-ttsselect-icon-3"
                    />
                  }
                  onClick={() => {
                    playAudioByText({
                      text: t('common:core.app.tts.Test Listen Text')
                    });
                  }}
                  data-testid="core-app-ttsselect-btn-1"
                >
                  {t('common:core.app.tts.Test Listen')}
                </Button>
              )}
            </Flex>
          )}
        </ModalBody>
      </MyModal>
    </Flex>
  );
};

export default TTSSelect;
