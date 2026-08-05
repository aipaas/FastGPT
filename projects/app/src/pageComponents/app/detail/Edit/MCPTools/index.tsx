import { Box, Flex } from '@chakra-ui/react';
import React, { useMemo, useState } from 'react';
import Header from './Header';
import Edit from './Edit';
import { useContextSelector } from 'use-context-selector';
import { AppContext } from '../../context';
import { FlowNodeTypeEnum } from '@fastgpt/global/core/workflow/node/constant';
import { type McpToolConfigType } from '@fastgpt/global/core/app/tool/mcpTool/type';
import { type StoreSecretValueType } from '@fastgpt/global/common/secret/type';

const MCPTools = () => {
  const appDetail = useContextSelector(AppContext, (v) => v.appDetail);
  const toolSetData = useMemo(() => {
    const toolSetNode = appDetail.modules.find(
      (item) => item.flowNodeType === FlowNodeTypeEnum.toolSet
    );
    return toolSetNode?.toolConfig?.mcpToolSet ?? toolSetNode?.inputs[0].value;
  }, [appDetail.modules]);

  const [url, setUrl] = useState(toolSetData?.url || '');
  const [toolList, setToolList] = useState<McpToolConfigType[]>(toolSetData?.toolList || []);
  const [headerSecret, setHeaderSecret] = useState<StoreSecretValueType>(
    toolSetData?.headerSecret ?? {}
  );
  const [currentTool, setCurrentTool] = useState<McpToolConfigType>(toolSetData.toolList[0]);

  return (
    <Flex
      h={'100%'}
      flexDirection={'column'}
      px={[3, 4]}
      py={3}
      data-testid="app-detail-edit-mcptools-index-flex-1"
    >
      <Header
        url={url}
        toolList={toolList}
        headerSecret={headerSecret}
        data-testid="app-detail-edit-mcptools-index-header-1"
      />
      <Edit
        url={url}
        setUrl={setUrl}
        toolList={toolList}
        setToolList={setToolList}
        currentTool={currentTool}
        setCurrentTool={setCurrentTool}
        headerSecret={headerSecret}
        setHeaderSecret={setHeaderSecret}
        data-testid="app-detail-edit-mcptools-index-edit-el-1"
      />
    </Flex>
  );
};

export default React.memo(MCPTools);
