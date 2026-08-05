import React, { useState } from 'react';
import {
  Box,
  Flex,
  Button,
  IconButton,
  HStack,
  ModalBody,
  Checkbox,
  ModalFooter,
  useDisclosure
} from '@chakra-ui/react';
import { useRouter } from 'next/router';
import { type AppSchema, type AppSimpleEditFormType } from '@fastgpt/global/core/app/type';
import { useTranslation } from 'next-i18next';
import Avatar from '@fastgpt/web/components/common/Avatar';
import MyIcon from '@fastgpt/web/components/common/Icon';
import TagsEditModal from '../TagsEditModal';
import { useSystemStore } from '@/web/common/system/useSystemStore';
import { AppContext } from '@/pageComponents/app/detail/context';
import { useContextSelector } from 'use-context-selector';
import MyMenu from '@fastgpt/web/components/common/MyMenu';
import MyModal from '@fastgpt/web/components/common/MyModal';
import { useRequest } from '@fastgpt/web/hooks/useRequest';
import { postTransition2Workflow } from '@/web/core/app/api/app';
import { form2AppWorkflow } from '@/web/core/app/utils';
import { type SimpleAppSnapshotType } from '../Edit/FormComponent/useSnapshots';
import ExportConfigPopover from '@/pageComponents/app/detail/ExportConfigPopover';
import ExportSkillModal from '@/components/core/app/ExportSkillModal';
import { ChatSidebarPaneEnum } from '@/pageComponents/chat/constants';

