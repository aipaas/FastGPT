import { useDisclosure } from '@chakra-ui/react';
import type {
  CollaboratorItemDetailType,
  CollaboratorListType,
  UpdateClbPermissionProps
} from '@fastgpt/global/support/permission/collaborator';
import { Permission } from '@fastgpt/global/support/permission/controller';
import type {
  PermissionValueType,
  RoleListType,
  RoleValueType
} from '@fastgpt/global/support/permission/type';
import { type ReactNode, useCallback, useEffect, useMemo, useState } from 'react';
import { createContext } from 'use-context-selector';
import dynamic from 'next/dynamic';

import MemberListCard, { type MemberListCardProps } from './MemberListCard';
import { useRequest } from '@fastgpt/web/hooks/useRequest';
import { useSystemStore } from '@/web/common/system/useSystemStore';
import type { RequireOnlyOne } from '@fastgpt/global/common/type/utils';
import { useTranslation } from 'next-i18next';
import { CommonRoleList, NullRoleVal } from '@fastgpt/global/support/permission/constant';
import { useUserStore } from '@/web/support/user/useUserStore';
import LightTip from '@fastgpt/web/components/common/LightTip';

const MemberModal = dynamic(() => import('./MemberModal'));

export type MemberManagerInputPropsType = {
  permission: Permission;
  defaultRole: RoleValueType;
  onGetCollaboratorList: () => Promise<CollaboratorListType>;
  roleList?: RoleListType;
  onUpdateCollaborators: (props: UpdateClbPermissionProps) => Promise<any>;
  onDelOneCollaborator?: (
    props: RequireOnlyOne<{ tmbId: string; groupId: string; orgId: string }>
  ) => Promise<any>;
  refreshDeps?: any[];
};

export type CollaboratorContextType = MemberManagerInputPropsType & {
  collaboratorList: CollaboratorItemDetailType[];
  parentClbList: CollaboratorItemDetailType[];
  myRole: Permission;
  refetchCollaboratorList: () => void;
  isFetchingCollaborator: boolean;
  getRoleLabelList: (role: RoleValueType) => string[];
  isInheritPermission?: boolean;
};

export type ChildrenProps = {
  onOpenManageModal: () => void;
  MemberListCard: (props: MemberListCardProps) => JSX.Element;
  collaboratorList: CollaboratorItemDetailType[];
  refetchCollaboratorList: () => void;
};

export const CollaboratorContext = createContext<CollaboratorContextType>({
  myRole: new Permission(),
  defaultRole: NullRoleVal,
  collaboratorList: [],
  parentClbList: [],
  roleList: CommonRoleList,
  onUpdateCollaborators: () => {
    throw new Error('Function not implemented.');
  },
  onDelOneCollaborator: () => {
    throw new Error('Function not implemented.');
  },
  getRoleLabelList: (): string[] => {
    throw new Error('Function not implemented.');
  },
  refetchCollaboratorList: (): void => {
    throw new Error('Function not implemented.');
  },
  onGetCollaboratorList: (): Promise<CollaboratorListType> => {
    throw new Error('Function not implemented.');
  },
  isFetchingCollaborator: false,
  permission: new Permission(),
  isInheritPermission: false
});

