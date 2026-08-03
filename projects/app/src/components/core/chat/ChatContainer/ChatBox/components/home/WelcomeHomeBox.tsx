import { ChatBoxContext } from '@/components/core/chat/ChatContainer/ChatBox/Provider';
import { Box, Flex, Text } from '@chakra-ui/react';
import { useContextSelector } from 'use-context-selector';
import { useSystemStore } from '@/web/common/system/useSystemStore';
import MyImage from '@fastgpt/web/components/common/Image/MyImage';
import { LOGO_ICON } from '@fastgpt/global/common/system/constants';

const WelcomeHomeBox = () => {
  const slogan = useContextSelector(ChatBoxContext, (v) => v.slogan);
  const { feConfigs } = useSystemStore();

  return (
    <Flex
      flexDir="column"
      justifyContent="flex-end"
      alignItems="center"
      gap={4}
      data-testid="core-chat-chat-container-chat-box-components-home-welcome-ho"
    >
      <Flex
        align="center"
        gap="8px"
        data-testid="core-chat-chat-container-chat-box-components-home-welco-2"
      >
        <MyImage
          alt="logo"
          w="32px"
          h="32px"
          src={feConfigs?.systemLogo || LOGO_ICON}
          borderRadius="8px"
          flexShrink={0}
          data-testid="core-chat-chat-container-chat-box-components-home-welco-3"
        />
        <Text
          fontSize="18px"
          fontWeight={600}
          color="myGray.900"
          whiteSpace="nowrap"
          data-testid="core-chat-chat-container-chat-box-components-home-welco-4"
        >
          {feConfigs?.systemTitle}
        </Text>
      </Flex>
      <Box
        color="myGray.500"
        data-testid="core-chat-chat-container-chat-box-components-home-welco-5"
      >
        {slogan}
      </Box>
    </Flex>
  );
};

export default WelcomeHomeBox;
