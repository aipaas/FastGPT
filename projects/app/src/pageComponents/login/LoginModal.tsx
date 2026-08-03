import React from 'react';
import { Box, Flex } from '@chakra-ui/react';
import { LoginContainer } from '@/pageComponents/login';
import I18nLngSelector from '@/components/Select/I18nLngSelector';
import { useSystem } from '@fastgpt/web/hooks/useSystem';
import { getWebReqUrl } from '@fastgpt/web/common/system/utils';
import { type LoginSuccessResponseType } from '@fastgpt/global/openapi/support/user/account/login/api';
import { useSystemStore } from '@/web/common/system/useSystemStore';

type LoginModalProps = {
  onSuccess: (e: LoginSuccessResponseType) => any;
  teamId?: string;
};

const LoginModal = ({ onSuccess, teamId }: LoginModalProps) => {
  const { isPc } = useSystem();
  const { feConfigs } = useSystemStore();

  return (
    <Flex h={'100%'} userSelect={'none'} data-testid="login-login-modal-flex-1">
      {/* Language selector */}
      <Box
        position="absolute"
        top="24px"
        right="24px"
        zIndex={10}
        data-testid="login-login-modal-box-1"
      >
        <I18nLngSelector data-testid="login-login-modal-i18nlngselector-select-1" />
      </Box>

      {/* 左侧图片区域 - 仅 PC 端显示 */}
      {isPc && (
        <Flex
          w={'60%'}
          flexDirection={'column'}
          alignItems={'flex-start'}
          bg={`url(${feConfigs?.systemBackground ? feConfigs.systemBackground : getWebReqUrl('/icon/sangfor-login-bg2.svg')}) center / cover no-repeat`}
          position={'relative'}
          padding={'6% 5% 0'}
          data-testid="login-login-modal-flex-2"
        />
      )}

      {/* 右侧登录表单区域 */}
      <Flex
        w={isPc ? '40%' : '100%'}
        flexDirection={'column'}
        alignItems={'center'}
        justifyContent={'center'}
        bg={[`url(${getWebReqUrl('/icon/login-bg-phone2.svg')}) no-repeat, white`, 'white']}
        backgroundSize={'cover'}
        minH={'100%'}
        data-testid="login-login-modal-flex-3"
      >
        <Flex
          flexDirection={'column'}
          w={'60%'}
          minWidth={'320px'}
          data-testid="login-login-modal-flex-4"
        >
          <LoginContainer
            onSuccess={onSuccess}
            teamId={teamId}
            data-testid="login-login-modal-logincontainer-container-1"
          />
        </Flex>
      </Flex>
    </Flex>
  );
};

export default LoginModal;
