import { getDocPath } from '@/web/common/system/doc';
import { useSystemStore } from '@/web/common/system/useSystemStore';
import { Box, Flex, Link } from '@chakra-ui/react';
import React from 'react';
import { Trans } from 'next-i18next';

const PolicyTip = ({ isCenter }: { isCenter: boolean }) => {
  const { feConfigs } = useSystemStore();

  if (feConfigs?.showProtocol === false) return null;

  return (
    <>
      {feConfigs?.docUrl && (
        <Box
          display={isCenter ? 'block' : 'flex'}
          textAlign={isCenter ? 'center' : 'left'}
          mt={7}
          fontSize={'mini'}
          color={'myGray.400'}
          whiteSpace={'pre-wrap'}
          data-testid="login-login-form-policy-tip-box-1"
        >
          <Trans
            i18nKey="login:policy_tip"
            components={{
              div: (
                <Flex justifyContent={'center'} data-testid="login-login-form-policy-tip-flex-1" />
              ),
              termsLink: (
                <Link
                  href={feConfigs?.serviceProtocol || getDocPath('/docs/introduction/cloud/terms/')}
                  target={'_blank'}
                  color={'primary.700'}
                  data-testid="login-login-form-policy-tip-link-1"
                />
              ),
              privacyLink: (
                <Link
                  href={
                    feConfigs?.privacyProtocol || getDocPath('/docs/introduction/cloud/privacy/')
                  }
                  target={'_blank'}
                  color={'primary.700'}
                  data-testid="login-login-form-policy-tip-link-2"
                />
              )
            }}
          />
        </Box>
      )}
    </>
  );
};

export default PolicyTip;
