import React, { useEffect, useState, type Dispatch } from 'react';
import {
  FormControl,
  Flex,
  Input,
  Button,
  Box,
  InputGroup,
  InputRightElement
} from '@chakra-ui/react';
import { ViewOffIcon, ViewIcon } from '@chakra-ui/icons';
import { useForm } from 'react-hook-form';
import { LoginPageTypeEnum } from '@/web/support/user/login/constants';
import { postLogin, getPreLogin } from '@/web/support/user/api';

import { useToast } from '@fastgpt/web/hooks/useToast';
import { useSystemStore } from '@/web/common/system/useSystemStore';
import { useTranslation } from 'next-i18next';
import FormLayout from './FormLayout';
import { useRequest } from '@fastgpt/web/hooks/useRequest';
import PolicyTip from './PolicyTip';
import { useSearchParams } from 'next/navigation';
import { UserErrEnum } from '@fastgpt/global/common/error/code/user';
import { useRouter } from 'next/router';
import { useMount } from 'ahooks';
import type { LangEnum } from '@fastgpt/global/common/i18n/type';
import type { LoginSuccessResponseType } from '@fastgpt/global/openapi/support/user/account/login/api';

interface Props {
  setPageType: Dispatch<`${LoginPageTypeEnum}`>;
  loginSuccess: (e: LoginSuccessResponseType) => void;
  teamId?: string;
}

interface LoginFormType {
  username: string;
  password: string;
}

const LoginForm = ({ setPageType, loginSuccess, teamId }: Props) => {
  const { t, i18n } = useTranslation();
  const { feConfigs } = useSystemStore();
  const query = useSearchParams();
  const router = useRouter();

  const {
    register,
    handleSubmit,
    formState: { errors }
  } = useForm<LoginFormType>();

  const [showPassword, setShowPassword] = useState(false);

  const { runAsync: onclickLogin, loading: requesting } = useRequest(
    async ({ username, password }: LoginFormType) => {
      const { code } = await getPreLogin(username);
      loginSuccess(
        await postLogin({
          username,
          password,
          code,
          language: i18n.language as LangEnum,
          teamId
        })
      );
    },
    {
      refreshDeps: [loginSuccess],
      successToast: t('login:login_success'),
      onError: (error: any) => {
        // 密码错误，需要清空 query 参数
        if (error.statusText === UserErrEnum.account_psw_error) {
          router.replace(
            {
              pathname: router.pathname,
              query: {
                ...router.query,
                u: '',
                p: ''
              }
            },
            undefined,
            {
              shallow: false
            }
          );
        }
      }
    }
  );

  const isCommunityVersion = !!(feConfigs?.register_method && !feConfigs?.isPlus);

  const placeholder = (() => {
    if (isCommunityVersion) {
      return t('login:use_root_login');
    }
    return [t('common:support.user.login.Username')]
      .concat(
        feConfigs?.login_method?.map((item) => {
          switch (item) {
            case 'email':
              return t('common:support.user.login.Email');
            case 'phone':
              return t('common:support.user.login.Phone number');
          }
        }) ?? []
      )
      .join('/');
  })();

  useMount(() => {
    const username = query.get('u');
    const password = query.get('p');
    if (username && password) {
      onclickLogin({
        username,
        password
      });
    }
  });

  return (
    <FormLayout
      setPageType={setPageType}
      pageType={LoginPageTypeEnum.passwordLogin}
      data-testid="login-login-form-login-form-formlayout-form-1"
    >
      <Box
        mt={8}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && !e.shiftKey && !requesting) {
            handleSubmit(onclickLogin)();
          }
        }}
        data-testid="login-login-form-login-form-box-1"
      >
        <FormControl
          isInvalid={!!errors.username}
          data-testid="login-login-form-login-form-form-control-1"
        >
          <Input
            size={'lg'}
            placeholder={placeholder}
            {...register('username', {
              required: true
            })}
            data-testid="login-login-form-login-form-input-el-1"
          ></Input>
        </FormControl>
        <FormControl
          mt={7}
          isInvalid={!!errors.password}
          data-testid="login-login-form-login-form-form-control-2"
        >
          <InputGroup size={'lg'} data-testid="login-login-form-login-form-input-group-1">
            <Input
              type={showPassword ? 'text' : 'password'}
              placeholder={
                isCommunityVersion
                  ? t('login:root_password_placeholder')
                  : t('common:support.user.login.Password')
              }
              {...register('password', {
                required: true,
                maxLength: {
                  value: 60,
                  message: t('login:password_condition')
                }
              })}
              data-testid="login-login-form-login-form-input-el-2"
            />
            <InputRightElement data-testid="login-login-form-login-form-inputrightelement-input-1">
              {showPassword ? (
                <ViewOffIcon
                  cursor={'pointer'}
                  onClick={() => setShowPassword(false)}
                  data-testid="login-login-form-login-form-view-off-icon-1"
                />
              ) : (
                <ViewIcon
                  cursor={'pointer'}
                  onClick={() => setShowPassword(true)}
                  data-testid="login-login-form-login-form-view-icon-1"
                />
              )}
            </InputRightElement>
          </InputGroup>
        </FormControl>
        <PolicyTip isCenter={false} data-testid="login-login-form-login-form-policytip-el-1" />

        <Button
          type="submit"
          my={[5, 7]}
          w={'100%'}
          size={['md', 'md']}
          h={[10, 10]}
          fontWeight={['medium', 'medium']}
          colorScheme="blue"
          isLoading={requesting}
          onClick={handleSubmit(onclickLogin)}
          data-testid="login-login-form-login-form-submit-btn"
        >
          {t('login:Login')}
        </Button>

        <Flex
          align={'center'}
          justifyContent={['flex-end', 'center']}
          color={'primary.700'}
          fontWeight={'medium'}
          data-testid="login-login-form-login-form-flex-1"
        >
          {feConfigs?.find_password_method && feConfigs.find_password_method.length > 0 && (
            <Box
              cursor={'pointer'}
              _hover={{ textDecoration: 'underline' }}
              onClick={() => setPageType('forgetPassword')}
              fontSize="mini"
              data-testid="login-login-form-login-form-box-2"
            >
              {t('login:forget_password')}
            </Box>
          )}
          {feConfigs?.register_method && feConfigs.register_method.length > 0 && (
            <Flex alignItems={'center'} data-testid="login-login-form-login-form-flex-2">
              <Box
                mx={3}
                h={'12px'}
                w={'1px'}
                bg={'myGray.250'}
                data-testid="login-login-form-login-form-box-3"
              ></Box>
              <Box
                cursor={'pointer'}
                _hover={{ textDecoration: 'underline' }}
                onClick={() => setPageType('register')}
                fontSize="mini"
                data-testid="login-login-form-login-form-box-4"
              >
                {t('login:register')}
              </Box>
            </Flex>
          )}
        </Flex>
      </Box>
    </FormLayout>
  );
};

export default LoginForm;