const CollaboratorContextProvider = ({
  permission,
  onGetCollaboratorList,
  roleList,
  onUpdateCollaborators,
  onDelOneCollaborator,
  children,
  refetchResource,
  refreshDeps = [],
  defaultRole,
  isInheritPermission,
  selectedHint,
  loadOnOpen = false,
  addPermissionOnly = false
}: MemberManagerInputPropsType & {
  children: (props: ChildrenProps) => ReactNode;
  refetchResource?: () => void;
  isInheritPermission?: boolean;
  hasParent?: boolean;
  addPermissionOnly?: boolean;
  selectedHint?: string;
  loadOnOpen?: boolean;
}) => {
  const { t } = useTranslation();
  const onUpdateCollaboratorsThen = async (props: UpdateClbPermissionProps) => {
    await onUpdateCollaborators(props);
    refetchCollaboratorList();
    refetchResource?.();
  };
  const onDelOneCollaboratorThen = async (
    props: RequireOnlyOne<{ tmbId: string; groupId: string; orgId: string }>
  ) => {
    if (onDelOneCollaborator) {
      await onDelOneCollaborator(props);
      refetchCollaboratorList();
    }
  };

  const { feConfigs } = useSystemStore();

  const {
    data: { clbs: collaboratorList = [], parentClbs: parentClbList = [] } = {
      clbs: [],
      parentClbs: []
    },
    runAsync: refetchCollaboratorList,
    loading: isFetchingCollaborator
  } = useRequest(
    async () => {
      if (addPermissionOnly) {
        return {
          clbs: [],
          parentClbs: []
        };
      }
      if (feConfigs.isPlus) {
        const { clbs, parentClbs = [] } = await onGetCollaboratorList();
        return {
          clbs: clbs.map((clb) => ({
            ...clb,
            permission: new Permission({ role: clb.permission.role })
          })),
          parentClbs: parentClbs.map((clb) => ({
            ...clb,
            permission: new Permission({ role: clb.permission.role })
          }))
        };
      }
      return {
        clbs: [],
        parentClbs: []
      };
    },
    {
      manual: loadOnOpen || addPermissionOnly,
      refreshDeps: refreshDeps
    }
  );

  const getRoleLabelList = useCallback(
    (role: PermissionValueType) => {
      if (!roleList) return [];

      const Per = new Permission({ role });
      const labels: string[] = [];

      if (Per.isOwner) {
        return [t('common:permission.Owner')];
      }
      if (Per.hasManagePer) {
        labels.push(t(roleList['manage'].name as any));
      } else if (Per.hasWritePer) {
        labels.push(t(roleList['write'].name as any));
      } else if (Per.hasReadPer) {
        labels.push(t(roleList['read'].name as any));
      }

      Object.values(roleList).forEach((item) => {
        if (item.checkBoxType === 'multiple') {
          if (Per.checkRole(item.value)) {
            labels.push(t(item.name as any));
          }
        }
      });

      return labels;
    },
    [roleList, t]
  );

  const {
    isOpen: isOpenManageModal,
    onOpen: onOpenManageModal,
    onClose: onCloseManageModal
  } = useDisclosure();

  const handleOpenManageModal = useCallback(() => {
    if (!addPermissionOnly) {
      refetchCollaboratorList();
    }
    onOpenManageModal();
  }, [addPermissionOnly, refetchCollaboratorList, onOpenManageModal]);

  const { userInfo } = useUserStore();
  const myRole = useMemo(() => {
    return (
      collaboratorList.find((v) => v.tmbId === userInfo?.team?.tmbId)?.permission ??
      new Permission({
        isOwner: userInfo?.team.permission.isOwner
      })
    );
  }, [collaboratorList, userInfo?.team.permission.isOwner, userInfo?.team?.tmbId]);

  const contextValue = {
    permission,
    onGetCollaboratorList,
    collaboratorList,
    refetchCollaboratorList,
    isFetchingCollaborator,
    roleList,
    onUpdateCollaborators: onUpdateCollaboratorsThen,
    onDelOneCollaborator: onDelOneCollaboratorThen,
    getRoleLabelList,
    defaultRole,
    parentClbList,
    myRole,
    isInheritPermission
  };

  return (
    <CollaboratorContext.Provider value={contextValue}>
      {children({
        onOpenManageModal: handleOpenManageModal,
        MemberListCard,
        collaboratorList,
        refetchCollaboratorList
      })}
      {isOpenManageModal && (
        <MemberModal
          addPermissionOnly={addPermissionOnly}
          onClose={() => {
            onCloseManageModal();
          }}
          SelectedTip={
            selectedHint ? (
              <LightTip
                text={selectedHint}
                data-testid="support-permission-member-manager-context-lighttip-1"
              />
            ) : undefined
          }
        />
      )}
    </CollaboratorContext.Provider>
  );
};

export default CollaboratorContextProvider;

export const LazyCollaboratorProvider = ({
  children,
  ...props
}: {
  children: (params: { onOpenManageModal: () => void }) => React.ReactNode;
} & React.ComponentProps<typeof CollaboratorContextProvider>) => {
  const [isProviderMounted, setIsProviderMounted] = useState(false);
  const [openVersion, setOpenVersion] = useState(0);

  const handleOpen = useCallback(() => {
    setIsProviderMounted(true);
    setOpenVersion((version) => version + 1);
  }, []);

  return (
    <>
      {children({ onOpenManageModal: handleOpen })}
      {isProviderMounted && (
        <CollaboratorContextProvider
          {...props}
          loadOnOpen
          data-testid="support-permission-member-manager-context-collaboratorconte"
        >
          {({ onOpenManageModal }) => (
            <OpenManageModalOnChange
              openVersion={openVersion}
              onOpenManageModal={onOpenManageModal}
            />
          )}
        </CollaboratorContextProvider>
      )}
    </>
  );
};

const OpenManageModalOnChange = ({
  openVersion,
  onOpenManageModal
}: {
  openVersion: number;
  onOpenManageModal: () => void;
}) => {
  useEffect(() => {
    onOpenManageModal();
  }, [onOpenManageModal, openVersion]);

  return null;
};
