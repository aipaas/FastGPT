import React, { useState, useCallback, useEffect, useMemo } from 'react';
import {
  Box,
  Button,
  Center,
  Drawer,
  DrawerCloseButton,
  DrawerContent,
  DrawerOverlay,
  Flex,
  useDisclosure
} from '@chakra-ui/react';
import { LoginPageTypeEnum } from '@/web/support/user/login/constants';
import { useSystemStore } from '@/web/common/system/useSystemStore';
import { useRouter } from 'next/router';
import { useUserStore } from '@/web/support/user/useUserStore';
import { useChatStore } from '@/web/core/chat/context/useChatStore';
import dynamic from 'next/dynamic';
import { serviceSideProps } from '@/web/common/i18n/utils';
import { clearToken } from '@/web/support/user/auth';
import type { LoginSuccessResponseType } from '@fastgpt/global/openapi/support/user/account/login/api';
import Script from 'next/script';
import Loading from '@fastgpt/web/components/common/MyLoading';
import { useLocalStorageState, useMount } from 'ahooks';
import { useTranslation } from 'next-i18next';
import I18nLngSelector from '@/components/Select/I18nLngSelector';
import { useSystem } from '@fastgpt/web/hooks/useSystem';
import { GET } from '@/web/common/api/request';
import { getDocPath } from '@/web/common/system/doc';
import { getWebReqUrl } from '@fastgpt/web/common/system/utils';
import LoginForm from '@/pageComponents/login/LoginForm/LoginForm';
import { getBdVId } from '@/web/support/marketing/utils';
import MyImage from '@fastgpt/web/components/common/Image/MyImage';

const RegisterForm = dynamic(() => import('@/pageComponents/login/RegisterForm'));
const ForgetPasswordForm = dynamic(() => import('@/pageComponents/login/ForgetPasswordForm'));
const WechatForm = dynamic(() => import('@/pageComponents/login/LoginForm/WechatForm'));
const CommunityModal = dynamic(() => import('@/components/CommunityModal'));

const ipDetectURL = 'https://qifu-api.baidubce.com/ip/local/geo/v1/district';

