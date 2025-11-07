/**
 * FastGPT 评估任务详情页 Hooks 抽离方案 - 结合现有 Context 的优化版
 * 
 * 现有 Context 分析：
 * 
 * 优点：
 * 1. 已经提供了完整的数据管理接口
 * 2. 使用 useRequest2 优化了请求逻辑
 * 3. 有完善的错误处理和加载状态管理
 * 4. 实现了轮询机制
 * 
 * 问题：
 * 1. Context 过于庞大，包含了太多职责
 * 2. 组件内部仍有大量计算逻辑和 UI 状态
 * 3. 数据流不够清晰，组件和 Context 耦合度高
 * 4. 缺少纯计算逻辑的抽离
 */

/**
 * 优化方案：分层架构 + 现有 Context
 */

/**
 * 1. 保留并优化现有 Context (数据层)
 * 
 * 职责：仅负责数据获取和基础状态管理
 * 优化点：
 * - 将 Context 拆分为多个小 Context
 * - 减少单个 Context 的职责
 * - 优化数据更新逻辑
 */

// 拆分后的 Context 结构：

/**
 * 1.1 EvaluationDataContext (纯数据 Context)
 * 
 * 职责：只管理数据，不管理操作
 */
const EvaluationDataContext = createContext<{
  taskDetail: EvaluationDisplayType;
  statsData: EvaluationStatsResponse | null;
  summaryData: EvaluationSummaryResponse | null;
  evaluationDetail: EvaluationDisplayType | null;
  appDetail: AppDetailType | null;
}>({
  taskDetail: defaultTaskDetail,
  statsData: null,
  summaryData: null,
  evaluationDetail: null,
  appDetail: null
});

/**
 * 1.2 EvaluationLoadingContext (加载状态 Context)
 * 
 * 职责：管理所有加载状态
 */
const EvaluationLoadingContext = createContext<LoadingState>(defaultLoading);

/**
 * 1.3 EvaluationActionsContext (操作接口 Context)
 * 
 * 职责：提供所有操作接口
 */
const EvaluationActionsContext = createContext<{
  loadTaskDetail: (id: string) => Promise<EvaluationDisplayType>;
  loadAllData: (taskDetailData?: EvaluationDisplayType) => Promise<void>;
  refreshAllData: () => Promise<void>;
  refreshStats: () => Promise<void>;
  refreshEvaluationItems: () => Promise<void>;
  loadSummary: () => Promise<void>;
  deleteItem: (itemId: string) => Promise<void>;
  retryItem: (itemId: string) => Promise<void>;
  updateItem: (itemId: string, data: UpdateEvaluationItemRequest) => Promise<void>;
  retryFailedItems: () => Promise<void>;
  exportItems: (format?: string) => Promise<void>;
  generateSummary: () => Promise<void>;
  generateSummaryForMetrics: (params: { evalId: string; metricIds: string[] }) => Promise<void>;
}>({
  // 默认值...
});

/**
 * 1.4 EvaluationSearchContext (搜索状态 Context)
 * 
 * 职责：管理搜索相关状态
 */
const EvaluationSearchContext = createContext<{
  searchValue: string;
  totalItems: number;
  filterParams: Record<string, any>;
  setSearchValue: (value: string) => void;
  setTotalItems: (total: number) => void;
  setFilterParams: (params: Record<string, any>) => void;
}>({
  searchValue: '',
  totalItems: 0,
  filterParams: {},
  setSearchValue: () => {},
  setTotalItems: () => {},
  setFilterParams: () => {}
});

/**
 * 2. 新增计算逻辑 Hooks (计算层)
 * 
 * 职责：基于 Context 数据进行纯计算
 * 优势：纯函数，易于测试，无副作用
 */

/**
 * 2.1 useEvaluationStatus (状态计算 Hook)
 * 
 * 职责：计算各种状态标识
 */
const useEvaluationStatus = () => {
  const { evaluationDetail, statsData } = useEvaluationDataContext();
  
  const isQueuingOrEvaluating = useMemo(() => {
    if (!evaluationDetail?.status) return false;
    return (
      evaluationDetail.status === EvaluationStatusEnum.queuing ||
      evaluationDetail.status === EvaluationStatusEnum.evaluating
    );
  }, [evaluationDetail]);

  const isAllDataFailed = useMemo(() => {
    if (!evaluationDetail?.status || !statsData) return false;
    return (
      evaluationDetail.status === EvaluationStatusEnum.error && statsData.error === statsData.total
    );
  }, [evaluationDetail, statsData]);

  const isNormalCompleted = useMemo(() => {
    if (!evaluationDetail?.status) return false;
    return (
      evaluationDetail.status === EvaluationStatusEnum.completed ||
      (evaluationDetail.status === EvaluationStatusEnum.error && !isAllDataFailed)
    );
  }, [evaluationDetail, isAllDataFailed]);

  return {
    isQueuingOrEvaluating,
    isAllDataFailed,
    isNormalCompleted
  };
};

