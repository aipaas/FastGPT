'use client';
import React, { useCallback, useMemo } from 'react';
import {
  Box,
  Flex,
  Button,
  useDisclosure,
  useTheme,
  Input,
  Link,
  Grid,
  type BoxProps
} from '@chakra-ui/react';
import { useForm } from 'react-hook-form';
import { type UserUpdateParams } from '@/types/user';
import { useToast } from '@fastgpt/web/hooks/useToast';
import { useUserStore } from '@/web/support/user/useUserStore';
import type { UserType } from '@fastgpt/global/support/user/type';
import dynamic from 'next/dynamic';
import { useSystemStore } from '@/web/common/system/useSystemStore';
import { useTranslation } from 'next-i18next';
import Avatar from '@fastgpt/web/components/common/Avatar';
import MyIcon from '@fastgpt/web/components/common/Icon';
import MyTooltip from '@fastgpt/web/components/common/MyTooltip';
import { formatStorePrice2Read } from '@fastgpt/global/support/wallet/usage/tools';
import { putUpdateMemberName } from '@/web/support/user/team/api';
import { getDocPath } from '@/web/common/system/doc';
import {
  StandardSubLevelEnum,
  standardSubLevelMap
} from '@fastgpt/global/support/wallet/sub/constants';
import { formatTime2YMD } from '@fastgpt/global/common/string/time';
import { getExtraPlanCardRoute } from '@/web/support/wallet/sub/constants';
import StandardPlanContentList from '@/components/support/wallet/StandardPlanContentList';
import QuestionTip from '@fastgpt/web/components/common/MyTooltip/QuestionTip';
import { useSystem } from '@fastgpt/web/hooks/useSystem';
import { getWebReqUrl } from '@fastgpt/web/common/system/utils';
import AccountContainer from '@/pageComponents/account/AccountContainer';
import { serviceSideProps } from '@/web/common/i18n/utils';
import { useRouter } from 'next/router';
import TeamSelector from '@/pageComponents/account/TeamSelector';
import { getWorkorderURL } from '@/web/common/workorder/api';
import { useRequest } from '@fastgpt/web/hooks/useRequest';
import { useMount } from 'ahooks';
import MyDivider from '@fastgpt/web/components/common/MyDivider';
import { useUploadAvatar } from '@fastgpt/web/common/file/hooks/useUploadAvatar';
import { getUploadAvatarPresignedUrl } from '@/web/common/file/api';
import { TeamErrEnum } from '@fastgpt/global/common/error/code/team';

const RedeemCouponModal = dynamic(() => import('@/pageComponents/account/info/RedeemCouponModal'), {
  ssr: false
});
const DiscountCouponsModal = dynamic(
  () => import('@/pageComponents/account/info/DiscountCouponsModal'),
  { ssr: false }
);
const StandDetailModal = dynamic(
  () => import('@/pageComponents/account/info/standardDetailModal'),
  { ssr: false }
);
const ConversionModal = dynamic(() => import('@/pageComponents/account/info/ConversionModal'));
const UpdatePswModal = dynamic(() => import('@/pageComponents/account/info/UpdatePswModal'));
const UpdateContact = dynamic(() => import('@/components/support/user/inform/UpdateContactModal'));
const CommunityModal = dynamic(() => import('@/components/CommunityModal'));

const ModelPriceModal = dynamic(() =>
  import('@/components/core/ai/ModelTable').then((mod) => mod.ModelPriceModal)
);

const Info = () => {
  const { isPc } = useSystem();
  const { teamPlanStatus, initUserInfo } = useUserStore();
  const standardPlan = teamPlanStatus?.standard;
  const { isOpen: isOpenContact, onClose: onCloseContact, onOpen: onOpenContact } = useDisclosure();

  useMount(() => {
    initUserInfo();
  });

  return (
    <AccountContainer data-testid="account-info-index-accountcontainer-container-1">
      <Box py={[3, '28px']} px={[5, 10]} mx={'auto'} data-testid="account-info-index-box-1">
        {isPc ? (
          <Flex justifyContent={'center'} maxW={'1080px'} data-testid="account-info-index-flex-1">
            <Box flex={'0 0 330px'} data-testid="account-info-index-box-2">
              <MyInfo onOpenContact={onOpenContact} data-testid="account-info-index-myinfo-el-1" />
              <Box mt={6} data-testid="account-info-index-box-3">
                <Other onOpenContact={onOpenContact} data-testid="account-info-index-other-el-1" />
              </Box>
            </Box>
            {!!standardPlan && (
              <Box ml={'45px'} flex={'1'} maxW={'600px'} data-testid="account-info-index-box-4">
                <PlanUsage data-testid="account-info-index-planusage-el-1" />
              </Box>
            )}
          </Flex>
        ) : (
          <>
            <MyInfo onOpenContact={onOpenContact} data-testid="account-info-index-myinfo-el-2" />
            {standardPlan && <PlanUsage data-testid="account-info-index-planusage-el-2" />}
            <Other onOpenContact={onOpenContact} data-testid="account-info-index-other-el-2" />
          </>
        )}
      </Box>
      {isOpenContact && (
        <CommunityModal
          onClose={onCloseContact}
          data-testid="account-info-index-communitymodal-modal-1"
        />
      )}
    </AccountContainer>
  );
};