const Login = ({ ChineseRedirectUrl }: { ChineseRedirectUrl: string }) => {
  const router = useRouter();
  const { t } = useTranslation();
  const { lastRoute = '' } = router.query as { lastRoute: string };
  const { feConfigs } = useSystemStore();
  const [pageType, setPageType] = useState<`${LoginPageTypeEnum}`>(LoginPageTypeEnum.passwordLogin);
  const { setUserInfo } = useUserStore();
  const { setLastChatAppId } = useChatStore();
  const { isOpen, onOpen, onClose } = useDisclosure();
  const { isPc } = useSystem();

  const {
    isOpen: isOpenCookiesDrawer,
    onOpen: onOpenCookiesDrawer,
    onClose: onCloseCookiesDrawer
  } = useDisclosure();
  const cookieVersion = '1';
  const [localCookieVersion, setLocalCookieVersion] =
    useLocalStorageState<string>('localCookieVersion');

  const loginSuccess = useCallback(
    (res: LoginSuccessResponseType) => {
      setUserInfo(res.user);

      const decodeLastRoute = decodeURIComponent(lastRoute);

      const navigateTo =
        decodeLastRoute && !decodeLastRoute.includes('/login') && decodeLastRoute.startsWith('/')
          ? lastRoute
          : '/dashboard/agent';

      router.push(navigateTo);
    },
    [setUserInfo, lastRoute, router]
  );

  const DynamicComponent = useMemo(() => {
    const TypeMap = {
      [LoginPageTypeEnum.passwordLogin]: LoginForm,
      [LoginPageTypeEnum.register]: RegisterForm,
      [LoginPageTypeEnum.forgetPassword]: ForgetPasswordForm,
      [LoginPageTypeEnum.wechat]: WechatForm
    };

    // @ts-ignore
    const Component = TypeMap[pageType];

    return (
      <Component
        setPageType={setPageType}
        loginSuccess={loginSuccess}
        data-testid="login-index-component-el-1"
      />
    );
  }, [pageType, loginSuccess]);

  /* default login type */
  useEffect(() => {
    const bd_vid = getBdVId();
    if (bd_vid) {
      setPageType(LoginPageTypeEnum.passwordLogin);
      return;
    }
    setPageType(
      feConfigs?.oauth?.wechat ? LoginPageTypeEnum.wechat : LoginPageTypeEnum.passwordLogin
    );

    // init store
    setLastChatAppId('');
  }, [feConfigs?.oauth, setLastChatAppId]);

  const {
    isOpen: isOpenRedirect,
    onOpen: onOpenRedirect,
    onClose: onCloseRedirect
  } = useDisclosure();
  const [showRedirect, setShowRedirect] = useLocalStorageState<boolean>('showRedirect', {
    defaultValue: true
  });
  const checkIpInChina = useCallback(async () => {
    try {
      const res = await GET<any>(ipDetectURL);
      const country = res?.country;
      if (
        country &&
        country === '中国' &&
        res.prov !== '中国香港' &&
        res.prov !== '中国澳门' &&
        res.prov !== '中国台湾'
      ) {
        onOpenRedirect();
      }
    } catch (error) {
      console.log(error);
    }
  }, [onOpenRedirect]);

  useMount(() => {
    clearToken();
    router.prefetch('/dashboard/agent');

    ChineseRedirectUrl && showRedirect && checkIpInChina();
    localCookieVersion !== cookieVersion && onOpenCookiesDrawer();
  });

  return (
    <>
      {feConfigs.googleClientVerKey && (
        <Script
          src={`https://www.recaptcha.net/recaptcha/api.js?render=${feConfigs.googleClientVerKey}`}
          data-testid="login-index-script-el-1"
        ></Script>
      )}

      <Flex h={'100%'} userSelect={'none'} data-testid="login-index-flex-1">
        <Flex
          position={'absolute'}
          top={'24px'}
          right={'44px'}
          width={isPc ? 'calc(40% - 88px)' : 'calc(100% - 88px)'}
          zIndex={10}
          alignItems={'center'}
          justifyContent={'right'}
          data-testid="login-index-flex-2"
        >
          {/* <Flex alignItems={'center'} data-testid="login-index-flex-3">
            <Flex w={'40px'} h={'40px'} alignItems={'center'} justifyContent={'center'} data-testid="login-index-flex-4">
              <MyImage src={LOGO_ICON} w={'24px'} alt={'icon'}  data-testid="login-index-image-1"/>
            </Flex>
            <Box ml={2} fontSize={'lg'} fontWeight={'bold'} color={'myGray.900'} data-testid="login-index-box-1">
              {feConfigs?.systemTitle}
            </Box>
          </Flex> */}
          <I18nLngSelector data-testid="login-index-i18nlngselector-select-1" />
        </Flex>

        {/* 左侧内容区域 - 仅在PC端显示 */}
        {isPc && (
          <Flex
            w={'60%'}
            flexDirection={'column'}
            alignItems={'flex-start'}
            bg={`url('${feConfigs?.systemBackground ? feConfigs.systemBackground : getWebReqUrl('/icon/sangfor-login-bg2.svg')}') center / cover no-repeat`}
            position={'relative'}
            padding={'6% 5% 0'}
            data-testid="login-index-flex-5"
          >
            {/* 左侧文案内容 */}
            {/* <Box maxW={'680px'} data-testid="login-index-box-2">
              <Box
                fontSize={'40px'}
                fontWeight={'bold'}
                color={'#666'}
                mb={'20px'}
                lineHeight={'48px'}
               data-testid="login-index-box-3">
                {t('sangfor:support.user.login.fastgpt_sxf_com')}
              </Box>
              <Box fontSize={'14px'} color={'#666'} lineHeight={'28px'} letterSpacing={'normal'} data-testid="login-index-box-4">
                {t('sangfor:support.user.login.sxf_com_platform_desc')}
              </Box>
            </Box> */}
          </Flex>
        )}

        {/* 右侧登录表单区域 */}
        <Flex
          w={isPc ? '40%' : '100%'}
          flexDirection={'column'}
          alignItems={'center'}
          justifyContent={'center'}
          bg={[`url(${getWebReqUrl('/icon/login-bg-phone2.svg')}) no-repeat, white`, 'white']}
          backgroundSize={'cover'}
          minH={'100vh'}
          position={'relative'}
          data-testid="login-index-flex-6"
        >
          <Flex
            flexDirection={'column'}
            w={'60%'}
            minWidth={'320px'}
            bg={'white'}
            data-testid="login-index-flex-7"
          >
            <Box w={'100%'} data-testid="login-index-box-5">
              {pageType ? (
                DynamicComponent
              ) : (
                <Center
                  w={'full'}
                  h={'full'}
                  position={'relative'}
                  data-testid="login-index-center-1"
                >
                  <Loading fixed={false} data-testid="login-index-loading-1" />
                </Center>
              )}
            </Box>
            {feConfigs?.concatMd && (
              <Box
                mt={8}
                color={'primary.700'}
                fontSize={'mini'}
                fontWeight={'medium'}
                cursor={'pointer'}
                textAlign={'center'}
                onClick={onOpen}
                data-testid="login-index-box-6"
              >
                {t('common:support.user.login.can_not_login')}
              </Box>
            )}
          </Flex>

          {/* 版权及支持信息 */}
          {feConfigs?.showOwnership !== false && (
            <Box
              position={'absolute'}
              bottom={'24px'}
              left={0}
              w={'100%'}
              textAlign={'center'}
              fontSize={'12px'}
              color={'#aaa'}
              lineHeight={'24px'}
              data-testid="login-index-box-7"
            >
              <Box data-testid="login-index-box-8">{t('login:copyright')}</Box>
              <Box data-testid="login-index-box-9">{t('login:powered_by')}</Box>
            </Box>
          )}
        </Flex>

        {isOpen && (
          <CommunityModal onClose={onClose} data-testid="login-index-communitymodal-modal-1" />
        )}
      </Flex>

      {showRedirect && (
        <RedirectDrawer
          isOpen={isOpenRedirect}
          onClose={onCloseRedirect}
          onRedirect={() => router.push(ChineseRedirectUrl)}
          disableDrawer={() => setShowRedirect(false)}
          data-testid="login-index-redirectdrawer-drawer-1"
        />
      )}
      {isOpenCookiesDrawer && (
        <CookiesDrawer
          onAgree={() => {
            setLocalCookieVersion(cookieVersion);
            onCloseCookiesDrawer();
          }}
          onClose={onCloseCookiesDrawer}
          data-testid="login-index-cookiesdrawer-drawer-1"
        />
      )}
    </>
  );
};