const AppCard = ({
  appForm,
  setPast
}: {
  appForm: AppSimpleEditFormType;
  setPast: (value: React.SetStateAction<SimpleAppSnapshotType[]>) => void;
}) => {
  const router = useRouter();
  const { t } = useTranslation();
  const onSaveApp = useContextSelector(AppContext, (v) => v.onSaveApp);
  const appDetail = useContextSelector(AppContext, (v) => v.appDetail);
  const onOpenInfoEdit = useContextSelector(AppContext, (v) => v.onOpenInfoEdit);
  const onDelApp = useContextSelector(AppContext, (v) => v.onDelApp);

  const appId = appDetail._id;
  const { feConfigs } = useSystemStore();
  const [TeamTagsSet, setTeamTagsSet] = useState<AppSchema>();
  const {
    isOpen: isOpenExportSkill,
    onOpen: onOpenExportSkill,
    onClose: onCloseExportSkill
  } = useDisclosure();

  // transition to workflow
  const [transitionCreateNew, setTransitionCreateNew] = useState<boolean>();
  const { runAsync: onTransition, loading: transiting } = useRequest(
    async () => {
      const { nodes, edges } = form2AppWorkflow(appForm, t);
      await onSaveApp({
        nodes,
        edges,
        chatConfig: appForm.chatConfig,
        isPublish: false,
        versionName: t('app:transition_to_workflow')
      });

      return postTransition2Workflow({ appId, createNew: transitionCreateNew });
    },
    {
      onSuccess: ({ id }) => {
        if (id) {
          router.replace({
            query: {
              appId: id
            }
          });
        } else {
          setPast([]);
          router.reload();
        }
      },
      successToast: t('common:Success')
    }
  );

  return (
    <>
      {/* basic info */}
      <Box
        px={[4, 6]}
        py={4}
        position={'relative'}
        data-testid="app-detail-simple-app-app-card-box-1"
      >
        <Flex alignItems={'center'} data-testid="app-detail-simple-app-app-card-flex-1">
          <Avatar
            src={appDetail.avatar}
            borderRadius={'md'}
            w={'28px'}
            data-testid="app-detail-simple-app-app-card-avatar-1"
          />
          <Box
            ml={3}
            fontWeight={'bold'}
            fontSize={'md'}
            flex={'1 0 0'}
            color={'myGray.900'}
            data-testid="app-detail-simple-app-app-card-box-2"
          >
            {appDetail.name}
          </Box>
        </Flex>
        <Box
          flex={1}
          mt={3}
          mb={4}
          className={'textEllipsis3'}
          wordBreak={'break-all'}
          color={'myGray.600'}
          fontSize={'xs'}
          minH={'46px'}
          data-testid="app-detail-simple-app-app-card-box-3"
        >
          {appDetail.intro || t('common:core.app.tip.Add a intro to app')}
        </Box>
        <HStack alignItems={'center'} data-testid="app-detail-simple-app-app-card-hstack-1">
          <Button
            size={['sm', 'md']}
            variant={'whitePrimary'}
            leftIcon={
              <MyIcon
                name={'core/chat/chatLight'}
                w={'16px'}
                data-testid="app-detail-simple-app-app-card-icon-1"
              />
            }
            onClick={() =>
              window.open(
                `/chat?appId=${appId}&pane=${ChatSidebarPaneEnum.RECENTLY_USED_APPS}`,
                '_blank'
              )
            }
            data-testid="app-detail-simple-app-app-card-btn-1"
          >
            {t('common:core.Chat')}
          </Button>
          {appDetail.permission.hasManagePer && (
            <Button
              size={['sm', 'md']}
              variant={'whitePrimary'}
              leftIcon={
                <MyIcon
                  name={'common/settingLight'}
                  w={'16px'}
                  data-testid="app-detail-simple-app-app-card-icon-2"
                />
              }
              onClick={() => onOpenInfoEdit(appForm)}
              data-testid="app-detail-simple-app-app-card-btn-2"
            >
              {t('common:Setting')}
            </Button>
          )}
          {appDetail.permission.isOwner && (
            <MyMenu
              size={'xs'}
              Button={
                <IconButton
                  variant={'whitePrimary'}
                  size={['smSquare', 'mdSquare']}
                  icon={
                    <MyIcon
                      name={'more'}
                      w={'1rem'}
                      data-testid="app-detail-simple-app-app-card-icon-3"
                    />
                  }
                  aria-label={''}
                />
              }
              menuList={[
                {
                  children: [
                    {
                      icon: 'core/skill/skill',
                      label: t('skill:export_as_skill'),
                      onClick: onOpenExportSkill
                    },
                    {
                      label: (
                        <Flex data-testid="app-detail-simple-app-app-card-flex-2">
                          <ExportConfigPopover
                            appName={appDetail.name}
                            appIntro={appDetail.intro}
                            appForm={appForm}
                            chatConfig={appDetail.chatConfig}
                            data-testid="app-detail-simple-app-app-card-exportconfigpopover-popover-1"
                          />
                        </Flex>
                      )
                    },
                    {
                      icon: 'core/app/type/workflow',
                      label: t('app:transition_to_workflow'),
                      onClick: () => setTransitionCreateNew(true)
                    },
                    ...(appDetail.permission.hasWritePer && feConfigs?.show_team_chat
                      ? [
                          {
                            icon: 'core/chat/fileSelect',
                            label: t('app:team_tags_set'),
                            onClick: () => setTeamTagsSet(appDetail)
                          }
                        ]
                      : [])
                  ]
                },
                {
                  children: [
                    {
                      icon: 'delete',
                      type: 'danger',
                      label: t('common:Delete'),
                      onClick: onDelApp
                    }
                  ]
                }
              ]}
            />
          )}
          <Box flex={1} data-testid="app-detail-simple-app-app-card-box-4" />
          {/* {isPc && ( */}
          {/*   <MyTag */}
          {/*     type="borderFill" */}
          {/*     colorSchema="gray" */}
          {/*     onClick={() => (appDetail.permission.hasManagePer ? onOpenInfoEdit() : undefined)} */}
          {/*   > */}
          {/*     <PermissionIconText defaultPermission={appDetail.defaultPermission}  data-testid="app-detail-simple-app-app-card-permissionicontext-icon-1"/> */}
          {/*   </MyTag> */}
          {/* )} */}
        </HStack>
      </Box>
      {TeamTagsSet && (
        <TagsEditModal
          onClose={() => setTeamTagsSet(undefined)}
          data-testid="app-detail-simple-app-app-card-tagseditmodal-modal-1"
        />
      )}
      {isOpenExportSkill && (
        <ExportSkillModal
          appId={appDetail._id}
          appName={appDetail.name}
          appIntro={appDetail.intro}
          onClose={onCloseExportSkill}
          data-testid="app-detail-simple-app-app-card-exportskillmodal-modal-1"
        />
      )}
      {transitionCreateNew !== undefined && (
        <MyModal
          isOpen
          title={t('app:transition_to_workflow')}
          iconSrc="core/app/type/workflow"
          data-testid="app-detail-simple-app-app-card-modal-1"
        >
          <ModalBody data-testid="app-detail-simple-app-app-card-modal-body-1">
            <Box mb={3} data-testid="app-detail-simple-app-app-card-box-5">
              {t('app:transition_to_workflow_create_new_tip')}
            </Box>
            <HStack
              cursor={'pointer'}
              onClick={() => setTransitionCreateNew((state) => !state)}
              data-testid="app-detail-simple-app-app-card-hstack-2"
            >
              <Checkbox
                isChecked={transitionCreateNew}
                icon={
                  <MyIcon
                    name={'common/check'}
                    w={'12px'}
                    data-testid="app-detail-simple-app-app-card-icon-4"
                  />
                }
              />
              <Box data-testid="app-detail-simple-app-app-card-box-6">
                {t('app:transition_to_workflow_create_new_placeholder')}
              </Box>
            </HStack>
          </ModalBody>
          <ModalFooter data-testid="app-detail-simple-app-app-card-modal-footer-1">
            <Button
              variant={'whiteBase'}
              onClick={() => setTransitionCreateNew(undefined)}
              mr={3}
              data-testid="app-detail-simple-app-app-card-btn-3"
            >
              {t('common:Close')}
            </Button>
            <Button
              variant={'dangerFill'}
              isLoading={transiting}
              onClick={() => onTransition()}
              data-testid="app-detail-simple-app-app-card-btn-4"
            >
              {t('common:Confirm')}
            </Button>
          </ModalFooter>
        </MyModal>
      )}
    </>
  );
};

export default React.memo(AppCard);
