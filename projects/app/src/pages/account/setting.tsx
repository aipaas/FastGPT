'use client';
import { Box, Card, Flex } from '@chakra-ui/react';
import React, { useCallback } from 'react';
import MyIcon from '@fastgpt/web/components/common/Icon';
import { useTranslation } from 'next-i18next';
import { useUserStore } from '@/web/support/user/useUserStore';
import { type UserType } from '@fastgpt/global/support/user/type';
import { useToast } from '@fastgpt/web/hooks/useToast';
import { useForm } from 'react-hook-form';
import { type UserUpdateParams } from '@/types/user';
import TimezoneSelect from '@fastgpt/web/components/common/MySelect/TimezoneSelect';
import I18nLngSelector from '@/components/Select/I18nLngSelector';
import AccountContainer from '@/pageComponents/account/AccountContainer';
import { serviceSideProps } from '@/web/common/i18n/utils';

const Individuation = () => {
  const { t } = useTranslation();
  const { userInfo, updateUserInfo } = useUserStore();
  const { toast } = useToast();

  const { reset } = useForm<UserUpdateParams>({
    defaultValues: userInfo!
  });

  const onclickSave = useCallback(
    async (data: UserType) => {
      await updateUserInfo({
        timezone: data.timezone
      });
      reset(data);
      toast({
        title: t('account_setting:update_data_success'),
        status: 'success'
      });
    },
    [reset, t, toast, updateUserInfo]
  );

  return (
    <AccountContainer data-testid="account-setting-accountcontainer-container-1">
      <Box py={[3, '28px']} px={['5vw', '64px']} data-testid="account-setting-box-1">
        <Flex
          alignItems={'center'}
          fontSize={'16px'}
          color={'myGray.900'}
          data-testid="account-setting-flex-1"
        >
          <MyIcon
            mr={2}
            name={'common/settingLight'}
            w={'20px'}
            data-testid="account-setting-icon-1"
          />
          {t('common:Setting')}
        </Flex>

        <Card mt={6} px={[3, 10]} py={[3, 7]} fontSize={'sm'} data-testid="account-setting-card-1">
          <Flex alignItems={'center'} w={['85%', '350px']} data-testid="account-setting-flex-2">
            <Box flex={'0 0 80px'} data-testid="account-setting-box-2">
              {t('account_setting:language')}:&nbsp;
            </Box>
            <Box flex={'1 0 0'} data-testid="account-setting-box-3">
              <I18nLngSelector data-testid="account-setting-i18nlngselector-select-1" />
            </Box>
          </Flex>
          <Flex
            mt={6}
            alignItems={'center'}
            w={['85%', '350px']}
            data-testid="account-setting-flex-3"
          >
            <Box flex={'0 0 80px'} data-testid="account-setting-box-4">
              {t('account_setting:timezone')}:&nbsp;
            </Box>
            <TimezoneSelect
              value={userInfo?.timezone}
              onChange={(e) => {
                if (!userInfo) return;
                onclickSave({ ...userInfo, timezone: e });
              }}
              data-testid="account-setting-timezoneselect-select-1"
            />
          </Flex>
        </Card>
      </Box>
    </AccountContainer>
  );
};

export async function getServerSideProps(content: any) {
  return {
    props: {
      ...(await serviceSideProps(content, ['account', 'account_setting']))
    }
  };
}

export default Individuation;
