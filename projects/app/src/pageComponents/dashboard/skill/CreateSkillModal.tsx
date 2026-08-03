import React from 'react';
import { Box, Button, Flex, Input, ModalBody, ModalFooter, Textarea } from '@chakra-ui/react';
import { useForm } from 'react-hook-form';
import MyModal from '@fastgpt/web/components/common/MyModal';
import FormLabel from '@fastgpt/web/components/common/MyBox/FormLabel';
import Avatar from '@fastgpt/web/components/common/Avatar';
import MyTooltip from '@fastgpt/web/components/common/MyTooltip';
import MyIcon from '@fastgpt/web/components/common/Icon';
import MyPopover from '@fastgpt/web/components/common/MyPopover';
import { useTranslation } from 'next-i18next';
import { useRequest } from '@fastgpt/web/hooks/useRequest';
import { useUploadAvatar } from '@fastgpt/web/common/file/hooks/useUploadAvatar';
import { getUploadAvatarPresignedUrl } from '@/web/common/file/api';
import { postCreateSkill } from '@/web/core/skill/api';
import { useRouter } from 'next/router';
import { useSystemStore } from '@/web/common/system/useSystemStore';

const DEFAULT_SKILL_AVATAR = 'core/skill/default';

type FormType = {
  avatar: string;
  name: string;
  intro?: string;
  requirement: string;
};

type Props = {
  parentId?: string | null;
  onClose: () => void;
  onSuccess?: () => void;
};

