'use client';
import React from 'react';
import ApiKeyTable from '@/components/support/apikey/Table';
import { useTranslation } from 'next-i18next';
import { Box } from '@chakra-ui/react';
import AccountContainer, { TabEnum } from '@/pageComponents/account/AccountContainer';
import { serviceSideProps } from '@/web/common/i18n/utils';

const ApiKey = () => {
  const { t } = useTranslation();
  return (
    <AccountContainer data-testid="account-apikey-accountcontainer-container-1">
      <Box px={[4, 8]} py={[4, 6]} data-testid="account-apikey-box-1">
        <ApiKeyTable
          tips={t('account_apikey:key_tips')}
          data-testid="account-apikey-apikeytable-tab-1"
        ></ApiKeyTable>
      </Box>
    </AccountContainer>
  );
};

export async function getServerSideProps(content: any) {
  return {
    props: {
      ...(await serviceSideProps(content, ['account_apikey', 'account', 'publish', 'workflow']))
    }
  };
}

export default ApiKey;
