import React, { useMemo } from 'react';
import {
  ModalBody,
  Flex,
  Box,
  Table,
  Thead,
  Tbody,
  Tr,
  Th,
  Td,
  TableContainer
} from '@chakra-ui/react';
import { type UsageListItemType } from '@fastgpt/global/support/wallet/usage/type';
import dayjs from 'dayjs';
import { UsageSourceMap } from '@fastgpt/global/support/wallet/usage/constants';
import MyModal from '@fastgpt/web/components/common/MyModal';
import { formatNumber } from '@fastgpt/global/common/math/tools';
import FormLabel from '@fastgpt/web/components/common/MyBox/FormLabel';
import { useSafeTranslation } from '@fastgpt/web/hooks/useSafeTranslation';
import { useSystemStore } from '@/web/common/system/useSystemStore';

const UsageDetail = ({ usage, onClose }: { usage: UsageListItemType; onClose: () => void }) => {
  const { t } = useSafeTranslation();
  const systemModelList = useSystemStore((state) => state.systemModelList);
  const systemModelNameMap = useMemo(() => {
    const map: Record<string, string> = {};
    if (systemModelList) {
      for (const model of systemModelList) {
        if (model.id) map[model.id] = model.name || model.model || model.id;
      }
    }
    return map;
  }, [systemModelList]);
  const filterBillList = useMemo(
    () => usage.list.filter((item) => item && item.moduleName),
    [usage.list]
  );

  const {
    hasModel,
    hasToken,
    hasInputToken,
    hasOutputToken,
    hasCharsLen,
    hasDuration,
    hasPages,
    hasCount
  } = useMemo(() => {
    let hasModel = false;
    let hasToken = false;
    let hasInputToken = false;
    let hasOutputToken = false;
    let hasCharsLen = false;
    let hasDuration = false;
    let hasPages = false;
    let hasCount = false;

    usage.list.forEach((item) => {
      if (item.modelId !== undefined) {
        hasModel = true;
      }

      if (typeof item.tokens === 'number') {
        hasToken = true;
      }
      if (typeof item.inputTokens === 'number') {
        hasInputToken = true;
      }
      if (typeof item.outputTokens === 'number') {
        hasOutputToken = true;
      }
      if (typeof item.charsLength === 'number') {
        hasCharsLen = true;
      }
      if (typeof item.duration === 'number') {
        hasDuration = true;
      }
      if (typeof item.pages === 'number') {
        hasPages = true;
      }
      if (typeof item.count === 'number') {
        hasCount = true;
      }
    });

    return {
      hasModel,
      hasToken,
      hasInputToken,
      hasOutputToken,
      hasCharsLen,
      hasDuration,
      hasPages,
      hasCount
    };
  }, [usage.list]);

  return (
    <MyModal
      isOpen={true}
      onClose={onClose}
      iconSrc="/imgs/modal/bill.svg"
      title={t('account_usage:usage_detail')}
      maxW={['90vw', '700px']}
      data-testid="account-usage-usage-detail-modal-1"
    >
      <ModalBody data-testid="account-usage-usage-detail-modal-body-1">
        <Flex alignItems={'center'} pb={4} data-testid="account-usage-usage-detail-flex-1">
          <FormLabel flex={'0 0 80px'} data-testid="account-usage-usage-detail-form-label-1">
            {t('account_usage:order_number')}:
          </FormLabel>
          <Box data-testid="account-usage-usage-detail-box-1">{usage.id}</Box>
        </Flex>
        <Flex alignItems={'center'} pb={4} data-testid="account-usage-usage-detail-flex-2">
          <FormLabel flex={'0 0 80px'} data-testid="account-usage-usage-detail-form-label-2">
            {t('account_usage:generation_time')}:
          </FormLabel>
          <Box data-testid="account-usage-usage-detail-box-2">
            {dayjs(usage.time).format('YYYY/MM/DD HH:mm:ss')}
          </Box>
        </Flex>
        <Flex alignItems={'center'} pb={4} data-testid="account-usage-usage-detail-flex-3">
          <FormLabel flex={'0 0 80px'} data-testid="account-usage-usage-detail-form-label-3">
            {t('account_usage:project_name')}:
          </FormLabel>
          <Box data-testid="account-usage-usage-detail-box-3">{t(usage.appName as any) || '-'}</Box>
        </Flex>
        <Flex alignItems={'center'} pb={4} data-testid="account-usage-usage-detail-flex-4">
          <FormLabel flex={'0 0 80px'} data-testid="account-usage-usage-detail-form-label-4">
            {t('account_usage:source')}:
          </FormLabel>
          <Box data-testid="account-usage-usage-detail-box-4">
            {t(UsageSourceMap[usage.source]?.label as any)}
          </Box>
        </Flex>
        <Flex alignItems={'center'} pb={4} data-testid="account-usage-usage-detail-flex-5">
          <FormLabel flex={'0 0 80px'} data-testid="account-usage-usage-detail-form-label-5">
            {t('account_usage:total_points_consumed')}:
          </FormLabel>
          <Box fontWeight={'bold'} data-testid="account-usage-usage-detail-box-5">
            {formatNumber(usage.totalPoints)}
          </Box>
        </Flex>
        <Box pb={4} data-testid="account-usage-usage-detail-box-6">
          <FormLabel flex={'0 0 80px'} mb={1} data-testid="account-usage-usage-detail-form-label-6">
            {t('account_usage:billing_module')}
          </FormLabel>
          <TableContainer
            fontSize={'sm'}
            data-testid="account-usage-usage-detail-table-container-1"
          >
            <Table data-testid="account-usage-usage-detail-table-1">
              <Thead data-testid="account-usage-usage-detail-thead-1">
                <Tr data-testid="account-usage-usage-detail-tr-1">
                  <Th data-testid="account-usage-usage-detail-th-1">
                    {t('account_usage:module_name')}
                  </Th>
                  {hasModel && (
                    <Th data-testid="account-usage-usage-detail-th-2">
                      {t('account_usage:ai_model')}
                    </Th>
                  )}
                  {hasToken && (
                    <Th data-testid="account-usage-usage-detail-th-3">
                      {t('account_usage:token_length')}
                    </Th>
                  )}
                  {hasInputToken && (
                    <Th data-testid="account-usage-usage-detail-th-4">
                      {t('account_usage:input_token_length')}
                    </Th>
                  )}
                  {hasOutputToken && (
                    <Th data-testid="account-usage-usage-detail-th-5">
                      {t('account_usage:output_token_length')}
                    </Th>
                  )}
                  {hasCount && (
                    <Th data-testid="account-usage-usage-detail-th-6">
                      {t('account_usage:count')}
                    </Th>
                  )}
                  {hasCharsLen && (
                    <Th data-testid="account-usage-usage-detail-th-7">
                      {t('account_usage:text_length')}
                    </Th>
                  )}
                  {hasDuration && (
                    <Th data-testid="account-usage-usage-detail-th-8">
                      {t('account_usage:duration_seconds')}
                    </Th>
                  )}
                  {hasPages && (
                    <Th data-testid="account-usage-usage-detail-th-9">
                      {t('account_usage:pages')}
                    </Th>
                  )}
                  <Th data-testid="account-usage-usage-detail-th-10">
                    {t('account_usage:total_points_consumed')}
                  </Th>
                </Tr>
              </Thead>
              <Tbody data-testid="account-usage-usage-detail-tbody-1">
                {filterBillList.map((item, i) => (
                  <Tr key={i} data-testid="account-usage-usage-detail-tr-2">
                    <Td data-testid="account-usage-usage-detail-td-1">
                      {t(item.moduleName as any)}
                    </Td>
                    {hasModel && (
                      <Td data-testid="account-usage-usage-detail-td-2">
                        {item.modelId ? systemModelNameMap[item.modelId] || item.modelId : '-'}
                      </Td>
                    )}
                    {hasToken && (
                      <Td data-testid="account-usage-usage-detail-td-3">{item.tokens ?? '-'}</Td>
                    )}
                    {hasInputToken && (
                      <Td data-testid="account-usage-usage-detail-td-4">
                        {item.inputTokens ?? '-'}
                      </Td>
                    )}
                    {hasOutputToken && (
                      <Td data-testid="account-usage-usage-detail-td-5">
                        {item.outputTokens ?? '-'}
                      </Td>
                    )}
                    {hasCount && (
                      <Td data-testid="account-usage-usage-detail-td-6">{item.count ?? '-'}</Td>
                    )}
                    {hasCharsLen && (
                      <Td data-testid="account-usage-usage-detail-td-7">
                        {item.charsLength ?? '-'}
                      </Td>
                    )}
                    {hasDuration && (
                      <Td data-testid="account-usage-usage-detail-td-8">{item.duration ?? '-'}</Td>
                    )}
                    {hasPages && (
                      <Td data-testid="account-usage-usage-detail-td-9">{item.pages ?? '-'}</Td>
                    )}
                    <Td data-testid="account-usage-usage-detail-td-10">
                      {formatNumber(item.amount)}
                    </Td>
                  </Tr>
                ))}
              </Tbody>
            </Table>
          </TableContainer>
        </Box>
      </ModalBody>
    </MyModal>
  );
};

export default UsageDetail;
