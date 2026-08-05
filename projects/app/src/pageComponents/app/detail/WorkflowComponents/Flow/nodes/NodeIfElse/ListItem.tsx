import { Box, Button, Flex, HStack } from '@chakra-ui/react';
import {
  type DraggableProvided,
  type DraggableStateSnapshot
} from '@fastgpt/web/components/common/DndDrag/index';
import Container from '../../components/Container';
import { MinusIcon } from '@chakra-ui/icons';
import { type IfElseListItemType } from '@fastgpt/global/core/workflow/template/system/ifElse/type';
import MyIcon from '@fastgpt/web/components/common/Icon';
import { type ReferenceItemValueType } from '@fastgpt/global/core/workflow/type/io';
import { useTranslation } from 'next-i18next';
import { ReferSelector, useReference } from '../render/RenderInput/templates/Reference';
import { VARIABLE_NODE_ID, WorkflowIOValueTypeEnum } from '@fastgpt/global/core/workflow/constants';
import {
  VariableConditionEnum,
  allConditionList,
  arrayConditionList,
  booleanConditionList,
  numberConditionList,
  objectConditionList,
  renderNumberConditionList,
  stringConditionList
} from '@fastgpt/global/core/workflow/template/system/ifElse/constant';
import { useContextSelector } from 'use-context-selector';
import React, { useCallback, useMemo } from 'react';
import { WorkflowBufferDataContext } from '../../../context/workflowInitContext';
import MySelect from '@fastgpt/web/components/common/MySelect';
import MyInput from '@/components/MyInput';
import { getElseIFLabel, getHandleId } from '@fastgpt/global/core/workflow/utils';
import { MySourceHandle } from '../render/Handle';
import { Position, useReactFlow } from 'reactflow';
import { getRefData, getWorkflowGlobalVariables } from '@/web/core/workflow/utils';
import DragIcon from '@fastgpt/web/components/common/DndDrag/DragIcon';
import { AppContext } from '@/pageComponents/app/detail/context';
import MyNumberInput from '@fastgpt/web/components/common/Input/NumberInput';
import MyTooltip from '@fastgpt/web/components/common/MyTooltip';
import MyIconButton from '@fastgpt/web/components/common/Icon/button';
import { WorkflowActionsContext } from '../../../context/workflowActionsContext';
import { useMemoEnhance } from '@fastgpt/web/hooks/useMemoEnhance';

