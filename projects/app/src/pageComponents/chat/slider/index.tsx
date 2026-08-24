import React, { useCallback } from 'react';
import type { BoxProps } from '@chakra-ui/react';
import { Flex, Box, HStack, Text } from '@chakra-ui/react';
import { motion, AnimatePresence } from 'framer-motion';
import { useTranslation } from 'next-i18next';
import Avatar from '@fastgpt/web/components/common/Avatar';
import { type AppListItemType } from '@fastgpt/global/core/app/type';
import MyDivider from '@fastgpt/web/components/common/MyDivider';
import { useUserStore } from '@/web/support/user/useUserStore';
import UserAvatarPopover from '@/pageComponents/chat/UserAvatarPopover';
import MyBox from '@fastgpt/web/components/common/MyBox';
import MyIcon from '@fastgpt/web/components/common/Icon';
import MyTooltip from '@fastgpt/web/components/common/MyTooltip';
import MyImage from '@fastgpt/web/components/common/Image/MyImage';
import { LOGO_ICON, DEFAULT_SYSTEM_SHORT_NAME } from '@fastgpt/global/common/system/constants';
import { ChatSidebarPaneEnum } from '@/pageComponents/chat/constants';
import { useSystemStore } from '@/web/common/system/useSystemStore';
import { useContextSelector } from 'use-context-selector';
import { ChatPageContext } from '@/web/core/chat/context/chatPageContext';
import { usePathname } from 'next/navigation';

type Props = {
  activeAppId: string;
};

const MotionBox = motion(Box);
const MotionFlex = motion(Flex);

const ANIMATION_DURATION = 0.15;
const ANIMATION_EASE = 'easeInOut';
const TEXT_DELAY = 0.1;

const contentVariants = {
  show: {
    opacity: 1,
    transition: { duration: 0.05, delay: 0.02 }
  },
  hide: {
    opacity: 0,
    transition: { duration: 0.05 }
  }
};

const textVariants = {
  show: {
    opacity: 1,
    x: 0,
    transition: {
      duration: 0.1,
      delay: ANIMATION_DURATION + TEXT_DELAY,
      ease: 'easeOut'
    }
  },
  hide: {
    opacity: 0,
    x: -10,
    transition: {
      duration: 0.001,
      ease: 'easeIn'
    }
  }
};

// 图标快速动画（无延迟）
const iconVariants = {
  show: {
    opacity: 1,
    scale: 1,
    transition: {
      duration: 0.1,
      delay: 0.05,
      ease: 'easeOut'
    }
  },
  hide: {
    opacity: 0,
    scale: 0.8,
    transition: {
      duration: 0.1,
      ease: 'easeIn'
    }
  }
};

// 通用动画容器
const AnimatedSection: React.FC<
  {
    show: boolean;
    children: React.ReactNode;
    variant?: 'content' | 'text' | 'icon';
  } & BoxProps
> = ({ show, children, variant = 'content', ...props }) => {
  const getVariants = () => {
    switch (variant) {
      case 'text':
        return textVariants;
      case 'icon':
        return iconVariants;
      default:
        return contentVariants;
    }
  };

  return (
    <AnimatePresence mode="wait" data-testid="chat-slider-index-animatepresence-el-1">
      {show && (
        <MotionBox
          variants={getVariants()}
          initial={false}
          animate="show"
          exit="hide"
          layout={false}
          {...props}
          data-testid="chat-slider-index-motionbox-box-1"
        >
          {children}
        </MotionBox>
      )}
    </AnimatePresence>
  );
};

// 文字动画组件
type AnimatedTextProps = {
  show: boolean;
  children: React.ReactNode;
  className?: string;
  [key: string]: any;
};

const AnimatedText: React.FC<AnimatedTextProps> = ({ show, children, className, ...props }) => (
  <AnimatePresence mode="wait" data-testid="chat-slider-index-animatepresence-el-2">
    {show && (
      <MotionBox
        variants={textVariants}
        initial={false}
        animate="show"
        exit="hide"
        className={className}
        layout={false}
        {...props}
        data-testid="chat-slider-index-motionbox-box-2"
      >
        {children}
      </MotionBox>
    )}
  </AnimatePresence>
);

