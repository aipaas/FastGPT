import React from 'react';
import { Box } from '@chakra-ui/react';
import { useContextSelector } from 'use-context-selector';
import { SkillDetailContext, TabEnum } from './context';
import AgentSkillEditor from './config/AgentSkillEditor';
import SkillPreview from './preview/SkillPreview';

const Content = () => {
  const { currentTab, skillId, skillDetail } = useContextSelector(SkillDetailContext, (v) => ({
    currentTab: v.currentTab,
    skillId: v.skillId,
    skillDetail: v.skillDetail
  }));

  const canWrite = Boolean(skillDetail?.permission?.hasWritePer);

  return (
    <Box
      flex={1}
      display="flex"
      flexDirection="column"
      minH={0}
      data-testid="dashboard-skill-detail-content-box-1"
    >
      {/* Config Tab */}
      <Box
        flex={1}
        minH={0}
        display={currentTab === TabEnum.config ? 'flex' : 'none'}
        flexDirection="column"
        data-testid="dashboard-skill-detail-content-box-2"
      >
        {skillId && (
          <AgentSkillEditor
            skillId={skillId}
            canWrite={canWrite}
            data-testid="dashboard-skill-detail-content-agentskilleditor-editor-1"
          />
        )}
      </Box>
      {/* Preview Tab */}
      <Box
        flex={1}
        minH={0}
        display={currentTab === TabEnum.preview ? 'block' : 'none'}
        bg={'white'}
        borderRadius={'8px'}
        border={'1px solid #EBEDF0'}
        overflow={'hidden'}
        data-testid="dashboard-skill-detail-content-box-3"
      >
        <SkillPreview data-testid="dashboard-skill-detail-content-skillpreview-preview-1" />
      </Box>
    </Box>
  );
};

export default React.memo(Content);
