import React from 'react';
import { Box } from '@chakra-ui/react';
import Markdown from '@/components/Markdown';
import MyDivider from '@fastgpt/web/components/common/MyDivider';

interface FaqContentCardProps {
  q: string;
  a: string;
  retrievalType?: string;
}

const FaqContentCard = ({ q, a }: FaqContentCardProps) => {
  return (
    <Box
      p={3}
      borderRadius={'sm'}
      border={'1px solid'}
      borderColor={'borderColor.low'}
      wordBreak={'break-all'}
      bg="myGray.35"
      data-testid="core-chat-components-faq-content-card-box-1"
    >
      {/* Question */}
      <Box
        fontSize={'sm'}
        fontWeight={'bold'}
        lineHeight={'20px'}
        color={'myGray.600'}
        data-testid="core-chat-components-faq-content-card-box-2"
      >
        <Markdown source={q} data-testid="core-chat-components-faq-content-card-markdown-1" />
      </Box>

      {/* Divider */}
      <MyDivider
        my={'4px'}
        h={'1px'}
        data-testid="core-chat-components-faq-content-card-divider-1"
      />

      {/* Answer */}
      <Box
        fontSize={'13px'}
        lineHeight={'20px'}
        color={'myGray.500'}
        data-testid="core-chat-components-faq-content-card-box-3"
      >
        <Markdown source={a} data-testid="core-chat-components-faq-content-card-markdown-2" />
      </Box>
    </Box>
  );
};

export default React.memo(FaqContentCard);
