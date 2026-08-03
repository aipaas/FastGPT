import React from 'react';
import type { HelperBotChatItemSiteType } from '@fastgpt/global/core/chat/helperBot/type';
import { formatChatValue2InputType } from '../../ChatContainer/ChatBox/utils';
import { Box, Card, Flex, type BoxProps } from '@chakra-ui/react';
import Markdown from '@/components/Markdown';
import FileBlock from '../../ChatContainer/ChatBox/components/FilesBox';
import MyTooltip from '@fastgpt/web/components/common/MyTooltip';
import { useTranslation } from 'next-i18next';
import { useCopyData } from '@fastgpt/web/hooks/useCopyData';
import MyIconButton from '@fastgpt/web/components/common/Icon/button';
import type { UserChatItemType } from '@fastgpt/global/core/chat/type';
import ChatAvatar from '@/components/core/chat/ChatContainer/ChatBox/components/ChatAvatar';
import { ChatRoleEnum } from '@fastgpt/global/core/chat/constants';
import { useUserStore } from '@/web/support/user/useUserStore';
import { getWebReqUrl } from '@fastgpt/web/common/system/utils';

const styleMap: BoxProps = {
  borderRadius: '8px',
  justifyContent: 'flex-end',
  textAlign: 'right',
  bg: 'blue.100',
  padding: '12px',
  fontSize: '14px',
  fontWeight: '400',
  color: 'myWhite.1000'
};
const HumanItem = ({ chat }: { chat: UserChatItemType }) => {
  const { t } = useTranslation();
  const { copyData } = useCopyData();
  const { text, files = [] } = formatChatValue2InputType(chat.value);
  const userInfo = useUserStore((state) => state.userInfo);

  // TODO: delete chatitem

  return (
    <Flex
      direction={'column'}
      alignItems={'flex-end'}
      _hover={{
        '& .controler': {
          display: 'flex'
        }
      }}
      data-testid="core-chat-helper-bot-components-human-item-flex-1"
    >
      <Flex
        alignItems={'flex-start'}
        justifyContent={'flex-end'}
        gap={2}
        w={'100%'}
        data-testid="core-chat-helper-bot-components-human-item-flex-2"
      >
        <Box
          px={4}
          py={3}
          display="inline-block"
          maxW={['calc(80% - 25px)', 'calc(80% - 40px)']}
          order={0}
          {...styleMap}
          data-testid="core-chat-helper-bot-components-human-item-box-1"
        >
          <Flex
            flexDirection={'column'}
            gap={4}
            data-testid="core-chat-helper-bot-components-human-item-flex-3"
          >
            {files.length > 0 && (
              <FileBlock
                files={files}
                data-testid="core-chat-helper-bot-components-human-item-fileblock-el-1"
              />
            )}
            {text && (
              <Box
                whiteSpace={'pre-wrap'}
                wordBreak={'break-word'}
                data-testid="core-chat-helper-bot-components-human-item-box-2"
              >
                {text}
              </Box>
            )}
          </Flex>
        </Box>
        {/* <ChatAvatar type={ChatRoleEnum.Human} src={humanAvatar}  data-testid="core-chat-helper-bot-components-human-item-chatavatar-el-1"/> */}
      </Flex>
      {/* Controller */}
      <Flex h={'26px'} mt={1} data-testid="core-chat-helper-bot-components-human-item-flex-4">
        {/* <Flex className="controler" display={['flex', 'none']} alignItems={'center'} gap={1} data-testid="core-chat-helper-bot-components-human-item-flex-5">
          <MyTooltip label={t('common:Copy')} data-testid="core-chat-helper-bot-components-human-item-tooltip-1">
            <MyIconButton icon="copy" color={'myGray.500'} onClick={() => copyData(text ?? '')}  data-testid="core-chat-helper-bot-components-human-item-copy-icon-btn"/>
          </MyTooltip>
          <MyTooltip label={t('common:Delete')} data-testid="core-chat-helper-bot-components-human-item-tooltip-2">
            <MyIconButton
              icon="delete"
              color={'myGray.500'}
              hoverColor={'red.600'}
              hoverBg={'red.50'}
              onClick={() => copyData(text ?? '')}
             data-testid="core-chat-helper-bot-components-human-item-delete-icon-btn"/>
          </MyTooltip>
        </Flex> */}
      </Flex>
    </Flex>
  );
};

export default HumanItem;
