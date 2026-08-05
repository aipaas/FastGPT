'use client';
import React, { useState } from 'react';
import { Box, Button, Flex } from '@chakra-ui/react';
import { serviceSideProps } from '@/web/common/i18n/utils';
import { useTranslation } from 'next-i18next';
import { useContextSelector } from 'use-context-selector';
import MyBox from '@fastgpt/web/components/common/MyBox';
import SearchInput from '@fastgpt/web/components/common/Input/SearchInput';
import MyIcon from '@fastgpt/web/components/common/Icon';
import MyMenu from '@fastgpt/web/components/common/MyMenu';
import DashboardContainer from '@/pageComponents/dashboard/Container';
import SkillListContextProvider, {
  SkillListContext
} from '@/pageComponents/dashboard/skill/context';
import List from '@/pageComponents/dashboard/skill/List';
import { useUserStore } from '@/web/support/user/useUserStore';
import { useRequest } from '@fastgpt/web/hooks/useRequest';
import { postCreateSkillFolder } from '@/web/core/skill/api';
import dynamic from 'next/dynamic';
import type { EditFolderFormType } from '@fastgpt/web/components/common/MyModal/EditFolderModal';
import FolderPath from '@/components/common/folder/Path';
import { useRouter } from 'next/router';
import type { ParentIdType } from '@fastgpt/global/common/parentFolder/type';

const EditFolderModal = dynamic(
  () => import('@fastgpt/web/components/common/MyModal/EditFolderModal')
);
const CreateSkillModal = dynamic(() => import('@/pageComponents/dashboard/skill/CreateSkillModal'));
const ImportSkillModal = dynamic(() => import('@/pageComponents/dashboard/skill/ImportSkillModal'));

