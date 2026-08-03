import React, { useCallback, useMemo } from 'react';
import {
  Box,
  Flex,
  Button,
  IconButton,
  HStack,
  ModalBody,
  ModalFooter,
  useDisclosure
} from '@chakra-ui/react';
import { useTranslation } from 'next-i18next';

import MyIcon from '@fastgpt/web/components/common/Icon';
import { useContextSelector } from 'use-context-selector';
import { AppContext, TabEnum } from '../context';
import RouteTab from '../RouteTab';
import { useRouter } from 'next/router';

import AppCard from '../WorkflowComponents/AppCard';
import { useSystem } from '@fastgpt/web/hooks/useSystem';
import { useRequest } from '@fastgpt/web/hooks/useRequest';
import MyModal from '@fastgpt/web/components/common/MyModal';
import { formatTime2YMDHMS } from '@fastgpt/global/common/string/time';
import { useToast } from '@fastgpt/web/hooks/useToast';
import { useSystemStore } from '@/web/common/system/useSystemStore';
import PublishHistories from '../PublishHistoriesSlider';
import SaveButton from '../Workflow/components/SaveButton';
import MyTooltip from '@fastgpt/web/components/common/MyTooltip';
import {
  WorkflowSnapshotContext,
  type WorkflowSnapshotsType
} from '../WorkflowComponents/context/workflowSnapshotContext';
import { WorkflowUtilsContext } from '../WorkflowComponents/context/workflowUtilsContext';
import { WorkflowModalContext } from '../WorkflowComponents/context/workflowModalContext';
import { WorkflowPersistenceContext } from '../WorkflowComponents/context/workflowPersistenceContext';

