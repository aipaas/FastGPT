import React, { useMemo } from 'react';
import { Box, type BoxProps, Flex, Link, type LinkProps } from '@chakra-ui/react';
import { useRouter } from 'next/router';
import { useUserStore } from '@/web/support/user/useUserStore';
import { useChatStore } from '@/web/core/chat/context/useChatStore';
import NextLink from 'next/link';
import Badge from '../Badge';
import Avatar from '@fastgpt/web/components/common/Avatar';
import MyIcon from '@fastgpt/web/components/common/Icon';
import { useTranslation } from 'next-i18next';
import { useSystemStore } from '@/web/common/system/useSystemStore';
import MyTooltip from '@fastgpt/web/components/common/MyTooltip';
import { getWebReqUrl } from '@fastgpt/web/common/system/utils';
import MyImage from '@fastgpt/web/components/common/Image/MyImage';
import { LOGO_ICON } from '@fastgpt/global/common/system/constants';

export enum NavbarTypeEnum {
  normal = 'normal',
  small = 'small'
}

const itemStyles: BoxProps & LinkProps = {
  my: 2,
  display: 'flex',
  flexDirection: 'column',
  alignItems: 'center',
  justifyContent: 'center',
  cursor: 'pointer',
  w: '48px',
  h: '58px',
  borderRadius: 'md'
};
const hoverStyle: LinkProps = {
  _hover: {
    bg: 'myGray.05',
    color: 'primary.600'
  }
};

