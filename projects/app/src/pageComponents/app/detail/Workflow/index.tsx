import React, { useCallback, useRef, useState } from 'react';
import { appSystemModuleTemplates } from '@fastgpt/global/core/workflow/template/constants';
import { useConfirm } from '@fastgpt/web/hooks/useConfirm';
import { v1Workflow2V2 } from '@/web/core/workflow/adapt';

import { useContextSelector } from 'use-context-selector';
import { AppContext, TabEnum } from '../context';
import { useMount } from 'ahooks';
import Header from './Header';
import { Box, Flex } from '@chakra-ui/react';
import { workflowBoxStyles, cardStyles } from '../constants';
import dynamic from 'next/dynamic';
import { cloneDeep } from 'lodash';
import { useTranslation } from 'next-i18next';

import Flow from '../WorkflowComponents/Flow';
import { ReactFlowCustomProvider } from '../WorkflowComponents/context/index';
import { WorkflowUtilsContext } from '../WorkflowComponents/context/workflowUtilsContext';
import CopilotPanel from '../WorkflowComponents/Flow/copilot';
import { useSystemStore } from '@/web/common/system/useSystemStore';

const Logs = dynamic(() => import('../Logs/index'));
const PublishChannel = dynamic(() => import('../Publish'));

const COPILOT_DEFAULT_WIDTH = 400;
const COPILOT_MIN_WIDTH = 280;

const WorkflowEdit = () => {
  const appDetail = useContextSelector(AppContext, (v) => v.appDetail);
  const currentTab = useContextSelector(AppContext, (v) => v.currentTab);

  const isV2Workflow = appDetail?.version === 'v2';
  const { t } = useTranslation();

  const { openConfirm, ConfirmModal } = useConfirm({
    showCancel: false,
    content: t('common:info.old_version_attention')
  });

  const initData = useContextSelector(WorkflowUtilsContext, (v) => v.initData);

  const { feConfigs } = useSystemStore();
  const enableCopilot = feConfigs?.show_copilot ?? false;

  const [isCopilotOpen, setIsCopilotOpen] = useState(enableCopilot);
  const [copilotWidth, setCopilotWidth] = useState(COPILOT_DEFAULT_WIDTH);

  // Track drag state without causing re-renders on every mousemove
  const isDragging = useRef(false);
  const dragStartX = useRef(0);
  const dragStartWidth = useRef(COPILOT_DEFAULT_WIDTH);

  const onResizeMouseDown = useCallback(
    (e: React.MouseEvent) => {
      e.preventDefault();
      isDragging.current = true;
      dragStartX.current = e.clientX;
      dragStartWidth.current = copilotWidth;

      const maxWidth = Math.floor(window.innerWidth * 0.3);

      const onMouseMove = (ev: MouseEvent) => {
        if (!isDragging.current) return;
        const delta = ev.clientX - dragStartX.current;
        const next = Math.min(
          Math.max(dragStartWidth.current + delta, COPILOT_MIN_WIDTH),
          maxWidth
        );
        setCopilotWidth(next);
      };

      const onMouseUp = () => {
        isDragging.current = false;
        document.removeEventListener('mousemove', onMouseMove);
        document.removeEventListener('mouseup', onMouseUp);
      };

      document.addEventListener('mousemove', onMouseMove);
      document.addEventListener('mouseup', onMouseUp);
    },
    [copilotWidth]
  );

  useMount(() => {
    if (!isV2Workflow) {
      openConfirm({
        onConfirm: () => {
          initData(
            JSON.parse(JSON.stringify(v1Workflow2V2((appDetail.modules || []) as any))),
            true
          );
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
    <Flex {...workflowBoxStyles}>
      <Header />

      {currentTab === TabEnum.appEdit ? (
        <Flex flex={1} minH={0} overflow={'hidden'}>
          {/* Copilot sidebar — always mounted to preserve conversation state */}
          {enableCopilot && (
            <Box
              w={isCopilotOpen ? `${copilotWidth}px` : '0'}
              flexShrink={0}
              bg={'white'}
              overflow={'hidden'}
              h={'100%'}
              transition={'width 0.2s'}
            >
              <CopilotPanel onClose={() => setIsCopilotOpen(false)} />
            </Box>
          )}

          {/* Resize handle */}
          {enableCopilot && isCopilotOpen && (
            <Box
              w={'4px'}
              flexShrink={0}
              h={'100%'}
              cursor={'col-resize'}
              bg={'myGray.100'}
              _hover={{ bg: 'primary.300' }}
              transition={'background 0.15s'}
              onMouseDown={onResizeMouseDown}
              userSelect={'none'}
            />
          )}

          {/* Canvas — must be a flex column so Flow's flex='1 0 0' works */}
          <Flex flex={1} minW={0} flexDirection={'column'}>
            <Flow
              isCopilotOpen={isCopilotOpen}
              onToggleCopilot={() => setIsCopilotOpen((v) => !v)}
            />
          </Flex>
        </Flex>
      ) : (
        <Flex flexDirection={'column'} h={'100%'} mt={'48px'} p={4}>
          <Box flex={1} minH={0} overflow={'hidden'} {...cardStyles}>
            {currentTab === TabEnum.publish && <PublishChannel />}
            {currentTab === TabEnum.logs && <Logs />}
          </Box>
        </Flex>
      )}

      {!isV2Workflow && <ConfirmModal countDown={0} />}
    </Flex>
  );
};

const Render = () => {
  return (
    <ReactFlowCustomProvider templates={appSystemModuleTemplates}>
      <WorkflowEdit />
    </ReactFlowCustomProvider>
  );
};

export default Render;

