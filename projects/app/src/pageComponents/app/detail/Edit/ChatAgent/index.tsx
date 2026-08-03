import React, { useState } from 'react';
import type { AppFormEditFormType } from '@fastgpt/global/core/app/formEdit/type';
import { agentForm2AppWorkflow, appWorkflow2AgentForm } from './utils';

import Header from '../FormComponent/Header';
import { useContextSelector } from 'use-context-selector';
import { AppContext, TabEnum } from '../../context';
import dynamic from 'next/dynamic';
import { Box, Flex } from '@chakra-ui/react';
import { useTranslation } from 'next-i18next';
import { useSimpleAppSnapshots } from '../FormComponent/useSnapshots';
import { useDebounceEffect, useMount } from 'ahooks';
import { defaultAppSelectFileConfig } from '@fastgpt/global/core/app/constants';

const Edit = dynamic(() => import('./Edit'));
const Dashboard = dynamic(() => import('../../Dashboard/index'));
const Logs = dynamic(() => import('../../Logs/index'));
const PublishChannel = dynamic(() => import('../../Publish'));

const AgentEdit = () => {
  const { t } = useTranslation();

  const { currentTab, appDetail } = useContextSelector(AppContext, (v) => v);
  const { forbiddenSaveSnapshot, past, setPast, saveSnapshot } = useSimpleAppSnapshots(
    appDetail._id
  );

  const [appForm, setAppForm] = useState<AppFormEditFormType>(() => {
    if (past.length === 0) {
      return appWorkflow2AgentForm({
        nodes: appDetail.modules,
        chatConfig: {
          ...appDetail.chatConfig,
          fileSelectConfig: appDetail.chatConfig.fileSelectConfig || {
            ...defaultAppSelectFileConfig,
            canSelectFile: true
          }
        }
      });
    }

    return past[0].appForm;
  });

  // Init snapshot
  useMount(() => {
    if (past.length === 0) {
      saveSnapshot({
        appForm,
        title: t('app:initial_form'),
        isSaved: true
      });
    }
  });

  // Save snapshot to local
  useDebounceEffect(
    () => {
      saveSnapshot({
        appForm
      });
    },
    [appForm],
    { wait: 500 }
  );

  return (
    <Flex
      h={'100%'}
      flexDirection={'column'}
      pl={'16px'}
      pr={[3, 3]}
      data-testid="app-detail-edit-chat-agent-index-flex-1"
    >
      <Header
        appForm={appForm}
        forbiddenSaveSnapshot={forbiddenSaveSnapshot}
        setAppForm={setAppForm}
        past={past}
        setPast={setPast}
        saveSnapshot={saveSnapshot}
        form2WorkflowFn={agentForm2AppWorkflow}
        form2AppWorkflowFn={appWorkflow2AgentForm}
        data-testid="app-detail-edit-chat-agent-index-header-1"
      />
      {currentTab === TabEnum.appEdit ? (
        <Edit
          appForm={appForm}
          setAppForm={setAppForm}
          setPast={setPast}
          data-testid="app-detail-edit-chat-agent-index-edit-el-1"
        />
      ) : (
        <Box
          flex={'1 0 0'}
          h={0}
          mt={[4, 0]}
          mb={[2, 4]}
          data-testid="app-detail-edit-chat-agent-index-box-1"
        >
          {currentTab === TabEnum.dashboard && (
            <Dashboard data-testid="app-detail-edit-chat-agent-index-dashboard-el-1" />
          )}
          {currentTab === TabEnum.publish && (
            <PublishChannel data-testid="app-detail-edit-chat-agent-index-publishchannel-el-1" />
          )}
          {currentTab === TabEnum.logs && (
            <Logs data-testid="app-detail-edit-chat-agent-index-logs-el-1" />
          )}
        </Box>
      )}
    </Flex>
  );
};

export default React.memo(AgentEdit);
