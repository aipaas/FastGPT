import { GridItem, Grid } from '@chakra-ui/react';
import React from 'react';
import { ChatPageContext } from '@/web/core/chat/context/chatPageContext';
import { ChatSidebarPaneEnum } from '@/pageComponents/chat/constants';
import { useContextSelector } from 'use-context-selector';
import { ChatContext } from '@/web/core/chat/context/chatContext';
import { useChatStore } from '@/web/core/chat/context/useChatStore';
import { useTranslation } from 'react-i18next';
import { Box, Flex, Text } from '@chakra-ui/react';
import Avatar from '@fastgpt/web/components/common/Avatar';
import MyIcon from '@fastgpt/web/components/common/Icon';
import MyTooltip from '@fastgpt/web/components/common/MyTooltip';
import { useSystem } from '@fastgpt/web/hooks/useSystem';
import { ChatItemContext } from '@/web/core/chat/context/chatItemContext';
import MyDivider from '@fastgpt/web/components/common/MyDivider';
import MyImage from '@fastgpt/web/components/common/Image/MyImage';
import { useSystemStore } from '@/web/common/system/useSystemStore';
import { LOGO_ICON, DEFAULT_SYSTEM_SHORT_NAME } from '@fastgpt/global/common/system/constants';

type Props = {
  title?: string;
};

