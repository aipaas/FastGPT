import React, { type Dispatch, useMemo } from 'react';
import { type NodeProps } from 'reactflow';
import NodeCard from '../render/NodeCard';
import { type FlowNodeItemType } from '@fastgpt/global/core/workflow/type/node';
import { Flex } from '@chakra-ui/react';
import Container from '../../components/Container';
import { useTranslation } from 'next-i18next';
import { useContextSelector } from 'use-context-selector';
import MyTextarea from '@/components/common/Textarea/MyTextarea';
import { AppContext } from '../../../../context';
import { type AppChatConfigType, type AppDetailType } from '@fastgpt/global/core/app/type';
import { getAppChatConfig } from '@fastgpt/global/core/workflow/utils';
import { useMount } from 'ahooks';
import ChatFunctionTip from '@/components/core/app/Tip';
import FormLabel from '@fastgpt/web/components/common/MyBox/FormLabel';
import MyIcon from '@fastgpt/web/components/common/Icon';

type ComponentProps = {
  chatConfig: AppChatConfigType;
  setAppDetail: Dispatch<React.SetStateAction<AppDetailType>>;
};

const NodePluginConfig = ({ data, selected }: NodeProps<FlowNodeItemType>) => {
  const { appDetail, setAppDetail } = useContextSelector(AppContext, (v) => v);

  const chatConfig = useMemo<AppChatConfigType>(() => {
    return getAppChatConfig({
      chatConfig: appDetail.chatConfig,
      systemConfigNode: data,
      isPublicFetch: true
    });
  }, [data, appDetail]);

  useMount(() => {
    setAppDetail((state) => ({
      ...state,
      chatConfig: {
        ...state.chatConfig,
        ...chatConfig
      }
    }));
  });

  const componentsProps = useMemo(
    () => ({
      chatConfig,
      setAppDetail
    }),
    [chatConfig, setAppDetail]
  );

  const Render = useMemo(() => {
    return (
      <NodeCard
        selected={selected}
        menuForbid={{
          debug: true,
          copy: true,
          delete: true
        }}
        {...data}
        data-testid="app-detail-workflow-components-flow-nodes-node-plugin-io-nod"
      >
        <Container
          w={'360px'}
          data-testid="app-detail-workflow-components-flow-nodes-node-plugin-i-124"
        >
          <Instruction
            {...componentsProps}
            data-testid="app-detail-workflow-components-flow-nodes-node-plugin-i-127"
          />
        </Container>
      </NodeCard>
    );
  }, [componentsProps, data, selected]);

  return Render;
};
export default React.memo(NodePluginConfig);

function Instruction({ chatConfig: { instruction }, setAppDetail }: ComponentProps) {
  const { t } = useTranslation();

  return (
    <>
      <Flex data-testid="app-detail-workflow-components-flow-nodes-node-plugin-i-130">
        <MyIcon
          name={'core/app/simpleMode/chat'}
          mr={2}
          w={'20px'}
          data-testid="app-detail-workflow-components-flow-nodes-node-plugin-i-133"
        />
        <FormLabel
          color={'myGray.600'}
          fontWeight={'medium'}
          fontSize={'14px'}
          data-testid="app-detail-workflow-components-flow-nodes-node-plugin-i-136"
        >
          {t('workflow:plugin.Instructions')}
        </FormLabel>
        <ChatFunctionTip
          type={'instruction'}
          data-testid="app-detail-workflow-components-flow-nodes-node-plugin-i-139"
        />
      </Flex>
      <MyTextarea
        iconSrc={'core/app/simpleMode/chat'}
        title={t('workflow:plugin.Instructions')}
        mt={2}
        rows={6}
        fontSize={'14px'}
        bg={'white'}
        resize={'both'}
        placeholder={t('workflow:plugin.Instruction_Tip')}
        value={instruction}
        autoHeight
        minH={100}
        maxH={240}
        onChange={(e) => {
          setAppDetail((state) => ({
            ...state,
            chatConfig: {
              ...state.chatConfig,
              instruction: e.target.value
            }
          }));
        }}
        data-testid="app-detail-workflow-components-flow-nodes-node-plugin-i-142"
      />
    </>
  );
}