export async function getServerSideProps(content: any) {
  return {
    props: {
      ...(await serviceSideProps(content, [
        'account',
        'account_info',
        'user',
        'account_model',
        'login',
        'chat'
      ]))
    }
  };
}

export default React.memo(Info);

const MyInfo = ({ onOpenContact }: { onOpenContact: () => void }) => {
  const theme = useTheme();
  const { feConfigs } = useSystemStore();
  const { t } = useTranslation();
  const { userInfo, updateUserInfo, teamPlanStatus, initUserInfo } = useUserStore();
  const { reset } = useForm<UserUpdateParams>({
    defaultValues: userInfo as UserType
  });
  const standardPlan = teamPlanStatus?.standard;
  const { isPc } = useSystem();
  const { toast } = useToast();

  const {
    isOpen: isOpenConversionModal,
    onClose: onCloseConversionModal,
    onOpen: onOpenConversionModal
  } = useDisclosure();
  const {
    isOpen: isOpenUpdatePsw,
    onClose: onCloseUpdatePsw,
    onOpen: onOpenUpdatePsw
  } = useDisclosure();
  const {
    isOpen: isOpenUpdateContact,
    onClose: onCloseUpdateContact,
    onOpen: onOpenUpdateContact
  } = useDisclosure();

  const onClickSave = useCallback(
    async (data: UserType) => {
      await updateUserInfo({
        avatar: data.avatar,
        timezone: data.timezone
      });
      reset(data);
      toast({
        title: t('account_info:update_success_tip'),
        status: 'success'
      });
    },
    [reset, t, toast, updateUserInfo]
  );

  const afterUploadAvatar = useCallback(
    (avatar: string) => {
      if (!userInfo) return;
      onClickSave({ ...userInfo, avatar });
    },
    [onClickSave, userInfo]
  );
  const { Component: AvatarUploader, handleFileSelectorOpen } = useUploadAvatar(
    getUploadAvatarPresignedUrl,
    {
      onSuccess: afterUploadAvatar
    }
  );

  const labelStyles: BoxProps = {
    flex: '0 0 80px',
    color: 'var(--light-general-on-surface-lowest, var(--Gray-Modern-500, #667085))',
    fontFamily: '"PingFang SC"',
    fontSize: '14px',
    fontStyle: 'normal',
    fontWeight: 400,
    lineHeight: '20px',
    letterSpacing: '0.25px'
  };

  const titleStyles: BoxProps = {
    color: 'myGray.900',
    fontFamily: '"PingFang SC"',
    fontSize: '16px',
    fontStyle: 'normal',
    lineHeight: '24px',
    letterSpacing: '0.15px'
  };

  const isSyncMember = feConfigs.register_method?.includes('sync');
  return (
    <Box data-testid="account-info-index-box-5">
      {/* user info */}
      {isPc && (
        <Flex
          alignItems={'center'}
          h={'30px'}
          {...titleStyles}
          data-testid="account-info-index-flex-2"
        >
          <MyIcon
            mr={2}
            name={'core/dataset/fileCollection'}
            w={'1.25rem'}
            data-testid="account-info-index-icon-1"
          />
          {t('account_info:general_info')}
        </Flex>
      )}

      <Box mt={[0, 6]} fontSize={'sm'} data-testid="account-info-index-box-6">
        <Flex alignItems={'center'} data-testid="account-info-index-flex-3">
          <Box {...labelStyles} data-testid="account-info-index-box-7">
            {t('account_info:user_account')}&nbsp;
          </Box>
          <Box flex={1} data-testid="account-info-index-box-8">
            {userInfo?.username}
          </Box>
        </Flex>
        {feConfigs?.isPlus && (
          <Flex mt={4} alignItems={'center'} data-testid="account-info-index-flex-4">
            <Box {...labelStyles} data-testid="account-info-index-box-9">
              {t('account_info:password')}&nbsp;
            </Box>
            <Box flex={1} data-testid="account-info-index-box-10">
              *****
            </Box>
            <Button
              size={'sm'}
              variant={'whitePrimary'}
              onClick={onOpenUpdatePsw}
              data-testid="account-info-index-open-update-psw-btn"
            >
              {t('account_info:change')}
            </Button>
          </Flex>
        )}
        {feConfigs?.isPlus && (
          <Flex mt={4} alignItems={'center'} data-testid="account-info-index-flex-5">
            <Box {...labelStyles} data-testid="account-info-index-box-11">
              {t('common:contact_way')}&nbsp;
            </Box>
            <Box
              flex={1}
              {...(!userInfo?.contact ? { color: 'red.600' } : {})}
              data-testid="account-info-index-box-12"
            >
              {userInfo?.contact ? userInfo?.contact : t('account_info:please_bind_contact')}
            </Box>

            <Button
              size={'sm'}
              variant={'whitePrimary'}
              onClick={onOpenUpdateContact}
              data-testid="account-info-index-open-update-contact-btn"
            >
              {t('account_info:change')}
            </Button>
          </Flex>
        )}

        <MyDivider my={6} data-testid="account-info-index-divider-1" />

        {isPc && (
          <Flex
            alignItems={'center'}
            h={'30px'}
            {...titleStyles}
            mt={6}
            data-testid="account-info-index-flex-6"
          >
            <MyIcon
              mr={2}
              name={'support/team/group'}
              w={'1.25rem'}
              data-testid="account-info-index-icon-2"
            />
            {t('account_info:team_info')}
          </Flex>
        )}

        {feConfigs.isPlus && (
          <Flex mt={6} alignItems={'center'} data-testid="account-info-index-flex-7">
            <Box {...labelStyles} data-testid="account-info-index-box-13">
              {t('account_info:user_team_team_name')}&nbsp;
            </Box>
            <Flex flex={'1 0 0'} w={0} align={'center'} data-testid="account-info-index-flex-8">
              <TeamSelector
                height={'28px'}
                w={'100%'}
                showManage
                data-testid="account-info-index-teamselector-select-1"
              />
            </Flex>
          </Flex>
        )}

        <AvatarUploader data-testid="account-info-index-avatar-uploader-1" />
        {isPc ? (
          <Flex
            mt={4}
            alignItems={'center'}
            cursor={'pointer'}
            data-testid="account-info-index-flex-9"
          >
            <Box {...labelStyles} data-testid="account-info-index-box-14">
              {t('account_info:avatar')}&nbsp;
            </Box>

            <MyTooltip
              label={t('account_info:select_avatar')}
              data-testid="account-info-index-tooltip-1"
            >
              <Box
                w={['22px', '32px']}
                h={['22px', '32px']}
                borderRadius={'50%'}
                border={theme.borders.base}
                overflow={'hidden'}
                boxShadow={'0 0 5px rgba(0,0,0,0.1)'}
                onClick={handleFileSelectorOpen}
                data-testid="account-info-index-box-15"
              >
                <Avatar
                  src={userInfo?.avatar}
                  borderRadius={'50%'}
                  w={'100%'}
                  h={'100%'}
                  data-testid="account-info-index-avatar-1"
                />
              </Box>
            </MyTooltip>
          </Flex>
        ) : (
          <Flex mt={4} alignItems={'center'} data-testid="account-info-index-flex-10">
            <Box {...labelStyles} data-testid="account-info-index-box-16">
              {t('account_info:avatar')}&nbsp;
            </Box>
            <Flex
              flex={'1 0 0'}
              w={0}
              alignItems={'center'}
              gap={2}
              cursor={'pointer'}
              onClick={handleFileSelectorOpen}
              data-testid="account-info-index-flex-11"
            >
              <MyTooltip
                label={t('account_info:choose_avatar')}
                data-testid="account-info-index-tooltip-2"
              >
                <Box
                  w={'40px'}
                  h={'40px'}
                  borderRadius={'50%'}
                  border={'1px solid'}
                  borderColor={'borderColor.base'}
                  overflow={'hidden'}
                  p={'2px'}
                  bg={'white'}
                  data-testid="account-info-index-box-17"
                >
                  <Avatar
                    src={userInfo?.avatar}
                    borderRadius={'50%'}
                    w={'100%'}
                    h={'100%'}
                    data-testid="account-info-index-avatar-2"
                  />
                </Box>
              </MyTooltip>

              <Flex
                alignItems={'center'}
                fontSize={'sm'}
                color={'myGray.600'}
                data-testid="account-info-index-flex-12"
              >
                <MyIcon mr={1} name={'edit'} w={'14px'} data-testid="account-info-index-icon-3" />
                {t('account_info:change')}
              </Flex>
            </Flex>
          </Flex>
        )}

        {feConfigs?.isPlus && (
          <Flex mt={[4, 4]} alignItems={'center'} data-testid="account-info-index-flex-13">
            <Box {...labelStyles} data-testid="account-info-index-box-18">
              {t('account_info:member_name')}&nbsp;
            </Box>
            <Input
              flex={'1 0 0'}
              disabled={isSyncMember}
              defaultValue={userInfo?.team?.memberName || 'Member'}
              title={t('account_info:click_modify_nickname')}
              borderColor={'transparent'}
              transform={['none', 'translateX(-11px)']}
              maxLength={100}
              onBlur={async (e) => {
                const val = e.target.value;
                if (val === userInfo?.team?.memberName) return;
                try {
                  await putUpdateMemberName(val);
                  initUserInfo();
                } catch (error) {}
              }}
              data-testid="account-info-index-input-1"
            />
          </Flex>
        )}
        {feConfigs?.isPlus && (userInfo?.team?.balance ?? 0) > 0 && (
          <Box mt={4} whiteSpace={'nowrap'} data-testid="account-info-index-box-19">
            <Flex alignItems={'center'} data-testid="account-info-index-flex-14">
              <Box {...labelStyles} data-testid="account-info-index-box-20">
                {t('account_info:team_balance')}&nbsp;
              </Box>
              <Box flex={1} data-testid="account-info-index-box-21">
                <strong>{formatStorePrice2Read(userInfo?.team?.balance).toFixed(3)}</strong>{' '}
                {t('account_info:yuan')}
              </Box>

              {userInfo?.permission.hasManagePer && !!standardPlan && (
                <Button
                  variant={'primary'}
                  size={'sm'}
                  ml={5}
                  onClick={onOpenConversionModal}
                  data-testid="account-info-index-open-conversion-modal-btn"
                >
                  {t('account_info:exchange')}
                </Button>
              )}
            </Flex>
          </Box>
        )}

        <MyDivider my={6} data-testid="account-info-index-divider-2" />
      </Box>
      {isOpenConversionModal && (
        <ConversionModal
          onClose={onCloseConversionModal}
          onOpenContact={onOpenContact}
          data-testid="account-info-index-conversionmodal-modal-1"
        />
      )}
      {isOpenUpdatePsw && (
        <UpdatePswModal
          onClose={onCloseUpdatePsw}
          data-testid="account-info-index-updatepswmodal-modal-1"
        />
      )}
      {isOpenUpdateContact && (
        <UpdateContact
          onClose={onCloseUpdateContact}
          mode="contact"
          data-testid="account-info-index-updatecontact-el-1"
        />
      )}
    </Box>
  );
};

