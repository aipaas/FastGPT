import React from 'react';
import { pluginSystemModuleTemplates } from '@fastgpt/global/core/workflow/template/constants';
import { useConfirm } from '@fastgpt/web/hooks/useConfirm';
import { v1Workflow2V2 } from '@/web/core/workflow/adapt';
import { ReactFlowCustomProvider } from '../WorkflowComponents/context';
import { useContextSelector } from 'use-context-selector';
import { AppContext, TabEnum } from '../context';
import { useMount } from 'ahooks';
import Header from './Header';
import { Flex } from '@chakra-ui/react';
import { workflowBoxStyles } from '../constants';
import dynamic from 'next/dynamic';
import { cloneDeep } from 'lodash';

import Flow from '../WorkflowComponents/Flow';
import { useTranslation } from 'next-i18next';
import { WorkflowUtilsContext } from '../WorkflowComponents/context/workflowUtilsContext';

const Logs = dynamic(() => import('../Logs/index'));
const PublishChannel = dynamic(() => import('../Publish'));

const WorkflowEdit = () => {
  const { appDetail, currentTab } = useContextSelector(AppContext, (e) => e);
  const isV2Workflow = appDetail?.version === 'v2';
  const { t } = useTranslation();

  const { openConfirm, ConfirmModal } = useConfirm({
    showCancel: false,
    content: t('common:info.old_version_attention')
  });

  const initData = useContextSelector(WorkflowUtilsContext, (v) => v.initData);

  useMount(() => {
    if (!isV2Workflow) {
      openConfirm({
        onConfirm: () => {
          initData(JSON.parse(JSON.stringify(v1Workflow2V2((appDetail.modules || []) as any))));
        }
      })();
    } else {
      initData(
        cloneDeep({
          nodes: appDetail.modules || [],
          edges: appDetail.edges || []
        }),
        true
      );
    }
  });

  return (
    <Flex {...workflowBoxStyles} data-testid="app-detail-plugin-index-flex-1">
      <Header data-testid="app-detail-plugin-index-header-1" />

      {currentTab === TabEnum.appEdit ? (
        <Flow data-testid="app-detail-plugin-index-flow-el-1" />
      ) : (
        <Flex
          flexDirection={'column'}
          h={'100%'}
          mt={'72px'}
          px={4}
          pb={4}
          bg={'white'}
          data-testid="app-detail-plugin-index-flex-2"
        >
          {currentTab === TabEnum.publish && (
            <PublishChannel data-testid="app-detail-plugin-index-publishchannel-el-1" />
          )}
          {currentTab === TabEnum.logs && <Logs data-testid="app-detail-plugin-index-logs-el-1" />}
        </Flex>
      )}

      {!isV2Workflow && (
        <ConfirmModal countDown={0} data-testid="app-detail-plugin-index-confirm-modal-1" />
      )}
    </Flex>
  );
};

const Render = () => {
  return (
    <ReactFlowCustomProvider
      templates={pluginSystemModuleTemplates}
      data-testid="app-detail-plugin-index-reactflowcustomprovider-provider"
    >
      <WorkflowEdit data-testid="app-detail-plugin-index-workflowedit-el-1" />
    </ReactFlowCustomProvider>
  );
};

export default Render;
