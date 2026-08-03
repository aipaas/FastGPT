import { Box, HStack } from '@chakra-ui/react';
import Avatar from '@fastgpt/web/components/common/Avatar';
import React from 'react';

type Props = {
  name?: string;
  avatar?: string;
};

function MemberTag({ name, avatar }: Props) {
  return (
    <HStack data-testid="support-user-team-info-member-tag-hstack-1">
      {avatar && (
        <Avatar
          src={avatar}
          w={['18px', '22px']}
          rounded="50%"
          data-testid="support-user-team-info-member-tag-avatar-1"
        />
      )}
      <Box
        maxW={'45vw'}
        className={'textEllipsis'}
        fontSize={'sm'}
        data-testid="support-user-team-info-member-tag-box-1"
      >
        {name || '-'}
      </Box>
    </HStack>
  );
}

export default MemberTag;
