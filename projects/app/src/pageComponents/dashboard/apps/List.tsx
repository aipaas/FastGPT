import React, { useCallback, useMemo, useState } from 'react';
import { Box, Grid, Flex, Spinner } from '@chakra-ui/react';
import { useRouter } from 'next/router';
import { delAppById, putAppById, resumeInheritPer, changeOwner } from '@/web/core/app/api';
import { useConfirm } from '@fastgpt/web/hooks/useConfirm';
import EmptyTip from '@fastgpt/web/components/common/EmptyTip';
import { useTranslation } from 'next-i18next';
import { useRequest2 } from '@fastgpt/web/hooks/useRequest';
import { useContextSelector } from 'use-context-selector';
import { AppListContext } from './context';
import { AppFolderTypeList, AppTypeEnum } from '@fastgpt/global/core/app/constants';
import { useFolderDrag } from '@/components/common/folder/useFolderDrag';
import dynamic from 'next/dynamic';
import type { EditResourceInfoFormType } from '@/components/common/Modal/EditResourceModal';
import { AppRoleList } from '@fastgpt/global/support/permission/app/constant';
import {
  deleteAppCollaborators,
  getCollaboratorList,
  postUpdateAppCollaborators
} from '@/web/core/app/api/collaborator';
import { postCopyApp } from '@/web/core/app/api/app';
import { useSystem } from '@fastgpt/web/hooks/useSystem';
import { useChatStore } from '@/web/core/chat/context/useChatStore';
import { type RequireOnlyOne } from '@fastgpt/global/common/type/utils';
import { type PermissionValueType } from '@fastgpt/global/support/permission/type';
import { useToast } from '@fastgpt/web/hooks/useToast';
import AppCard from './AppCard';
import type { EditHttpPluginProps } from './HttpPluginEditModal';

const EditResourceModal = dynamic(() => import('@/components/common/Modal/EditResourceModal'));
const ConfigPerModal = dynamic(() => import('@/components/support/permission/ConfigPerModal'));
const ExportSkillModal = dynamic(() => import('@/components/core/app/ExportSkillModal'));
const HttpEditModal = dynamic(() => import('./HttpPluginEditModal'));

