import React, { useEffect, useMemo } from 'react';
import { Box, Flex } from '@chakra-ui/react';
import { useRouter } from 'next/router';
import { useLoading } from '@fastgpt/web/hooks/useLoading';
import { useSystemStore } from '@/web/common/system/useSystemStore';
import { useQuery } from '@tanstack/react-query';
import { useUserStore } from '@/web/support/user/useUserStore';
import { getUnreadCount } from '@/web/support/user/inform/api';
import dynamic from 'next/dynamic';
import { useI18nLng } from '@fastgpt/web/hooks/useI18n';

import Auth from './auth';
import { useSystem } from '@fastgpt/web/hooks/useSystem';
import { useDebounceEffect, useMount } from 'ahooks';
import { useTranslation } from 'next-i18next';
import { useToast } from '@fastgpt/web/hooks/useToast';
import { useCheckCoupon } from './hooks/checkCoupon';
import HelperBot from './HelperBot';

const Navbar = dynamic(() => import('./navbar'));
const NavbarPhone = dynamic(() => import('./navbarPhone'));

const ResetExpiredPswModal = dynamic(
  () => import('@/components/support/user/safe/ResetExpiredPswModal'),
  { ssr: false }
);
const NotSufficientModal = dynamic(() => import('@/components/support/wallet/NotSufficientModal'), {
  ssr: false
});
const SystemMsgModal = dynamic(() => import('@/components/support/user/inform/SystemMsgModal'), {
  ssr: false
});
const ImportantInform = dynamic(() => import('@/components/support/user/inform/ImportantInform'), {
  ssr: false
});
const UpdateContact = dynamic(() => import('@/components/support/user/inform/UpdateContactModal'), {
  ssr: false
});
const ManualCopyModal = dynamic(
  () => import('@fastgpt/web/hooks/useCopyData').then((mod) => mod.ManualCopyModal),
  { ssr: false }
);
const ActivityAdModal = dynamic(() => import('@/components/support/activity/ActivityAdModal'), {
  ssr: false
});

const pcUnShowLayoutRoute: Record<string, boolean> = {
  '/': true,
  '/login': true,
  '/login/provider': true,
  '/login/fastlogin': true,
  '/chat/share': true,
  '/app/edit': true,
  '/chat': true,
  '/tools/price': true,
  '/price': true
};
const phoneUnShowLayoutRoute: Record<string, boolean> = {
  '/': true,
  '/login': true,
  '/login/provider': true,
  '/login/fastlogin': true,
  '/chat': true,
  '/chat/share': true,
  '/tools/price': true,
  '/price': true
};

export const navbarWidth = '64px';

