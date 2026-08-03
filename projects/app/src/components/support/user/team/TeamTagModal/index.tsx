import React from 'react';
import MyModal from '@fastgpt/web/components/common/MyModal';
import {
  Box,
  Button,
  Flex,
  ModalBody,
  Tag,
  ModalFooter,
  Input,
  HStack,
  Avatar
} from '@chakra-ui/react';
import { putUpdateTeam } from '@/web/support/user/team/api';
import { useFieldArray, useForm } from 'react-hook-form';
import { useTranslation } from 'next-i18next';
import type { TeamTagItemType } from '@fastgpt/global/support/user/team/type';
import { useRequest } from '@fastgpt/web/hooks/useRequest';
import { RepeatIcon } from '@chakra-ui/icons';
import MyIcon from '@fastgpt/web/components/common/Icon';
import { useCopyData } from '@fastgpt/web/hooks/useCopyData';
import { useUserStore } from '@/web/support/user/useUserStore';
import { useQuery } from '@tanstack/react-query';
import { getTeamsTags, loadTeamTagsByDomain } from '@/web/support/user/team/api';

type FormType = {
  teamDomain: string;
  tags: TeamTagItemType[];
};

const TeamTagsAsync = ({ onClose }: { onClose: () => void }) => {
  const { t } = useTranslation();
  const { userInfo, initUserInfo } = useUserStore();
  const { copyData } = useCopyData();

  const teamInfo = userInfo?.team;

  if (!teamInfo) {
    onClose();
    return null;
  }

  const { register, control, handleSubmit } = useForm<FormType>({
    defaultValues: {
      teamDomain: teamInfo.teamDomain,
      tags: []
    }
  });
  const { fields: teamTags, replace: replaceTeamTags } = useFieldArray({
    control,
    name: 'tags'
  });

  const baseUrl = global.feConfigs?.customSharePageDomain || location?.origin;
  const linkUrl = `${baseUrl}/chat/team?teamId=${teamInfo.teamId}&teamToken=`;

  // tags Async
  const { runAsync: onclickUpdate, loading: isUpdating } = useRequest(
    async (data: FormType) => {
      return putUpdateTeam({ teamDomain: data.teamDomain });
    },
    {
      onSuccess() {
        initUserInfo();
        onClose();
      },
      errorToast: t('common:create_failed')
    }
  );
  const { runAsync: onclickTagAsync, loading: isSyncing } = useRequest(
    (data: FormType) => loadTeamTagsByDomain(data.teamDomain),
    {
      onSuccess(res) {
        replaceTeamTags(res);
      },
      successToast: t('common:support.user.team.Team Tags Async Success')
    }
  );

  useQuery(['getTeamsTags'], getTeamsTags, {
    onSuccess: (data) => {
      replaceTeamTags(data);
    }
  });

  return (
    <>
      <MyModal
        isOpen
        onClose={onClose}
        maxW={['70vw', '1000px']}
        w={'100%'}
        h={'550px'}
        iconSrc="/imgs/modal/team.svg"
        isCentered
        bg={'white'}
        overflow={'hidden'}
        title={
          <Box data-testid="support-user-team-team-tag-modal-index-box-1">
            <Box data-testid="support-user-team-team-tag-modal-index-box-2">
              {teamInfo?.teamName}
            </Box>
            <Box
              color={'myGray.500'}
              fontSize={'xs'}
              fontWeight={'normal'}
              data-testid="support-user-team-team-tag-modal-index-box-3"
            >
              {t('user:synchronization.title')}
            </Box>
          </Box>
        }
        data-testid="support-user-team-team-tag-modal-index-modal-1"
      >
        <ModalBody
          style={{ padding: '10rpx' }}
          data-testid="support-user-team-team-tag-modal-index-modal-body-1"
        >
          <Flex
            mt={3}
            alignItems={'center'}
            data-testid="support-user-team-team-tag-modal-index-flex-1"
          >
            <Box
              mb={2}
              fontWeight="semibold"
              data-testid="support-user-team-team-tag-modal-index-box-4"
            >
              {t('common:sync_link')}
            </Box>
            <Input
              flex={1}
              ml={4}
              autoFocus
              bg={'myWhite.600'}
              placeholder={t('user:synchronization.placeholder')}
              {...register('teamDomain', {
                required: true
              })}
              data-testid="support-user-team-team-tag-modal-index-input-el-1"
            />
          </Flex>
          <Flex
            mt={3}
            alignItems={'center'}
            data-testid="support-user-team-team-tag-modal-index-flex-2"
          >
            <Box
              mb={2}
              fontWeight="semibold"
              data-testid="support-user-team-team-tag-modal-index-box-5"
            >
              {t('common:share_link')}
            </Box>
            {/* code */}
            <Box
              ml={4}
              borderRadius={'md'}
              overflow={'hidden'}
              data-testid="support-user-team-team-tag-modal-index-box-6"
            >
              <Flex data-testid="support-user-team-team-tag-modal-index-flex-3">
                <Box
                  whiteSpace={'pre'}
                  p={3}
                  overflowX={'auto'}
                  bg={'myWhite.600'}
                  color="blue"
                  data-testid="support-user-team-team-tag-modal-index-box-7"
                >
                  {linkUrl}
                </Box>
                <MyIcon
                  name={'copy'}
                  w={'16px'}
                  p={3}
                  bg={'primary.500'}
                  color={'myWhite.600'}
                  cursor={'pointer'}
                  _hover={{ bg: 'primary.400' }}
                  onClick={() => {
                    copyData(linkUrl);
                  }}
                  data-testid="support-user-team-team-tag-modal-index-icon-1"
                />
              </Flex>
            </Box>
          </Flex>
          <Flex
            mt={3}
            alignItems={'center'}
            data-testid="support-user-team-team-tag-modal-index-flex-4"
          >
            <Box
              mb={2}
              fontWeight="semibold"
              data-testid="support-user-team-team-tag-modal-index-box-8"
            >
              {t('common:tag_list')}
            </Box>
            <HStack
              ml={4}
              maxHeight={'250'}
              bg={'myWhite.600'}
              style={{
                border: 'solid 2px #f3f3f377',
                borderRadius: '5px',
                padding: '10px',
                maxWidth: '70%',
                flexWrap: 'wrap',
                overflow: 'scroll'
              }}
              spacing={1}
              data-testid="support-user-team-team-tag-modal-index-hstack-1"
            >
              {teamTags.map((item, index) => {
                return (
                  <Tag
                    key={index}
                    mt={2}
                    size={'md'}
                    colorScheme="red"
                    borderRadius="full"
                    data-testid="support-user-team-team-tag-modal-index-tag-1"
                  >
                    <Avatar
                      src="https://bit.ly/sage-adeb"
                      size="xs"
                      name={item.label}
                      ml={-2}
                      mr={2}
                      data-testid="support-user-team-team-tag-modal-index-sage-adeb-avatar"
                    />
                    {item.label}
                  </Tag>
                );
              })}
            </HStack>
            <Button
              isLoading={isSyncing}
              ml={4}
              size="md"
              leftIcon={
                <RepeatIcon data-testid="support-user-team-team-tag-modal-index-repeat-icon-1" />
              }
              onClick={handleSubmit((data) => onclickTagAsync(data))}
              data-testid="support-user-team-team-tag-modal-index-submit-btn"
            >
              {t('user:synchronization.button')}
            </Button>
          </Flex>
        </ModalBody>
        <ModalFooter mb={2} data-testid="support-user-team-team-tag-modal-index-modal-footer-1">
          <Button
            variant={'whiteBase'}
            mr={3}
            onClick={onClose}
            data-testid="support-user-team-team-tag-modal-index-close-btn"
          >
            {t('common:Close')}
          </Button>
          <Button
            isLoading={isUpdating}
            onClick={handleSubmit((data) => onclickUpdate(data))}
            data-testid="support-user-team-team-tag-modal-index-submit-btn-1"
          >
            {t('common:user.team.Tags Async')}
          </Button>
        </ModalFooter>
      </MyModal>
    </>
  );
};

export default React.memo(TeamTagsAsync);