function RedirectDrawer({
  isOpen,
  onClose,
  disableDrawer,
  onRedirect
}: {
  isOpen: boolean;
  onClose: () => void;
  disableDrawer: () => void;
  onRedirect: () => void;
}) {
  const { t } = useTranslation();
  return (
    <Drawer
      placement="bottom"
      size={'xs'}
      isOpen={isOpen}
      onClose={onClose}
      data-testid="login-index-drawer-drawer-1"
    >
      <DrawerOverlay
        backgroundColor={'rgba(0,0,0,0.2)'}
        data-testid="login-index-draweroverlay-drawer-1"
      />
      <DrawerContent py={'1.75rem'} px={'3rem'} data-testid="login-index-drawercontent-drawer-1">
        <DrawerCloseButton size={'sm'} data-testid="login-index-drawerclosebutton-drawer-1" />
        <Flex align={'center'} justify={'space-between'} data-testid="login-index-flex-8">
          <Box data-testid="login-index-box-10">
            <Box
              color={'myGray.900'}
              fontWeight={'500'}
              fontSize={'1rem'}
              data-testid="login-index-box-11"
            >
              {t('login:Chinese_ip_tip')}
            </Box>
            <Box
              color={'primary.700'}
              fontWeight={'500'}
              fontSize={'1rem'}
              textDecorationLine={'underline'}
              cursor={'pointer'}
              onClick={disableDrawer}
              data-testid="login-index-box-12"
            >
              {t('login:no_remind')}
            </Box>
          </Box>
          <Button ml={'0.75rem'} onClick={onRedirect} data-testid="login-index-redirect-btn">
            {t('login:redirect')}
          </Button>
        </Flex>
      </DrawerContent>
    </Drawer>
  );
}

function CookiesDrawer({ onClose, onAgree }: { onClose: () => void; onAgree: () => void }) {
  const { t } = useTranslation();

  return (
    <Drawer
      placement="bottom"
      size={'xs'}
      isOpen={true}
      onClose={onClose}
      data-testid="login-index-drawer-drawer-2"
    >
      <DrawerOverlay
        backgroundColor={'rgba(0,0,0,0.2)'}
        data-testid="login-index-draweroverlay-drawer-2"
      />
      <DrawerContent py={'1.75rem'} px={'3rem'} data-testid="login-index-drawercontent-drawer-2">
        <DrawerCloseButton size={'sm'} data-testid="login-index-drawerclosebutton-drawer-2" />
        <Flex align={'center'} justify={'space-between'} data-testid="login-index-flex-9">
          <Box data-testid="login-index-box-13">
            <Box
              color={'myGray.900'}
              fontWeight={'500'}
              fontSize={'1rem'}
              data-testid="login-index-box-14"
            >
              {t('login:cookies_tip')}
            </Box>
            <Box
              color={'primary.700'}
              fontWeight={'500'}
              fontSize={'1rem'}
              textDecorationLine={'underline'}
              cursor={'pointer'}
              w={'fit-content'}
              onClick={() => window.open(getDocPath('/docs/agreement/privacy/'), '_blank')}
              data-testid="login-index-box-15"
            >
              {t('login:privacy_policy')}
            </Box>
          </Box>
          <Button ml={'0.75rem'} onClick={onAgree} data-testid="login-index-agree-btn">
            {t('login:agree')}
          </Button>
        </Flex>
      </DrawerContent>
    </Drawer>
  );
}

export async function getServerSideProps(context: any) {
  return {
    props: {
      ChineseRedirectUrl: process.env.CHINESE_IP_REDIRECT_URL ?? '',
      ...(await serviceSideProps(context, ['app', 'user', 'login', 'sangfor']))
    }
  };
}

export default Login;
