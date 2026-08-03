import React, { useCallback, useMemo } from 'react';
import { Box, Flex, HStack, IconButton, useDisclosure } from '@chakra-ui/react';
import { useContextSelector } from 'use-context-selector';
import { AppContext } from '../context';
import { useTranslation } from 'next-i18next';
import Avatar from '@fastgpt/web/components/common/Avatar';
import MyIcon from '@fastgpt/web/components/common/Icon';
import dynamic from 'next/dynamic';
import MyTag from '@fastgpt/web/components/common/Tag/index';
import { publishStatusStyle } from '../constants';
import MyPopover from '@fastgpt/web/components/common/MyPopover';
import MyBox from '@fastgpt/web/components/common/MyBox';
import { useSystemStore } from '@/web/common/system/useSystemStore';
import { WorkflowUtilsContext } from './context/workflowUtilsContext';

const ImportSettings = dynamic(() => import('./Flow/ImportSettings'));
const ExportConfigPopover = dynamic(
  () => import('@/pageComponents/app/detail/ExportConfigPopover')
);
const ExportSkillModal = dynamic(() => import('@/components/core/app/ExportSkillModal'));

const AppCard = ({ showSaveStatus, isSaved }: { showSaveStatus: boolean; isSaved: boolean }) => {
  const { t } = useTranslation();
  const { feConfigs } = useSystemStore();

  const appDetail = useContextSelector(AppContext, (v) => v.appDetail);
  const onOpenInfoEdit = useContextSelector(AppContext, (v) => v.onOpenInfoEdit);
  const onOpenTeamTagModal = useContextSelector(AppContext, (v) => v.onOpenTeamTagModal);
  const onDelApp = useContextSelector(AppContext, (v) => v.onDelApp);
  const flowData2StoreData = useContextSelector(WorkflowUtilsContext, (v) => v.flowData2StoreData);

  const { isOpen: isOpenImport, onOpen: onOpenImport, onClose: onCloseImport } = useDisclosure();
  const {
    isOpen: isOpenExportSkill,
    onOpen: onOpenExportSkill,
    onClose: onCloseExportSkill
  } = useDisclosure();

  const InfoMenu = useCallback(
    ({ children }: { children: React.ReactNode }) => {
      return (
        <MyPopover
          placement={'bottom-end'}
          hasArrow={false}
          offset={[2, 4]}
          w={'116px'}
          trigger={'hover'}
          Trigger={children}
          data-testid="app-detail-workflow-components-app-card-mypopover-popover-1"
        >
          {({ onClose }) => (
            <Box p={1.5} data-testid="app-detail-workflow-components-app-card-box-1">
              <MyBox
                display={'flex'}
                size={'md'}
                px={1}
                py={1.5}
                rounded={'4px'}
                _hover={{ color: 'primary.600', bg: 'rgba(17, 24, 36, 0.05)' }}
                cursor={'pointer'}
                onClick={onOpenInfoEdit}
                data-testid="app-detail-workflow-components-app-card-box-1-1"
              >
                <MyIcon
                  name={'edit'}
                  w={'16px'}
                  mr={2}
                  data-testid="app-detail-workflow-components-app-card-icon-1"
                />
                <Box fontSize={'sm'} data-testid="app-detail-workflow-components-app-card-box-2">
                  {t('app:edit_info')}
                </Box>
              </MyBox>
              <MyBox
                display={'flex'}
                size={'md'}
                px={1}
                py={1.5}
                rounded={'4px'}
                _hover={{ color: 'primary.600', bg: 'rgba(17, 24, 36, 0.05)' }}
                cursor={'pointer'}
                onClick={onOpenInfoEdit}
                data-testid="app-detail-workflow-components-app-card-box-2-1"
              >
                <MyIcon
                  name={'key'}
                  w={'16px'}
                  mr={2}
                  data-testid="app-detail-workflow-components-app-card-icon-2"
                />
                <Box fontSize={'sm'} data-testid="app-detail-workflow-components-app-card-box-3">
                  {t('app:Role_setting')}
                </Box>
              </MyBox>
              <Box
                w={'full'}
                h={'1px'}
                bg={'myGray.200'}
                my={1}
                data-testid="app-detail-workflow-components-app-card-box-4"
              />
              <MyBox
                display={'flex'}
                size={'md'}
                px={1}
                py={1.5}
                rounded={'4px'}
                _hover={{ color: 'primary.600', bg: 'rgba(17, 24, 36, 0.05)' }}
                cursor={'pointer'}
                onClick={onOpenImport}
                data-testid="app-detail-workflow-components-app-card-box-3-1"
              >
                <MyIcon
                  name={'common/importLight'}
                  w={'16px'}
                  mr={2}
                  data-testid="app-detail-workflow-components-app-card-icon-3"
                />
                <Box fontSize={'sm'} data-testid="app-detail-workflow-components-app-card-box-5">
                  {t('app:import_configs')}
                </Box>
              </MyBox>
              <MyBox
                display={'flex'}
                size={'md'}
                px={1}
                py={1.5}
                rounded={'4px'}
                _hover={{ color: 'primary.600', bg: 'rgba(17, 24, 36, 0.05)' }}
                cursor={'pointer'}
                onClick={onOpenExportSkill}
                data-testid="app-detail-workflow-components-app-card-box-4-1"
              >
                <MyIcon
                  name={'core/skill/skill'}
                  w={'16px'}
                  mr={2}
                  data-testid="app-detail-workflow-components-app-card-icon-4"
                />
                <Box fontSize={'sm'} data-testid="app-detail-workflow-components-app-card-box-6">
                  {t('skill:export_as_skill')}
                </Box>
              </MyBox>
              <MyBox
                display={'flex'}
                size={'md'}
                px={1}
                py={1.5}
                rounded={'4px'}
                _hover={{ color: 'primary.600', bg: 'rgba(17, 24, 36, 0.05)' }}
                cursor={'pointer'}
                data-testid="app-detail-workflow-components-app-card-box-5-1"
              >
                <ExportConfigPopover
                  chatConfig={appDetail.chatConfig}
                  appName={appDetail.name}
                  appIntro={appDetail.intro}
                  getWorkflowData={flowData2StoreData}
                  data-testid="app-detail-workflow-components-app-card-exportconfigpopover-"
                />
              </MyBox>
              {appDetail.permission.hasWritePer && feConfigs?.show_team_chat && (
                <>
                  <Box
                    w={'full'}
                    h={'1px'}
                    bg={'myGray.200'}
                    my={1}
                    data-testid="app-detail-workflow-components-app-card-box-7"
                  />

                  <MyBox
                    display={'flex'}
                    size={'md'}
                    px={1}
                    py={1.5}
                    rounded={'4px'}
                    _hover={{ color: 'primary.600', bg: 'rgba(17, 24, 36, 0.05)' }}
                    cursor={'pointer'}
                    onClick={onOpenTeamTagModal}
                    data-testid="app-detail-workflow-components-app-card-box-6-1"
                  >
                    <MyIcon
                      name={'core/dataset/tag'}
                      w={'16px'}
                      mr={2}
                      data-testid="app-detail-workflow-components-app-card-icon-5"
                    />
                    <Box
                      fontSize={'sm'}
                      data-testid="app-detail-workflow-components-app-card-box-8"
                    >
                      {t('app:Team_Tags')}
                    </Box>
                  </MyBox>
                </>
              )}

              {appDetail.permission.isOwner && (
                <>
                  <Box
                    w={'full'}
                    h={'1px'}
                    bg={'myGray.200'}
                    my={1}
                    data-testid="app-detail-workflow-components-app-card-box-9"
                  />

                  <MyBox
                    display={'flex'}
                    size={'md'}
                    px={1}
                    py={1.5}
                    rounded={'4px'}
                    color={'red.600'}
                    _hover={{ bg: 'rgba(17, 24, 36, 0.05)' }}
                    cursor={'pointer'}
                    onClick={onDelApp}
                    data-testid="app-detail-workflow-components-app-card-box-7-1"
                  >
                    <MyIcon
                      name={'delete'}
                      w={'16px'}
                      mr={2}
                      data-testid="app-detail-workflow-components-app-card-icon-6"
                    />
                    <Box
                      fontSize={'sm'}
                      data-testid="app-detail-workflow-components-app-card-box-10"
                    >
                      {t('common:Delete')}
                    </Box>
                  </MyBox>
                </>
              )}
            </Box>
          )}
        </MyPopover>
      );
    },
    [
      appDetail.chatConfig,
      appDetail.name,
      appDetail.permission.hasWritePer,
      appDetail.permission.isOwner,
      feConfigs?.show_team_chat,
      flowData2StoreData,
      onDelApp,
      onOpenExportSkill,
      onOpenImport,
      onOpenInfoEdit,
      onOpenTeamTagModal,
      t
    ]
  );

  const Render = useMemo(() => {
    return (
      <HStack data-testid="app-detail-workflow-components-app-card-hstack-1">
        <Avatar
          src={appDetail.avatar}
          w={'30px'}
          borderRadius={'md'}
          data-testid="app-detail-workflow-components-app-card-avatar-1"
        />
        <Box data-testid="app-detail-workflow-components-app-card-box-11">
          <HStack
            px={1}
            spacing={2}
            alignItems={'center'}
            h="24px"
            data-testid="app-detail-workflow-components-app-card-hstack-2"
          >
            <Box
              color={'myGray.550'}
              maxW={'320px'}
              overflow={'hidden'}
              fontWeight={500}
              textOverflow={'ellipsis'}
              whiteSpace={'nowrap'}
              data-testid="app-detail-workflow-components-app-card-box-12"
            >
              {appDetail.name}
            </Box>
            <InfoMenu data-testid="app-detail-workflow-components-app-card-infomenu-menu-1">
              <IconButton
                aria-label="Expand"
                icon={
                  <MyIcon
                    name={'common/select'}
                    w={'16px'}
                    color={'myGray.500'}
                    data-testid="app-detail-workflow-components-app-card-icon-7"
                  />
                }
                w={'16px'}
                h={'16px'}
                minW={'unset'}
                variant={'ghost'}
                p={0}
              />
            </InfoMenu>
          </HStack>
          {showSaveStatus && (
            <Flex
              alignItems={'center'}
              fontSize={'mini'}
              data-testid="app-detail-workflow-components-app-card-flex-1"
            >
              <MyTag
                py={0}
                px={1}
                showDot
                lineHeight={'14px'}
                bg={'transparent'}
                borderWidth={0}
                colorSchema={
                  isSaved
                    ? publishStatusStyle.published.colorSchema
                    : publishStatusStyle.unPublish.colorSchema
                }
                data-testid="app-detail-workflow-components-app-card-tag-1"
              >
                {t(isSaved ? publishStatusStyle.published.text : publishStatusStyle.unPublish.text)}
              </MyTag>
            </Flex>
          )}
        </Box>

        {isOpenImport && (
          <ImportSettings
            onClose={onCloseImport}
            data-testid="app-detail-workflow-components-app-card-importsettings-el-1"
          />
        )}
        {isOpenExportSkill && (
          <ExportSkillModal
            appId={appDetail._id}
            appName={appDetail.name}
            appIntro={appDetail.intro}
            onClose={onCloseExportSkill}
            data-testid="app-detail-workflow-components-app-card-exportskillmodal-mod"
          />
        )}
      </HStack>
    );
  }, [
    InfoMenu,
    appDetail._id,
    appDetail.avatar,
    appDetail.intro,
    appDetail.name,
    isOpenExportSkill,
    isOpenImport,
    isSaved,
    onCloseExportSkill,
    onCloseImport,
    showSaveStatus,
    t
  ]);

  return Render;
};

export default AppCard;