const ChatSliderHeader = ({ title }: Props) => {
  const { t } = useTranslation();
  const { isPc } = useSystem();
  const { setChatId } = useChatStore();
  const { feConfigs } = useSystemStore();

  const pane = useContextSelector(ChatPageContext, (v) => v.pane);
  const handlePaneChange = useContextSelector(ChatPageContext, (v) => v.handlePaneChange);
  const enableHome = useContextSelector(ChatPageContext, (v) => v.chatSettings?.enableHome);

  const appName = useContextSelector(ChatItemContext, (v) => v.chatBoxData?.app.name);
  const appAvatar = useContextSelector(ChatItemContext, (v) => v.chatBoxData?.app.avatar);

  const onCloseSlider = useContextSelector(ChatContext, (v) => v.onCloseSlider);

  const isHomePane = pane === ChatSidebarPaneEnum.HOME;
  const isTeamAppsPane = pane === ChatSidebarPaneEnum.TEAM_APPS;
  const isFavouriteAppPane = pane === ChatSidebarPaneEnum.FAVORITE_APPS;

  return isPc ? (
    <Flex
      alignItems={'center'}
      fontSize={'16px'}
      p={'8px'}
      m={['16px', '12px']}
      data-testid="chat-slider-chat-slider-header-flex-1"
    >
      {!title && (
        <Avatar
          src={appAvatar}
          borderRadius={'md'}
          w={'24px'}
          data-testid="chat-slider-chat-slider-header-avatar-1"
        />
      )}

      <Box
        flex={'1 0 0'}
        w={0}
        ml={2}
        fontWeight={'600'}
        fontSize={title ? '16px' : 'inherit'}
        className={'textEllipsis'}
        data-testid="chat-slider-chat-slider-header-box-1"
      >
        <MyTooltip
          label={title || appName}
          shouldWrapChildren={false}
          data-testid="chat-slider-chat-slider-header-tooltip-1"
        >
          <Box className="textEllipsis" data-testid="chat-slider-chat-slider-header-box-2">
            {title || appName}
          </Box>
        </MyTooltip>
      </Box>
    </Flex>
  ) : (
    <>
      <Flex
        align={'center'}
        justify={'flex-start'}
        p={2}
        data-testid="chat-slider-chat-slider-header-flex-2"
      >
        <MyImage
          src={feConfigs?.systemLogo || LOGO_ICON}
          alt="logo"
          w="32px"
          h="32px"
          borderRadius="8px"
          data-testid="chat-slider-chat-slider-header-image-1"
        />
        <Text
          ml="8px"
          fontSize="18px"
          fontWeight={600}
          color="myGray.900"
          whiteSpace="nowrap"
          data-testid="chat-slider-chat-slider-header-text-1"
        >
          {feConfigs?.systemShortName || DEFAULT_SYSTEM_SHORT_NAME}
        </Text>
      </Flex>

      <MyDivider
        h="0.5px"
        bg="myGray.100"
        my={2}
        mx={2}
        w="calc(100% - 16px)"
        data-testid="chat-slider-chat-slider-header-divider-1"
      />

      <Grid
        templateRows="repeat(1, 1fr)"
        rowGap={2}
        py={2}
        data-testid="chat-slider-chat-slider-header-grid-1"
      >
        {enableHome && (
          <GridItem
            onClick={() => {
              handlePaneChange(ChatSidebarPaneEnum.HOME);
              onCloseSlider();
              setChatId();
            }}
            data-testid="chat-slider-chat-slider-header-grid-item-1"
          >
            <Flex
              p={2}
              mx={2}
              gap={2}
              cursor={'pointer'}
              borderRadius={'8px'}
              alignItems={'center'}
              bg={isHomePane ? 'primary.100' : 'transparent'}
              color={isHomePane ? 'primary.600' : 'myGray.500'}
              _hover={{
                bg: 'primary.100',
                color: 'primary.600'
              }}
              data-testid="chat-slider-chat-slider-header-flex-3"
            >
              <MyIcon
                name="core/chat/sidebar/home"
                w="20px"
                h="20px"
                data-testid="chat-slider-chat-slider-header-corechatsidebarho-icon"
              />
              <Box
                fontSize="sm"
                fontWeight={500}
                flexShrink={0}
                whiteSpace="nowrap"
                data-testid="chat-slider-chat-slider-header-box-3"
              >
                {t('chat:sidebar.home')}
              </Box>
            </Flex>
          </GridItem>
        )}

        <GridItem
          onClick={() => {
            handlePaneChange(ChatSidebarPaneEnum.FAVORITE_APPS);
            onCloseSlider();
            setChatId();
          }}
          data-testid="chat-slider-chat-slider-header-grid-item-2"
        >
          <Flex
            p={2}
            mx={2}
            gap={2}
            cursor={'pointer'}
            borderRadius={'8px'}
            alignItems={'center'}
            bg={isFavouriteAppPane ? 'primary.100' : 'transparent'}
            color={isFavouriteAppPane ? 'primary.600' : 'myGray.500'}
            _hover={{
              bg: 'primary.100',
              color: 'primary.600'
            }}
            data-testid="chat-slider-chat-slider-header-flex-4"
          >
            <MyIcon
              name="core/chat/sidebar/star"
              w="20px"
              h="20px"
              data-testid="chat-slider-chat-slider-header-corechatsidebarst-icon"
            />
            <Box
              fontSize="sm"
              fontWeight={500}
              flexShrink={0}
              whiteSpace="nowrap"
              data-testid="chat-slider-chat-slider-header-box-4"
            >
              {t('chat:sidebar.favourite_apps')}
            </Box>
          </Flex>
        </GridItem>

        <GridItem
          onClick={() => {
            handlePaneChange(ChatSidebarPaneEnum.TEAM_APPS);
            onCloseSlider();
          }}
          data-testid="chat-slider-chat-slider-header-grid-item-3"
        >
          <Flex
            p={2}
            mx={2}
            gap={2}
            cursor={'pointer'}
            borderRadius={'8px'}
            alignItems={'center'}
            bg={isTeamAppsPane ? 'primary.100' : 'transparent'}
            color={isTeamAppsPane ? 'primary.600' : 'myGray.500'}
            _hover={{
              bg: 'primary.100',
              color: 'primary.600'
            }}
            data-testid="chat-slider-chat-slider-header-flex-5"
          >
            <MyIcon
              name="common/app"
              w="20px"
              h="20px"
              data-testid="chat-slider-chat-slider-header-commonapp-icon"
            />
            <Box
              fontSize="sm"
              fontWeight={500}
              flexShrink={0}
              whiteSpace="nowrap"
              data-testid="chat-slider-chat-slider-header-box-5"
            >
              {t('chat:sidebar.team_apps')}
            </Box>
          </Flex>
        </GridItem>
      </Grid>
    </>
  );
};

export default ChatSliderHeader;
