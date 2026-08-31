import { useUserStore } from '@/web/support/user/useUserStore';
import { Box, type BoxProps, Flex, Text } from '@chakra-ui/react';
import { DefaultGroupName } from '@fastgpt/global/support/user/team/group/constant';
import Avatar from '@fastgpt/web/components/common/Avatar';
import MyBox from '@fastgpt/web/components/common/MyBox';
import Tag, { type TagProps } from '@fastgpt/web/components/common/Tag';
import { useTranslation } from 'next-i18next';
import React from 'react';
import { useContextSelector } from 'use-context-selector';
import { CollaboratorContext } from './context';

export type MemberListCardProps = BoxProps & { tagStyle?: Omit<TagProps, 'children'> };

const MemberListCard = ({ tagStyle, ...props }: MemberListCardProps) => {
  const { t } = useTranslation();
  const { userInfo } = useUserStore();

  const { collaboratorList, isFetchingCollaborator, total } = useContextSelector(
    CollaboratorContext,
    (v) => v
  );

  return (
    <MyBox
      isLoading={isFetchingCollaborator}
      userSelect={'none'}
      {...props}
      data-testid="support-permission-member-manager-member-list-card-box-1"
    >
      {collaboratorList?.length === 0 ? (
        <Box
          p={3}
          color="myGray.600"
          fontSize={'xs'}
          textAlign={'center'}
          data-testid="support-permission-member-manager-member-list-card-box-1-1"
        >
          {t('common:permission.Not collaborator')}
        </Box>
      ) : (
        <>
          <Flex
            gap="2"
            flexWrap={'wrap'}
            data-testid="support-permission-member-manager-member-list-card-flex-1"
          >
            {collaboratorList?.slice(0, 50).map((member) => {
              return (
                <Tag
                  key={member.tmbId || member.groupId || member.orgId}
                  type={'fill'}
                  colorSchema="white"
                  {...tagStyle}
                  data-testid="support-permission-member-manager-member-list-card-tag-1"
                >
                  <Avatar
                    src={member.avatar}
                    w="1.25rem"
                    rounded={'50%'}
                    data-testid="support-permission-member-manager-member-list-card-avatar-1"
                  />
                  <Box
                    fontSize={'sm'}
                    ml={1}
                    data-testid="support-permission-member-manager-member-list-card-box-2"
                  >
                    {member.name === DefaultGroupName ? userInfo?.team.teamName : member.name}
                  </Box>
                </Tag>
              );
            })}
          </Flex>
          {(collaboratorList.length > 50 || (total ?? 0) > 50) && (
            <Text
              mt={2}
              fontSize={'xs'}
              color={'myGray.500'}
              data-testid="support-permission-member-manager-member-list-card-total-text"
            >
              {t('common:total_num', { num: total ?? collaboratorList.length })}
            </Text>
          )}
        </>
      )}
    </MyBox>
  );
};

export default MemberListCard;