const ListItem = ({
  provided,
  snapshot,
  conditionIndex,
  conditionItem,
  ifElseList,
  onUpdateIfElseList,
  nodeId
}: {
  provided: DraggableProvided;
  snapshot: DraggableStateSnapshot;
  conditionIndex: number;
  conditionItem: IfElseListItemType;
  ifElseList: IfElseListItemType[];
  onUpdateIfElseList: (value: IfElseListItemType[]) => void;
  nodeId: string;
}) => {
  const { t } = useTranslation();
  const { getZoom } = useReactFlow();
  const onDelEdge = useContextSelector(WorkflowActionsContext, (v) => v.onDelEdge);
  const handleId = getHandleId(nodeId, 'source', getElseIFLabel(conditionIndex));

  const Render = useMemo(() => {
    return (
      <Flex
        position={'relative'}
        transform={snapshot.isDragging ? `scale(${getZoom()})` : ''}
        transformOrigin={'top left'}
        mb={2}
        data-testid="app-detail-workflow-components-flow-nodes-node-if-else-list-"
      >
        <Container
          w={snapshot.isDragging ? '' : 'full'}
          className="nodrag"
          data-testid="app-detail-workflow-components-flow-nodes-node-if-else--37"
        >
          <Flex
            mb={4}
            alignItems={'center'}
            data-testid="app-detail-workflow-components-flow-nodes-node-if-else--38"
          >
            {ifElseList.length > 1 && (
              <DragIcon
                provided={provided}
                data-testid="app-detail-workflow-components-flow-nodes-node-if-else--39"
              />
            )}
            <Box
              color={'myGray.900'}
              fontWeight={'medium'}
              fontSize={'md'}
              ml={2}
              data-testid="app-detail-workflow-components-flow-nodes-node-if-else--40"
            >
              {getElseIFLabel(conditionIndex)}
            </Box>
            {conditionItem.list?.length > 1 && (
              <Flex
                ml={1.5}
                px={1}
                color={'primary.600'}
                fontWeight={'medium'}
                alignItems={'center'}
                cursor={'pointer'}
                _hover={{
                  bg: 'myGray.200'
                }}
                rounded={'md'}
                onClick={() => {
                  onUpdateIfElseList(
                    ifElseList.map((ifElse, index) => {
                      if (index === conditionIndex) {
                        return {
                          ...ifElse,
                          condition: ifElse.condition === 'AND' ? 'OR' : 'AND'
                        };
                      }
                      return ifElse;
                    })
                  );
                }}
                data-testid="app-detail-workflow-components-flow-nodes-node-if-else--41"
              >
                {conditionItem.condition}
                <MyIcon
                  ml={1}
                  boxSize={5}
                  name="change"
                  data-testid="app-detail-workflow-components-flow-nodes-node-if-else--42"
                />
              </Flex>
            )}
            <Box
              flex={1}
              data-testid="app-detail-workflow-components-flow-nodes-node-if-else--43"
            />
            {ifElseList.length > 1 && (
              <MyIcon
                ml={2}
                boxSize={5}
                name="delete"
                cursor={'pointer'}
                _hover={{ color: 'red.600' }}
                color={'myGray.600'}
                onClick={() => {
                  onUpdateIfElseList(ifElseList.filter((_, index) => index !== conditionIndex));
                  onDelEdge({
                    nodeId,
                    sourceHandle: handleId
                  });
                }}
                data-testid="app-detail-workflow-components-flow-nodes-node-if-else--44"
              />
            )}
          </Flex>
          <Box data-testid="app-detail-workflow-components-flow-nodes-node-if-else--45">
            {conditionItem.list?.map((item, i) => {
              return (
                <Box
                  key={i}
                  data-testid="app-detail-workflow-components-flow-nodes-node-if-else--46"
                >
                  {/* condition list */}
                  <Flex
                    gap={1.5}
                    mb={2}
                    alignItems={'center'}
                    data-testid="app-detail-workflow-components-flow-nodes-node-if-else--47"
                  >
                    {/* variable reference */}
                    <VariableSelector
                      nodeId={nodeId}
                      variable={item.variable}
                      onSelect={(e) => {
                        onUpdateIfElseList(
                          ifElseList.map((ifElse, index) => {
                            if (index === conditionIndex) {
                              return {
                                ...ifElse,
                                list: ifElse.list.map((item, index) => {
                                  if (index === i) {
                                    return {
                                      ...item,
                                      variable: e,
                                      condition: undefined
                                    };
                                  }
                                  return item;
                                })
                              };
                            }
                            return ifElse;
                          })
                        );
                      }}
                      data-testid="app-detail-workflow-components-flow-nodes-node-if-else--48"
                    />
                    {/* condition select */}
                    <ConditionSelect
                      condition={item.condition}
                      variable={item.variable}
                      onSelect={(e) => {
                        onUpdateIfElseList(
                          ifElseList.map((ifElse, index) => {
                            if (index === conditionIndex) {
                              return {
                                ...ifElse,
                                list: ifElse.list.map((item, index) => {
                                  if (index === i) {
                                    return {
                                      ...item,
                                      condition: e
                                    };
                                  }
                                  return item;
                                })
                              };
                            }
                            return ifElse;
                          })
                        );
                      }}
                      data-testid="app-detail-workflow-components-flow-nodes-node-if-else--14"
                    />
                    {/* value */}
                    <ConditionValueInput
                      value={item.value}
                      valueType={item.valueType}
                      condition={item.condition}
                      variable={item.variable}
                      nodeId={nodeId}
                      updateValue={(value, valueType) => {
                        onUpdateIfElseList(
                          ifElseList.map((ifElse, index) => {
                            return {
                              ...ifElse,
                              list:
                                index === conditionIndex
                                  ? ifElse.list.map((item, index) => {
                                      if (index === i) {
                                        return {
                                          ...item,
                                          value,
                                          valueType
                                        };
                                      }
                                      return item;
                                    })
                                  : ifElse.list
                            };
                          })
                        );
                      }}
                      data-testid="app-detail-workflow-components-flow-nodes-node-if-else--15"
                    />
                    {/* delete */}
                    {conditionItem.list.length > 1 && (
                      <MyIconButton
                        icon="minus"
                        hoverColor={'red.600'}
                        hoverBg="red.100"
                        onClick={() => {
                          onUpdateIfElseList(
                            ifElseList.map((ifElse, index) => {
                              if (index === conditionIndex) {
                                return {
                                  ...ifElse,
                                  list: ifElse.list.filter((_, index) => index !== i)
                                };
                              }
                              return ifElse;
                            })
                          );
                        }}
                        data-testid="app-detail-workflow-components-flow-nodes-node-if-else--16"
                      />
                    )}
                  </Flex>
                </Box>
              );
            })}
          </Box>
          <Flex data-testid="app-detail-workflow-components-flow-nodes-node-if-else--17">
            <Button
              onClick={() => {
                onUpdateIfElseList(
                  ifElseList.map((ifElse, index) => {
                    if (index === conditionIndex) {
                      return {
                        ...ifElse,
                        list: ifElse.list.concat({
                          variable: undefined,
                          condition: undefined,
                          value: undefined
                        })
                      };
                    }
                    return ifElse;
                  })
                );
              }}
              variant={'link'}
              leftIcon={
                <MyIcon
                  name={'common/addLight'}
                  boxSize={4}
                  mr={-1}
                  data-testid="app-detail-workflow-components-flow-nodes-node-if-else--18"
                />
              }
              color={'primary.700'}
              data-testid="app-detail-workflow-components-flow-nodes-node-if-else--19"
            >
              {t('common:core.module.input.add')}
            </Button>
          </Flex>
        </Container>
        {!snapshot.isDragging && (
          <MySourceHandle
            nodeId={nodeId}
            handleId={handleId}
            position={Position.Right}
            translate={[5, 0]}
            data-testid="app-detail-workflow-components-flow-nodes-node-if-else--20"
          />
        )}
      </Flex>
    );
  }, [
    conditionIndex,
    conditionItem.condition,
    conditionItem.list,
    getZoom,
    handleId,
    ifElseList,
    nodeId,
    onDelEdge,
    onUpdateIfElseList,
    provided,
    snapshot.isDragging,
    t
  ]);

  return (
    <Box
      ref={provided.innerRef}
      {...provided.draggableProps}
      style={{
        ...provided.draggableProps.style,
        opacity: snapshot.isDragging ? 0.8 : 1
      }}
      data-testid="app-detail-workflow-components-flow-nodes-node-if-else--21"
    >
      {Render}
    </Box>
  );
};

