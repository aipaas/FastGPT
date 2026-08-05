import React, { useMemo } from 'react';
import {
  ModalBody,
  ModalFooter,
  Table,
  Thead,
  Tbody,
  Tr,
  Th,
  Td,
  TableContainer,
  ModalCloseButton,
  HStack,
  Box,
  Flex
} from '@chakra-ui/react';
import MyModal from '@fastgpt/web/components/common/MyModal';
import { useTranslation } from 'next-i18next';
import { useLoading } from '@fastgpt/web/hooks/useLoading';
import MyIcon from '@fastgpt/web/components/common/Icon';
import { getTeamPlans } from '@/web/support/user/team/api';
import {
  subTypeMap,
  standardSubLevelMap,
  SubTypeEnum
} from '@fastgpt/global/support/wallet/sub/constants';
import { formatTime2YMDHM } from '@fastgpt/global/common/string/time';
import { useSystemStore } from '@/web/common/system/useSystemStore';
import { useRequest } from '@fastgpt/web/hooks/useRequest';
import { useUserStore } from '@/web/support/user/useUserStore';

type packageStatus = 'active' | 'inactive' | 'expired';

const StandDetailModal = ({ onClose }: { onClose: () => void }) => {
  const { t } = useTranslation();
  const { Loading } = useLoading();
  const { subPlans } = useSystemStore();
  const { userInfo } = useUserStore();
  const isWecomTeam = !!userInfo?.team.isWecomTeam;
  const { data: teamPlans = [], loading: isLoading } = useRequest(
    () =>
      getTeamPlans().then((res) => {
        return [
          ...res.filter((plan) => plan.type === SubTypeEnum.standard),
          ...res.filter((plan) => plan.type === SubTypeEnum.extraDatasetSize),
          ...res.filter((plan) => plan.type === SubTypeEnum.extraPoints)
        ].map((item, index) => {
          return {
            ...item,
            status:
              new Date(item.expiredTime).getTime() < new Date().getTime()
                ? 'expired'
                : item.type === SubTypeEnum.standard
                  ? index === 0
                    ? 'active'
                    : 'inactive'
                  : 'active'
          };
        });
      }),
    {
      manual: false
    }
  );

  return (
    <MyModal
      isOpen
      maxW={['90vw', '1200px']}
      iconSrc="modal/teamPlans"
      title={t('account_info:package_details')}
      isCentered
      data-testid="account-info-standard-detail-modal-modal-1"
    >
      <ModalCloseButton
        onClick={onClose}
        data-testid="account-info-standard-detail-modal-modal-close-btn-1"
      />
      <ModalBody
        px={[4, 8]}
        py={[2, 6]}
        data-testid="account-info-standard-detail-modal-modal-body-1"
      >
        <TableContainer
          mt={2}
          position={'relative'}
          minH={'300px'}
          data-testid="account-info-standard-detail-modal-table-container-1"
        >
          <Table data-testid="account-info-standard-detail-modal-table-1">
            <Thead data-testid="account-info-standard-detail-modal-thead-1">
              <Tr data-testid="account-info-standard-detail-modal-tr-1">
                <Th data-testid="account-info-standard-detail-modal-th-1">
                  {t('account_info:type')}
                </Th>
                <Th data-testid="account-info-standard-detail-modal-th-2">
                  {t('account_info:storage_capacity')}
                </Th>
                <Th data-testid="account-info-standard-detail-modal-th-3">
                  {t('account_info:ai_points')}
                </Th>
                <Th data-testid="account-info-standard-detail-modal-th-4">
                  {t('account_info:effective_time')}
                </Th>
                <Th data-testid="account-info-standard-detail-modal-th-5">
                  {t('account_info:expiration_time')}
                </Th>
              </Tr>
            </Thead>
            <Tbody fontSize={'sm'} data-testid="account-info-standard-detail-modal-tbody-1">
              {teamPlans.map(
                ({
                  _id,
                  type,
                  currentSubLevel,
                  currentExtraDatasetSize,
                  surplusPoints = 0,
                  totalPoints = 0,
                  startTime,
                  expiredTime,
                  status
                }) => {
                  const standardPlan = currentSubLevel
                    ? subPlans?.standard?.[currentSubLevel]
                    : undefined;
                  const datasetSize = standardPlan?.maxDatasetSize || currentExtraDatasetSize;

                  return (
                    <Tr
                      key={_id}
                      fontWeight={500}
                      fontSize={'mini'}
                      color={'myGray.900'}
                      data-testid="account-info-standard-detail-modal-tr-2"
                    >
                      <Td data-testid="account-info-standard-detail-modal-td-1">
                        <Flex data-testid="account-info-standard-detail-modal-flex-1">
                          <Flex
                            align={'center'}
                            data-testid="account-info-standard-detail-modal-flex-2"
                          >
                            <MyIcon
                              mr={2}
                              name={subTypeMap[type]?.icon as any}
                              w={'20px'}
                              h={'20px'}
                              color={'myGray.600'}
                              fontWeight={500}
                              data-testid="account-info-standard-detail-modal-icon-1"
                            />
                          </Flex>
                          <Flex
                            align={'center'}
                            color={'myGray.900'}
                            data-testid="account-info-standard-detail-modal-flex-3"
                          >
                            {t(subTypeMap[type]?.label as any)}
                            {currentSubLevel &&
                              `(${subPlans?.standard?.[currentSubLevel]?.name || t(standardSubLevelMap[currentSubLevel]?.label as any)})`}
                          </Flex>
                          <StatusTag
                            status={status as packageStatus}
                            data-testid="account-info-standard-detail-modal-statustag-el-1"
                          />
                        </Flex>
                      </Td>
                      <Td data-testid="account-info-standard-detail-modal-td-2">
                        {datasetSize ? `${datasetSize + t('account_info:group')}` : '-'}
                      </Td>
                      <Td data-testid="account-info-standard-detail-modal-td-3">
                        {totalPoints
                          ? `${Math.round(totalPoints - surplusPoints)} / ${totalPoints} ${t('account_info:ai_points_calculation_standard')}`
                          : '-'}
                      </Td>
                      <Td
                        color={'myGray.600'}
                        data-testid="account-info-standard-detail-modal-td-4"
                      >
                        {formatTime2YMDHM(startTime)}
                      </Td>
                      <Td
                        color={'myGray.600'}
                        data-testid="account-info-standard-detail-modal-td-5"
                      >
                        {formatTime2YMDHM(expiredTime)}
                      </Td>
                    </Tr>
                  );
                }
              )}
              <Tr key={'_id'} data-testid="account-info-standard-detail-modal-tr-3"></Tr>
            </Tbody>
          </Table>
          <Loading
            loading={isLoading}
            fixed={false}
            data-testid="account-info-standard-detail-modal-loading-1"
          />
        </TableContainer>
        {!isWecomTeam && (
          <HStack
            mt={4}
            color={'primary.700'}
            data-testid="account-info-standard-detail-modal-hstack-1"
          >
            <MyIcon
              name={'infoRounded'}
              w={'1rem'}
              data-testid="account-info-standard-detail-modal-icon-2"
            />
            <Box
              fontSize={'mini'}
              fontWeight={'500'}
              data-testid="account-info-standard-detail-modal-box-1"
            >
              {t('account_info:package_usage_rules')}
            </Box>
          </HStack>
        )}
      </ModalBody>
    </MyModal>
  );
};

function StatusTag({ status }: { status: packageStatus }) {
  const { t } = useTranslation();
  const statusText = useMemo(() => {
    return {
      inactive: t('account_info:pending_usage'),
      active: t('account_info:active'),
      expired: t('account_info:expired')
    };
  }, [t]);
  const styleMap = useMemo(() => {
    return {
      inactive: {
        color: 'adora.600',
        bg: 'adora.50'
      },
      active: {
        color: 'green.600',
        bg: 'green.50'
      },
      expired: {
        color: 'myGray.700',
        bg: 'myGray.100'
      }
    };
  }, []);
  return (
    <Box
      py={'0.25rem'}
      ml={'0.375rem'}
      px={'0.5rem'}
      fontSize={'0.625rem'}
      fontWeight={500}
      borderRadius={'sm'}
      bg={styleMap[status]?.bg}
      color={styleMap[status]?.color}
      data-testid="account-info-standard-detail-modal-box-2"
    >
      {statusText[status]}
    </Box>
  );
}

export default StandDetailModal;
