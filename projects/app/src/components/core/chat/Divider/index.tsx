import { Box, Flex } from '@chakra-ui/react';
import React from 'react';
import MyIcon from '@fastgpt/web/components/common/Icon';
import type { IconNameType } from '@fastgpt/web/components/common/Icon/type';

const ChatBoxDivider = ({
  icon,
  text,
  iconColor
}: {
  icon: IconNameType;
  text: string;
  iconColor?: string;
}) => {
  return (
    <Box data-testid="core-chat-divider-index-box-1">
      <Flex alignItems={'center'} py={2} gap={2} data-testid="core-chat-divider-index-flex-1">
        <MyIcon
          name={icon}
          w={'14px'}
          color={iconColor || 'myGray.900'}
          data-testid="core-chat-divider-index-icon-1"
        />
        <Box color={'myGray.500'} fontSize={'sm'} data-testid="core-chat-divider-index-box-2">
          {text}
        </Box>
        <Box
          h={'1px'}
          mt={1}
          bg={'myGray.200'}
          flex={'1'}
          data-testid="core-chat-divider-index-box-3"
        />
      </Flex>
    </Box>
  );
};

export default ChatBoxDivider;