const Header = () => {
  const { t } = useTranslation();
  const { isPc } = useSystem();
  const router = useRouter();
  const { toast: backSaveToast } = useToast({
    containerStyle: {
      mt: '60px'
    }
  });

  const { appDetail, onSaveApp, currentTab } = useContextSelector(AppContext, (v) => v);
  const isV2Workflow = appDetail?.version === 'v2';
  const {
    isOpen: isOpenBackConfirm,
    onOpen: onOpenBackConfirm,
    onClose: onCloseBackConfirm
  } = useDisclosure();

  const { flowData2StoreData, flowData2StoreDataAndCheck } = useContextSelector(
    WorkflowUtilsContext,
    (v) => v
  );

  const setWorkflowTestData = useContextSelector(
    WorkflowModalContext,
    (v) => v.setWorkflowTestData
  );
  const { past, setPast, onSwitchTmpVersion, onSwitchCloudVersion } = useContextSelector(
    WorkflowSnapshotContext,
    (v) => v
  );

  const { showHistoryModal, setShowHistoryModal } = useContextSelector(
    WorkflowModalContext,
    (v) => v
  );

  const { isSaved, leaveSaveSign } = useContextSelector(WorkflowPersistenceContext, (v) => v);

  const { lastAppListRouteType } = useSystemStore();

  const { runAsync: onClickSave, loading } = useRequest(
    async ({
      isPublish,
      versionName = formatTime2YMDHMS(new Date())
    }: {
      isPublish?: boolean;
      versionName?: string;
    }) => {
      const data = flowData2StoreData();
      if (data) {
        await onSaveApp({
          ...data,
          isPublish,
          versionName,
          chatConfig: appDetail.chatConfig,
          //@ts-ignore
          version: 'v2'
        });
        // Mark the current snapshot as saved
        setPast((prevPast) =>
          prevPast.map((item, index) =>
            index === 0
              ? {
                  ...item,
                  isSaved: true
                }
              : item
          )
        );
      }
    },
    {
      manual: true,
      refreshDeps: [onSaveApp, setPast, flowData2StoreData, appDetail.chatConfig]
    }
  );

  const onBack = useCallback(async () => {
    leaveSaveSign.current = false;
    router.push({
      pathname: '/dashboard/agent',
      query: {
        parentId: appDetail.parentId,
        type: lastAppListRouteType
      }
    });
  }, [appDetail.parentId, lastAppListRouteType, leaveSaveSign, router]);

  const Render = useMemo(() => {
    return (
      <>
        {!isPc && (
          <Flex pt={2} justifyContent={'center'} data-testid="app-detail-workflow-header-flex-1">
            <RouteTab data-testid="app-detail-workflow-header-routetab-tab-1" />
          </Flex>
        )}
        <Flex
          mt={[2, 0]}
          pl={[2, 4]}
          pr={[2, 6]}
          alignItems={['flex-start', 'center']}
          userSelect={'none'}
          h={['auto', '64px']}
          flexWrap={'wrap'}
          position={'fixed'}
          top={0}
          left={0}
          right={0}
          zIndex={currentTab === TabEnum.appEdit ? 100 : 1}
          {...(currentTab === TabEnum.appEdit
            ? {
                bgGradient: 'linear(180deg, #F2F8FF 0%, #F7F9FC 12%)'
              }
            : {
                bg: 'transparent',
                borderBottomColor: 'transparent'
              })}
          data-testid="app-detail-workflow-header-flex-2"
        >
          {/* back */}
          <Box
            _hover={{
              bg: 'myGray.200'
            }}
            p={0.5}
            borderRadius={'sm'}
            data-testid="app-detail-workflow-header-box-1"
          >
            <IconButton
              icon={
                <MyIcon
                  name={'common/leftArrowLight'}
                  color={'myGray.600'}
                  w={'0.8rem'}
                  data-testid="app-detail-workflow-header-icon-1"
                />
              }
              aria-label={''}
              size={'xs'}
              w={'1rem'}
              variant={'ghost'}
              onClick={isSaved ? onBack : onOpenBackConfirm}
              data-testid="app-detail-workflow-header-is-saved-icon-btn"
            />
          </Box>

          {/* app info */}
          <Box ml={1} data-testid="app-detail-workflow-header-box-2">
            <AppCard
              isSaved={isSaved}
              showSaveStatus={isV2Workflow}
              data-testid="app-detail-workflow-header-appcard-card-1"
            />
          </Box>

          {isPc && (
            <Box
              position={'absolute'}
              left={'50%'}
              transform={'translateX(-50%)'}
              data-testid="app-detail-workflow-header-box-3"
            >
              <RouteTab data-testid="app-detail-workflow-header-routetab-tab-2" />
            </Box>
          )}
          <Box flex={1} data-testid="app-detail-workflow-header-box-4" />

          {currentTab === TabEnum.appEdit && (
            <HStack
              flexDirection={['column', 'row']}
              spacing={[2, 3]}
              data-testid="app-detail-workflow-header-hstack-1"
            >
              {!showHistoryModal && (
                <MyTooltip
                  label={t('app:version_history')}
                  data-testid="app-detail-workflow-header-tooltip-1"
                >
                  <IconButton
                    icon={
                      <MyIcon
                        name={'history'}
                        w={'18px'}
                        data-testid="app-detail-workflow-header-icon-2"
                      />
                    }
                    aria-label={t('app:version_history')}
                    size={'sm'}
                    w={'34px'}
                    h={'34px'}
                    variant={'whitePrimary'}
                    onClick={() => {
                      setShowHistoryModal(true);
                    }}
                    data-testid="app-detail-workflow-header-icon-btn-1"
                  />
                </MyTooltip>
              )}
              <Button
                leftIcon={
                  <MyIcon
                    name={'core/workflow/debug'}
                    w={['14px', '16px']}
                    data-testid="app-detail-workflow-header-icon-3"
                  />
                }
                w={'81px'}
                h={'34px'}
                variant={'whitePrimary'}
                flexShrink={0}
                onClick={() => {
                  const data = flowData2StoreDataAndCheck();
                  if (data) {
                    setWorkflowTestData(data);
                  }
                }}
                data-testid="app-detail-workflow-header-btn-1"
              >
                {t('common:core.workflow.Run')}
              </Button>
              {!showHistoryModal && (
                <SaveButton
                  colorSchema={'primary'}
                  isLoading={loading}
                  onClickSave={onClickSave}
                  checkData={() => !!flowData2StoreDataAndCheck()}
                  data-testid="app-detail-workflow-header-savebutton-btn-1"
                />
              )}
            </HStack>
          )}
        </Flex>
      </>
    );
  }, [
    isPc,
    currentTab,
    isSaved,
    onBack,
    onOpenBackConfirm,
    isV2Workflow,
    showHistoryModal,
    t,
    loading,
    onClickSave,
    setShowHistoryModal,
    flowData2StoreDataAndCheck,
    setWorkflowTestData
  ]);

  return (
    <>
      {Render}
      {showHistoryModal && isV2Workflow && currentTab === TabEnum.appEdit && (
        <PublishHistories<WorkflowSnapshotsType>
          onClose={() => {
            setShowHistoryModal(false);
          }}
          past={past}
          onSwitchCloudVersion={onSwitchCloudVersion}
          onSwitchTmpVersion={onSwitchTmpVersion}
        />
      )}

      <MyModal
        isOpen={isOpenBackConfirm}
        onClose={onCloseBackConfirm}
        iconSrc="common/warn"
        title={t('common:Exit')}
        w={'400px'}
        data-testid="app-detail-workflow-header-modal-1"
      >
        <ModalBody data-testid="app-detail-workflow-header-modal-body-1">
          <Box data-testid="app-detail-workflow-header-box-5">
            {t('workflow:workflow.exit_tips')}
          </Box>
        </ModalBody>
        <ModalFooter gap={3} data-testid="app-detail-workflow-header-modal-footer-1">
          <Button
            variant={'whiteDanger'}
            onClick={onBack}
            data-testid="app-detail-workflow-header-back-btn"
          >
            {t('common:exit_directly')}
          </Button>
          <Button
            isLoading={loading}
            onClick={async () => {
              try {
                await onClickSave({});
                onCloseBackConfirm();
                onBack();
                backSaveToast({
                  status: 'success',
                  title: t('app:saved_success'),
                  position: 'top-right'
                });
              } catch (error) {}
            }}
            data-testid="app-detail-workflow-header-async-btn"
          >
            {t('common:Save_and_exit')}
          </Button>
        </ModalFooter>
      </MyModal>
    </>
  );
};

export default React.memo(Header);