/**
 * 2.2 useEvaluationComputed (计算属性 Hook)
 * 
 * 职责：计算各种派生数据
 */
const useEvaluationComputed = (selectedIndex: number, evaluationItems: EvaluationItemDisplayType[]) => {
  const { summaryData } = useEvaluationDataContext();
  
  // 计算加权综合阈值
  const aggregateThreshold = useMemo(() => {
    if (!summaryData?.data || summaryData.data.length === 0) {
      return 0.8;
    }

    let totalWeightedThreshold = 0;
    let totalWeight = 0;

    summaryData.data.forEach((item) => {
      const weight = item.weight || 0;
      const threshold = item.threshold || 0.8;

      totalWeightedThreshold += (threshold * weight) / 100;
      totalWeight += weight;
    });

    if (totalWeight === 0) {
      const totalThreshold = summaryData.data.reduce(
        (sum, item) => sum + (item.threshold || 0.8),
        0
      );
      return totalThreshold / summaryData.data.length;
    }

    return totalWeightedThreshold;
  }, [summaryData]);

  // 计算选中项详情
  const selectedItem = useMemo(() => {
    return evaluationItems[selectedIndex] || null;
  }, [evaluationItems, selectedIndex]);

  // 计算评测维度
  const evaluationDimensions = useMemo(() => {
    if (
      !selectedItem ||
      selectedItem.status !== EvaluationStatusEnum.completed ||
      !selectedItem.evaluatorOutputs
    ) {
      return [];
    }

    return selectedItem.evaluatorOutputs.map((output, index) => {
      const builtinInfo = getBuiltinDimensionInfo(output.metricName);
      const displayName = builtinInfo ? t(builtinInfo.name) : output.metricName;
      const evaluator = selectedItem.evaluators?.[index];
      const threshold = evaluator?.thresholdValue || 0.8;

      return {
        name: displayName,
        score: formatScoreToPercentage(output.data?.score || 0),
        threshold: formatScoreToPercentage(threshold),
        description: output.data?.reason || '-'
      };
    });
  }, [selectedItem, t]);

  // 计算错误信息
  const errorMessages = useMemo(() => {
    if (!selectedItem || selectedItem.status !== EvaluationStatusEnum.error) {
      return [];
    }

    const messages: string[] = [];

    if (selectedItem.errorMessage) {
      messages.push(t(selectedItem.errorMessage));
    }

    if (
      messages.length === 0 &&
      selectedItem.evaluatorOutputs &&
      selectedItem.evaluatorOutputs.length > 0
    ) {
      selectedItem.evaluatorOutputs.forEach((output) => {
        if (output.status === MetricResultStatusEnum.Failed && output.data?.reason) {
          messages.push(t(output.data.reason));
        }
      });
    }

    return messages;
  }, [selectedItem, t]);

  // 计算表头
  const tableHeaders = useMemo(() => {
    if (evaluationItems.length === 0) return [];

    const firstItem = evaluationItems[0];
    const evaluators = firstItem.evaluators || [];

    const headers = [
      { key: 'question', label: t('dashboard_evaluation:question_column'), flex: 3 }
    ];

    if (evaluators.length < 3) {
      evaluators.forEach((evaluator, index) => {
        const matchedDimension =
          BUILTIN_DIMENSION_MAP[evaluator.metric.name as keyof typeof BUILTIN_DIMENSION_MAP];
        const displayName = matchedDimension ? t(matchedDimension.name) : evaluator.metric.name;

        headers.push({
          key: `metric_${index}`,
          label: displayName,
          flex: 1
        });
      });
    } else {
      headers.push({
        key: 'totalScore',
        label: t('dashboard_evaluation:comprehensive_score_column'),
        flex: 1
      });
    }

    return headers;
  }, [evaluationItems, t]);

  return {
    aggregateThreshold,
    selectedItem,
    evaluationDimensions,
    errorMessages,
    tableHeaders
  };
};

/**
 * 3. UI 状态管理 Hooks (UI 层)
 * 
 * 职责：管理纯 UI 相关状态
 */

/**
 * 3.1 useEvaluationUI (UI 状态 Hook)
 * 
 * 职责：管理弹窗、编辑状态等 UI 状态
 */
