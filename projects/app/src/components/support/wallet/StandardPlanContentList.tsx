import { useSystemStore } from '@/web/common/system/useSystemStore';
import type { StandardSubLevelEnum } from '@fastgpt/global/support/wallet/sub/constants';
import { SubModeEnum } from '@fastgpt/global/support/wallet/sub/constants';
import React, { useMemo } from 'react';
import { standardSubLevelMap } from '@fastgpt/global/support/wallet/sub/constants';
import { Box, Flex, Grid, Text } from '@chakra-ui/react';
import MyIcon from '@fastgpt/web/components/common/Icon';
import { useTranslation } from 'next-i18next';
import QuestionTip from '@fastgpt/web/components/common/MyTooltip/QuestionTip';
import dynamic from 'next/dynamic';
import Markdown from '@/components/Markdown';
import MyPopover from '@fastgpt/web/components/common/MyPopover';
import { useUserStore } from '@/web/support/user/useUserStore';
import { formatFileSize } from '@fastgpt/global/common/file/tools';
import type { TeamPlanStandardType } from '@fastgpt/global/support/wallet/sub/type';

const ModelPriceModal = dynamic(() =>
  import('@/components/core/ai/ModelTable').then((mod) => mod.ModelPriceModal)
);

const StandardPlanContentList = ({
  level,
  mode,
  standplan
}: {
  level: `${StandardSubLevelEnum}`;
  mode: `${SubModeEnum}`;
  standplan?: TeamPlanStandardType;
}) => {
  const { t } = useTranslation();

  const { subPlans, feConfigs } = useSystemStore();
  const { userInfo } = useUserStore();

  const planContent = useMemo(() => {
    const isWecomTeam = !!userInfo?.team?.isWecomTeam;
    const formatMode = isWecomTeam ? SubModeEnum.year : mode;

    // For wecom teams, free plan should use basic plan config
    const effectiveLevel = isWecomTeam && level === 'free' ? 'basic' : level;
    const plan = subPlans?.standard?.[effectiveLevel];

    if (!plan) return;
    // For wecom free plan (trial), use WecomFreePlan constants

    return {
      price: plan.price * (formatMode === SubModeEnum.month ? 1 : 10),
      level: level as `${StandardSubLevelEnum}`,
      ...standardSubLevelMap[level as `${StandardSubLevelEnum}`],
      annualBonusPoints:
        formatMode === SubModeEnum.month
          ? 0
          : standplan?.annualBonusPoints ?? plan.annualBonusPoints,
      totalPoints:
        standplan?.totalPoints ??
        (isWecomTeam
          ? plan.wecom?.points ?? 2000
          : plan.totalPoints * (formatMode === SubModeEnum.month ? 1 : 12)),
      requestsPerMinute: standplan?.requestsPerMinute ?? plan.requestsPerMinute,
      maxTeamMember: standplan?.maxTeamMember ?? plan.maxTeamMember,
      maxAppAmount: standplan?.maxAppAmount ?? plan.maxAppAmount,
      maxDatasetAmount: standplan?.maxDatasetAmount ?? plan.maxDatasetAmount,
      maxDatasetSize: standplan?.maxDatasetSize ?? plan.maxDatasetSize,
      websiteSyncPerDataset: standplan?.websiteSyncPerDataset ?? plan.websiteSyncPerDataset,
      chatHistoryStoreDuration:
        standplan?.chatHistoryStoreDuration ?? plan.chatHistoryStoreDuration,
      auditLogStoreDuration: standplan?.auditLogStoreDuration ?? plan.auditLogStoreDuration,
      appRegistrationCount: standplan?.appRegistrationCount ?? plan.appRegistrationCount,
      ticketResponseTime: standplan?.ticketResponseTime ?? plan.ticketResponseTime,
      customDomain: standplan?.customDomain ?? plan.customDomain,
      maxUploadFileSize: formatFileSize(
        (standplan?.maxUploadFileSize || plan.maxUploadFileSize || feConfigs.uploadFileMaxSize) *
          1024 ** 2
      ),
      maxUploadFileCount:
        standplan?.maxUploadFileCount || plan.maxUploadFileCount || feConfigs.uploadFileMaxAmount,
      enableSandbox: standplan?.enableSandbox ?? plan.enableSandbox
    };
  }, [
    subPlans?.standard,
    level,
    mode,
    userInfo?.team?.isWecomTeam,
    standplan?.totalPoints,
    standplan?.annualBonusPoints,
    standplan?.requestsPerMinute,
    standplan?.maxTeamMember,
    standplan?.maxAppAmount,
    standplan?.maxDatasetAmount,
    standplan?.maxDatasetSize,
    standplan?.websiteSyncPerDataset,
    standplan?.chatHistoryStoreDuration,
    standplan?.auditLogStoreDuration,
    standplan?.appRegistrationCount,
    standplan?.ticketResponseTime,
    standplan?.customDomain,
    standplan?.maxUploadFileSize,
    standplan?.maxUploadFileCount,
    standplan?.enableSandbox,
    feConfigs?.uploadFileMaxSize,
    feConfigs?.uploadFileMaxAmount
  ]);

  return planContent ? (
    <Grid
      gap={4}
      fontSize={'sm'}
      fontWeight={500}
      data-testid="support-wallet-standard-plan-content-list-grid-1"
    >
      <Flex alignItems={'center'} data-testid="support-wallet-standard-plan-content-list-flex-1">
        <MyIcon
          name={'price/right'}
          w={'16px'}
          mr={3}
          color={planContent.annualBonusPoints ? '#BB182C' : 'primary.600'}
          data-testid="support-wallet-standard-plan-content-list-icon-1"
        />
        <Flex alignItems={'center'} data-testid="support-wallet-standard-plan-content-list-flex-2">
          {planContent.annualBonusPoints ? (
            <>
              <Text
                fontWeight={'bold'}
                color={'myGray.600'}
                textDecoration={'line-through'}
                mr={1}
                data-testid="support-wallet-standard-plan-content-list-text-1"
              >
                {planContent.totalPoints}
              </Text>
              <Text
                fontWeight={'bold'}
                color={'#DF531E'}
                data-testid="support-wallet-standard-plan-content-list-text-2"
              >
                {planContent.totalPoints + planContent.annualBonusPoints}
              </Text>
              <Text
                color={'myGray.600'}
                ml={1}
                data-testid="support-wallet-standard-plan-content-list-text-3"
              >
                {t('common:support.wallet.subscription.point')}
              </Text>
            </>
          ) : (
            <Box
              fontWeight={'bold'}
              color={'myGray.600'}
              display={'flex'}
              data-testid="support-wallet-standard-plan-content-list-box-1"
            >
              <Text data-testid="support-wallet-standard-plan-content-list-text-4">
                {planContent.totalPoints}
              </Text>
              <Text ml={1} data-testid="support-wallet-standard-plan-content-list-text-5">
                {t('common:support.wallet.subscription.point')}
              </Text>
            </Box>
          )}
          <ModelPriceModal data-testid="support-wallet-standard-plan-content-list-modelpricemodal-mo">
            {({ onOpen }) => (
              <QuestionTip
                ml={1}
                label={t('common:aipoint_desc')}
                pointerEvents={'auto'}
                onClick={onOpen}
                data-testid="support-wallet-standard-plan-content-list-question-tip-1"
              />
            )}
          </ModelPriceModal>
        </Flex>
      </Flex>
      <Flex alignItems={'center'} data-testid="support-wallet-standard-plan-content-list-flex-3">
        <MyIcon
          name={'price/right'}
          w={'16px'}
          mr={3}
          color={'primary.600'}
          data-testid="support-wallet-standard-plan-content-list-icon-2"
        />
        <Box
          fontWeight={'bold'}
          color={'myGray.600'}
          data-testid="support-wallet-standard-plan-content-list-box-2"
        >
          {t('common:n_dataset_size', {
            amount: planContent.maxDatasetSize
          })}
        </Box>
      </Flex>
      <Flex alignItems={'center'} data-testid="support-wallet-standard-plan-content-list-flex-4">
        <MyIcon
          name={'price/right'}
          w={'16px'}
          mr={3}
          color={'primary.600'}
          data-testid="support-wallet-standard-plan-content-list-icon-3"
        />
        <Box color={'myGray.600'} data-testid="support-wallet-standard-plan-content-list-box-3">
          {t('common:n_team_members', {
            amount: planContent.maxTeamMember
          })}
        </Box>
      </Flex>
      <Flex alignItems={'center'} data-testid="support-wallet-standard-plan-content-list-flex-5">
        <MyIcon
          name={'price/right'}
          w={'16px'}
          mr={3}
          color={'primary.600'}
          data-testid="support-wallet-standard-plan-content-list-icon-4"
        />
        <Box color={'myGray.600'} data-testid="support-wallet-standard-plan-content-list-box-4">
          {t('common:n_agent_amount', {
            amount: planContent.maxAppAmount
          })}
        </Box>
      </Flex>
      <Flex alignItems={'center'} data-testid="support-wallet-standard-plan-content-list-flex-6">
        <MyIcon
          name={'price/right'}
          w={'16px'}
          mr={3}
          color={'primary.600'}
          data-testid="support-wallet-standard-plan-content-list-icon-5"
        />
        <Box color={'myGray.600'} data-testid="support-wallet-standard-plan-content-list-box-5">
          {t('common:n_dataset_amount', {
            amount: planContent.maxDatasetAmount
          })}
        </Box>
      </Flex>
      <Flex alignItems={'center'} data-testid="support-wallet-standard-plan-content-list-flex-7">
        <MyIcon
          name={'price/right'}
          w={'16px'}
          mr={3}
          color={'primary.600'}
          data-testid="support-wallet-standard-plan-content-list-icon-6"
        />
        <Box color={'myGray.600'} data-testid="support-wallet-standard-plan-content-list-box-6">
          {t('common:n_chat_records_retain', {
            amount: planContent.chatHistoryStoreDuration
          })}
        </Box>
      </Flex>
      {!!planContent.auditLogStoreDuration && (
        <Flex alignItems={'center'} data-testid="support-wallet-standard-plan-content-list-flex-8">
          <MyIcon
            name={'price/right'}
            w={'16px'}
            mr={3}
            color={'primary.600'}
            data-testid="support-wallet-standard-plan-content-list-icon-7"
          />
          <Box color={'myGray.600'} data-testid="support-wallet-standard-plan-content-list-box-7">
            {t('common:n_team_audit_day', {
              amount: planContent.auditLogStoreDuration
            })}
          </Box>
        </Flex>
      )}
      <Flex alignItems={'center'} data-testid="support-wallet-standard-plan-content-list-flex-9">
        <MyIcon
          name={'price/right'}
          w={'16px'}
          mr={3}
          color={'primary.600'}
          data-testid="support-wallet-standard-plan-content-list-icon-8"
        />
        <Box color={'myGray.600'} data-testid="support-wallet-standard-plan-content-list-box-8">
          {t('common:n_team_qpm', {
            amount: planContent.requestsPerMinute
          })}
        </Box>
        <QuestionTip
          ml={1}
          label={t('common:qpm_desc')}
          data-testid="support-wallet-standard-plan-content-list-question-tip-2"
        />
      </Flex>
      {!!planContent.websiteSyncPerDataset && (
        <Flex alignItems={'center'} data-testid="support-wallet-standard-plan-content-list-flex-10">
          <MyIcon
            name={'price/right'}
            w={'16px'}
            mr={3}
            color={'primary.600'}
            data-testid="support-wallet-standard-plan-content-list-icon-9"
          />
          <Box
            fontWeight={'bold'}
            color={'myGray.600'}
            data-testid="support-wallet-standard-plan-content-list-box-9"
          >
            {t('common:n_website_sync_max_pages', {
              amount: planContent.websiteSyncPerDataset
            })}
          </Box>
        </Flex>
      )}
      <Flex alignItems={'center'} data-testid="support-wallet-standard-plan-content-list-flex-11">
        <MyIcon
          name={'price/right'}
          w={'16px'}
          mr={3}
          color={'primary.600'}
          data-testid="support-wallet-standard-plan-content-list-icon-10"
        />
        <Box color={'myGray.600'} data-testid="support-wallet-standard-plan-content-list-box-10">
          {planContent.ticketResponseTime
            ? t('common:worker_order_support_time', {
                amount: planContent.ticketResponseTime
              })
            : t('common:community_support')}
        </Box>
        {subPlans?.communitySupportTip && !planContent.ticketResponseTime && (
          <MyPopover
            trigger="hover"
            placement="bottom"
            offset={[0, 10]}
            Trigger={
              <Flex
                alignItems={'center'}
                data-testid="support-wallet-standard-plan-content-list-flex-12"
              >
                <MyIcon
                  name={'help' as any}
                  w={'16px'}
                  color={'myGray.500'}
                  ml={1}
                  data-testid="support-wallet-standard-plan-content-list-icon-11"
                />
              </Flex>
            }
          >
            {({ onClose }) => (
              <Box
                maxW="300px"
                p={3}
                data-testid="support-wallet-standard-plan-content-list-box-11"
              >
                <Markdown
                  source={subPlans.communitySupportTip}
                  data-testid="support-wallet-standard-plan-content-list-markdown-1"
                />
              </Box>
            )}
          </MyPopover>
        )}
      </Flex>
      {!!planContent.appRegistrationCount && (
        <Flex alignItems={'center'} data-testid="support-wallet-standard-plan-content-list-flex-13">
          <MyIcon
            name={'price/right'}
            w={'16px'}
            mr={3}
            color={'primary.600'}
            data-testid="support-wallet-standard-plan-content-list-icon-12"
          />
          <Box color={'myGray.600'} data-testid="support-wallet-standard-plan-content-list-box-12">
            {t('common:n_app_registration_amount', {
              amount: planContent.appRegistrationCount
            })}
          </Box>
        </Flex>
      )}
      {planContent.customDomain !== undefined && (
        <Flex alignItems={'center'} data-testid="support-wallet-standard-plan-content-list-flex-14">
          <MyIcon
            name={'price/right'}
            w={'16px'}
            mr={3}
            color={'primary.600'}
            data-testid="support-wallet-standard-plan-content-list-icon-13"
          />
          <Box color={'myGray.600'} data-testid="support-wallet-standard-plan-content-list-box-13">
            {t('common:n_custom_domain_amount', {
              amount: planContent.customDomain
            })}
          </Box>
          <QuestionTip
            ml={1}
            label={t('common:n_custom_domain_amount_tip')}
            data-testid="support-wallet-standard-plan-content-list-question-tip-3"
          />
        </Flex>
      )}
      <Flex alignItems={'center'} data-testid="support-wallet-standard-plan-content-list-flex-15">
        <MyIcon
          name={'price/right'}
          w={'16px'}
          mr={3}
          color={'primary.600'}
          data-testid="support-wallet-standard-plan-content-list-icon-14"
        />
        <Box color={'myGray.600'} data-testid="support-wallet-standard-plan-content-list-box-14">
          {t('common:n_max_upload_file_limit', {
            count: planContent.maxUploadFileCount,
            size: planContent.maxUploadFileSize
          })}
        </Box>
      </Flex>
      {planContent.enableSandbox && (
        <Flex alignItems={'center'} data-testid="support-wallet-standard-plan-content-list-flex-16">
          <MyIcon
            name={'price/right'}
            w={'16px'}
            mr={3}
            color={'primary.600'}
            data-testid="support-wallet-standard-plan-content-list-icon-15"
          />
          <Box color={'myGray.600'} data-testid="support-wallet-standard-plan-content-list-box-15">
            {t('common:enable_sandbox')}
          </Box>
        </Flex>
      )}
    </Grid>
  ) : null;
};

export default StandardPlanContentList;
