import { Box, HStack, type StackProps } from '@chakra-ui/react';
import React from 'react';
import MyIcon from '@fastgpt/web/components/common/Icon';
import { useTranslation } from 'next-i18next';

const VariableTip = (props: StackProps) => {
  const { t } = useTranslation();
  return (
    <HStack
      fontSize={'11px'}
      spacing={1}
      {...props}
      data-testid="common-textarea-my-textarea-variable-tip-hstack-1"
    >
      <MyIcon
        name={'common/info'}
        w={'0.8rem'}
        data-testid="common-textarea-my-textarea-variable-tip-icon-1"
      />
      <Box data-testid="common-textarea-my-textarea-variable-tip-box-1">
        {t('common:textarea_variable_picker_tip')}
      </Box>
    </HStack>
  );
};

export default VariableTip;
