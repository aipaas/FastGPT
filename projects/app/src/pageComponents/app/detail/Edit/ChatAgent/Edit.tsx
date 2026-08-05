import React, { useState, useMemo, useCallback } from 'react';
import { Box, Flex } from '@chakra-ui/react';

import ChatTest from './ChatTest';
import AppCard from '../FormComponent/AppCard';
import EditForm from './EditForm';
import type { AppFormEditFormType } from '@fastgpt/global/core/app/formEdit/type';
import { cardStyles } from '../../constants';
import { useSystem } from '@fastgpt/web/hooks/useSystem';
import { type SimpleAppSnapshotType } from '../FormComponent/useSnapshots';
import { agentForm2AppWorkflow } from './utils';
import styles from '../FormComponent/styles.module.scss';
import { useTranslation } from 'next-i18next';

const Edit = ({
  appForm,
  setAppForm,
  setPast
}: {
  appForm: AppFormEditFormType;
  setAppForm: React.Dispatch<React.SetStateAction<AppFormEditFormType>>;
  setPast: (value: React.SetStateAction<SimpleAppSnapshotType[]>) => void;
}) => {
  const { t } = useTranslation();
  const { isPc } = useSystem();
  const [renderEdit, setRenderEdit] = useState(true);

  return (
    <Box
      display={['block', 'flex']}
      flex={'1 0 0'}
      h={0}
      mt={[4, 0]}
      gap={1}
      overflowY={['auto', 'unset']}
      overflowX={'hidden'}
      position={'relative'}
      data-testid="app-detail-edit-chat-agent-edit-box-1"
    >
      {/* Top agent editor */}
      {renderEdit && (
        <Box
          className={styles.EditAppBox}
          pr={[0, 1]}
          overflowY={'auto'}
          minW={['auto', '580px']}
          flex={'1'}
          data-testid="app-detail-edit-chat-agent-edit-box-2"
        >
          <Box
            {...cardStyles}
            border={'base'}
            overflow={'hidden'}
            data-testid="app-detail-edit-chat-agent-edit-box-3"
          >
            <AppCard
              appForm={appForm}
              setPast={setPast}
              form2WorkflowFn={agentForm2AppWorkflow}
              configToWorkflow={false}
              data-testid="app-detail-edit-chat-agent-edit-appcard-card-1"
            />
          </Box>
          {/* 
          <Box mt={4} p={4} {...cardStyles} boxShadow={'2'} whiteSpace={'pre-wrap'} fontSize={'sm'} data-testid="app-detail-edit-chat-agent-edit-box-4">
            {t('app:chat_agent_beta_tip')}
          </Box> */}

          <Box pb={4} data-testid="app-detail-edit-chat-agent-edit-box-5">
            <EditForm
              appForm={appForm}
              setAppForm={setAppForm}
              data-testid="app-detail-edit-chat-agent-edit-editform-form-1"
            />
          </Box>
        </Box>
      )}
      {isPc && (
        <Box flex={'2 0 0'} w={0} mb={3} data-testid="app-detail-edit-chat-agent-edit-box-6">
          <ChatTest
            appForm={appForm}
            setAppForm={setAppForm}
            setRenderEdit={setRenderEdit}
            form2WorkflowFn={agentForm2AppWorkflow}
            debuggerMode={true}
            data-testid="app-detail-edit-chat-agent-edit-chattest-el-1"
          />
        </Box>
      )}
    </Box>
  );
};

export default React.memo(Edit);