const LogoSection = () => {
  const isCollapsed = useContextSelector(ChatPageContext, (v) => v.collapse === 1);
  const isHomeActive = useContextSelector(
    ChatPageContext,
    (v) => v.pane === ChatSidebarPaneEnum.HOME
  );
  const onTriggerCollapse = useContextSelector(ChatPageContext, (v) => v.onTriggerCollapse);
  const { feConfigs } = useSystemStore();
  const logoSrc = feConfigs?.systemLogo || LOGO_ICON;

  return (
    <MotionFlex
      mt={4}
      py={2}
      alignItems="center"
      animate={{ paddingLeft: isCollapsed ? 0 : 12 }}
      transition={{ duration: ANIMATION_DURATION, ease: ANIMATION_EASE }}
      justifyContent={isCollapsed ? 'center' : 'space-between'}
      data-testid="chat-slider-index-motionflex-flex-1"
    >
      <AnimatedSection show={!isCollapsed} data-testid="chat-slider-index-animatedsection-el-1">
        <Flex align="center" gap="8px" data-testid="chat-slider-index-flex-1">
          <MyImage
            w="32px"
            h="32px"
            src={logoSrc}
            alt="logo"
            borderRadius="8px"
            flexShrink={0}
            loading="eager"
            data-testid="chat-slider-index-image-1"
          />
          <Text
            fontSize="18px"
            fontWeight={600}
            color="myGray.900"
            whiteSpace="nowrap"
            data-testid="chat-slider-index-text-1"
          >
            {feConfigs?.systemShortName || DEFAULT_SYSTEM_SHORT_NAME}
          </Text>
        </Flex>
      </AnimatedSection>

      <AnimatedSection show={isCollapsed} data-testid="chat-slider-index-animatedsection-el-2">
        <Flex justifyContent="center" w="100%" data-testid="chat-slider-index-flex-2">
          <MyImage
            w="33px"
            h="33px"
            src={logoSrc}
            alt="logo"
            borderRadius="8px"
            loading="eager"
            data-testid="chat-slider-index-image-2"
          />
        </Flex>
      </AnimatedSection>

      <AnimatedSection show={!isCollapsed} data-testid="chat-slider-index-animatedsection-el-3">
        <Flex pr={3} data-testid="chat-slider-index-flex-3">
          <MyIcon
            p={1}
            cursor={'pointer'}
            borderRadius={'8px'}
            _hover={{ bg: 'myGray.200' }}
            name={'core/chat/sidebar/fold'}
            color={isHomeActive ? 'primary.500' : 'myGray.400'}
            onClick={onTriggerCollapse}
            data-testid="chat-slider-index-icon-1"
          />
        </Flex>
      </AnimatedSection>
    </MotionFlex>
  );
};

const ActionButton: React.FC<{
  text?: string;
  isActive?: boolean;
  isCollapsed: boolean;
  icon: Parameters<typeof MyIcon>[0]['name'];
  onClick: () => void;
  testId?: string;
}> = ({ icon, text, isActive = false, isCollapsed, onClick, testId }) => {
  return (
    <Flex
      data-testid={testId}
      p={isCollapsed ? '8px' : 2}
      flex={isCollapsed ? undefined : 1}
      cursor={'pointer'}
      borderRadius={'8px'}
      lineHeight={'28px'}
      alignItems={'center'}
      justifyContent={isCollapsed ? 'center' : 'flex-start'}
      role="group"
      {...(isActive
        ? {
            bg: 'primary.1',
            color: 'primary.600'
          }
        : {
            bg: 'transparent',
            color: 'myGray.500',
            _hover: {
              bg: 'primary.1',
              color: 'primary.600'
            }
          })}
      onClick={onClick}
    >
      <MyIcon
        w="20px"
        h="20px"
        name={icon}
        viewBox="0 0 20 20"
        mr={isCollapsed ? 0 : 2}
        data-testid="chat-slider-index-icon-2"
      />
      <AnimatedText
        show={!isCollapsed && !!text}
        fontSize="sm"
        fontWeight={500}
        flexShrink={0}
        whiteSpace="nowrap"
        data-testid="chat-slider-index-animatedtext-el-1"
      >
        {text}
      </AnimatedText>
    </Flex>
  );
};