const CreateSkillModal = ({ parentId, onClose, onSuccess }: Props) => {
  const { t } = useTranslation();
  const router = useRouter();
  const { defaultModels } = useSystemStore();

  const { register, setValue, watch, handleSubmit } = useForm<FormType>({
    defaultValues: {
      avatar: DEFAULT_SKILL_AVATAR,
      name: '',
      intro: '',
      requirement: t('skill:skill_requirement_default')
    }
  });

  const avatar = watch('avatar');
  const requirement = watch('requirement');

  const { Component: AvatarUploader, handleFileSelectorOpen: handleAvatarSelectorOpen } =
    useUploadAvatar(getUploadAvatarPresignedUrl, {
      onSuccess(newAvatar) {
        setValue('avatar', newAvatar);
      }
    });

  const { runAsync: onCreate, loading: isCreating } = useRequest(
    async ({ avatar, name, intro, requirement }: FormType) => {
      const trimmedRequirement = requirement.trim();
      const defaultModel = defaultModels.llm?.id;
      return postCreateSkill({
        parentId: parentId ?? null,
        name: name.trim(),
        description: intro?.trim() || undefined,
        requirements: trimmedRequirement || undefined,
        modelId: trimmedRequirement && defaultModel ? defaultModel : undefined,
        avatar: avatar || undefined
      });
    },
    {
      onSuccess(skillId) {
        onSuccess?.();
        onClose();
        router.push(`/skill/detail?skillId=${skillId}`);
      },
      successToast: t('common:create_success'),
      errorToast: t('common:create_failed')
    }
  );

  return (
    <>
      <MyModal
        isOpen
        onClose={onClose}
        title={t('skill:create_skill')}
        w={'600px'}
        closeOnOverlayClick={false}
        data-testid="dashboard-skill-create-skill-modal-modal-1"
      >
        <ModalBody data-testid="dashboard-skill-create-skill-modal-modal-body-1">
          {/* 图标 & 名称 */}
          <Box mb={5} data-testid="dashboard-skill-create-skill-modal-box-1">
            <FormLabel
              required
              mb={2.5}
              data-testid="dashboard-skill-create-skill-modal-form-label-1"
            >
              {t('common:app_icon_and_name')}
            </FormLabel>
            <Flex alignItems={'center'} data-testid="dashboard-skill-create-skill-modal-flex-1">
              <MyTooltip
                label={t('common:set_avatar')}
                data-testid="dashboard-skill-create-skill-modal-tooltip-1"
              >
                <Flex
                  borderRadius={'6px'}
                  w={10}
                  h={10}
                  border={'1px solid'}
                  borderColor={'myGray.200'}
                  justifyContent={'center'}
                  alignItems={'center'}
                  mr={2.5}
                  cursor={'pointer'}
                  onClick={handleAvatarSelectorOpen}
                  data-testid="dashboard-skill-create-skill-modal-flex-2"
                >
                  <Avatar
                    src={avatar}
                    borderRadius={'4.667px'}
                    data-testid="dashboard-skill-create-skill-modal-avatar-1"
                  />
                </Flex>
              </MyTooltip>
              <Input
                flex={1}
                h={'34px'}
                {...register('name', { required: true })}
                data-testid="dashboard-skill-create-skill-modal-input-el-1"
              />
            </Flex>
          </Box>

          {/* 介绍 */}
          <Box mb={5} data-testid="dashboard-skill-create-skill-modal-box-2">
            <FormLabel mb={2.5} data-testid="dashboard-skill-create-skill-modal-form-label-2">
              {t('skill:skill_intro_label')}
            </FormLabel>
            <Textarea
              {...register('intro')}
              rows={3}
              resize={'vertical'}
              data-testid="dashboard-skill-create-skill-modal-textarea-el-1"
            />
          </Box>

          {/* Skill 需求 */}
          <Box data-testid="dashboard-skill-create-skill-modal-box-3">
            <Flex
              alignItems={'center'}
              mb={2.5}
              data-testid="dashboard-skill-create-skill-modal-flex-3"
            >
              <FormLabel required data-testid="dashboard-skill-create-skill-modal-form-label-3">
                {t('skill:skill_requirement_label')}
              </FormLabel>
              <MyPopover
                trigger={'hover'}
                placement={'right-start'}
                hasArrow={false}
                p={0}
                w={'320px'}
                Trigger={
                  <Box
                    ml={1}
                    display={'inline-flex'}
                    alignItems={'center'}
                    cursor={'default'}
                    data-testid="dashboard-skill-create-skill-modal-box-4"
                  >
                    <MyIcon
                      name={'help' as any}
                      w={'16px'}
                      color={'myGray.500'}
                      data-testid="dashboard-skill-create-skill-modal-icon-1"
                    />
                  </Box>
                }
              >
                {() => (
                  <Box p={'12px'} data-testid="dashboard-skill-create-skill-modal-box-5">
                    <Box
                      fontSize={'xs'}
                      color={'#333'}
                      mb={2}
                      data-testid="dashboard-skill-create-skill-modal-box-6"
                    >
                      {t('skill:skill_requirement_tooltip_title')}
                    </Box>
                    <Box
                      fontSize={'xs'}
                      color={'#333'}
                      border={'1px solid #E8EBF0'}
                      borderRadius={'4px'}
                      p={'10px'}
                      whiteSpace={'pre-wrap'}
                      cursor={'default'}
                      data-testid="dashboard-skill-create-skill-modal-box-7"
                    >
                      {t('skill:skill_requirement_tooltip_example')}
                    </Box>
                  </Box>
                )}
              </MyPopover>
            </Flex>
            <Textarea
              value={requirement}
              onChange={(e) => setValue('requirement', e.target.value)}
              minH={'200px'}
              resize={'vertical'}
              data-testid="dashboard-skill-create-skill-modal-textarea-1"
            />
          </Box>
        </ModalBody>
        <ModalFooter gap={2} data-testid="dashboard-skill-create-skill-modal-modal-footer-1">
          <Button
            variant={'whiteBase'}
            onClick={onClose}
            data-testid="dashboard-skill-create-skill-modal-close-btn"
          >
            {t('common:Cancel')}
          </Button>
          <Button
            isLoading={isCreating}
            onClick={handleSubmit((data) => onCreate(data))}
            data-testid="dashboard-skill-create-skill-modal-submit-btn"
          >
            {t('common:Confirm')}
          </Button>
        </ModalFooter>
      </MyModal>
      <AvatarUploader data-testid="dashboard-skill-create-skill-modal-avatar-uploader-1" />
    </>
  );
};

export default CreateSkillModal;