const Navbar = ({ unread }: { unread: number }) => {
  const { t } = useTranslation();
  const router = useRouter();
  const { userInfo } = useUserStore();
  const { feConfigs } = useSystemStore();
  const { lastChatAppId, lastPane } = useChatStore();

  const navbarList = useMemo(
    () => [
      {
        label: t('common:navbar.Chat'),
        icon: 'navbar/chatLight',
        activeIcon: 'navbar/chatFill',
        link: `/chat?appId=${lastChatAppId}&pane=${lastPane}`,
        activeLink: ['/chat']
      },
      {
        label: t('common:navbar.Studio'),
        icon: 'navbar/dashboardLight',
        activeIcon: 'navbar/dashboardFill',
        link: `/dashboard/agent`,
        activeLink: [
          '/dashboard/agent',
          '/dashboard/create',
          '/app/detail',
          '/dashboard/skill',
          '/skill/detail',
          '/dashboard/tool',
          '/dashboard/systemTool',
          '/dashboard/templateMarket',
          '/dashboard/mcpServer',
          '/dashboard/evaluation',
          '/dashboard/evaluation/task/detail',
          '/dashboard/evaluation/dataset/fileImport',
          '/dashboard/evaluation/dataset/detail',
          '/dashboard/evaluation/dimension/create',
          '/dashboard/evaluation/dimension/edit'
        ]
      },
      {
        label: t('common:navbar.Datasets'),
        icon: 'navbar/datasetLight',
        activeIcon: 'navbar/datasetFill',
        link: `/dataset/list`,
        activeLink: ['/dataset/list', '/dataset/detail']
      },
      {
        label: t('common:navbar.Account'),
        icon: 'navbar/userLight',
        activeIcon: 'navbar/userFill',
        link: '/account/info',
        activeLink: [
          '/account/bill',
          '/account/info',
          '/account/customDomain',
          '/account/team',
          '/account/usage',
          '/account/thirdParty',
          '/account/apikey',
          '/account/setting',
          '/account/inform',
          '/account/promotion',
          '/account/model'
        ]
      },
      ...(userInfo?.username === 'root'
        ? [
            {
              label: t('common:navbar.plugin'),
              icon: 'support/config/configLight',
              activeIcon: 'support/config/configFill',
              link: '/config/tool',
              activeLink: ['/config/tool', '/config/tool/marketplace']
            }
          ]
        : [])
    ],
    [lastChatAppId, lastPane, t, userInfo?.username]
  );

  const isDashboardPage = useMemo(() => {
    return router.pathname.startsWith('/dashboard');
  }, [router.pathname]);
  const isAppDetailPage = useMemo(() => {
    return router.pathname.startsWith('/app/detail');
  }, [router.pathname]);

  return (
    <Flex
      flexDirection={'column'}
      alignItems={'center'}
      pt={6}
      h={'100%'}
      w={'100%'}
      userSelect={'none'}
      pb={2}
      bg={isDashboardPage ? 'myGray.50' : isAppDetailPage ? 'myGray.25' : 'transparent'}
      data-testid="layout-navbar-flex-1"
    >
      {/* logo */}
      <Box flex={'0 0 auto'} mb={3} data-testid="layout-navbar-box-1">
        <MyImage
          w={9}
          h={9}
          src={feConfigs?.systemLogo ? feConfigs.systemLogo : LOGO_ICON}
          data-testid="layout-navbar-image-1"
        />
      </Box>
      {/* 导航列表 */}
      <Box flex={1} data-testid="layout-navbar-box-2">
        {navbarList.map((item) => {
          const isActive = item.activeLink.includes(router.pathname);

          return (
            <Box
              key={item.link}
              {...itemStyles}
              {...(isActive
                ? {
                    bg: 'white',
                    boxShadow:
                      '0px 0px 1px 0px rgba(19, 51, 107, 0.08), 0px 4px 4px 0px rgba(19, 51, 107, 0.05)'
                  }
                : {
                    bg: 'transparent',
                    _hover: {
                      bg: isDashboardPage || isAppDetailPage ? 'white' : 'rgba(255,255,255,0.9)'
                    }
                  })}
              {...(item.link !== router.asPath
                ? {
                    onClick: () => {
                      if (item.link.startsWith('/chat')) {
                        window.open(getWebReqUrl(item.link), '_blank', 'noopener,noreferrer');
                        return;
                      }
                      router.push(item.link);
                    }
                  }
                : {})}
              data-testid="layout-navbar-box-3"
            >
              <MyIcon
                {...(isActive
                  ? {
                      name: item.activeIcon as any,
                      color: 'primary.600'
                    }
                  : {
                      name: item.icon as any,
                      color: 'myGray.400'
                    })}
                width={'24px'}
                height={'24px'}
                data-testid="layout-navbar-icon-1"
              />
              <Box
                fontSize={'12px'}
                transform={'scale(0.9)'}
                mt={'5px'}
                lineHeight={1}
                color={isActive ? 'primary.700' : 'myGray.500'}
                data-testid="layout-navbar-box-4"
              >
                {item.label}
              </Box>
            </Box>
          );
        })}
      </Box>

      {unread > 0 && (
        <Box data-testid="layout-navbar-box-5">
          <Link
            as={NextLink}
            {...itemStyles}
            {...hoverStyle}
            prefetch
            href={`/account/inform`}
            mb={0}
            color={'myGray.500'}
            height={'48px'}
            data-testid="layout-navbar-link-1"
          >
            <Badge count={unread} data-testid="layout-navbar-badge-1">
              <MyIcon
                name={'support/user/informLight'}
                width={'22px'}
                height={'22px'}
                data-testid="layout-navbar-icon-2"
              />
            </Badge>
          </Link>
        </Box>
      )}

      {feConfigs?.navbarItems
        ?.filter((item) => item.isActive)
        .map((item) => (
          <MyTooltip
            key={item.id}
            label={item.name}
            placement={'right-end'}
            data-testid="layout-navbar-tooltip-1"
          >
            <Link
              as={NextLink}
              href={item.url}
              target={'_blank'}
              {...itemStyles}
              {...hoverStyle}
              mt={0}
              color={'myGray.400'}
              height={'48px'}
              data-testid="layout-navbar-link-2"
            >
              <Avatar
                src={item.avatar}
                borderRadius={'md'}
                width={'26px'}
                height={'26px'}
                data-testid="layout-navbar-avatar-1"
              />
            </Link>
          </MyTooltip>
        ))}

      <Box
        flex={'0 0 auto'}
        mb={4}
        cursor={'pointer'}
        onClick={() => router.push('/account/info')}
        data-testid="layout-navbar-box-6"
      >
        <Avatar
          w={9}
          src={userInfo?.avatar}
          borderRadius={'50%'}
          data-testid="layout-navbar-avatar-2"
        />
      </Box>
    </Flex>
  );
};

export default Navbar;