const NavigationSection = () => {
  const { t } = useTranslation();
  const { feConfigs } = useSystemStore();

  const isEnableHome = useContextSelector(
    ChatPageContext,
    (v) => v.chatSettings?.enableHome ?? true
  );
  const isCollapsed = useContextSelector(ChatPageContext, (v) => v.collapse === 1);
  const onTriggerCollapse = useContextSelector(ChatPageContext, (v) => v.onTriggerCollapse);
  const isHomeActive = useContextSelector(
    ChatPageContext,
    (v) => v.pane === ChatSidebarPaneEnum.HOME
  );
  const isTeamAppsActive = useContextSelector(
    ChatPageContext,
    (v) => v.pane === ChatSidebarPaneEnum.TEAM_APPS
  );
  const isFavouriteAppsActive = useContextSelector(
    ChatPageContext,
    (v) => v.pane === ChatSidebarPaneEnum.FAVORITE_APPS
  );
  const handlePaneChange = useContextSelector(ChatPageContext, (v) => v.handlePaneChange);

  return (
    <Flex
      mt={4}
      flexDirection={'column'}
      gap={1}
      px={isCollapsed ? 2 : 3}
      data-testid="chat-slider-index-flex-4"
    >
      <AnimatedSection show={isCollapsed} data-testid="chat-slider-index-animatedsection-el-4">
        <ActionButton
          testId="chat-sidebar-collapse-btn"
          isCollapsed
          icon="core/chat/sidebar/expand"
          onClick={onTriggerCollapse}
          data-testid="chat-slider-index-actionbutton-btn-1"
        />
      </AnimatedSection>

      <AnimatePresence mode="wait" data-testid="chat-slider-index-animatepresence-el-3">
        {isCollapsed ? (
          <AnimatedSection show={true} data-testid="chat-slider-index-animatedsection-el-5">
            <Flex flexDir="column" gap={2} data-testid="chat-slider-index-flex-5">
              {feConfigs.isPlus && (
                <>
                  {isEnableHome && (
                    <ActionButton
                      testId="chat-sidebar-home-btn"
                      icon="core/chat/sidebar/home"
                      isCollapsed={true}
                      isActive={isHomeActive}
                      onClick={() => handlePaneChange(ChatSidebarPaneEnum.HOME)}
                      data-testid="chat-slider-index-actionbutton-btn-2"
                    />
                  )}

                  <ActionButton
                    testId="chat-sidebar-favorite-btn"
                    icon="core/chat/sidebar/star"
                    isCollapsed={true}
                    isActive={isFavouriteAppsActive}
                    onClick={() => handlePaneChange(ChatSidebarPaneEnum.FAVORITE_APPS)}
                    data-testid="chat-slider-index-actionbutton-btn-3"
                  />
                </>
              )}

              <ActionButton
                testId="chat-sidebar-team-apps-btn"
                icon="common/app"
                isCollapsed={true}
                isActive={isTeamAppsActive}
                onClick={() => handlePaneChange(ChatSidebarPaneEnum.TEAM_APPS)}
                data-testid="chat-slider-index-actionbutton-btn-4"
              />
            </Flex>
          </AnimatedSection>
        ) : (
          <AnimatedSection show={true} data-testid="chat-slider-index-animatedsection-el-6">
            <Flex flexDir="column" gap={2} data-testid="chat-slider-index-flex-6">
              {feConfigs.isPlus && (
                <>
                  {isEnableHome && (
                    <ActionButton
                      testId="chat-sidebar-home-btn"
                      icon="core/chat/sidebar/home"
                      text={t('chat:sidebar.home')}
                      isCollapsed={false}
                      isActive={isHomeActive}
                      onClick={() => handlePaneChange(ChatSidebarPaneEnum.HOME)}
                      data-testid="chat-slider-index-actionbutton-btn-5"
                    />
                  )}

                  <ActionButton
                    testId="chat-sidebar-favorite-btn"
                    icon="core/chat/sidebar/star"
                    text={t('chat:sidebar.favourite_apps')}
                    isCollapsed={false}
                    isActive={isFavouriteAppsActive}
                    onClick={() => handlePaneChange(ChatSidebarPaneEnum.FAVORITE_APPS)}
                    data-testid="chat-slider-index-actionbutton-btn-6"
                  />
                </>
              )}

              <ActionButton
                testId="chat-sidebar-team-apps-btn"
                icon="common/app"
                text={t('chat:sidebar.team_apps')}
                isCollapsed={false}
                isActive={isTeamAppsActive}
                onClick={() => handlePaneChange(ChatSidebarPaneEnum.TEAM_APPS)}
                data-testid="chat-slider-index-actionbutton-btn-7"
              />
            </Flex>
          </AnimatedSection>
        )}
      </AnimatePresence>
    </Flex>
  );
};