const SkillPageContent = () => {
  const { t } = useTranslation();
  const router = useRouter();
  const { userInfo } = useUserStore();
  const [editFolder, setEditFolder] = useState<EditFolderFormType>();
  const [showCreateModal, setShowCreateModal] = useState(false);
  const [showImportModal, setShowImportModal] = useState(false);

  const { skills, isFetchingSkills, loadSkills, searchKey, setSearchKey, parentId, paths } =
    useContextSelector(SkillListContext, (v) => v);

  const { runAsync: onCreateFolder } = useRequest(postCreateSkillFolder, {
    onSuccess() {
      loadSkills();
    },
    errorToast: 'Error'
  });

  const onNavigate = (targetParentId: ParentIdType) => {
    router.push({
      query: {
        ...router.query,
        parentId: targetParentId ?? undefined
      }
    });
  };

  const hasCreatePer = userInfo?.team.permission.hasSkillCreatePer;

  return (
    <Flex flexDirection={'column'} h={'100%'} data-testid="dashboard-skill-index-flex-1">
      <Flex
        flex={'1 0 0'}
        flexDirection={'column'}
        h={'100%'}
        pr={4}
        pl={4}
        pt={6}
        gap={4}
        overflowY={'auto'}
        overflowX={'hidden'}
        data-testid="dashboard-skill-index-flex-2"
      >
        {/* Header */}
        <Flex alignItems={'center'} data-testid="dashboard-skill-index-flex-3">
          {paths.length > 0 ? (
            <Box data-testid="dashboard-skill-index-box-1">
              <FolderPath
                paths={paths}
                hoverStyle={{ bg: 'myGray.200' }}
                forbidLastClick
                onClick={onNavigate}
                data-testid="dashboard-skill-index-folder-path-1"
              />
            </Box>
          ) : (
            <Box
              color={'myGray.900'}
              fontSize={'20px'}
              fontWeight={'medium'}
              data-testid="dashboard-skill-index-box-2"
            >
              Skill
            </Box>
          )}
          <Flex flex={1} data-testid="dashboard-skill-index-flex-4" />
          <Flex alignItems={'center'} gap={3} data-testid="dashboard-skill-index-flex-5">
            <SearchInput
              w={'180px'}
              value={searchKey}
              bg={'white'}
              onChange={(e) => setSearchKey(e.target.value)}
              placeholder={t('skill:search_skill')}
              maxLength={30}
              data-testid="dashboard-skill-index-search-1"
            />
            {hasCreatePer && (
              <>
                <Button
                  variant={'whitePrimary'}
                  onClick={() => setEditFolder({})}
                  data-testid="dashboard-skill-index-btn-1"
                >
                  {t('skill:create_folder')}
                </Button>
                <MyMenu
                  trigger={'hover'}
                  Button={
                    <Button
                      leftIcon={
                        <MyIcon
                          name={'common/addLight'}
                          w={'18px'}
                          data-testid="dashboard-skill-index-icon-1"
                        />
                      }
                    >
                      {t('skill:create_skill')}
                    </Button>
                  }
                  menuList={[
                    {
                      children: [
                        {
                          label: (
                            <Flex
                              alignItems={'center'}
                              gap={3}
                              data-testid="dashboard-skill-index-flex-6"
                            >
                              <MyIcon
                                name={'core/skill/default'}
                                w={'32px'}
                                flexShrink={0}
                                data-testid="dashboard-skill-index-icon-2"
                              />
                              <Box data-testid="dashboard-skill-index-box-3">
                                <Box
                                  color={'#333'}
                                  fontSize={'sm'}
                                  data-testid="dashboard-skill-index-box-4"
                                >
                                  {t('skill:custom_skill')}
                                </Box>
                                <Box
                                  color={'#666'}
                                  fontSize={'xs'}
                                  mt={1}
                                  data-testid="dashboard-skill-index-box-5"
                                >
                                  {t('skill:custom_skill_desc')}
                                </Box>
                              </Box>
                            </Flex>
                          ),
                          onClick: () => setShowCreateModal(true)
                        }
                      ]
                    },
                    {
                      children: [
                        {
                          label: (
                            <Flex
                              alignItems={'center'}
                              gap={2}
                              data-testid="dashboard-skill-index-flex-7"
                            >
                              <MyIcon
                                name={'common/folderImport'}
                                w={'24px'}
                                flexShrink={0}
                                color={'#475466'}
                                data-testid="dashboard-skill-index-icon-3"
                              />
                              <Box
                                fontSize={'sm'}
                                color={'#333'}
                                data-testid="dashboard-skill-index-box-6"
                              >
                                {t('skill:import_skill_zip')}
                              </Box>
                            </Flex>
                          ),
                          onClick: () => setShowImportModal(true)
                        }
                      ]
                    }
                  ]}
                />
              </>
            )}
          </Flex>
        </Flex>

        {/* List */}
        <MyBox
          flex={'1 0 0'}
          isLoading={skills.length === 0 && isFetchingSkills}
          data-testid="dashboard-skill-index-box-1-1"
        >
          <List data-testid="dashboard-skill-index-list-list-1" />
        </MyBox>
      </Flex>

      {!!editFolder && (
        <EditFolderModal
          {...editFolder}
          onClose={() => setEditFolder(undefined)}
          onCreate={({ name, intro }) => onCreateFolder({ name, description: intro, parentId })}
          onEdit={() => Promise.resolve()}
          data-testid="dashboard-skill-index-editfoldermodal-modal-1"
        />
      )}

      {showCreateModal && (
        <CreateSkillModal
          parentId={parentId}
          onClose={() => setShowCreateModal(false)}
          onSuccess={() => loadSkills()}
          data-testid="dashboard-skill-index-createskillmodal-modal-1"
        />
      )}

      {showImportModal && (
        <ImportSkillModal
          parentId={parentId}
          onClose={() => setShowImportModal(false)}
          onSuccess={() => loadSkills()}
          data-testid="dashboard-skill-index-importskillmodal-modal-1"
        />
      )}
    </Flex>
  );
};

function ContextRender() {
  return (
    <DashboardContainer data-testid="dashboard-skill-index-dashboardcontainer-container-1">
      {() => (
        <SkillListContextProvider data-testid="dashboard-skill-index-skilllistcontextprovider-list-1">
          <SkillPageContent data-testid="dashboard-skill-index-skillpagecontent-el-1" />
        </SkillListContextProvider>
      )}
    </DashboardContainer>
  );
}

export default ContextRender;

export async function getServerSideProps(content: any) {
  return {
    props: {
      ...(await serviceSideProps(content, ['app', 'common', 'file', 'skill', 'user']))
    }
  };
}
