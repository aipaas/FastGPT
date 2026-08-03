import React, { useState, useCallback } from 'react';
import { useDebounceFn } from 'ahooks';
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
  Input,
  InputGroup,
  InputLeftElement
} from '@chakra-ui/react';
import Avatar from '@fastgpt/web/components/common/Avatar';
import MyBox from '@fastgpt/web/components/common/MyBox';
import MyIconButton from '@fastgpt/web/components/common/Icon/button';
import MyMenu from '@fastgpt/web/components/common/MyMenu';
import MyIcon from '@fastgpt/web/components/common/Icon';
import { useConfirm } from '@fastgpt/web/hooks/useConfirm';
import { useRequest } from '@fastgpt/web/hooks/useRequest';
import { usePagination } from '@fastgpt/web/hooks/usePagination';
import { format } from 'date-fns';
import { useEditTitle } from '@/web/common/hooks/useEditTitle';
import { useTranslation } from 'next-i18next';
import MyTooltip from '@fastgpt/web/components/common/MyTooltip';
import AppSelectWithAll from '@/pageComponents/dashboard/evaluation/task/AppSelectWithAll';
import EmptyTip from '@fastgpt/web/components/common/EmptyTip';
import { useRouter } from 'next/router';
import CreateModal from '@/pageComponents/dashboard/evaluation/task/CreateModal';
import {
  deleteEvaluation,
  putUpdateEvaluation,
  getEvaluationList,
  postRetryFailedEvaluationItems
} from '@/web/core/evaluation/task';
import type { EvaluationDisplayType } from '@fastgpt/global/core/evaluation/type';
import type { PaginationProps, PaginationResponse } from '@fastgpt/global/openapi/api';
import {
  EvaluationStatusEnum,
  EvaluationStatusMap
} from '@fastgpt/global/core/evaluation/constants';
import { getBuiltinDimensionInfo, formatScoreToPercentage } from '@/web/core/evaluation/utils';

