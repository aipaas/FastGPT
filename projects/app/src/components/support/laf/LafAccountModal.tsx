import React, { useCallback } from 'react';
import { ModalBody, Box, Flex, Input, ModalFooter, Button, Link } from '@chakra-ui/react';
import MyModal from '@fastgpt/web/components/common/MyModal';
import { useTranslation } from 'next-i18next';
import { useForm } from 'react-hook-form';
import { useRequest } from '@fastgpt/web/hooks/useRequest';
import { useQuery } from '@tanstack/react-query';
import MySelect from '@fastgpt/web/components/common/MySelect';
import { useSystemStore } from '@/web/common/system/useSystemStore';
import { useToast } from '@fastgpt/web/hooks/useToast';
import { putUpdateTeam } from '@/web/support/user/team/api';
import { useUserStore } from '@/web/support/user/useUserStore';
import type { LafAccountType } from '@fastgpt/global/support/user/team/type';
import { postLafPat2Token, getLafApplications } from '@/web/support/laf/api';
import { getErrText } from '@fastgpt/global/common/error/utils';
import { getDocPath } from '@/web/common/system/doc';

const LafAccountModal = ({
  defaultData = {
    token: '',
    appid: '',
    pat: ''
  },
  onClose
}: {
  defaultData?: LafAccountType;
  onClose: () => void;
}) => {
  const { t } = useTranslation();
  const { register, handleSubmit, setValue, getValues, watch, reset } = useForm({
    defaultValues: {
      ...defaultData,
      pat: ''
    }
  });

  const lafToken = watch('token');
  const pat = watch('pat');
  const appid = watch('appid');

  const { feConfigs } = useSystemStore();
  const { toast } = useToast();
  const { userInfo, initUserInfo } = useUserStore();

  const onResetForm = useCallback(() => {
    reset({
      token: '',
      appid: '',
      pat: ''
    });
  }, [reset]);

  const { runAsync: authLafPat, loading: isPatLoading } = useRequest(
    async (pat) => {
      const token = await postLafPat2Token(pat);
      setValue('token', token);
    },
    {
      errorToast: t('common:plugin.Invalid Env')
    }
  );

  const { data: appListData = [] } = useQuery(
    ['appList', lafToken],
    () => {
      return getLafApplications(lafToken);
    },
    {
      enabled: !!lafToken,
      onSuccess: (data) => {
        if (!getValues('appid') && data.length > 0) {
          setValue('appid', data.filter((app) => app.state === 'Running')[0]?.appid);
        }
      },
      onError: (err) => {
        onResetForm();
        toast({
          title: getErrText(err, t('common:get_app_failed')),
          status: 'error'
        });
      }
    }
  );

  const { runAsync: onSubmit, loading: isUpdating } = useRequest(
    async (data: LafAccountType) => {
      if (!userInfo?.team.teamId) return;
      return putUpdateTeam({
        lafAccount: data
      });
    },
    {
      onSuccess() {
        initUserInfo();
        onClose();
      },
      successToast: t('common:update_success'),
      errorToast: t('common:update_failed')
    }
  );

  return (
    <MyModal
      isOpen
      iconSrc="support/account/laf"
      title={t('common:user.Laf Account Setting')}
      data-testid="support-laf-laf-account-modal-modal-1"
    >
      <ModalBody data-testid="support-laf-laf-account-modal-modal-body-1">
        <Box fontSize={'sm'} color={'myGray.500'} data-testid="support-laf-laf-account-modal-box-1">
          <Box data-testid="support-laf-laf-account-modal-box-2">
            {t('common:support.user.Laf account intro')}
          </Box>
          <Box textDecoration={'underline'} data-testid="support-laf-laf-account-modal-box-3">
            <Link
              href={getDocPath('/docs/introduction/guide/dashboard/workflow/laf/')}
              isExternal
              data-testid="support-laf-laf-account-modal-link-1"
            >
              {t('common:support.user.Laf account course')}
            </Link>
          </Box>
          <Box data-testid="support-laf-laf-account-modal-box-4">
            <Link
              textDecoration={'underline'}
              href={`${feConfigs.lafEnv}/`}
              isExternal
              data-testid="support-laf-laf-account-modal-link-2"
            >
              {t('common:support.user.Go laf env', {
                env: feConfigs.lafEnv?.split('//')[1]
              })}
            </Link>
          </Box>
        </Box>
        <Flex alignItems={'center'} mt={5} data-testid="support-laf-laf-account-modal-flex-1">
          <Box flex={'0 0 70px'} data-testid="support-laf-laf-account-modal-box-5">
            PAT:
          </Box>
          {!lafToken ? (
            <>
              <Input
                flex={'1 0 0'}
                size={'sm'}
                {...register('pat')}
                placeholder={t('common:plugin.Enter PAT')}
                data-testid="support-laf-laf-account-modal-input-el-1"
              />
              <Button
                ml={2}
                variant={'whitePrimary'}
                isDisabled={!pat}
                onClick={() => {
                  authLafPat(pat);
                }}
                isLoading={isPatLoading}
                data-testid="support-laf-laf-account-modal-btn-1"
              >
                {t('common:verification')}
              </Button>
            </>
          ) : (
            <Button
              variant={'whitePrimary'}
              onClick={() => {
                onResetForm();
                putUpdateTeam({
                  lafAccount: { token: '', appid: '', pat: '' }
                });
              }}
              data-testid="support-laf-laf-account-modal-btn-2"
            >
              {t('common:has_verification')}
            </Button>
          )}
        </Flex>
        {!!lafToken && (
          <Flex alignItems={'center'} mt={5} data-testid="support-laf-laf-account-modal-flex-2">
            <Box flex={'0 0 70px'} data-testid="support-laf-laf-account-modal-box-6">
              {t('common:plugin.Currentapp')}
            </Box>
            <MySelect
              minW={'200px'}
              list={
                appListData
                  .filter((app) => app.state === 'Running')
                  .map((app) => ({
                    label: `${app.name}`,
                    value: app.appid
                  })) || []
              }
              placeholder={t('common:plugin.App')}
              value={watch('appid')}
              onChange={(e) => {
                setValue('appid', e);
              }}
              {...(register('appid'), { required: true })}
              data-testid="support-laf-laf-account-modal-select-1"
            />
          </Flex>
        )}
      </ModalBody>
      <ModalFooter data-testid="support-laf-laf-account-modal-modal-footer-1">
        <Button
          variant={'whiteBase'}
          onClick={() => {
            initUserInfo();
            onClose();
          }}
          data-testid="support-laf-laf-account-modal-btn-3"
        >
          {t('common:Close')}
        </Button>
        {appid && (
          <Button
            ml={3}
            isLoading={isUpdating}
            onClick={handleSubmit((data) => onSubmit(data))}
            data-testid="support-laf-laf-account-modal-submit-btn"
          >
            {t('common:Update')}
          </Button>
        )}
      </ModalFooter>
    </MyModal>
  );
};

export default LafAccountModal;
