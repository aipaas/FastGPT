import React, { useState, useMemo } from 'react';
import {
  Table,
  Thead,
  Tbody,
  Tr,
  Th,
  Td,
  TableContainer,
  Box,
  Flex,
  Button,
  HStack,
  Text,
  Input,
  InputGroup,
  InputLeftElement
} from '@chakra-ui/react';
import MyBox from '@fastgpt/web/components/common/MyBox';
import MyIconButton from '@fastgpt/web/components/common/Icon/button';
import MyIcon from '@fastgpt/web/components/common/Icon';
import MyTag from '@fastgpt/web/components/common/Tag';
import { useConfirm } from '@fastgpt/web/hooks/useConfirm';
import { useRequest } from '@fastgpt/web/hooks/useRequest';
import { useRouter } from 'next/router';
import { format } from 'date-fns';
import Avatar from '@fastgpt/web/components/common/Avatar';
import { useTranslation } from 'next-i18next';
import EmptyTip from '@fastgpt/web/components/common/EmptyTip';
import { getMetricList, deleteMetric } from '@/web/core/evaluation/dimension';
import { EvalMetricTypeEnum } from '@fastgpt/global/core/evaluation/metric/constants';
import type { EvalMetricDisplayType } from '@fastgpt/global/core/evaluation/metric/type';
import {
  getBuiltinDimensionInfo,
  getBuiltinDimensionNameFromId
} from '@/web/core/evaluation/utils';

