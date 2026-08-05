import React, { useMemo } from 'react';
import { Box, Flex, Switch } from '@chakra-ui/react';
import { useTranslation } from 'next-i18next';
import { useForm } from 'react-hook-form';
import FormLabel from '@fastgpt/web/components/common/MyBox/FormLabel';
import QuestionTip from '@fastgpt/web/components/common/MyTooltip/QuestionTip';
import { useRequest } from '@fastgpt/web/hooks/useRequest';
import {
  getPlaygroundVisibilityConfig,
  updatePlaygroundVisibilityConfig
} from '@/web/support/outLink/api';
import type { PlaygroundVisibilityConfigType } from '@fastgpt/global/support/outLink/type';
import MyIcon from '@fastgpt/web/components/common/Icon';
import { useCopyData } from '@fastgpt/web/hooks/useCopyData';
import { ChatSidebarPaneEnum, FROM_PUBLISH_QUERY_VALUE } from '@/pageComponents/chat/constants';
import { useSystemStore } from '@/web/common/system/useSystemStore';

const defaultPlaygroundVisibilityForm: PlaygroundVisibilityConfigType = {
  showRunningStatus: true,
  showSkillReferences: false,
  showCite: true,
  showFullText: true,
  canDownloadSource: true,
  showWholeResponse: true
};