export default React.memo(ListItem);

const VariableSelector = ({
  nodeId,
  variable,
  onSelect
}: {
  nodeId: string;
  variable?: ReferenceItemValueType;
  onSelect: (e?: ReferenceItemValueType) => void;
}) => {
  const { t } = useTranslation();

  const { referenceList } = useReference({
    nodeId,
    valueType: WorkflowIOValueTypeEnum.any
  });

  return (
    <ReferSelector
      placeholder={t('common:select_reference_variable')}
      list={referenceList}
      value={variable}
      onSelect={onSelect}
      isArray={false}
      ButtonProps={{
        w: '14rem',
        borderColor: 'myGray.200',
        borderRadius: 'sm'
      }}
      data-testid="app-detail-workflow-components-flow-nodes-node-if-else--22"
    />
  );
};

/* Different data types have different options */
const ConditionSelect = ({
  condition,
  variable,
  onSelect
}: {
  condition?: VariableConditionEnum;
  variable?: ReferenceItemValueType;
  onSelect: (e: VariableConditionEnum) => void;
}) => {
  const { t } = useTranslation();
  const { getNodeById, systemConfigNode } = useContextSelector(WorkflowBufferDataContext, (v) => v);
  const appDetail = useContextSelector(AppContext, (v) => v.appDetail);

  // get condition type
  const { valueType, required } = useMemoEnhance(() => {
    return getRefData({
      variable,
      getNodeById,
      systemConfigNode,
      chatConfig: appDetail.chatConfig
    });
  }, [appDetail.chatConfig, getNodeById, systemConfigNode, variable]);

  const conditionList = useMemo(() => {
    if (valueType === WorkflowIOValueTypeEnum.string) return stringConditionList;
    if (valueType === WorkflowIOValueTypeEnum.number) return numberConditionList;
    if (valueType === WorkflowIOValueTypeEnum.boolean) return booleanConditionList;
    if (
      valueType === WorkflowIOValueTypeEnum.chatHistory ||
      valueType === WorkflowIOValueTypeEnum.datasetQuote ||
      valueType === WorkflowIOValueTypeEnum.dynamic ||
      valueType === WorkflowIOValueTypeEnum.selectApp ||
      valueType === WorkflowIOValueTypeEnum.arrayAny ||
      valueType === WorkflowIOValueTypeEnum.arrayBoolean ||
      valueType === WorkflowIOValueTypeEnum.arrayNumber ||
      valueType === WorkflowIOValueTypeEnum.arrayObject ||
      valueType === WorkflowIOValueTypeEnum.arrayString
    )
      return arrayConditionList;
    if (valueType === WorkflowIOValueTypeEnum.object) return objectConditionList;

    if (valueType === WorkflowIOValueTypeEnum.any) return allConditionList;

    return [];
  }, [valueType]);
  const filterQuiredConditionList = useMemo(() => {
    const list = (() => {
      if (required) {
        return conditionList.filter(
          (item) =>
            item.value !== VariableConditionEnum.isEmpty &&
            item.value !== VariableConditionEnum.isNotEmpty
        );
      }
      return conditionList;
    })();
    return list.map((item) => ({
      ...item,
      label: t(item.label)
    }));
  }, [conditionList, required, t]);

  return (
    <MySelect
      className="nowheel"
      w={'135px'}
      h={10}
      borderColor={'myGray.200'}
      list={filterQuiredConditionList}
      value={condition}
      onChange={onSelect}
      placeholder={t('common:chose_condition')}
      data-testid="app-detail-workflow-components-flow-nodes-node-if-else--23"
    />
  );
};