const useEvaluationUI = () => {
  const [selectedIndex, setSelectedIndex] = useState(0);
  const [editing, setEditing] = useState(false);
  const [modifyDataset, setModifyDataset] = useState(true);
  const [selectedDimension, setSelectedDimension] = useState(0);
  const [selectedSummaryIndex, setSelectedSummaryIndex] = useState(0);
  
  const {
    isOpen: isSavePopoverOpen,
    onOpen: onSavePopoverOpen,
    onClose: onSavePopoverClose
  } = useDisclosure();
  
  const {
    isOpen: isConfigParamsOpen,
    onOpen: onConfigParamsOpen,
    onClose: onConfigParamsClose
  } = useDisclosure();
  
  const {
    isOpen: isDetailedResponseOpen,
    onOpen: onDetailedResponseOpen,
    onClose: onDetailedResponseClose
  } = useDisclosure();

  return {
    // 状态
    selectedIndex,
    setSelectedIndex,
    editing,
    setEditing,
    modifyDataset,
    setModifyDataset,
    selectedDimension,
    setSelectedDimension,
    selectedSummaryIndex,
    setSelectedSummaryIndex,
    
    // 弹窗状态
    isSavePopoverOpen,
    onSavePopoverOpen,
    onSavePopoverClose,
    isConfigParamsOpen,
    onConfigParamsOpen,
    onConfigParamsClose,
    isDetailedResponseOpen,
    onDetailedResponseOpen,
    onDetailedResponseClose
  };
};

/**
 * 3.2 useEvaluationForm (表单状态 Hook)
 * 
 * 职责：管理表单相关状态和操作
 */
const useEvaluationForm = () => {
  const { register, handleSubmit, reset, setValue } = useForm();
  
  const resetForm = useCallback(() => {
    reset();
  }, [reset]);

  const handleEdit = useCallback((selectedItem: any) => {
    if (selectedItem) {
      reset({
        question: selectedItem.dataItem.userInput,
        expectedResponse: selectedItem.dataItem.expectedOutput
      });
    }
  }, [reset]);

  return {
    register,
    handleSubmit,
    reset,
    setValue,
    resetForm,
    handleEdit
  };
};

/**
 * 4. 业务逻辑 Hooks (业务层)
 * 
 * 职责：封装业务逻辑
 */

/**
 * 4.1 useEvaluationItems (评估项管理 Hook)
 * 
 * 职责：管理评估项列表相关逻辑
 */
const useEvaluationItems = (taskId: string, currentTab: TabEnum) => {
  const { searchValue, filterParams } = useEvaluationSearchContext();
  const { setEvaluationItems, setTotalItems } = useEvaluationSearchContext();
  const { refreshStats } = useEvaluationActionsContext();

  // 滚动分页参数
  const scrollParams = useMemo(
    () => ({
      evalId: taskId,
      ...(searchValue && { [EvalDatasetDataKeyEnum.UserInput]: searchValue }),
      ...getTabFilterParams(currentTab)
    }),
    [taskId, searchValue, currentTab]
  );

  // 空状态提示组件
  const EmptyTipDom = useMemo(
    () => <EmptyTip text={t('dashboard_evaluation:no_data_available')} />,
    [t]
  );

  // 使用滚动分页获取评估项列表
  const {
    data: evaluationItems,
    ScrollData,
    total: totalItems,
    refreshList: refreshEvaluationItems,
    setData: setEvaluationItemsData,
    fetchData: fetchEvaluationItems
  } = useScrollPagination(getEvaluationItemList, {
    pageSize: 20,
    params: scrollParams,
    refreshDeps: [searchValue, taskId, currentTab],
    EmptyTip: EmptyTipDom,
    errorToast: ''
  });

  // 同步数据到 Context
  useEffect(() => {
    setEvaluationItems(evaluationItems);
    setTotalItems(totalItems);
  }, [evaluationItems, totalItems, setEvaluationItems, setTotalItems]);

  // 智能轮询刷新函数
  const smartRefreshData = useCallback(async () => {
    if (!taskId || evaluationItems.length === 0) return;

    try {
      const selectedPageIndex = Math.floor(selectedIndex / 20);
      const pagesToLoad = selectedPageIndex + 1;
      let allData: any[] = [];

      for (let page = 0; page < pagesToLoad; page++) {
        const offset = page * 20;
        const response = await getEvaluationItemList({
          ...scrollParams,
          offset,
          pageSize: 20
        });

        allData = [...allData, ...response.list];

        if (allData.length >= response.total) {
          break;
        }
      }

      setEvaluationItemsData(allData);
    } catch (error) {
      console.error('Smart refresh error:', error);
      refreshEvaluationItems();
    }
  }, [taskId, evaluationItems, selectedIndex, scrollParams, setEvaluationItemsData, refreshEvaluationItems]);

  return {
    evaluationItems,
    totalItems,
    ScrollData,
    refreshEvaluationItems,
    fetchEvaluationItems,
    smartRefreshData
  };
};

