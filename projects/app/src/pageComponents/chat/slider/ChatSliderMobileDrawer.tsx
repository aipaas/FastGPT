import { Drawer, DrawerOverlay, DrawerContent, useTheme } from '@chakra-ui/react';
import React from 'react';
import MyBox from '@fastgpt/web/components/common/MyBox';
import ChatSliderHeader from '@/pageComponents/chat/slider/ChatSliderHeader';
import ChatSliderMenu from '@/pageComponents/chat/slider/ChatSliderMenu';
import ChatSliderList from '@/pageComponents/chat/slider/ChatSliderList';
import { useContextSelector } from 'use-context-selector';
import { ChatContext } from '@/web/core/chat/context/chatContext';
import ChatSliderFooter from '@/pageComponents/chat/slider/ChatSliderFooter';
import MyDivider from '@fastgpt/web/components/common/MyDivider';

type Props = {
  title?: string;
  menuConfirmButtonText?: string;
  showHeader?: boolean;
  showFooter?: boolean;
  showList?: boolean;
  showMenu?: boolean;
};

const ChatSliderMobileDrawer = ({
  title,
  menuConfirmButtonText,
  showHeader = true,
  showFooter = true,
  showList = true,
  showMenu = true
}: Props) => {
  const theme = useTheme();

  const isOpenSlider = useContextSelector(ChatContext, (v) => v.isOpenSlider);
  const onCloseSlider = useContextSelector(ChatContext, (v) => v.onCloseSlider);

  return (
    <Drawer
      size="xs"
      placement="left"
      autoFocus={false}
      isOpen={isOpenSlider}
      onClose={onCloseSlider}
      data-testid="chat-slider-chat-slider-mobile-drawer-drawer-drawer-1"
    >
      <DrawerOverlay
        backgroundColor="rgba(255,255,255,0.5)"
        data-testid="chat-slider-chat-slider-mobile-drawer-draweroverlay-drawer-1"
      />

      <DrawerContent
        maxWidth="75vw"
        data-testid="chat-slider-chat-slider-mobile-drawer-drawercontent-drawer-1"
      >
        <MyBox
          display={'flex'}
          flexDirection={'column'}
          w={'100%'}
          h={'100%'}
          bg={'white'}
          borderRight={['', theme.borders.base]}
          whiteSpace={'nowrap'}
          data-testid="chat-slider-chat-slider-mobile-drawer-box-1"
        >
          {showHeader && (
            <ChatSliderHeader
              title={title}
              data-testid="chat-slider-chat-slider-mobile-drawer-chatsliderheader-heade"
            />
          )}

          {showMenu && (
            <MyDivider
              h="0.5px"
              bg="myGray.100"
              my={2}
              mx={2}
              w="calc(100% - 16px)"
              data-testid="chat-slider-chat-slider-mobile-drawer-divider-1"
            />
          )}
          {showMenu && (
            <ChatSliderMenu
              menuConfirmButtonText={menuConfirmButtonText}
              data-testid="chat-slider-chat-slider-mobile-drawer-chatslidermenu-menu-1"
            />
          )}

          {showList && (
            <ChatSliderList data-testid="chat-slider-chat-slider-mobile-drawer-chatsliderlist-list-1" />
          )}

          {showFooter && (
            <ChatSliderFooter data-testid="chat-slider-chat-slider-mobile-drawer-chatsliderfooter-foote" />
          )}
        </MyBox>
      </DrawerContent>
    </Drawer>
  );
};

export default ChatSliderMobileDrawer;
