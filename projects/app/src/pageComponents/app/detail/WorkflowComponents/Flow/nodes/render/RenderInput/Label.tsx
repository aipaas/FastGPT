import { type FlowNodeInputItemType } from '@fastgpt/global/core/workflow/type/io';
import React, { useCallback } from 'react';
import { useTranslation } from 'next-i18next';
import { Box, Flex } from '@chakra-ui/react';

import NodeInputSelect from '@fastgpt/web/components/core/workflow/NodeInputSelect';
import { FlowNodeInputTypeEnum } from '@fastgpt/global/core/workflow/node/constant';
import ValueTypeLabel from '../ValueTypeLabel';
import { useContextSelector } from 'use-context-selector';
import QuestionTip from '@fastgpt/web/components/common/MyTooltip/QuestionTip';
import FormLabel from '@fastgpt/web/components/common/MyBox/FormLabel';
import MyIcon from '@fastgpt/web/components/common/Icon';
import MyTooltip from '@fastgpt/web/components/common/MyTooltip';
import { WorkflowActionsContext } from '../../../../context/workflowActionsContext';

type Props = {
  nodeId: string;
  input: FlowNodeInputItemType;
  RightComponent?: React.JSX.Element;
  AfterSwitchComponent?: React.JSX.Element;
};

const InputLabel = ({ nodeId, input, RightComponent, AfterSwitchComponent }: Props) => {
  const { t } = useTranslation();

  const onChangeNode = useContextSelector(WorkflowActionsContext, (v) => v.onChangeNode);

  const { description, required, label, selectedTypeIndex, renderTypeList, valueType, valueDesc } =
    input;

  const onChangeRenderType = useCallback(
    (e: string) => {
      const index = renderTypeList.findIndex((item) => item === e) || 0;

      onChangeNode({
        nodeId,
        type: 'updateInput',
        key: input.key,
        value: {
          ...input,
          selectedTypeIndex: index,
          value: undefined
        }
      });
    },
    [input, nodeId, onChangeNode, renderTypeList]
  );
  const renderType = renderTypeList?.[selectedTypeIndex || 0];

  return (
    <Flex
      className="nodrag"
      cursor={'default'}
      alignItems={'center'}
      position={'relative'}
      data-testid="app-detail-workflow-components-flow-nodes-render-render-25"
    >
      <Flex
        alignItems={'center'}
        position={'relative'}
        fontWeight={'medium'}
        data-testid="app-detail-workflow-components-flow-nodes-render-render-26"
      >
        <FormLabel
          required={required}
          color={'myGray.600'}
          data-testid="app-detail-workflow-components-flow-nodes-render-render-27"
        >
          {t(label as any)}
        </FormLabel>
        {description && (
          <QuestionTip
            ml={1}
            label={t(description as any)}
            data-testid="app-detail-workflow-components-flow-nodes-render-render-28"
          ></QuestionTip>
        )}
      </Flex>
      {/* value type */}
      {[FlowNodeInputTypeEnum.reference, FlowNodeInputTypeEnum.fileSelect].includes(renderType) && (
        <ValueTypeLabel
          valueType={valueType}
          valueDesc={valueDesc}
          data-testid="app-detail-workflow-components-flow-nodes-render-render-29"
        />
      )}

      {/* input type select */}
      {renderTypeList && renderTypeList.length > 1 && (
        <Box ml={2} data-testid="app-detail-workflow-components-flow-nodes-render-render-30">
          <NodeInputSelect
            renderTypeList={renderTypeList}
            renderTypeIndex={selectedTypeIndex}
            onChange={onChangeRenderType}
            data-testid="app-detail-workflow-components-flow-nodes-render-render-31"
          />
        </Box>
      )}

      {/* After switch component - renders immediately after type switcher */}
      {AfterSwitchComponent}

      {input.deprecated && (
        <>
          <Box
            flex={'1'}
            data-testid="app-detail-workflow-components-flow-nodes-render-render-32"
          />
          <MyTooltip
            label={t('app:Click_to_delete_this_field')}
            data-testid="app-detail-workflow-components-flow-nodes-render-render-33"
          >
            <Flex
              px={1.5}
              py={1}
              bg={'adora.50'}
              rounded={'6px'}
              fontSize={'14px'}
              cursor="pointer"
              alignItems={'center'}
              _hover={{
                bg: 'adora.100'
              }}
              onClick={() => {
                onChangeNode({
                  nodeId,
                  type: 'delInput',
                  key: input.key
                });
              }}
              data-testid="app-detail-workflow-components-flow-nodes-render-render-34"
            >
              <MyIcon
                name={'common/info'}
                color={'adora.600'}
                w={4}
                mr={1}
                data-testid="app-detail-workflow-components-flow-nodes-render-render-35"
              />
              <Box
                color={'adora.600'}
                data-testid="app-detail-workflow-components-flow-nodes-render-render-36"
              >
                {t('app:Filed_is_deprecated')}
              </Box>
            </Flex>
          </MyTooltip>
        </>
      )}

      {/* Right Component */}
      {!input.deprecated && RightComponent && (
        <>
          <Box
            flex={'1'}
            data-testid="app-detail-workflow-components-flow-nodes-render-render-37"
          />
          {RightComponent}
        </>
      )}
    </Flex>
  );
};

export default React.memo(InputLabel);