const EvaluationTasks = ({ Tab }: { Tab: React.ReactNode }) => {
  const router = useRouter();
  const [searchValue, setSearchValue] = useState('');
  const [localSearchValue, setLocalSearchValue] = useState('');
  const [appFilter, setAppFilter] = useState('');
  const [isCreateModalOpen, setIsCreateModalOpen] = useState(false);
  const { t } = useTranslation();

  const getEvaluationListAdapter = async (
    data: PaginationProps<{ searchKey: string; appFilter: string }>
  ): Promise<PaginationResponse<EvaluationDisplayType>> => {
    return getEvaluationList({
      pageNum: Number(data.pageNum),
      pageSize: Number(data.pageSize),
      searchKey: data.searchKey,
      appId: data.appFilter || undefined
    });
  };

  // 防抖处理的搜索函数
  const { run: debouncedSearch } = useDebounceFn(
    (value: string) => {
      setSearchValue(value);
    },
    {
      wait: 500 // 500ms 的防抖延迟
    }
  );

  // 处理搜索输入变化
  const handleSearch = useCallback(
    (value: string) => {
      // 立即更新本地搜索值，使输入框内容即时更新
      setLocalSearchValue(value);
      // 防抖处理实际的搜索操作
      debouncedSearch(value);
    },
    [debouncedSearch]
  );

  // 当 searchValue 变化时，同步更新本地搜索值
  React.useEffect(() => {
    setLocalSearchValue(searchValue);
  }, [searchValue]);

  // 使用分页Hook
  const {
    data: tasks,
    Pagination,
    getData: fetchData,
    isLoading,
    total
  } = usePagination<{ searchKey: string; appFilter: string }, EvaluationDisplayType>(
    getEvaluationListAdapter,
    {
      defaultPageSize: 10,
      params: {
        searchKey: searchValue,
        appFilter
      },
      EmptyTip: <EmptyTip data-testid="dashboard-evaluation-task-index-empty-tip-1" />,
      refreshDeps: [searchValue, appFilter]
    }
  );

  const { openConfirm, ConfirmModal } = useConfirm({
    type: 'delete'
  });

  const { onOpenModal: onOpenEditTitleModal, EditModal: EditTitleModal } = useEditTitle({
    title: t('common:Rename')
  });

  const { runAsync: onUpdateTaskName } = useRequest(
    (evalId: string, newName: string) => {
      return putUpdateEvaluation({
        evalId,
        name: newName
      });
    },
    {
      onSuccess: () => {
        fetchData();
      },
      errorToast: t('common:update_failed'),
      successToast: t('common:update_success')
    }
  );

  const { runAsync: onDeleteEvaluation } = useRequest(deleteEvaluation, {
    onSuccess: () => {
      fetchData();
    },
    errorToast: t('dashboard_evaluation:delete_failed'),
    successToast: t('dashboard_evaluation:delete_success')
  });

  // 渲染评测结果
  const renderEvaluationResult = (task: EvaluationDisplayType) => {
    // 1. 当状态为error且所有项目都失败时，显示红色的"异常"
    if (
      task.status === EvaluationStatusEnum.error &&
      task.statistics?.error === task.statistics?.total
    ) {
      return (
        <Box color={'red.600'} data-testid="dashboard-evaluation-task-index-box-1">
          {t('dashboard_evaluation:error')}
        </Box>
      );
    }

    // 2. 当状态为queuing或evaluating时，显示灰色的"评测中"
    if (
      task.status === EvaluationStatusEnum.queuing ||
      task.status === EvaluationStatusEnum.evaluating
    ) {
      return (
        <Box color={'myGray.500'} data-testid="dashboard-evaluation-task-index-box-2">
          {t('dashboard_evaluation:evaluating')}
        </Box>
      );
    }

    // 3. 其他场景判断summaryConfigs
    if (task.summaryData?.summaryConfigs && task.summaryData?.summaryConfigs.length > 0) {
      // 如果summaryConfigs数组长度大于等于3，显示aggregateScore
      if (task.summaryData?.summaryConfigs.length >= 3) {
        return (
          <Box color={'myGray.900'} data-testid="dashboard-evaluation-task-index-box-3">
            {task.aggregateScore !== undefined ? formatScoreToPercentage(task.aggregateScore) : '-'}
          </Box>
        );
      }

      // summaryConfigs数组长度小于3，显示各个维度的分数（换行显示）
      return (
        <Box color={'myGray.900'} data-testid="dashboard-evaluation-task-index-box-4">
          {task.summaryData?.summaryConfigs.map((config, index) => {
            const builtinInfo = getBuiltinDimensionInfo(config.metricName);
            const displayName = builtinInfo?.name || config.metricName;
            const score = formatScoreToPercentage(config.score);
            return (
              <Box
                key={index}
                data-testid="dashboard-evaluation-task-index-box-5"
              >{`${score}(${t(displayName)})`}</Box>
            );
          })}
        </Box>
      );
    }

    return (
      <Box color={'myGray.600'} data-testid="dashboard-evaluation-task-index-box-6">
        -
      </Box>
    );
  };

  const handleDeleteTask = (evalId: string) => {
    onDeleteEvaluation(evalId);
  };

  const handleRenameTask = (task: EvaluationDisplayType) => {
    onOpenEditTitleModal({
      defaultVal: task.name,
      onSuccess: async (newName) => {
        await onUpdateTaskName(task._id, newName);
      }
    });
  };

  const handleRetryErrorData = (evalId: string) => {
    postRetryFailedEvaluationItems({ evalId })
      .then(() => {
        fetchData();
      })
      .catch((error) => {
        console.error('Error retrying failed data:', error);
      });
  };

  const handleCreateNewTask = () => {
    setIsCreateModalOpen(true);
  };

  // 处理创建任务确认
  const handleCreateTaskConfirm = () => {
    fetchData();
  };

  return (
    <>
      <Flex alignItems={'center'} data-testid="dashboard-evaluation-task-index-flex-1">
        {Tab}
        <Box flex={1} data-testid="dashboard-evaluation-task-index-box-7" />
        <HStack spacing={4} flexShrink={0} data-testid="dashboard-evaluation-task-index-hstack-1">
          <Box w={'250px'} data-testid="dashboard-evaluation-task-index-box-8">
            <AppSelectWithAll
              value={appFilter}
              onSelect={setAppFilter}
              showAllOption={true}
              data-testid="dashboard-evaluation-task-index-appselectwithall-select-"
            />
          </Box>
          <InputGroup w={'205px'} data-testid="dashboard-evaluation-task-index-input-group-1">
            <InputLeftElement data-testid="dashboard-evaluation-task-index-inputleftelement-input-1">
              <MyIcon
                name={'common/searchLight'}
                w={'16px'}
                color={'myGray.500'}
                data-testid="dashboard-evaluation-task-index-icon-1"
              />
            </InputLeftElement>
            <Input
              placeholder={t('dashboard_evaluation:search_evaluation_task')}
              value={localSearchValue}
              onChange={(e) => handleSearch(e.target.value)}
              bg={'white'}
              data-testid="dashboard-evaluation-task-index-input-1"
            />
          </InputGroup>
          <Button
            h={9}
            px={4}
            flexShrink={0}
            leftIcon={
              <MyIcon
                name={'common/addLight'}
                w={4}
                data-testid="dashboard-evaluation-task-index-icon-2"
              />
            }
            onClick={handleCreateNewTask}
            data-testid="dashboard-evaluation-task-index-create-new-task-btn"
          >
            {t('dashboard_evaluation:create_new')}
          </Button>
        </HStack>
      </Flex>

      <MyBox
        flex={'1 0 0'}
        h={0}
        isLoading={isLoading}
        data-testid="dashboard-evaluation-task-index-box-1-1"
      >
        <TableContainer
          h={'100%'}
          overflowY={'auto'}
          fontSize={'sm'}
          data-testid="dashboard-evaluation-task-index-table-container-1"
        >
          <Table data-testid="dashboard-evaluation-task-index-table-1">
            <Thead data-testid="dashboard-evaluation-task-index-thead-1">
              <Tr data-testid="dashboard-evaluation-task-index-tr-1">
                <Th data-testid="dashboard-evaluation-task-index-th-1">
                  {t('dashboard_evaluation:task_name_column')}
                </Th>
                <Th data-testid="dashboard-evaluation-task-index-th-2">
                  {t('dashboard_evaluation:progress_column')}
                </Th>
                <Th data-testid="dashboard-evaluation-task-index-th-3">
                  {t('dashboard_evaluation:evaluation_app_column')}
                </Th>
                <Th data-testid="dashboard-evaluation-task-index-th-4">
                  {t('dashboard_evaluation:app_version_column')}
                </Th>
                <Th data-testid="dashboard-evaluation-task-index-th-5">
                  {t('dashboard_evaluation:evaluation_result_column')}
                </Th>
                <Th data-testid="dashboard-evaluation-task-index-th-6">
                  {t('dashboard_evaluation:start_finish_time_column')}
                </Th>
                <Th data-testid="dashboard-evaluation-task-index-th-7">
                  {t('dashboard_evaluation:executor_column')}
                </Th>
                <Th data-testid="dashboard-evaluation-task-index-th-8"></Th>
              </Tr>
            </Thead>
            <Tbody data-testid="dashboard-evaluation-task-index-tbody-1">
              {tasks.map((task) => (
                <Tr
                  key={task._id}
                  _hover={{ bg: 'myGray.100' }}
                  cursor={'pointer'}
                  onClick={() => {
                    router.push({
                      pathname: '/dashboard/evaluation/task/detail',
                      query: {
                        taskId: task._id
                      }
                    });
                  }}
                  data-testid="dashboard-evaluation-task-index-tr-2"
                >
                  <Td data-testid="dashboard-evaluation-task-index-td-1">{task.name}</Td>
                  <Td data-testid="dashboard-evaluation-task-index-td-2">
                    {task.status === EvaluationStatusEnum.queuing && (
                      <Box color={'myGray.600'} data-testid="dashboard-evaluation-task-index-box-9">
                        {t(EvaluationStatusMap[task.status]?.name)}
                      </Box>
                    )}
                    {task.status === EvaluationStatusEnum.completed &&
                    task.statistics?.completed === task.statistics?.total ? (
                      <Box color={'green.600'} data-testid="dashboard-evaluation-task-index-box-10">
                        {t(EvaluationStatusMap[task.status]?.name)}
                      </Box>
                    ) : (
                      task.status !== EvaluationStatusEnum.queuing && (
                        <HStack spacing={1} data-testid="dashboard-evaluation-task-index-hstack-2">
                          <Box data-testid="dashboard-evaluation-task-index-box-11">
                            <Box
                              as="span"
                              color={'myGray.900'}
                              data-testid="dashboard-evaluation-task-index-box-12"
                            >
                              {task.statistics?.completed || 0}
                            </Box>
                            <Box
                              as="span"
                              color={'myGray.600'}
                              data-testid="dashboard-evaluation-task-index-box-13"
                            >
                              /{task.statistics?.total || 0}
                            </Box>
                          </Box>
                          {task.statistics?.error && task.statistics.error > 0 && (
                            <MyTooltip
                              label={t('dashboard_evaluation:error_data_tooltip', {
                                count: task.statistics.error
                              })}
                              data-testid="dashboard-evaluation-task-index-tooltip-1"
                            >
                              <MyIcon
                                name={'common/info'}
                                w={'14px'}
                                color={'red.600'}
                                data-testid="dashboard-evaluation-task-index-icon-3"
                              />
                            </MyTooltip>
                          )}
                        </HStack>
                      )
                    )}
                  </Td>
                  <Td data-testid="dashboard-evaluation-task-index-td-3">
                    <HStack data-testid="dashboard-evaluation-task-index-hstack-3">
                      <Avatar
                        src={task.target.config.avatar}
                        borderRadius={'sm'}
                        w={'1.5rem'}
                        data-testid="dashboard-evaluation-task-index-avatar-1"
                      />
                      <Box flex={'1 0 0'} data-testid="dashboard-evaluation-task-index-box-14">
                        {task.target.config.appName}
                      </Box>
                    </HStack>
                  </Td>
                  <Td data-testid="dashboard-evaluation-task-index-td-4">
                    {task.target.config.versionName || '-'}
                  </Td>
                  <Td data-testid="dashboard-evaluation-task-index-td-5">
                    {renderEvaluationResult(task)}
                  </Td>
                  <Td data-testid="dashboard-evaluation-task-index-td-6">
                    <Box data-testid="dashboard-evaluation-task-index-box-15">
                      {format(new Date(task.createTime), 'yyyy-MM-dd HH:mm:ss')}
                    </Box>
                    <Box data-testid="dashboard-evaluation-task-index-box-16">
                      {task.finishTime
                        ? format(new Date(task.finishTime), 'yyyy-MM-dd HH:mm:ss')
                        : '-'}
                    </Box>
                  </Td>
                  <Td data-testid="dashboard-evaluation-task-index-td-7">
                    <Flex
                      alignItems={'center'}
                      gap={1.5}
                      data-testid="dashboard-evaluation-task-index-flex-2"
                    >
                      <Avatar
                        src={task.sourceMember.avatar}
                        w={5}
                        borderRadius={'full'}
                        border={'1px solid'}
                        borderColor={'myGray.200'}
                        data-testid="dashboard-evaluation-task-index-avatar-2"
                      />
                      <Box data-testid="dashboard-evaluation-task-index-box-17">
                        {task.sourceMember.name}
                      </Box>
                    </Flex>
                  </Td>
                  <Td
                    onClick={(e) => e.stopPropagation()}
                    data-testid="dashboard-evaluation-task-index-td-8"
                  >
                    <MyMenu
                      menuList={[
                        {
                          label: '',
                          children: [
                            ...(task.statistics?.error && task.statistics.error > 0
                              ? [
                                  {
                                    icon: 'common/retryLight',
                                    label: t('dashboard_evaluation:retry_error_data'),
                                    onClick: () => handleRetryErrorData(task._id)
                                  }
                                ]
                              : []),
                            {
                              icon: 'edit',
                              label: t('dashboard_evaluation:rename'),
                              onClick: () => handleRenameTask(task)
                            }
                          ]
                        },
                        {
                          children: [
                            {
                              type: 'danger',
                              icon: 'delete',
                              label: t('dashboard_evaluation:delete'),
                              onClick: () =>
                                openConfirm({
                                  onConfirm: async () => {
                                    await handleDeleteTask(task._id);
                                  },
                                  customContent: t('dashboard_evaluation:confirm_delete_task')
                                })()
                            }
                          ]
                        }
                      ]}
                      Button={
                        <MyIconButton
                          icon={'more'}
                          data-testid="dashboard-evaluation-task-index-myiconbutton-el-1"
                        />
                      }
                      data-testid="dashboard-evaluation-task-index-mymenu-menu-1"
                    />
                  </Td>
                </Tr>
              ))}
            </Tbody>
          </Table>
          {total === 0 && (
            <EmptyTip
              text={t('dashboard_evaluation:no_data')}
              pt={'30vh'}
              data-testid="dashboard-evaluation-task-index-empty-tip-2"
            />
          )}
        </TableContainer>
      </MyBox>

      <Flex mt={4} justifyContent="center" data-testid="dashboard-evaluation-task-index-flex-3">
        <Pagination data-testid="dashboard-evaluation-task-index-pagination-el-1" />
      </Flex>

      <ConfirmModal data-testid="dashboard-evaluation-task-index-confirm-modal-1" />
      <EditTitleModal data-testid="dashboard-evaluation-task-index-edittitlemodal-modal-1" />
      {isCreateModalOpen && (
        <CreateModal
          isOpen={isCreateModalOpen}
          onClose={() => setIsCreateModalOpen(false)}
          onSubmit={handleCreateTaskConfirm}
          data-testid="dashboard-evaluation-task-index-createmodal-modal-1"
        />
      )}
    </>
  );
};

export default EvaluationTasks;