const PlanUsage = () => {
  const router = useRouter();
  const { t } = useTranslation();
  const { userInfo, teamPlanStatus, initTeamPlanStatus } = useUserStore();
  const { subPlans, feConfigs } = useSystemStore();

  // Check if it's a wecom team
  const isWecomTeam = !!userInfo?.team?.isWecomTeam;
  const {
    isOpen: isOpenStandardModal,
    onClose: onCloseStandardModal,
    onOpen: onOpenStandardModal
  } = useDisclosure();

  const {
    isOpen: isOpenRedeemCouponModal,
    onClose: onCloseRedeemCouponModal,
    onOpen: onOpenRedeemCouponModal
  } = useDisclosure();

  const {
    isOpen: isOpenDiscountCouponsModal,
    onClose: onCloseDiscountCouponsModal,
    onOpen: onOpenDiscountCouponsModal
  } = useDisclosure();

  const planName = useMemo(() => {
    if (!teamPlanStatus?.standard?.currentSubLevel) return '';
    if (isWecomTeam && teamPlanStatus.standard.currentSubLevel === StandardSubLevelEnum.free)
      return 'common:support.wallet.subscription.standardSubLevel.trial';

    return (
      subPlans?.standard?.[teamPlanStatus.standard.currentSubLevel]?.name ||
      standardSubLevelMap[teamPlanStatus.standard.currentSubLevel].label
    );
  }, [teamPlanStatus?.standard?.currentSubLevel, isWecomTeam, subPlans]);
  const standardPlan = teamPlanStatus?.standard;

  const isFreeTeam = useMemo(() => {
    if (!teamPlanStatus || !teamPlanStatus?.standard) return false;
    const hasExtraDatasetSize =
      teamPlanStatus.datasetMaxSize > teamPlanStatus.standard.maxDatasetSize;
    const hasExtraPoints = teamPlanStatus.totalPoints > teamPlanStatus.standard.totalPoints;
    if (
      teamPlanStatus?.standard?.currentSubLevel === StandardSubLevelEnum.free &&
      !hasExtraDatasetSize &&
      !hasExtraPoints
    ) {
      return true;
    }
    return false;
  }, [teamPlanStatus]);

  const datasetIndexUsageMap = useMemo(() => {
    if (!teamPlanStatus) {
      return {
        total: t('account_info:unlimited'),
        rate: 0
      };
    }

    const rate = teamPlanStatus.datasetMaxSize
      ? (teamPlanStatus.usedDatasetIndexSize / teamPlanStatus.datasetMaxSize) * 100
      : 0;

    return {
      total: teamPlanStatus.datasetMaxSize ?? t('account_info:unlimited'),
      rate
    };
  }, [t, teamPlanStatus]);

  const aiPointsUsageMap = useMemo(() => {
    if (!teamPlanStatus) {
      return {
        total: t('account_info:unlimited'),
        rate: 0
      };
    }

    const rate = teamPlanStatus.totalPoints
      ? (teamPlanStatus.usedPoints / teamPlanStatus.totalPoints) * 100
      : 0;

    return {
      total: teamPlanStatus.totalPoints ?? t('account_info:unlimited'),
      rate
    };
  }, [t, teamPlanStatus]);

  const limitData = useMemo(() => {
    if (!teamPlanStatus) {
      return [];
    }

    const data = [
      {
        label: t('account_info:member_amount'),
        value: teamPlanStatus.usedMember,
        max: teamPlanStatus?.standard?.maxTeamMember ?? t('account_info:unlimited'),
        rate: (teamPlanStatus.usedMember / (teamPlanStatus?.standard?.maxTeamMember || 1)) * 100
      },
      {
        label: t('account_info:app_amount'),
        value: teamPlanStatus.usedAppAmount,
        max: teamPlanStatus?.standard?.maxAppAmount ?? t('account_info:unlimited'),
        rate: (teamPlanStatus.usedAppAmount / (teamPlanStatus?.standard?.maxAppAmount || 1)) * 100
      },
      {
        label: t('account_info:dataset_amount'),
        value: teamPlanStatus.usedDatasetSize,
        max: teamPlanStatus?.standard?.maxDatasetAmount ?? t('account_info:unlimited'),
        rate:
          (teamPlanStatus.usedDatasetSize / (teamPlanStatus?.standard?.maxDatasetAmount || 1)) * 100
      }
    ];

    if (teamPlanStatus?.standard?.appRegistrationCount) {
      data.push({
        label: t('account_info:app_registration_count'),
        value: teamPlanStatus.usedRegistrationCount || 0,
        max: teamPlanStatus.standard.appRegistrationCount,
        rate:
          ((teamPlanStatus.usedRegistrationCount || 0) /
            teamPlanStatus.standard.appRegistrationCount) *
          100
      });
    }

    return data;
  }, [t, teamPlanStatus]);

  return standardPlan ? (
    <Box mt={[6, 0]} data-testid="account-info-index-box-22">
      <Flex fontSize={['md', 'lg']} h={'30px'} data-testid="account-info-index-flex-15">
        <Flex
          alignItems={'center'}
          color="var(--light-general-on-surface, var(--Gray-Modern-900, #111824))"
          fontFamily='"PingFang SC"'
          fontSize="16px"
          fontStyle="normal"
          fontWeight={500}
          lineHeight="24px"
          letterSpacing="0.15px"
          data-testid="account-info-index-flex-16"
        >
          <MyIcon
            mr={2}
            name={'support/account/plans'}
            w={'20px'}
            data-testid="account-info-index-icon-4"
          />
          {t('account_info:package_and_usage')}
        </Flex>
        <ModelPriceModal data-testid="account-info-index-modelpricemodal-modal-1">
          {({ onOpen }) => (
            <Button ml={3} size={'sm'} onClick={onOpen} data-testid="account-info-index-open-btn">
              {t('account_info:billing_standard')}
            </Button>
          )}
        </ModelPriceModal>
        {/* <Button ml={3} variant={'whitePrimary'} size={'sm'} onClick={onOpenStandardModal} data-testid="account-info-index-open-standard-modal-btn">
          {t('account_info:package_details')}
        </Button> */}
        {userInfo?.permission.isOwner && feConfigs?.show_coupon && (
          <Button
            ml={3}
            variant={'whitePrimary'}
            size={'sm'}
            onClick={onOpenRedeemCouponModal}
            data-testid="account-info-index-open-redeem-coupon-moda-btn"
          >
            {t('account_info:redeem_coupon')}
          </Button>
        )}
        {userInfo?.permission.isOwner && feConfigs?.show_discount_coupon && (
          <Button
            ml={3}
            variant={'whitePrimary'}
            size={'sm'}
            onClick={onOpenDiscountCouponsModal}
            data-testid="account-info-index-open-discount-coupons-m-btn"
          >
            {t('account_info:discount_coupon')}
          </Button>
        )}
      </Flex>
      <Box
        mt={[3, 6]}
        bg={'white'}
        borderWidth={'1px'}
        borderColor={'borderColor.low'}
        borderRadius={'md'}
        data-testid="account-info-index-box-23"
      >
        <Flex px={[5, 7]} pt={[3, 6]} data-testid="account-info-index-flex-17">
          <Box flex={'1 0 0'} data-testid="account-info-index-box-24">
            <Box color={'myGray.600'} fontSize="sm" data-testid="account-info-index-box-25">
              {t('account_info:current_package')}
            </Box>
            <Box fontWeight={'bold'} fontSize="lg" data-testid="account-info-index-box-26">
              {t(planName as any)}
            </Box>
          </Box>
          {/* <Button
            onClick={() => {
              router.push(
                subPlans?.planDescriptionUrl ? getDocPath(subPlans.planDescriptionUrl) : '/price'
              );
            }}
            w={'8rem'}
            size="sm" data-testid="account-info-index-btn-1">
            {t('account_info:upgrade_package')}
          </Button> */}
        </Flex>
        <Box px={[5, 7]} pb={[3, 6]} data-testid="account-info-index-box-27">
          {isFreeTeam && (
            <Box mt="2" color={'#485264'} fontSize="sm" data-testid="account-info-index-box-28">
              {t('account_info:account_knowledge_base_cleanup_warning')}
            </Box>
          )}
          {(standardPlan.currentSubLevel !== StandardSubLevelEnum.free || isWecomTeam) && (
            <Flex mt="2" color={'#485264'} fontSize="xs" data-testid="account-info-index-flex-18">
              <Box data-testid="account-info-index-box-29">
                {t('account_info:package_expiry_time')}:
              </Box>
              <Box ml={2} data-testid="account-info-index-box-30">
                {formatTime2YMD(standardPlan?.expiredTime)}
              </Box>
            </Flex>
          )}
        </Box>

        <Box
          py={3}
          borderTopWidth={'1px'}
          borderTopColor={'borderColor.base'}
          data-testid="account-info-index-box-31"
        >
          <Box py={[0, 3]} px={[5, 7]} overflow={'auto'} data-testid="account-info-index-box-32">
            <StandardPlanContentList
              level={standardPlan?.currentSubLevel}
              mode={'month'}
              standplan={standardPlan}
              data-testid="account-info-index-standardplancontentlist-list-1"
            />
          </Box>
        </Box>
      </Box>
      <Box
        mt={6}
        bg={'white'}
        borderWidth={'1px'}
        borderColor={'borderColor.low'}
        borderRadius={'md'}
        px={[5, 10]}
        pt={4}
        pb={[4, 7]}
        data-testid="account-info-index-box-33"
      >
        <Flex data-testid="account-info-index-flex-19">
          <Flex flex={'1 0 0'} alignItems={'flex-end'} data-testid="account-info-index-flex-20">
            <Box
              fontSize={'md'}
              fontWeight={'bold'}
              color={'myGray.900'}
              data-testid="account-info-index-box-34"
            >
              {t('account_info:resource_usage')}
            </Box>
            <Box
              ml={1}
              display={['none', 'block']}
              fontSize={'xs'}
              color={'myGray.500'}
              data-testid="account-info-index-box-35"
            >
              {t('account_info:standard_package_and_extra_resource_package')}
            </Box>
          </Flex>
          {/* <Link
            href={getWebReqUrl(getExtraPlanCardRoute())}
            transform={'translateX(15px)'}
            display={'flex'}
            alignItems={'center'}
            color={'primary.600'}
            cursor={'pointer'}
            fontSize={'sm'}
           data-testid="account-info-index-link-1">
            {t('account_info:purchase_extra_package')}
            <MyIcon ml={1} name={'common/rightArrowLight'} w={'12px'}  data-testid="account-info-index-icon-5"/>
          </Link> */}
        </Flex>
        <Box width={'100%'} mt={5} fontSize={'sm'} data-testid="account-info-index-box-36">
          <Flex alignItems={'center'} mb={2} data-testid="account-info-index-flex-21">
            <Box
              fontSize={'16px'}
              fontWeight={'medium'}
              color={'myGray.900'}
              mr={1}
              data-testid="account-info-index-box-37"
            >
              {t('common:support.wallet.subscription.AI points usage')}
            </Box>
            <QuestionTip
              label={t('account_info:ai_points_usage_tip')}
              data-testid="account-info-index-question-tip-1"
            />
            <Box
              ml={4}
              fontSize={'14px'}
              fontWeight={'medium'}
              color={'myGray.600'}
              data-testid="account-info-index-box-38"
            >
              {Math.round(teamPlanStatus?.usedPoints || 0)} / {aiPointsUsageMap.total}
            </Box>
          </Flex>
          <Flex
            h={2}
            w={'full'}
            p={0.5}
            bg={'primary.50'}
            borderRadius={'md'}
            data-testid="account-info-index-flex-22"
          >
            <Box
              borderRadius={'sm'}
              transition="width 0.3s"
              w={`${aiPointsUsageMap.rate}%`}
              bg={`${aiPointsUsageMap.rate < 50 ? 'primary' : aiPointsUsageMap.rate < 80 ? 'yellow' : 'red'}.500`}
              data-testid="account-info-index-box-39"
            />
          </Flex>
        </Box>

        <Box mt="6" width={'100%'} fontSize={'sm'} data-testid="account-info-index-box-40">
          <Flex gap={4} alignItems={'center'} mb={2} data-testid="account-info-index-flex-23">
            <Box
              fontSize={'16px'}
              fontWeight={'medium'}
              color={'myGray.900'}
              data-testid="account-info-index-box-41"
            >
              {t('common:support.user.team.Dataset usage')}
            </Box>
            <Box
              fontSize={'14px'}
              fontWeight={'medium'}
              color={'myGray.600'}
              data-testid="account-info-index-box-42"
            >
              {Math.round(teamPlanStatus?.usedDatasetIndexSize || 0)} / {datasetIndexUsageMap.total}
            </Box>
          </Flex>
          <Flex
            h={2}
            w={'full'}
            p={0.5}
            bg={'primary.50'}
            borderRadius={'md'}
            data-testid="account-info-index-flex-24"
          >
            <Box
              borderRadius={'sm'}
              transition="width 0.3s"
              w={`${datasetIndexUsageMap.rate}%`}
              bg={`${datasetIndexUsageMap.rate < 50 ? 'primary' : datasetIndexUsageMap.rate < 80 ? 'yellow' : 'red'}.500`}
              data-testid="account-info-index-box-43"
            />
          </Flex>
        </Box>

        <MyDivider data-testid="account-info-index-divider-3" />

        {limitData.map((item) => {
          const isAppRegistration = item.label === t('account_info:app_registration_count');

          return (
            <Box
              key={item.label}
              _notFirst={{
                mt: 6
              }}
              width={'100%'}
              fontSize={'sm'}
              data-testid="account-info-index-box-44"
            >
              <Flex gap={4} alignItems={'center'} mb={2} data-testid="account-info-index-flex-25">
                <Box
                  fontSize={'16px'}
                  fontWeight={'medium'}
                  color={'myGray.900'}
                  data-testid="account-info-index-box-45"
                >
                  {item.label}
                </Box>
                <Box
                  fontSize={'14px'}
                  fontWeight={'medium'}
                  color={'myGray.600'}
                  data-testid="account-info-index-box-46"
                >
                  {item.value}/{item.max}
                </Box>
                {isAppRegistration && subPlans?.appRegistrationUrl && (
                  <Link
                    href={subPlans?.appRegistrationUrl}
                    target="_blank"
                    ml={'auto'}
                    display={'flex'}
                    alignItems={'center'}
                    color={'primary.600'}
                    cursor={'pointer'}
                    fontSize={'sm'}
                    data-testid="account-info-index-link-2"
                  >
                    {t('account_info:apply_app_registration')}
                    <MyIcon
                      ml={1}
                      name={'common/rightArrowLight'}
                      w={'12px'}
                      data-testid="account-info-index-icon-6"
                    />
                  </Link>
                )}
              </Flex>
              <Flex
                h={2}
                w={'full'}
                p={0.5}
                bg={'primary.50'}
                borderRadius={'md'}
                data-testid="account-info-index-flex-26"
              >
                <Box
                  borderRadius={'sm'}
                  transition="width 0.3s"
                  w={`${item.rate}%`}
                  bg={`${item.rate < 50 ? 'green' : item.rate < 80 ? 'yellow' : 'red'}.500`}
                  data-testid="account-info-index-box-47"
                />
              </Flex>
            </Box>
          );
        })}
      </Box>
      {isOpenStandardModal && (
        <StandDetailModal
          onClose={onCloseStandardModal}
          data-testid="account-info-index-standdetailmodal-modal-1"
        />
      )}
      {isOpenRedeemCouponModal && (
        <RedeemCouponModal
          onClose={onCloseRedeemCouponModal}
          onSuccess={() => initTeamPlanStatus()}
          data-testid="account-info-index-redeemcouponmodal-modal-1"
        />
      )}
      {isOpenDiscountCouponsModal && (
        <DiscountCouponsModal
          onClose={onCloseDiscountCouponsModal}
          data-testid="account-info-index-discountcouponsmodal-modal-1"
        />
      )}
    </Box>
  ) : null;
};

