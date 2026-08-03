import {
  Box,
  Button,
  Flex,
  ModalBody,
  useDisclosure,
  Switch,
  Textarea,
  HStack
} from '@chakra-ui/react';
import React, { useCallback, useEffect } from 'react';
import MyIcon from '@fastgpt/web/components/common/Icon';
import { useTranslation } from 'next-i18next';
import QuestionTip from '@fastgpt/web/components/common/MyTooltip/QuestionTip';
import MyTooltip from '@fastgpt/web/components/common/MyTooltip';
import { type AppScheduledTriggerConfigType } from '@fastgpt/global/core/app/type';
import MyModal from '@fastgpt/web/components/common/MyModal';
import TimezoneSelect from '@fastgpt/web/components/common/MySelect/TimezoneSelect';
import ScheduleTimeSelect, {
  cronString2Label,
  defaultCronString
} from '@fastgpt/web/components/common/MySelect/CronSelector';
import FormLabel from '@fastgpt/web/components/common/MyBox/FormLabel';

const ScheduledTriggerConfig = ({
  value,
  onChange
}: {
  value?: AppScheduledTriggerConfigType;
  onChange: (e?: AppScheduledTriggerConfigType) => void;
}) => {
  const { t } = useTranslation();
  const { isOpen, onOpen, onClose } = useDisclosure();

  const timezone = value?.timezone;
  const defaultPrompt = value?.defaultPrompt;
  const isOpenSchedule = value?.cronString !== '';

  const onUpdate = useCallback(
    ({
      cronString,
      timezone,
      defaultPrompt
    }: {
      cronString?: string;
      timezone?: string;
      defaultPrompt?: string;
    }) => {
      onChange({
        cronString: cronString ?? value?.cronString ?? '',
        timezone: timezone ?? value?.timezone ?? Intl.DateTimeFormat().resolvedOptions().timeZone,
        defaultPrompt: defaultPrompt ?? value?.defaultPrompt ?? ''
      });
    },
    [onChange, value]
  );

  useEffect(() => {
    if (!value?.timezone) {
      onUpdate({ timezone: Intl.DateTimeFormat().resolvedOptions().timeZone });
    }
  }, []);

  return (
    <>
      <Flex alignItems={'center'} data-testid="core-app-scheduled-trigger-config-flex-1">
        <MyIcon
          name={'core/app/schedulePlan'}
          w={'20px'}
          data-testid="core-app-scheduled-trigger-config-icon-1"
        />
        <HStack
          ml={2}
          flex={1}
          spacing={1}
          data-testid="core-app-scheduled-trigger-config-hstack-1"
        >
          <FormLabel
            color={'myGray.600'}
            data-testid="core-app-scheduled-trigger-config-form-label-1"
          >
            {t('common:core.app.Interval timer run')}
          </FormLabel>
          <QuestionTip
            label={t('common:core.app.Interval timer tip')}
            data-testid="core-app-scheduled-trigger-config-question-tip-1"
          />
        </HStack>
        <MyTooltip
          label={t('common:core.app.Config schedule plan')}
          data-testid="core-app-scheduled-trigger-config-tooltip-1"
        >
          <Button
            variant={'transparentBase'}
            iconSpacing={1}
            size={'sm'}
            mr={'-5px'}
            color={'myGray.600'}
            onClick={onOpen}
            data-testid="core-app-scheduled-trigger-config-open-btn"
          >
            {cronString2Label(value?.cronString ?? '', t)}
          </Button>
        </MyTooltip>
      </Flex>

      <MyModal
        isOpen={isOpen}
        onClose={onClose}
        iconSrc={'core/app/schedulePlan'}
        title={t('common:core.app.Interval timer config')}
        overflow={'unset'}
        data-testid="core-app-scheduled-trigger-config-modal-1"
      >
        <ModalBody data-testid="core-app-scheduled-trigger-config-modal-body-1">
          <Flex
            justifyContent={'space-between'}
            alignItems={'center'}
            data-testid="core-app-scheduled-trigger-config-flex-2"
          >
            <FormLabel
              flex={'0 0 80px'}
              data-testid="core-app-scheduled-trigger-config-form-label-2"
            >
              {t('common:core.app.schedule.Open schedule')}
            </FormLabel>
            <Switch
              isChecked={isOpenSchedule}
              onChange={(e) => {
                if (e.target.checked) {
                  onUpdate({ cronString: defaultCronString });
                } else {
                  onUpdate({ cronString: '' });
                }
              }}
              data-testid="core-app-scheduled-trigger-config-switch-1"
            />
          </Flex>
          {isOpenSchedule && (
            <>
              <Flex
                alignItems={'center'}
                mt={5}
                data-testid="core-app-scheduled-trigger-config-flex-3"
              >
                <FormLabel
                  flex={'0 0 80px'}
                  data-testid="core-app-scheduled-trigger-config-form-label-3"
                >
                  {t('app:execute_time')}
                </FormLabel>
                <Box flex={'1 0 0'} data-testid="core-app-scheduled-trigger-config-box-1">
                  <ScheduleTimeSelect
                    cronString={value?.cronString}
                    onChange={(e) => {
                      onUpdate({ cronString: e });
                    }}
                    data-testid="core-app-scheduled-trigger-config-scheduletimeselect-select-"
                  />
                </Box>
              </Flex>
              <Flex
                alignItems={'center'}
                mt={5}
                data-testid="core-app-scheduled-trigger-config-flex-4"
              >
                <FormLabel
                  flex={'0 0 80px'}
                  data-testid="core-app-scheduled-trigger-config-form-label-4"
                >
                  {t('app:time_zone')}
                </FormLabel>
                <Box flex={'1 0 0'} data-testid="core-app-scheduled-trigger-config-box-2">
                  <TimezoneSelect
                    value={timezone}
                    onChange={(e) => {
                      onUpdate({ timezone: e });
                    }}
                    data-testid="core-app-scheduled-trigger-config-timezoneselect-select-1"
                  />
                </Box>
              </Flex>
              <Box mt={5} data-testid="core-app-scheduled-trigger-config-box-3">
                <FormLabel mb={1} data-testid="core-app-scheduled-trigger-config-form-label-5">
                  {t('common:core.app.schedule.Default prompt')}
                </FormLabel>
                <Textarea
                  value={defaultPrompt}
                  rows={8}
                  bg={'myGray.50'}
                  placeholder={t('common:core.app.schedule.Default prompt placeholder')}
                  onChange={(e) => {
                    onUpdate({ defaultPrompt: e.target.value });
                  }}
                  data-testid="core-app-scheduled-trigger-config-textarea-1"
                />
              </Box>
            </>
          )}
        </ModalBody>
      </MyModal>
    </>
  );
};

export default React.memo(ScheduledTriggerConfig);
