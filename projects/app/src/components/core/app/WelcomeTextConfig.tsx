import { Box, Flex, type TextareaProps } from '@chakra-ui/react';
import React from 'react';
import MyIcon from '@fastgpt/web/components/common/Icon';
import ChatFunctionTip from './Tip';
import MyTextarea from '@/components/common/Textarea/MyTextarea';
import { useTranslation } from 'next-i18next';
import FormLabel from '@fastgpt/web/components/common/MyBox/FormLabel';

const WelcomeTextConfig = (props: TextareaProps) => {
  const { t } = useTranslation();

  return (
    <>
      <Flex alignItems={'center'} data-testid="core-app-welcome-text-config-flex-1">
        <MyIcon
          name={'core/app/simpleMode/chat'}
          w={'20px'}
          data-testid="core-app-welcome-text-config-icon-1"
        />
        <FormLabel ml={2} data-testid="core-app-welcome-text-config-form-label-1">
          {t('common:core.app.Welcome Text')}
        </FormLabel>
        <ChatFunctionTip
          type={'welcome'}
          data-testid="core-app-welcome-text-config-chatfunctiontip-el-1"
        />
      </Flex>
      <MyTextarea
        className="nowheel"
        iconSrc={'core/app/simpleMode/chat'}
        title={t('common:core.app.Welcome Text')}
        mt={1.5}
        rows={6}
        fontSize={'sm'}
        bg={'myGray.50'}
        minW={['auto', '384px']}
        placeholder={t('common:core.app.tip.welcomeTextTip')}
        autoHeight
        minH={100}
        maxH={200}
        {...props}
        data-testid="core-app-welcome-text-config-mytextarea-el-1"
      />
    </>
  );
};

export default React.memo(WelcomeTextConfig);
