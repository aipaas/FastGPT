import React, { type Dispatch } from 'react';
import { FormControl, Box, Input, Button } from '@chakra-ui/react';
import { useForm } from 'react-hook-form';
import { LoginPageTypeEnum } from '@/web/support/user/login/constants';
import { postFindPassword } from '@/web/support/user/api';
import { useSendCode } from '@/web/support/user/hooks/useSendCode';
import { useToast } from '@fastgpt/web/hooks/useToast';
import { useSystemStore } from '@/web/common/system/useSystemStore';
import { useTranslation } from 'next-i18next';
import { useRequest } from '@fastgpt/web/hooks/useRequest';
import { checkPasswordRule } from '@fastgpt/global/common/string/password';
import type { LoginSuccessResponseType } from '@fastgpt/global/openapi/support/user/account/login/api';

interface Props {
  setPageType: Dispatch<`${LoginPageTypeEnum}`>;
  loginSuccess: (e: LoginSuccessResponseType) => void;
}

interface RegisterType {
  username: string;
  code: string;
  password: string;
  password2: string;
}

const RegisterForm = ({ setPageType, loginSuccess }: Props) => {
  const { toast } = useToast();
  const { t } = useTranslation();
  const { feConfigs } = useSystemStore();
  const {
    register,
    handleSubmit,
    getValues,
    watch,
    formState: { errors }
  } = useForm<RegisterType>({
    mode: 'onBlur'
  });
  const username = watch('username');

  const { SendCodeBox } = useSendCode({ type: 'findPassword' });

  const placeholder = feConfigs?.find_password_method
    ?.map((item) => {
      switch (item) {
        case 'email':
          return t('common:support.user.login.Email');
        case 'phone':
          return t('common:support.user.login.Phone number');
        default:
          return t('common:support.user.login.Username');
      }
    })
    .join('/');

  const { runAsync: onclickFindPassword, loading: requesting } = useRequest(
    async ({ username, code, password }: RegisterType) => {
      loginSuccess(
        await postFindPassword({
          username,
          code,
          password
        })
      );
      toast({
        status: 'success',
        title: t('user:password.retrieved')
      });
    },
    {
      refreshDeps: [loginSuccess, t, toast]
    }
  );
  const onSubmitErr = (err: Record<string, any>) => {
    const val = Object.values(err)[0];
    if (!val) return;
    if (val.message) {
      toast({
        status: 'warning',
        title: val.message,
        duration: 3000,
        isClosable: true
      });
    }
  };

  return (
    <>
      <Box
        fontWeight={'medium'}
        fontSize={'lg'}
        textAlign={'center'}
        color={'myGray.900'}
        data-testid="login-forget-password-form-box-1"
      >
        {t('user:password.retrieved_account', { account: feConfigs?.systemTitle })}
      </Box>
      <Box
        mt={9}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && !e.shiftKey && !requesting) {
            handleSubmit(onclickFindPassword, onSubmitErr)();
          }
        }}
        data-testid="login-forget-password-form-box-2"
      >
        <FormControl
          isInvalid={!!errors.username}
          data-testid="login-forget-password-form-form-control-1"
        >
          <Input
            bg={'myGray.50'}
            size={'lg'}
            placeholder={placeholder}
            {...register('username', {
              required: t('user:password.email_phone_void'),
              pattern: {
                value:
                  /(^1[3456789]\d{9}$)|(^[A-Za-z0-9]+([_\.][A-Za-z0-9]+)*@([A-Za-z0-9\-]+\.)+[A-Za-z]{2,6}$)/,
                message: t('user:password.email_phone_error')
              }
            })}
            data-testid="login-forget-password-form-input-el-1"
          ></Input>
        </FormControl>
        <FormControl
          mt={6}
          isInvalid={!!errors.code}
          display={'flex'}
          alignItems={'center'}
          position={'relative'}
          data-testid="login-forget-password-form-form-control-2"
        >
          <Input
            bg={'myGray.50'}
            size={'lg'}
            flex={1}
            maxLength={8}
            placeholder={t('user:password.verification_code')}
            {...register('code', {
              required: t('user:password.code_required')
            })}
            data-testid="login-forget-password-form-input-el-2"
          ></Input>
          <SendCodeBox
            username={username}
            data-testid="login-forget-password-form-sendcodebox-box-1"
          />
        </FormControl>
        <FormControl
          mt={6}
          isInvalid={!!errors.password}
          data-testid="login-forget-password-form-form-control-3"
        >
          <Input
            bg={'myGray.50'}
            type={'password'}
            size={'lg'}
            placeholder={t('login:password_tip')}
            {...register('password', {
              required: true,
              validate: (val) => {
                if (!checkPasswordRule(val)) {
                  return t('login:reset_password_tip');
                }
                return true;
              }
            })}
            data-testid="login-forget-password-form-input-el-3"
          ></Input>
        </FormControl>
        <FormControl
          mt={6}
          isInvalid={!!errors.password2}
          data-testid="login-forget-password-form-form-control-4"
        >
          <Input
            bg={'myGray.50'}
            type={'password'}
            size={'lg'}
            placeholder={t('user:password.confirm')}
            {...register('password2', {
              validate: (val) =>
                getValues('password') === val ? true : t('user:password.not_match')
            })}
            data-testid="login-forget-password-form-input-el-4"
          ></Input>
        </FormControl>

        <Button
          type="submit"
          mt={12}
          w={'100%'}
          size={['md', 'md']}
          rounded={['md', 'md']}
          h={[10, 10]}
          fontWeight={['medium', 'medium']}
          colorScheme="blue"
          isLoading={requesting}
          onClick={handleSubmit(onclickFindPassword, onSubmitErr)}
          data-testid="login-forget-password-form-submit-btn"
        >
          {t('user:password.retrieve')}
        </Button>
        <Box
          float={'right'}
          fontSize="mini"
          mt={3}
          fontWeight={'medium'}
          color={'primary.700'}
          cursor={'pointer'}
          _hover={{ textDecoration: 'underline' }}
          onClick={() => setPageType(LoginPageTypeEnum.passwordLogin)}
          data-testid="login-forget-password-form-box-3"
        >
          {t('user:password.to_login')}
        </Box>
      </Box>
    </>
  );
};

export default RegisterForm;
