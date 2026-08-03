import { Box, Card } from '@chakra-ui/react';
import React from 'react';
import { MessageCardStyle } from '../constants';
import Markdown from '@/components/Markdown';

const WelcomeBox = ({ welcomeText }: { welcomeText: string }) => {
  return (
    <Box py={3} data-testid="core-chat-chat-container-chat-box-components-welcome-box-box">
      <Box
        textAlign={'left'}
        data-testid="core-chat-chat-container-chat-box-components-welcome-bo-2"
      >
        <Card
          order={2}
          mt={2}
          {...MessageCardStyle}
          bg={'white'}
          data-testid="core-chat-chat-container-chat-box-components-welcome-box-car"
        >
          <Markdown
            source={`~~~guide \n${welcomeText}`}
            forbidZhFormat
            data-testid="core-chat-chat-container-chat-box-components-welcome-box-mar"
          />
        </Card>
      </Box>
    </Box>
  );
};

export default WelcomeBox;