const Layout = ({ children }: { children: JSX.Element }) => {
  const router = useRouter();
  const { toast } = useToast();
  const { t } = useTranslation();
  const { Loading } = useLoading();
  const { setLastRoute, loading, feConfigs, llmModelList, embeddingModelList } = useSystemStore();
  const { isPc } = useSystem();
  const { userInfo, isUpdateNotification, setIsUpdateNotification } = useUserStore();
  const { setUserDefaultLng } = useI18nLng();

  // Auto redeem coupon
  useCheckCoupon();

  const isChatPage = useMemo(
    () => router.pathname === '/chat' && Object.values(router.query).join('').length !== 0,
    [router.pathname, router.query]
  );
  const isHideNavbar = !!pcUnShowLayoutRoute[router.pathname];
  // Dashboard/dataset/account/app/detail 页面使用新版侧边导航栏，不需要旧版 Navbar
  const isDashboardPage = useMemo(
    () =>
      router.pathname.startsWith('/dashboard') ||
      router.pathname.startsWith('/dataset') ||
      router.pathname.startsWith('/account') ||
      router.pathname.startsWith('/skill') ||
      router.pathname.startsWith('/config') ||
      router.pathname.startsWith('/app/detail') ||
      router.pathname === '/app/detail',
    [router.pathname]
  );

  // System hook
  const { data, refetch: refetchUnRead } = useQuery(['getUnreadCount'], getUnreadCount, {
    enabled: !!userInfo && !!feConfigs.isPlus,
    refetchInterval: 30000
  });
  const unread = data?.unReadCount || 0;
  const importantInforms = data?.importantInforms || [];

  const showUpdateNotification =
    isUpdateNotification &&
    feConfigs?.bind_notification_method &&
    feConfigs?.bind_notification_method.length > 0 &&
    !userInfo?.contact &&
    !!userInfo?.team.permission.isOwner;

  useMount(() => {
    setUserDefaultLng();
  });

  // Check model invalid
  useDebounceEffect(
    () => {
      if (userInfo?.username === 'root') {
        if (llmModelList.length === 0) {
          toast({
            status: 'warning',
            title: t('common:llm_model_not_config')
          });
          router.pathname !== '/account/model' && router.push('/account/model');
        } else if (embeddingModelList.length === 0) {
          toast({
            status: 'warning',
            title: t('common:embedding_model_not_config')
          });
          router.pathname !== '/account/model' && router.push('/account/model');
        }
      }
    },
    [embeddingModelList.length, llmModelList.length, userInfo?.username],
    {
      wait: 2000
    }
  );

  // Route watch
  useEffect(() => {
    setLastRoute(router.pathname);
  }, [router.pathname]);

  return (
    <>
      <Box h={'100%'} bg={'myGray.100'} data-testid="layout-index-box-1">
        {isPc === true && (
          <>
            {isHideNavbar ? (
              <Auth data-testid="layout-index-auth-el-1">{children}</Auth>
            ) : isDashboardPage ? (
              // Dashboard 页面：每个页面自行管理滚动，Layout 不接管 overflow
              <Auth data-testid="layout-index-auth-el-2">
                <Box h={'100%'} overflow={'hidden'} data-testid="layout-index-box-2">
                  {children}
                </Box>
              </Auth>
            ) : (
              <Auth data-testid="layout-index-auth-el-3">
                <Box
                  h={'100%'}
                  position={'fixed'}
                  left={0}
                  top={0}
                  w={navbarWidth}
                  data-testid="layout-index-box-3"
                >
                  <Navbar unread={unread} data-testid="layout-index-navbar-el-1" />
                </Box>
                <Box
                  h={'100%'}
                  ml={navbarWidth}
                  overflow={'overlay'}
                  data-testid="layout-index-box-4"
                >
                  {children}
                </Box>
              </Auth>
            )}
          </>
        )}
        {isPc === false && (
          <>
            {phoneUnShowLayoutRoute[router.pathname] || isChatPage ? (
              <Auth data-testid="layout-index-auth-el-4">{children}</Auth>
            ) : (
              <Auth data-testid="layout-index-auth-el-5">
                <Flex h={'100%'} flexDirection={'column'} data-testid="layout-index-flex-1">
                  <Box flex={'1 0 0'} h={0} data-testid="layout-index-box-5">
                    {children}
                  </Box>
                  <Box
                    h={'50px'}
                    borderTop={'1px solid rgba(0,0,0,0.1)'}
                    data-testid="layout-index-box-6"
                  >
                    <NavbarPhone unread={unread} data-testid="layout-index-navbarphone-el-1" />
                  </Box>
                </Flex>
              </Auth>
            )}
          </>
        )}
      </Box>
      {feConfigs?.isPlus && (
        <>
          <NotSufficientModal data-testid="layout-index-notsufficientmodal-modal-1" />
          <SystemMsgModal data-testid="layout-index-systemmsgmodal-modal-1" />
          {showUpdateNotification && (
            <UpdateContact
              onClose={() => setIsUpdateNotification(false)}
              mode="contact"
              data-testid="layout-index-updatecontact-el-1"
            />
          )}
          {!!userInfo && importantInforms.length > 0 && (
            <ImportantInform
              informs={importantInforms}
              refetch={refetchUnRead}
              data-testid="layout-index-importantinform-form-1"
            />
          )}
          <ResetExpiredPswModal data-testid="layout-index-resetexpiredpswmodal-modal-1" />
          <HelperBot data-testid="layout-index-helperbot-el-1" />
        </>
      )}

      <ManualCopyModal data-testid="layout-index-manualcopymodal-modal-1" />
      <ActivityAdModal data-testid="layout-index-activityadmodal-modal-1" />
      <Loading loading={loading} zIndex={999999} data-testid="layout-index-loading-1" />
    </>
  );
};

export default Layout;