const EvaluationDimensions = ({ Tab }: { Tab: React.ReactNode }) => {
  const [searchValue, setSearchValue] = useState('');
  const [allDimensions, setAllDimensions] = useState<EvalMetricDisplayType[]>([]);
  const { t } = useTranslation();
  const router = useRouter();

  const { runAsync: fetchAllDimensions, loading: isLoading } = useRequest(
    async () => {
      const result = await getMetricList({});
      return result;
    },
    {
      manual: false,
      onSuccess: (data) => {
        setAllDimensions(data.list || []);
      }
    }
  );

  // 处理维度显示信息
  const processedDimensions = useMemo(() => {
    return allDimensions.map((dimension) => {
      // 如果是内置维度，使用国际化信息
      if (dimension.type === EvalMetricTypeEnum.Builtin) {
        const dimensionName = getBuiltinDimensionNameFromId(dimension._id);
        const builtinInfo = getBuiltinDimensionInfo(dimensionName);
        if (builtinInfo) {
          return {
            ...dimension,
            name: t(builtinInfo.name),
            description: t(builtinInfo.description)
          };
        }
      }
      return dimension;
    });
  }, [allDimensions, t]);

  // 前端搜索过滤
  const filteredDimensions = useMemo(() => {
    if (!searchValue.trim()) {
      return processedDimensions;
    }
    return processedDimensions.filter(
      (dimension) =>
        dimension.name.toLowerCase().includes(searchValue.toLowerCase()) ||
        (dimension.description &&
          dimension.description.toLowerCase().includes(searchValue.toLowerCase()))
    );
  }, [processedDimensions, searchValue]);

  const { openConfirm, ConfirmModal } = useConfirm({
    type: 'delete'
  });

  const { runAsync: onDeleteMetric } = useRequest(deleteMetric, {
    onSuccess: () => {
      fetchAllDimensions();
    },
    errorToast: t('dashboard_evaluation:delete_failed'),
    successToast: t('dashboard_evaluation:delete_success')
  });

  const handleDeleteDimension = (dimensionId: string) => {
    onDeleteMetric(dimensionId);
  };

  return (
    <>
      <Flex alignItems={'center'} data-testid="dashboard-evaluation-dimension-index-flex-1">
        {Tab}
        <Box flex={1} data-testid="dashboard-evaluation-dimension-index-box-1" />
        <HStack
          spacing={4}
          flexShrink={0}
          data-testid="dashboard-evaluation-dimension-index-hstack-1"
        >
          <InputGroup w={'250px'} data-testid="dashboard-evaluation-dimension-index-input-group-1">
            <InputLeftElement data-testid="dashboard-evaluation-dimension-index-inputleftelement-in">
              <MyIcon
                name={'common/searchLight'}
                w={'16px'}
                color={'myGray.500'}
                data-testid="dashboard-evaluation-dimension-index-icon-1"
              />
            </InputLeftElement>
            <Input
              placeholder={t('dashboard_evaluation:search_dimension')}
              value={searchValue}
              onChange={(e) => setSearchValue(e.target.value)}
              bg={'white'}
              data-testid="dashboard-evaluation-dimension-index-input-1"
            />
          </InputGroup>
          <Button
            onClick={() => {
              router.push('/dashboard/evaluation/dimension/create');
            }}
            h={9}
            px={4}
            flexShrink={0}
            leftIcon={
              <MyIcon
                name={'common/addLight'}
                w={4}
                data-testid="dashboard-evaluation-dimension-index-icon-2"
              />
            }
            data-testid="dashboard-evaluation-dimension-index-btn-1"
          >
            {t('dashboard_evaluation:create_dimension')}
          </Button>
        </HStack>
      </Flex>

      <MyBox
        flex={'1 0 0'}
        h={0}
        isLoading={isLoading}
        data-testid="dashboard-evaluation-dimension-index-box-1-1"
      >
        <TableContainer
          h={'100%'}
          overflowY={'auto'}
          fontSize={'sm'}
          data-testid="dashboard-evaluation-dimension-index-table-container-1"
        >
          <Table data-testid="dashboard-evaluation-dimension-index-table-1">
            <Thead data-testid="dashboard-evaluation-dimension-index-thead-1">
              <Tr data-testid="dashboard-evaluation-dimension-index-tr-1">
                <Th data-testid="dashboard-evaluation-dimension-index-th-1">
                  {t('dashboard_evaluation:dimension_name')}
                </Th>
                <Th data-testid="dashboard-evaluation-dimension-index-th-2">
                  {t('dashboard_evaluation:description')}
                </Th>
                <Th data-testid="dashboard-evaluation-dimension-index-th-3">
                  {t('dashboard_evaluation:create_update_time')}
                </Th>
                <Th data-testid="dashboard-evaluation-dimension-index-th-4">
                  {t('dashboard_evaluation:creator')}
                </Th>
                <Th data-testid="dashboard-evaluation-dimension-index-th-5"></Th>
              </Tr>
            </Thead>
            <Tbody data-testid="dashboard-evaluation-dimension-index-tbody-1">
              {filteredDimensions.map((dimension) => (
                <Tr
                  key={dimension._id}
                  _hover={{ bg: 'myGray.100' }}
                  cursor={dimension.type === EvalMetricTypeEnum.Custom ? 'pointer' : 'default'}
                  onClick={
                    dimension.type === EvalMetricTypeEnum.Custom
                      ? () => {
                          router.push({
                            pathname: '/dashboard/evaluation/dimension/edit',
                            query: { id: dimension._id }
                          });
                        }
                      : undefined
                  }
                  data-testid="dashboard-evaluation-dimension-index-tr-2"
                >
                  <Td data-testid="dashboard-evaluation-dimension-index-td-1">
                    <HStack spacing={2} data-testid="dashboard-evaluation-dimension-index-hstack-2">
                      <Text data-testid="dashboard-evaluation-dimension-index-text-1">
                        {dimension.name}
                      </Text>
                      {dimension.type === EvalMetricTypeEnum.Builtin && (
                        <MyTag
                          colorSchema="gray"
                          data-testid="dashboard-evaluation-dimension-index-tag-1"
                        >
                          {t('dashboard_evaluation:builtin')}
                        </MyTag>
                      )}
                    </HStack>
                  </Td>
                  <Td data-testid="dashboard-evaluation-dimension-index-td-2">
                    {dimension.description || '-'}
                  </Td>
                  <Td data-testid="dashboard-evaluation-dimension-index-td-3">
                    {dimension.type === EvalMetricTypeEnum.Builtin ? (
                      <Box data-testid="dashboard-evaluation-dimension-index-box-2">-</Box>
                    ) : (
                      <>
                        <Box data-testid="dashboard-evaluation-dimension-index-box-3">
                          {format(new Date(dimension.createTime), 'yyyy-MM-dd HH:mm:ss')}
                        </Box>
                        <Box data-testid="dashboard-evaluation-dimension-index-box-4">
                          {format(new Date(dimension.updateTime), 'yyyy-MM-dd HH:mm:ss')}
                        </Box>
                      </>
                    )}
                  </Td>
                  <Td data-testid="dashboard-evaluation-dimension-index-td-4">
                    {dimension.sourceMember?.name ? (
                      <Flex
                        alignItems={'center'}
                        gap={1.5}
                        data-testid="dashboard-evaluation-dimension-index-flex-2"
                      >
                        <Avatar
                          src={dimension.sourceMember?.avatar}
                          w={5}
                          borderRadius={'full'}
                          border={'1px solid'}
                          borderColor={'myGray.200'}
                          data-testid="dashboard-evaluation-dimension-index-avatar-1"
                        />
                        <Box data-testid="dashboard-evaluation-dimension-index-box-5">
                          {dimension.sourceMember.name}
                        </Box>
                      </Flex>
                    ) : (
                      <Box data-testid="dashboard-evaluation-dimension-index-box-6">-</Box>
                    )}
                  </Td>
                  <Td
                    onClick={(e) => e.stopPropagation()}
                    data-testid="dashboard-evaluation-dimension-index-td-5"
                  >
                    {dimension.type === EvalMetricTypeEnum.Custom && (
                      <MyIconButton
                        icon="delete"
                        w={'24px'}
                        h={'24px'}
                        hoverBg="red.50"
                        hoverColor={'red.600'}
                        onClick={() =>
                          openConfirm({
                            onConfirm: async () => {
                              await handleDeleteDimension(dimension._id);
                            },
                            customContent: t('dashboard_evaluation:confirm_delete_dimension')
                          })()
                        }
                        data-testid="dashboard-evaluation-dimension-index-delete-icon-btn"
                      />
                    )}
                  </Td>
                </Tr>
              ))}
            </Tbody>
          </Table>
          {filteredDimensions.length === 0 && (
            <EmptyTip
              text={t('dashboard_evaluation:no_data')}
              pt={'30vh'}
              data-testid="dashboard-evaluation-dimension-index-empty-tip-1"
            />
          )}
        </TableContainer>
      </MyBox>

      <ConfirmModal data-testid="dashboard-evaluation-dimension-index-confirm-modal-1" />
    </>
  );
};

export default EvaluationDimensions;