const ButtonStyles = {
  bg: 'white',
  py: 3,
  px: 6,
  border: 'sm',
  borderWidth: '1.5px',
  borderRadius: 'md',
  display: 'flex',
  alignItems: 'center',
  cursor: 'pointer',
  userSelect: 'none' as any,
  fontSize: 'sm'
};
const Other = ({ onOpenContact }: { onOpenContact: () => void }) => {
  const { feConfigs, setNotSufficientModalType, subPlans } = useSystemStore();
  const { teamPlanStatus } = useUserStore();
  const { t } = useTranslation();
  const { isPc } = useSystem();

  const { runAsync: onFeedback } = useRequest(
    async () => {
      const plan = teamPlanStatus?.standard?.currentSubLevel
        ? subPlans?.standard?.[teamPlanStatus?.standard?.currentSubLevel]
        : undefined;

      const ticketResponseTime =
        teamPlanStatus?.standard?.ticketResponseTime ?? plan?.ticketResponseTime;
      const hasTicketAccess = !!ticketResponseTime;
      if (!hasTicketAccess) {
        setNotSufficientModalType(TeamErrEnum.ticketNotAvailable);
        return;
      }

      const data = await getWorkorderURL();
      if (data) {
        window.open(data.redirectUrl);
      }
    },
    {
      manual: true
    }
  );

  return (
    <Box data-testid="account-info-index-box-48">
      <Grid gridGap={4} data-testid="account-info-index-grid-1">
        {feConfigs?.docUrl && (
          <Link
            href={getDocPath('/docs/introduction')}
            target="_blank"
            textDecoration={'none !important'}
            {...ButtonStyles}
            data-testid="account-info-index-link-3"
          >
            <MyIcon
              name={'common/courseLight'}
              w={'18px'}
              color={'myGray.600'}
              data-testid="account-info-index-icon-7"
            />
            <Box ml={2} flex={1} data-testid="account-info-index-box-49">
              {t('account_info:help_document')}
            </Box>
          </Link>
        )}

        {!isPc &&
          feConfigs?.navbarItems
            ?.filter((item) => item.isActive)
            .map((item) => (
              <Flex
                key={item.id}
                {...ButtonStyles}
                onClick={() => window.open(item.url, '_blank')}
                data-testid="account-info-index-flex-27"
              >
                <Avatar src={item.avatar} w={'18px'} data-testid="account-info-index-avatar-3" />
                <Box ml={2} flex={1} data-testid="account-info-index-box-50">
                  {item.name}
                </Box>
              </Flex>
            ))}
        {feConfigs?.concatMd && (
          <Flex onClick={onOpenContact} {...ButtonStyles} data-testid="account-info-index-flex-28">
            <MyIcon
              name={'modal/concat'}
              w={'18px'}
              color={'myGray.600'}
              data-testid="account-info-index-icon-8"
            />
            <Box ml={2} flex={1} data-testid="account-info-index-box-51">
              {t('account_info:contact_us')}
            </Box>
          </Flex>
        )}
        {feConfigs?.show_workorder && (
          <Flex onClick={onFeedback} {...ButtonStyles} data-testid="account-info-index-flex-29">
            <MyIcon
              name={'feedback'}
              w={'18px'}
              color={'myGray.600'}
              data-testid="account-info-index-icon-9"
            />
            <Box ml={2} flex={1} data-testid="account-info-index-box-52">
              {t('common:question_feedback')}
            </Box>
          </Flex>
        )}
      </Grid>
    </Box>
  );
};
