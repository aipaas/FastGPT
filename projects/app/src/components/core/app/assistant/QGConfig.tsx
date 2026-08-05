import { Box, Flex, Switch } from '@chakra-ui/react';

import React from 'react';
import { useTranslation } from 'next-i18next';
import type { AppQGConfigType } from '@fastgpt/global/core/app/type';
import { defaultQGConfig } from '@fastgpt/global/core/app/constants';
import ChatFunctionTip from '../Tip';
import FormLabel from '@fastgpt/web/components/common/MyBox/FormLabel';

// question generator config
const QGConfig = ({
  value = defaultQGConfig,
  onChange
}: {
  value?: AppQGConfigType;
  onChange: (e: AppQGConfigType) => void;
}) => {
  const { t } = useTranslation();

  const isOpenQG = value.open;

  return (
    <Flex data-testid="core-app-assistant-qgconfig-flex-1">
      <Flex minW={'120px'} alignItems={'center'} data-testid="core-app-assistant-qgconfig-flex-2">
        <FormLabel
          fontSize={'12px'}
          color={'myGray.900'}
          data-testid="core-app-assistant-qgconfig-form-label-1"
        >
          {t('common:core.app.Question Guide')}
        </FormLabel>
      </Flex>
      <Switch
        isChecked={isOpenQG}
        onChange={(e) => {
          onChange({
            ...value,
            open: e.target.checked
          });
        }}
        data-testid="core-app-assistant-qgconfig-switch-1"
      />
    </Flex>
  );
};

export default QGConfig;