const BottomSection = () => {
  const pathname = usePathname();
  const { t } = useTranslation();
  const { feConfigs } = useSystemStore();
  const isProVersion = !!feConfigs.isPlus;

  const { userInfo } = useUserStore();
  const isLoggedIn = !!userInfo;
  const avatar = userInfo?.avatar;
  const isAdmin = !!userInfo?.team.permission.hasManagePer;
  const isShare = pathname === '/chat/share';

  const isCollapsed = useContextSelector(ChatPageContext, (v) => v.collapse === 1);
  const isSettingActive = useContextSelector(
    ChatPageContext,
    (v) => v.pane === ChatSidebarPaneEnum.SETTING
  );
  const onSettingClick = useContextSelector(ChatPageContext, (v) => v.handlePaneChange);

  return (
    <Box mt={'auto'} p={3} data-testid="chat-slider-index-box-1">
      <Flex
        flexDirection={isCollapsed ? 'column' : 'row'}
        alignItems={'center'}
        justifyContent={isCollapsed ? 'center' : 'space-between'}
        gap={isCollapsed ? 3 : 0}
        minH="36px"
        data-testid="chat-slider-index-flex-7"
      >
        {/* 用户头像区 */}
        <Flex
          alignItems="center"
          overflow="hidden"
          maxW={isCollapsed ? 'fit-content' : 'calc(100% - 36px)'}
          data-testid="chat-slider-index-flex-8"
        >
          {isLoggedIn ? (
            <UserAvatarPopover
              isCollapsed={isCollapsed}
              placement={isCollapsed ? 'right-start' : 'top-end'}
              data-testid="chat-slider-index-useravatarpopover-popover-1"
            >
              <Flex
                alignItems="center"
                gap={2}
                h="36px"
                minW={'36px'}
                data-testid="chat-slider-index-flex-9"
              >
                <Avatar
                  src={avatar}
                  bg="myGray.200"
                  borderRadius="50%"
                  w="36px"
                  h="36px"
                  data-testid="chat-slider-index-avatar-1"
                />
                <AnimatedText
                  show={!isCollapsed}
                  className="textEllipsis"
                  flexGrow={1}
                  fontSize={'sm'}
                  fontWeight={500}
                  minW={0}
                  data-testid="chat-slider-index-animatedtext-el-2"
                >
                  {userInfo?.team?.memberName}
                </AnimatedText>
              </Flex>
            </UserAvatarPopover>
          ) : (
            <Flex
              alignItems="center"
              gap={2}
              h="36px"
              minW={isCollapsed ? '36px' : 'auto'}
              justifyContent={isCollapsed ? 'center' : 'flex-start'}
              cursor="pointer"
              _hover={{ bg: 'myGray.100' }}
              borderRadius="md"
              px={2}
              data-testid="chat-slider-index-flex-10"
            >
              <Avatar
                bg="myGray.200"
                borderRadius="50%"
                w="36px"
                h="36px"
                data-testid="chat-slider-index-avatar-2"
              />
              <AnimatedText
                show={!isCollapsed}
                flexGrow={1}
                fontWeight={500}
                color="myGray.600"
                overflow="hidden"
                whiteSpace="nowrap"
                textOverflow="ellipsis"
                minW={0}
                data-testid="chat-slider-index-animatedtext-el-3"
              >
                {t('login:Login')}
              </AnimatedText>
            </Flex>
          )}
        </Flex>

        {/* 设置按钮（管理员 + Plus） */}
        {isAdmin && isProVersion && !isShare && (
          <Flex
            w="28px"
            h="28px"
            flexShrink={0}
            borderRadius={'8px'}
            alignItems="center"
            justifyContent="center"
            cursor={'pointer'}
            _hover={{ bg: 'myGray.200' }}
            bg={isSettingActive ? 'myGray.200' : 'transparent'}
            onClick={() => onSettingClick(ChatSidebarPaneEnum.SETTING)}
            data-testid="chat-slider-index-flex-11"
          >
            <MyIcon
              w={'20px'}
              h={'20px'}
              name={'common/setting'}
              fill={isSettingActive ? 'primary.500' : 'myGray.400'}
              data-testid="chat-slider-index-icon-3"
            />
          </Flex>
        )}
      </Flex>
    </Box>
  );
};