const ListItem = () => {
  const { t } = useTranslation();
  const router = useRouter();
  const { parentId = null } = router.query;
  const { isPc } = useSystem();
  const { toast } = useToast();

  const { openConfirm: openMoveConfirm, ConfirmModal: MoveConfirmModal } = useConfirm({
    type: 'common',
    title: t('common:move.confirm'),
    content: t('app:move.hint')
  });

  const {
    myApps,
    loadMyApps,
    onUpdateApp,
    setMoveAppId,
    folderDetail,
    hasMore,
    sentinelCallbackRef,
    isFetchingApps
  } = useContextSelector(AppListContext, (v) => v);

  const [editedApp, setEditedApp] = useState<EditResourceInfoFormType>();
  const [editHttpPlugin, setEditHttpPlugin] = useState<EditHttpPluginProps>();
  const [editPerAppId, setEditPerAppId] = useState<string>();
  const [exportSkillAppId, setExportSkillAppId] = useState<string>();

  const exportSkillApp = useMemo(
    () =>
      exportSkillAppId !== undefined
        ? myApps.find((item) => String(item._id) === String(exportSkillAppId))
        : undefined,
    [exportSkillAppId, myApps]
  );

  const editPerApp = useMemo(
    () =>
      editPerAppId !== undefined
        ? myApps.find((item) => String(item._id) === String(editPerAppId))
        : undefined,
    [editPerAppId, myApps]
  );

  const parentApp = useMemo(() => myApps.find((item) => item._id === parentId), [parentId, myApps]);

  const { runAsync: onPutAppById } = useRequest2(putAppById, {
    onSuccess() {
      loadMyApps();
    }
  });

  const { getBoxProps } = useFolderDrag({
    activeStyles: {
      borderColor: 'primary.600'
    },
    onDrop: (dragId: string, targetId: string) => {
      openMoveConfirm(async () => onPutAppById(dragId, { parentId: targetId }))();
    }
  });

  const { openConfirm: openConfirmDel, ConfirmModal: DelConfirmModal } = useConfirm({
    type: 'delete'
  });

  const { lastChatAppId, setLastChatAppId } = useChatStore();
  const { runAsync: onclickDelApp } = useRequest2(
    (id: string) => {
      if (id === lastChatAppId) {
        setLastChatAppId('');
      }
      return delAppById(id);
    },
    {
      onSuccess(data) {
        data.forEach((appId) => {
          localStorage.removeItem(`app_log_keys_${appId}`);
        });
        loadMyApps();
      },
      successToast: t('common:delete_success'),
      errorToast: t('common:delete_failed')
    }
  );

  const { openConfirm: openConfirmCopy, ConfirmModal: ConfirmCopyModal } = useConfirm({
    content: t('app:confirm_copy_app_tip')
  });
  const { runAsync: onclickCopy } = useRequest2(postCopyApp, {
    onSuccess({ appId }) {
      router.push(`/app/detail?appId=${appId}`);
      loadMyApps();
    },
    successToast: t('app:create_copy_success')
  });

  const { runAsync: onResumeInheritPermission } = useRequest2(
    () => {
      return resumeInheritPer(editPerApp!._id);
    },
    {
      manual: true,
      errorToast: t('common:permission.Resume InheritPermission Failed'),
      onSuccess() {
        loadMyApps();
      }
    }
  );

  // 稳定 callback 引用，辅助 AppCard 的 React.memo 生效
  const stableSetEditedApp = useCallback(
    (app: EditResourceInfoFormType) => setEditedApp(app),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    []
  );
  const stableSetEditHttpPlugin = useCallback(
    (props: EditHttpPluginProps) => setEditHttpPlugin(props),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    []
  );
  const stableSetEditPerAppId = useCallback(
    (id: string) => setEditPerAppId(id),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    []
  );
  const stableSetExportSkillAppId = useCallback(
    (id: string) => setExportSkillAppId(id),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    []
  );

  if (myApps.length === 0 && isFetchingApps) return null;

  return (
    <>
      <Grid
        py={4}
        gridTemplateColumns={
          folderDetail
            ? ['1fr', 'repeat(2,1fr)', 'repeat(2,1fr)', 'repeat(3,1fr)']
            : ['1fr', 'repeat(2,1fr)', 'repeat(2,1fr)', 'repeat(3,1fr)', 'repeat(4,1fr)']
        }
        gridGap={5}
        alignItems={'stretch'}
      >
        {myApps.map((app) => (
          <AppCard
            key={app._id}
            app={app}
            parentApp={parentApp}
            folderDetail={folderDetail}
            getBoxProps={getBoxProps}
            setEditedApp={stableSetEditedApp}
            setEditHttpPlugin={stableSetEditHttpPlugin}
            setEditPerAppId={stableSetEditPerAppId}
            setExportSkillAppId={stableSetExportSkillAppId}
            openConfirmDel={openConfirmDel}
            openConfirmCopy={openConfirmCopy}
            onclickDelApp={onclickDelApp}
            onclickCopy={onclickCopy}
            toast={toast}
          />
        ))}
      </Grid>
      {myApps.length === 0 && !isFetchingApps && (
        <EmptyTip text={t('common:core.app.no_app')} pt={'30vh'} />
      )}
      {/* 底部加载指示器 */}
      {myApps.length > 0 && (hasMore || isFetchingApps) && (
        <Flex justifyContent="center" py={4}>
          <Spinner size="md" color="primary.500" />
        </Flex>
      )}
      {/* 哨兵：始终挂载，IntersectionObserver 观察此元素触发 loadMore */}
      <Box ref={sentinelCallbackRef} h="1px" aria-hidden />
      <DelConfirmModal />
      <ConfirmCopyModal />
      {!!editedApp && (
        <EditResourceModal
          {...editedApp}
          title={t('common:core.app.edit_content')}
          onClose={() => {
            setEditedApp(undefined);
          }}
          onEdit={({ id, ...data }) => onUpdateApp(id, data)}
        />
      )}
      {!!editPerApp && (
        <ConfigPerModal
          {...(editPerApp.permission.isOwner && {
            onChangeOwner: (tmbId: string) =>
              changeOwner({
                appId: editPerApp._id,
                ownerId: tmbId
              }).then(() => loadMyApps())
          })}
          refetchResource={loadMyApps}
          hasParent={Boolean(parentId)}
          resumeInheritPermission={onResumeInheritPermission}
          isInheritPermission={editPerApp.inheritPermission}
          avatar={editPerApp.avatar}
          name={editPerApp.name}
          managePer={{
            permission: editPerApp.permission,
            onGetCollaboratorList: () => getCollaboratorList(editPerApp._id),
            roleList: AppRoleList,
            onUpdateCollaborators: (props: {
              members?: string[];
              groups?: string[];
              orgs?: string[];
              permission: PermissionValueType;
            }) =>
              postUpdateAppCollaborators({
                ...props,
                appId: editPerApp._id
              }),
            onDelOneCollaborator: async (
              props: RequireOnlyOne<{
                tmbId?: string;
                groupId?: string;
                orgId?: string;
              }>
            ) =>
              deleteAppCollaborators({
                ...props,
                appId: editPerApp._id
              }),
            refreshDeps: [editPerApp.inheritPermission]
          }}
          onClose={() => setEditPerAppId(undefined)}
        />
      )}
      {!!editHttpPlugin && (
        <HttpEditModal
          defaultPlugin={editHttpPlugin}
          onClose={() => setEditHttpPlugin(undefined)}
        />
      )}
      {!!exportSkillApp && (
        <ExportSkillModal
          appId={exportSkillApp._id}
          appName={exportSkillApp.name}
          appIntro={exportSkillApp.intro}
          onClose={() => setExportSkillAppId(undefined)}
        />
      )}
      <MoveConfirmModal />
    </>
  );
};
export default ListItem;
