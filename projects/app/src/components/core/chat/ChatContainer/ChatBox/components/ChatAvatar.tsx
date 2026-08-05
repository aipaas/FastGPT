import Avatar from '@fastgpt/web/components/common/Avatar';
import { Box } from '@chakra-ui/react';
import { useTheme } from '@chakra-ui/system';
import React from 'react';
import type { ChatRoleEnum } from '@fastgpt/global/core/chat/constants';

const ChatAvatar = ({ src, type }: { src?: string; type: `${ChatRoleEnum}` }) => {
  const theme = useTheme();
  return (
    <Box
      w={['28px', '34px']}
      h={['28px', '34px']}
      p={'2px'}
      borderRadius={'sm'}
      border={theme.borders.base}
      boxShadow={'0 0 5px rgba(0,0,0,0.1)'}
      bg={type === 'Human' ? 'white' : 'primary.50'}
      data-testid="core-chat-chat-container-chat-box-components-chat-avatar-box"
    >
      <Avatar
        src={src}
        w={'100%'}
        h={'100%'}
        borderRadius={'sm'}
        data-testid="core-chat-chat-container-chat-box-components-chat-avatar-ava"
      />
    </Box>
  );
};

export default React.memo(ChatAvatar);