const ChatSlider = ({ activeAppId }: Props) => {
  const { t } = useTranslation();

  const isCollapsed = useContextSelector(ChatPageContext, (v) => v.collapse === 1);
  const pane = useContextSelector(ChatPageContext, (v) => v.pane);
  const myApps = useContextSelector(ChatPageContext, (v) => v.myApps);

  const handlePaneChange = useContextSelector(ChatPageContext, (v) => v.handlePaneChange);

  return (
    <MotionFlex
      flexDirection={'column'}
      h={'100%'}
      w={'100%'}
      variants={{
        expanded: {
          transition: { duration: ANIMATION_DURATION, ease: ANIMATION_EASE }
        },
        folded: {
          transition: { duration: ANIMATION_DURATION, ease: ANIMATION_EASE }
        }
      }}
      animate={isCollapsed ? 'folded' : 'expanded'}
      initial={false}
      userSelect={'none'}
      data-testid="chat-slider-index-motionflex-flex-2"
    >
      <LogoSection data-testid="chat-slider-index-logosection-el-1" />

      <NavigationSection data-testid="chat-slider-index-navigationsection-el-1" />

      {/* recently used apps */}
      <AnimatedSection
        show={!isCollapsed}
        display={'flex'}
        flexDir={'column'}
        flex={'1 0 0'}
        data-testid="chat-slider-index-animatedsection-el-7"
      >
        <MyDivider
          h={1}
          my={1}
          mx="16px"
          w="calc(100% - 32px)"
          data-testid="chat-slider-index-divider-1"
        />

        <HStack
          px={3}
          my={2}
          color={'myGray.500'}
          fontSize={'sm'}
          justifyContent={'space-between'}
          data-testid="chat-slider-index-hstack-1"
        >
          <Box
            whiteSpace={'nowrap'}
            overflow={'hidden'}
            textOverflow={'ellipsis'}
            pl={2}
            flexGrow={1}
            data-testid="chat-slider-index-box-2"
          >
            {t('common:core.chat.Recent use')}
          </Box>
        </HStack>

        <MyBox
          flex={'1 0 0'}
          h={0}
          overflow={'overlay'}
          px={3}
          position={'relative'}
          data-testid="chat-slider-index-box-1-1"
        >
          {myApps.map((item) => (
            <Flex
              key={item.appId}
              py={2.5}
              px={2}
              mb={2}
              cursor={'pointer'}
              borderRadius={'md'}
              alignItems={'center'}
              fontSize={'sm'}
              {...(pane === ChatSidebarPaneEnum.RECENTLY_USED_APPS && item.appId === activeAppId
                ? { bg: 'primary.1', color: 'primary.600' }
                : {
                    _hover: { bg: 'primary.1' },
                    onClick: () =>
                      handlePaneChange(ChatSidebarPaneEnum.RECENTLY_USED_APPS, item.appId)
                  })}
              data-testid="chat-slider-index-flex-12"
            >
              <Avatar
                src={item.avatar}
                w={'1.5rem'}
                borderRadius={'md'}
                data-testid="chat-slider-index-avatar-3"
              />
              <Box
                ml={2}
                flex={'1 0 0'}
                w={0}
                className={'textEllipsis'}
                data-testid="chat-slider-index-box-3"
              >
                <MyTooltip
                  label={item.name}
                  shouldWrapChildren={false}
                  data-testid="chat-slider-index-tooltip-1"
                >
                  <Box className="textEllipsis" data-testid="chat-slider-index-box-4">
                    {item.name}
                  </Box>
                </MyTooltip>
              </Box>
            </Flex>
          ))}
        </MyBox>
      </AnimatedSection>

      <BottomSection data-testid="chat-slider-index-bottomsection-el-1" />
    </MotionFlex>
  );
};

export default React.memo(ChatSlider);
