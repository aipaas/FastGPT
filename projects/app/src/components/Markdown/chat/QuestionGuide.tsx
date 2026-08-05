import React, { useMemo } from 'react';
import { Box, Flex, useTheme } from '@chakra-ui/react';
import 'katex/dist/katex.min.css';
import ChatBoxDivider from '@/components/core/chat/Divider';
import { useTranslation } from 'next-i18next';
import { EventNameEnum, eventBus } from '@/web/common/utils/eventbus';
import MyTooltip from '@fastgpt/web/components/common/MyTooltip';
import MyIcon from '@fastgpt/web/components/common/Icon';

const QuestionGuide = ({ text }: { text: string }) => {
  const theme = useTheme();
  const { t } = useTranslation();
  const questionGuides = useMemo(() => {
    try {
      const json = JSON.parse(text);
      if (Array.isArray(json) && !json.find((item) => typeof item !== 'string')) {
        return json as string[];
      }
      return [];
    } catch (error) {
      return [];
    }
  }, [text]);

  return questionGuides.length > 0 ? (
    <Box mt={2} data-testid="markdown-chat-question-guide-box-1">
      <ChatBoxDivider
        icon="core/chat/QGFill"
        text={t('common:core.chat.Question Guide')}
        data-testid="markdown-chat-question-guide-chatboxdivider-box-1"
      />
      <Flex
        alignItems={'center'}
        flexWrap={'wrap'}
        gap={2}
        data-testid="markdown-chat-question-guide-flex-1"
      >
        {questionGuides.map((text) => (
          <Flex
            key={text}
            alignItems={'center'}
            flexWrap={'wrap'}
            fontSize={'xs'}
            border={theme.borders.sm}
            py={'1px'}
            px={3}
            borderRadius={'md'}
            _hover={{
              '.controller': {
                display: 'flex'
              }
            }}
            overflow={'hidden'}
            position={'relative'}
            data-testid="markdown-chat-question-guide-flex-2"
          >
            <Box
              className="textEllipsis"
              flex={'1 0 0'}
              data-testid="markdown-chat-question-guide-box-2"
            >
              {text}
            </Box>
            <Box
              className="controller"
              display={'none'}
              pr={2}
              position={'absolute'}
              right={0}
              left={0}
              justifyContent={'flex-end'}
              alignItems={'center'}
              h={'100%'}
              lineHeight={0}
              bg={`linear-gradient(to left, white,white min(60px,100%),rgba(255,255,255,0) 80%)`}
              data-testid="markdown-chat-question-guide-box-3"
            >
              <MyTooltip
                label={t('common:core.chat.markdown.Edit Question')}
                data-testid="markdown-chat-question-guide-tooltip-1"
              >
                <MyIcon
                  name={'edit'}
                  w={'14px'}
                  cursor={'pointer'}
                  _hover={{
                    color: 'green.600'
                  }}
                  onClick={() => eventBus.emit(EventNameEnum.editQuestion, { text })}
                  data-testid="markdown-chat-question-guide-icon-1"
                />
              </MyTooltip>
              <MyTooltip
                label={t('common:core.chat.markdown.Send Question')}
                data-testid="markdown-chat-question-guide-tooltip-2"
              >
                <MyIcon
                  ml={4}
                  name={'core/chat/sendLight'}
                  w={'14px'}
                  cursor={'pointer'}
                  _hover={{ color: 'primary.500' }}
                  onClick={() => eventBus.emit(EventNameEnum.sendQuestion, { text })}
                  data-testid="markdown-chat-question-guide-icon-2"
                />
              </MyTooltip>
            </Box>
          </Flex>
        ))}
      </Flex>
    </Box>
  ) : null;
};

export default React.memo(QuestionGuide);
