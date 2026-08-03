import React from 'react';
import { useContextSelector } from 'use-context-selector';
import { ChatBoxContext } from '../../Provider';
import { Box, Flex } from '@chakra-ui/react';
import Avatar from '@fastgpt/web/components/common/Avatar';

const QuickApps = () => {
  const quickAppList = useContextSelector(ChatBoxContext, (v) => v.quickAppList);
  const currentQuickAppId = useContextSelector(ChatBoxContext, (v) => v.currentQuickAppId);
  const onSwitchQuickApp = useContextSelector(ChatBoxContext, (v) => v.onSwitchQuickApp);

  return quickAppList && quickAppList.length > 0 ? (
    <Flex
      mb="2"
      alignItems="center"
      gap={2}
      flexWrap="wrap"
      data-testid="core-chat-chat-container-chat-box-components-home-quick-apps"
    >
      {quickAppList.map((q) => (
        <Flex
          key={q._id}
          alignItems="center"
          gap={1}
          border="sm"
          borderRadius="md"
          px={2}
          py={1}
          cursor="pointer"
          _hover={{ bg: 'myGray.50' }}
          {...(currentQuickAppId === q._id
            ? {
                bg: 'primary.50',
                color: 'primary.600',
                borderColor: 'primary.200'
              }
            : {
                bg: 'white',
                color: 'myGray.600',
                borderColor: 'myGray.200'
              })}
          onClick={() => onSwitchQuickApp?.(q._id)}
          data-testid="core-chat-chat-container-chat-box-components-home-quick-2"
        >
          <Avatar
            src={q.avatar}
            w={4}
            borderRadius="xs"
            data-testid="core-chat-chat-container-chat-box-components-home-quick-3"
          />
          <Box
            fontSize="xs"
            fontWeight="500"
            userSelect="none"
            data-testid="core-chat-chat-container-chat-box-components-home-quick-4"
          >
            {q.name}
          </Box>
        </Flex>
      ))}
    </Flex>
  ) : null;
};

export default QuickApps;