const PlaygroundVisibilityConfig = ({ appId }: { appId: string }) => {
  const { t } = useTranslation();
  const { copyData } = useCopyData();
  const { feConfigs } = useSystemStore();

  const { register, watch, setValue, reset } = useForm({
    defaultValues: defaultPlaygroundVisibilityForm
  });

  const showCite = watch('showCite');
  const showFullText = watch('showFullText');
  const canDownloadSource = watch('canDownloadSource');
  const showRunningStatus = watch('showRunningStatus');
  const showSkillReferences = watch('showSkillReferences');
  const showWholeResponse = watch('showWholeResponse');

  const playgroundLink = useMemo(() => {
    if (typeof window !== 'undefined') {
      return `${window.location.origin}/chat?appId=${appId}&pane=${ChatSidebarPaneEnum.RECENTLY_USED_APPS}&fromPublish=${FROM_PUBLISH_QUERY_VALUE}`;
    }
    return '';
  }, [appId]);

  useRequest(() => getPlaygroundVisibilityConfig({ appId }), {
    onSuccess: (data) => {
      reset({
        showRunningStatus: data.showRunningStatus,
        showSkillReferences: data.showSkillReferences,
        showCite: data.showCite,
        showFullText: data.showFullText,
        canDownloadSource: data.canDownloadSource,
        showWholeResponse: data.showWholeResponse
      });
    },
    manual: false
  });

  const { runAsync: saveConfig } = useRequest(
    async (data: PlaygroundVisibilityConfigType) => {
      return await updatePlaygroundVisibilityConfig({
        appId,
        ...data
      });
    },
    {
      successToast: t('common:save_success')
    }
  );

  const autoSave = async () => {
    const values = watch();
    await saveConfig(values);
  };

  return (
    <Flex flexDirection="column" h="100%" data-testid="app-detail-publish-playground-index-flex-1">
      <Box
        fontSize={'sm'}
        fontWeight={'medium'}
        color={'myGray.900'}
        mb={3}
        data-testid="app-detail-publish-playground-index-box-1"
      >
        {t('app:publish.playground_link')}
      </Box>

      <Box
        borderRadius={'md'}
        bg={'myGray.100'}
        overflow={'hidden'}
        fontSize={'sm'}
        mb={6}
        data-testid="app-detail-publish-playground-index-box-2"
      >
        <Flex
          p={3}
          bg={'myWhite.500'}
          border="base"
          borderTopLeftRadius={'md'}
          borderTopRightRadius={'md'}
          alignItems={'center'}
          data-testid="app-detail-publish-playground-index-flex-2"
        >
          <Box
            flex={1}
            fontSize={'xs'}
            color={'myGray.600'}
            data-testid="app-detail-publish-playground-index-box-3"
          >
            {t('common:core.app.outLink.Link block title')}
          </Box>
          <MyIcon
            name={'copy'}
            w={'16px'}
            color={'myGray.600'}
            cursor={'pointer'}
            _hover={{ color: 'primary.500' }}
            onClick={() => copyData(playgroundLink)}
            data-testid="app-detail-publish-playground-index-icon-1"
          />
        </Flex>
        <Box
          whiteSpace={'nowrap'}
          p={3}
          overflowX={'auto'}
          data-testid="app-detail-publish-playground-index-box-4"
        >
          {playgroundLink}
        </Box>
      </Box>

      <Box
        fontSize={'sm'}
        fontWeight={'medium'}
        color={'myGray.900'}
        data-testid="app-detail-publish-playground-index-box-5"
      >
        {t('publish:private_config')}
      </Box>

      <Flex
        flexDirection="column"
        gap={4}
        mt={4}
        data-testid="app-detail-publish-playground-index-flex-3"
      >
        <Flex gap={4} flexWrap={'wrap'} data-testid="app-detail-publish-playground-index-flex-4">
          <Flex alignItems={'center'} data-testid="app-detail-publish-playground-index-flex-5">
            <FormLabel
              fontSize={'12px'}
              flex={'0 0 127px'}
              data-testid="app-detail-publish-playground-index-form-label-1"
            >
              {t('publish:show_node')}
            </FormLabel>
            <Switch
              {...register('showRunningStatus', {
                onChange: autoSave
              })}
              isChecked={showRunningStatus}
              data-testid="app-detail-publish-playground-index-switch-1"
            />
          </Flex>
          <Flex alignItems={'center'} data-testid="app-detail-publish-playground-index-flex-6">
            <Flex
              alignItems={'center'}
              flex={'0 0 127px'}
              data-testid="app-detail-publish-playground-index-flex-7"
            >
              <FormLabel
                fontSize={'12px'}
                data-testid="app-detail-publish-playground-index-form-label-2"
              >
                {t('common:core.chat.response.Read complete response')}
              </FormLabel>
              <QuestionTip
                ml={1}
                label={t('common:core.chat.response.Read complete response tips')}
                data-testid="app-detail-publish-playground-index-question-tip-1"
              />
            </Flex>
            <Switch
              {...register('showWholeResponse', {
                onChange: autoSave
              })}
              isChecked={showWholeResponse}
              data-testid="app-detail-publish-playground-index-switch-2"
            />
          </Flex>
        </Flex>
        <Flex gap={4} flexWrap={'wrap'} data-testid="app-detail-publish-playground-index-flex-8">
          <Flex alignItems={'center'} data-testid="app-detail-publish-playground-index-flex-9">
            <Flex
              alignItems={'center'}
              flex={'0 0 127px'}
              data-testid="app-detail-publish-playground-index-flex-10"
            >
              <FormLabel
                fontSize={'12px'}
                data-testid="app-detail-publish-playground-index-form-label-3"
              >
                {t('common:support.outlink.share.Response Quote')}
              </FormLabel>
              <QuestionTip
                ml={1}
                label={t('common:support.outlink.share.Response Quote tips')}
                data-testid="app-detail-publish-playground-index-question-tip-2"
              />
            </Flex>
            <Switch
              {...register('showCite', {
                onChange(e) {
                  const checked = e.target.checked;
                  setValue('showCite', checked);
                  setValue('showFullText', checked);
                  if (!checked) {
                    setValue('canDownloadSource', false);
                  }
                  autoSave();
                }
              })}
              isChecked={showCite}
              data-testid="app-detail-publish-playground-index-switch-3"
            />
          </Flex>
          {/*
          <Flex alignItems={'center'} data-testid="app-detail-publish-playground-index-flex-11">
            <Flex alignItems={'center'} flex={'0 0 127px'} data-testid="app-detail-publish-playground-index-flex-12">
              <FormLabel fontSize={'12px'} data-testid="app-detail-publish-playground-index-form-label-4">{t('common:core.app.share.Show full text')}</FormLabel>
              <QuestionTip ml={1} label={t('common:support.outlink.share.Show full text tips')}  data-testid="app-detail-publish-playground-index-question-tip-3"/>
            </Flex>
            <Switch
              {...register('showFullText', {
                onChange(e) {
                  if (!e.target.checked) {
                    setValue('canDownloadSource', false);
                  } else {
                    setValue('showCite', true);
                  }
                  autoSave();
                }
              })}
              isChecked={showFullText}
             data-testid="app-detail-publish-playground-index-switch-4"/>
          </Flex>
          */}
          <Flex alignItems={'center'} data-testid="app-detail-publish-playground-index-flex-13">
            <Flex
              alignItems={'center'}
              flex={'0 0 127px'}
              data-testid="app-detail-publish-playground-index-flex-14"
            >
              <FormLabel
                fontSize={'12px'}
                fontWeight={'medium'}
                data-testid="app-detail-publish-playground-index-form-label-5"
              >
                {t('common:core.app.share.Download source')}
              </FormLabel>
              <QuestionTip
                ml={1}
                label={t('common:support.outlink.share.Download source tips')}
                data-testid="app-detail-publish-playground-index-question-tip-4"
              />
            </Flex>
            <Switch
              {...register('canDownloadSource', {
                onChange(e) {
                  if (e.target.checked) {
                    setValue('showFullText', true);
                    setValue('showCite', true);
                  }
                  autoSave();
                }
              })}
              isChecked={canDownloadSource}
              data-testid="app-detail-publish-playground-index-switch-5"
            />
          </Flex>
        </Flex>
        <Flex gap={4} flexWrap={'wrap'} data-testid="app-detail-publish-playground-index-flex-15">
          <Flex alignItems={'center'} data-testid="app-detail-publish-playground-index-flex-16">
            <Flex
              alignItems={'center'}
              flex={'0 0 127px'}
              data-testid="app-detail-publish-playground-index-flex-17"
            >
              <FormLabel
                fontSize={'12px'}
                data-testid="app-detail-publish-playground-index-form-label-6"
              >
                {t('publish:show_skill_reference')}
              </FormLabel>
              <QuestionTip
                ml={1}
                label={t('publish:show_skill_reference_tips')}
                data-testid="app-detail-publish-playground-index-question-tip-5"
              />
            </Flex>
            <Switch
              {...register('showSkillReferences', {
                onChange(e) {
                  if (e.target.checked) {
                    setValue('showRunningStatus', true);
                  }
                  autoSave();
                }
              })}
              isChecked={showSkillReferences}
              data-testid="app-detail-publish-playground-index-switch-6"
            />
          </Flex>
        </Flex>
      </Flex>
    </Flex>
  );
};

export default PlaygroundVisibilityConfig;