/**
 * 5. 组合 Hook (组合层)
 * 
 * 职责：组合各个 Hook，提供统一接口
 */

/**
 * 5.1 useEvaluationDetail (主 Hook)
 * 
 * 职责：组合所有 Hook，提供完整的评估详情页功能
 */
const useEvaluationDetail = (taskId: string, currentTab: TabEnum) => {
  // 使用各个 Context
  const dataContext = useEvaluationDataContext();
  const loadingContext = useEvaluationLoadingContext();
  const actionsContext = useEvaluationActionsContext();
  const searchContext = useEvaluationSearchContext();

  // 使用计算逻辑 Hooks
  const status = useEvaluationStatus();
  
  // 使用 UI 状态 Hooks
  const uiState = useEvaluationUI();
  const formState = useEvaluationForm();
  
  // 使用业务逻辑 Hooks
  const itemsState = useEvaluationItems(taskId, currentTab);
  
  // 使用计算属性 Hooks
  const computed = useEvaluationComputed(uiState.selectedIndex, itemsState.evaluationItems);

  // 处理搜索
  const { run: debouncedSearch } = useDebounceFn(
    (value: string) => {
      searchContext.setSearchValue(value);
      uiState.setSelectedIndex(0);
      uiState.setEditing(false);
    },
    { wait: 500 }
  );

  const handleSearch = useCallback(
    (value: string) => {
      debouncedSearch(value);
    },
    [debouncedSearch]
  );

  // 处理保存
  const handleSave = useCallback(
    async (data: any) => {
      if (!computed.selectedItem) return;

      try {
        await actionsContext.updateItem(computed.selectedItem._id, {
          evalItemId: computed.selectedItem._id,
          [EvalDatasetDataKeyEnum.UserInput]: data.question,
          [EvalDatasetDataKeyEnum.ExpectedOutput]: data.expectedResponse,
          modifyDataset: uiState.modifyDataset
        });
        
        await itemsState.refreshEvaluationItems();
        uiState.setEditing(false);
        uiState.onSavePopoverClose();
      } catch (error) {
        console.error('save error:', error);
      }
    },
    [computed.selectedItem, actionsContext, itemsState, uiState]
  );

  // 其他处理函数...

  return {
    // 数据
    ...dataContext,
    ...loadingContext,
    ...searchContext,
    ...itemsState,
    
    // 状态
    ...status,
    ...computed,
    
    // UI 状态
    ...uiState,
    ...formState,
    
    // 操作
    handleSearch,
    handleSave,
    // 其他操作...
  };
};

/**
 * 最终组件结构：
 * 
 * const Detail = ({ taskId, currentTab }: Props) => {
 *   const evaluation = useEvaluationDetail(taskId, currentTab);
 *   
 *   // 简洁的渲染逻辑
 *   return (
 *     <Flex h={'100%'} py={3} pl={1} pr={3} gap={2}>
 *       {/* 使用 evaluation 中的数据和方法 *\/}
 *     </Flex>
 *   );
 * };
 * 
 * const Render = (data: Props) => (
 *   <TaskPageContextProvider taskId={data.taskId}>
 *     <Detail {...data} />
 *   </TaskPageContextProvider>
 * );
 */

/**
 * 优化方案的优势：
 * 
 * 1. 职责分离清晰：
 *    - Context 层：数据管理
 *    - 计算层：纯计算逻辑
 *    - UI 层：UI 状态管理
 *    - 业务层：业务逻辑封装
 *    - 组合层：统一接口
 * 
 * 2. 复用性强：
 *    - 每个 Hook 都可以独立使用
 *    - 计算逻辑可以在其他组件中复用
 *    - UI 状态管理可以复用
 * 
 * 3. 易于测试：
 *    - 纯计算逻辑易于单元测试
 *    - 每个 Hook 可以独立测试
 *    - 依赖注入便于模拟测试
 * 
 * 4. 性能优化：
 *    - 计算逻辑使用 useMemo 优化
 *    - 状态更新粒度细，减少重渲染
 *    - 可以针对特定 Hook 进行优化
 * 
 * 5. 维护性好：
 *    - 代码结构清晰，易于理解
 *    - 修改影响范围小
 *    - 新增功能方便
 * 
 * 实施建议：
 * 
 * 1. 第一步：拆分现有 Context
 * 2. 第二步：创建计算逻辑 Hooks
 * 3. 第三步：创建 UI 状态 Hooks
 * 4. 第四步：创建业务逻辑 Hooks
 * 5. 第五步：创建组合 Hook
 * 6. 第六步：重构主组件
 * 7. 第七步：全面测试
 */