const ConditionValueInput = ({
  value,
  valueType: type,
  variable,
  condition,
  updateValue,
  nodeId
}: {
  value?: string | ReferenceItemValueType;
  valueType?: 'input' | 'reference';
  variable?: ReferenceItemValueType;
  condition?: VariableConditionEnum;
  updateValue: (value: string | ReferenceItemValueType, valueType: 'input' | 'reference') => void;
  nodeId: string;
}) => {
  const { t } = useTranslation();
  const { getNodeById, systemConfigNode } = useContextSelector(WorkflowBufferDataContext, (v) => v);
  const appDetail = useContextSelector(AppContext, (v) => v.appDetail);

  const isReference = useMemo(() => type === 'reference', [type]);

  const globalVariables = useMemoEnhance(() => {
    return getWorkflowGlobalVariables({
      systemConfigNode,
      chatConfig: appDetail.chatConfig
    });
  }, [systemConfigNode, appDetail.chatConfig]);

  // get value type
  const valueType = useMemo(() => {
    if (variable?.[0] === VARIABLE_NODE_ID) {
      return globalVariables.find((item) => item.key === variable[1])?.valueType;
    } else {
      const node = getNodeById(variable?.[0]);
      const output = node?.outputs.find((item) => item.id === variable?.[1]);
      return output?.valueType;
    }
  }, [globalVariables, getNodeById, variable]);

  const showBooleanSelect = useMemo(() => {
    return (
      valueType === WorkflowIOValueTypeEnum.boolean ||
      (valueType === WorkflowIOValueTypeEnum.arrayBoolean &&
        condition &&
        !renderNumberConditionList.has(condition))
    );
  }, [condition, valueType]);
  const showNumberInput = useMemo(() => {
    return (
      valueType === WorkflowIOValueTypeEnum.number ||
      valueType === WorkflowIOValueTypeEnum.arrayNumber ||
      (valueType?.includes('array') && condition && renderNumberConditionList.has(condition))
    );
  }, [condition, valueType]);

  // Get array element type for include/notInclude operations
  const getArrayElementType = useCallback((arrayType: WorkflowIOValueTypeEnum) => {
    const typeMap: Record<string, WorkflowIOValueTypeEnum> = {
      [WorkflowIOValueTypeEnum.arrayString]: WorkflowIOValueTypeEnum.string,
      [WorkflowIOValueTypeEnum.arrayNumber]: WorkflowIOValueTypeEnum.number,
      [WorkflowIOValueTypeEnum.arrayBoolean]: WorkflowIOValueTypeEnum.boolean,
      [WorkflowIOValueTypeEnum.arrayObject]: WorkflowIOValueTypeEnum.object,
      [WorkflowIOValueTypeEnum.arrayAny]: WorkflowIOValueTypeEnum.any
    };
    return typeMap[arrayType] || arrayType;
  }, []);

  // Adjust reference value type based on condition
  const referenceValueType = useMemo(() => {
    if (!valueType?.includes('array') || !condition) {
      return valueType;
    }

    // Array length operations need number type
    if (renderNumberConditionList.has(condition)) {
      return WorkflowIOValueTypeEnum.number;
    }

    // Array include/notInclude operations need element type
    if (
      condition === VariableConditionEnum.include ||
      condition === VariableConditionEnum.notInclude
    ) {
      return getArrayElementType(valueType);
    }

    return valueType;
  }, [condition, valueType, getArrayElementType]);

  const { referenceList } = useReference({
    nodeId,
    valueType: referenceValueType
  });

  const RenderInput = useMemo(() => {
    if (showBooleanSelect) {
      return (
        <MySelect
          list={[
            { label: 'True', value: 'true' },
            { label: 'False', value: 'false' }
          ]}
          onChange={(e) => updateValue(e, 'input')}
          value={value as string}
          placeholder={t('workflow:ifelse.Select value')}
          borderLeftRadius={0}
          h={10}
          borderColor={'myGray.200'}
          data-testid="app-detail-workflow-components-flow-nodes-node-if-else--24"
        />
      );
    } else if (showNumberInput) {
      return (
        <MyNumberInput
          step={1}
          inputFieldProps={{
            bg: 'white',
            borderLeftRadius: 'none'
          }}
          value={Number(value as string)}
          onChange={(e) => updateValue(String(e), 'input')}
          data-testid="app-detail-workflow-components-flow-nodes-node-if-else--25"
        />
      );
    } else {
      return (
        <MyInput
          value={value as string}
          placeholder={
            condition === VariableConditionEnum.reg
              ? '/^((+|00)86)?1[3-9]d{9}$/'
              : t('workflow:ifelse.Input value')
          }
          w={'full'}
          h={'full'}
          bg={'white'}
          borderLeftRadius={0}
          onChange={(e) => updateValue(e.target.value, 'input')}
          data-testid="app-detail-workflow-components-flow-nodes-node-if-else--26"
        />
      );
    }
  }, [showBooleanSelect, showNumberInput, value, t, condition, updateValue]);

  const RenderReference = useMemo(() => {
    return (
      <ReferSelector
        placeholder={t('common:select_reference_variable')}
        list={referenceList}
        value={isReference ? (value as ReferenceItemValueType) : undefined}
        onSelect={(e) => {
          updateValue(e as ReferenceItemValueType, 'reference');
        }}
        isArray={false}
        ButtonProps={{
          borderRadius: 'sm',
          borderLeftRadius: 'none',
          borderColor: 'myGray.200',
          w: '100%'
        }}
        data-testid="app-detail-workflow-components-flow-nodes-node-if-else--27"
      />
    );
  }, [t, referenceList, isReference, value, updateValue]);

  const isDisabled =
    condition === VariableConditionEnum.isEmpty || condition === VariableConditionEnum.isNotEmpty;

  return (
    <Flex
      position="relative"
      data-testid="app-detail-workflow-components-flow-nodes-node-if-else--28"
    >
      <Flex data-testid="app-detail-workflow-components-flow-nodes-node-if-else--29">
        <MyTooltip
          label={
            isReference
              ? t('workflow:click_to_change_reference')
              : t('workflow:click_to_change_value')
          }
          data-testid="app-detail-workflow-components-flow-nodes-node-if-else--30"
        >
          <HStack
            w={'4rem'}
            h={10}
            border={'1px solid'}
            borderRight={'none'}
            borderColor={'myGray.200'}
            borderLeftRadius={'sm'}
            justifyContent={'center'}
            bg={'white'}
            px={2}
            spacing={2}
            cursor={'pointer'}
            _hover={{
              bg: 'myGray.50'
            }}
            onClick={() => {
              if (isDisabled) return;

              if (isReference) {
                updateValue('', 'input');
              } else {
                updateValue(['', undefined], 'reference');
              }
            }}
            data-testid="app-detail-workflow-components-flow-nodes-node-if-else--31"
          >
            {isReference ? (
              <MyIcon
                name={'core/workflow/inputType/reference'}
                w={4}
                color={'primary.600'}
                data-testid="app-detail-workflow-components-flow-nodes-node-if-else--32"
              />
            ) : (
              <MyIcon
                name={'core/app/variable/input'}
                w={4}
                color={'primary.600'}
                data-testid="app-detail-workflow-components-flow-nodes-node-if-else--33"
              />
            )}
            <MyIcon
              name={'common/lineChange'}
              w={'14px'}
              color={'myGray.500'}
              data-testid="app-detail-workflow-components-flow-nodes-node-if-else--34"
            />
          </HStack>
        </MyTooltip>
        <Box w={'14rem'} data-testid="app-detail-workflow-components-flow-nodes-node-if-else--35">
          {isReference ? RenderReference : RenderInput}
        </Box>
      </Flex>

      {isDisabled && (
        <Box
          position="absolute"
          top={0}
          left={0}
          right={0}
          bottom={0}
          bg="whiteAlpha.700"
          zIndex={1}
          borderRadius="sm"
          cursor="not-allowed"
          data-testid="app-detail-workflow-components-flow-nodes-node-if-else--36"
        />
      )}
    </Flex>
  );
};
