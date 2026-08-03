import AvatarGroup from '@fastgpt/web/components/common/Avatar/AvatarGroup';
import {
  Box,
  Button,
  Flex,
  Table,
  TableContainer,
  Tbody,
  Td,
  Th,
  Thead,
  Tr,
  useDisclosure
} from '@chakra-ui/react';
import { useTranslation } from 'next-i18next';
import { useConfirm } from '@fastgpt/web/hooks/useConfirm';
import MyBox from '@fastgpt/web/components/common/MyBox';
import MyMenu, { type MenuItemType } from '@fastgpt/web/components/common/MyMenu';
import MyIcon from '@fastgpt/web/components/common/Icon';
import { useUserStore } from '@/web/support/user/useUserStore';
import { useRequest } from '@fastgpt/web/hooks/useRequest';
import { deleteGroup, getGroupList } from '@/web/support/user/team/group/api';
import { DefaultGroupName } from '@fastgpt/global/support/user/team/group/constant';
import MemberTag from '../../../../components/support/user/team/Info/MemberTag';
import MyTooltip from '@fastgpt/web/components/common/MyTooltip';
import dynamic from 'next/dynamic';
import { useState } from 'react';
import IconButton from '../OrgManage/IconButton';
import { type MemberGroupListItemType } from '@fastgpt/global/support/permission/memberGroup/type';

const ChangeOwnerModal = dynamic(() => import('./GroupTransferOwnerModal'));
const GroupInfoModal = dynamic(() => import('./GroupInfoModal'));
const GroupManageMember = dynamic(() => import('./GroupManageMember'));

function MemberTable({ Tabs }: { Tabs: React.ReactNode }) {
  const { t } = useTranslation();
  const { userInfo } = useUserStore();

  const {
    data: groups = [],
    loading: isLoadingGroups,
    refresh: refetchGroups
  } = useRequest(() => getGroupList<true>({ withMembers: true }), {
    manual: false,
    refreshDeps: [userInfo?.team?.teamId]
  });

  const [editGroup, setEditGroup] = useState<MemberGroupListItemType<true>>();

  const {
    isOpen: isOpenGroupInfo,
    onOpen: onOpenGroupInfo,
    onClose: onCloseGroupInfo
  } = useDisclosure();
  const onEditGroupInfo = (e: MemberGroupListItemType<true>) => {
    setEditGroup(e);
    onOpenGroupInfo();
  };

  const { ConfirmModal: ConfirmDeleteGroupModal, openConfirm: openDeleteGroupModal } = useConfirm({
    type: 'delete',
    content: t('account_team:confirm_delete_group')
  });
  const { runAsync: delDeleteGroup } = useRequest(deleteGroup, {
    onSuccess: () => {
      refetchGroups();
    }
  });

  const {
    isOpen: isOpenManageGroupMember,
    onOpen: onOpenManageGroupMember,
    onClose: onCloseManageGroupMember
  } = useDisclosure();
  const onManageMember = (e: MemberGroupListItemType<true>) => {
    setEditGroup(e);
    onOpenManageGroupMember();
  };

  const {
    isOpen: isOpenChangeOwner,
    onOpen: onOpenChangeOwner,
    onClose: onCloseChangeOwner
  } = useDisclosure();
  const onChangeOwner = (e: MemberGroupListItemType<true>) => {
    setEditGroup(e);
    onOpenChangeOwner();
  };

  return (
    <>
      <Flex
        justify={'space-between'}
        align={'center'}
        pb={'1rem'}
        data-testid="account-team-group-manage-index-flex-1"
      >
        {Tabs}
        {userInfo?.team.permission.hasManagePer && (
          <Button
            variant={'primary'}
            size="md"
            borderRadius={'md'}
            ml={3}
            leftIcon={
              <MyIcon
                name="support/permission/collaborator"
                w={'14px'}
                data-testid="account-team-group-manage-index-supportpermissionc-icon"
              />
            }
            onClick={onOpenGroupInfo}
            data-testid="account-team-group-manage-index-open-group-info-btn"
          >
            {t('user:team.group.create')}
          </Button>
        )}
      </Flex>

      <MyBox
        flex={'1 0 0'}
        overflow={'auto'}
        isLoading={isLoadingGroups}
        data-testid="account-team-group-manage-index-box-1"
      >
        <TableContainer
          overflow={'unset'}
          fontSize={'sm'}
          data-testid="account-team-group-manage-index-table-container-1"
        >
          <Table overflow={'unset'} data-testid="account-team-group-manage-index-table-1">
            <Thead data-testid="account-team-group-manage-index-thead-1">
              <Tr bg={'white !important'} data-testid="account-team-group-manage-index-tr-1">
                <Th
                  bg="myGray.100"
                  borderLeftRadius="6px"
                  data-testid="account-team-group-manage-index-th-1"
                >
                  {t('account_team:group_name')}
                </Th>
                <Th bg="myGray.100" data-testid="account-team-group-manage-index-th-2">
                  {t('account_team:owner')}
                </Th>
                <Th bg="myGray.100" data-testid="account-team-group-manage-index-th-3">
                  {t('account_team:member')}
                </Th>
                <Th
                  bg="myGray.100"
                  borderRightRadius="6px"
                  data-testid="account-team-group-manage-index-th-4"
                >
                  {t('common:Action')}
                </Th>
              </Tr>
            </Thead>
            <Tbody data-testid="account-team-group-manage-index-tbody-1">
              {groups?.map((group) => (
                <Tr
                  key={group._id}
                  overflow={'unset'}
                  data-testid="account-team-group-manage-index-tr-2"
                >
                  <Td data-testid="account-team-group-manage-index-td-1">
                    <MemberTag
                      name={
                        group.name === DefaultGroupName ? userInfo?.team.teamName ?? '' : group.name
                      }
                      avatar={group.avatar}
                      data-testid="account-team-group-manage-index-membertag-el-1"
                    />
                  </Td>
                  <Td data-testid="account-team-group-manage-index-td-2">
                    <MemberTag
                      name={group.owner?.name}
                      avatar={group.owner?.avatar}
                      data-testid="account-team-group-manage-index-membertag-el-2"
                    />
                  </Td>
                  <Td data-testid="account-team-group-manage-index-td-3">
                    <MyTooltip
                      label={group.permission?.hasManagePer ? t('account_team:manage_member') : ''}
                      data-testid="account-team-group-manage-index-tooltip-1"
                    >
                      <Box
                        {...(group.permission?.hasManagePer
                          ? {
                              cursor: 'pointer',
                              onClick: () => onManageMember(group)
                            }
                          : {})}
                        data-testid="account-team-group-manage-index-box-1-1"
                      >
                        <AvatarGroup
                          avatars={group?.members.map((v) => v.avatar)}
                          total={group.count}
                          data-testid="account-team-group-manage-index-avatar-group-1"
                        />
                      </Box>
                    </MyTooltip>
                  </Td>
                  <Td data-testid="account-team-group-manage-index-td-4">
                    {group.permission?.hasManagePer && (
                      <MyMenu
                        Button={
                          <IconButton
                            name={'more'}
                            data-testid="account-team-group-manage-index-iconbutton-el-1"
                          />
                        }
                        menuList={[
                          {
                            children: [
                              {
                                label: t('account_team:edit_info'),
                                icon: 'edit',
                                onClick: () => {
                                  onEditGroupInfo(group);
                                }
                              },
                              {
                                label: t('account_team:manage_member'),
                                icon: 'support/team/group',
                                onClick: () => {
                                  onManageMember(group);
                                }
                              },
                              ...(group.permission?.isOwner
                                ? [
                                    {
                                      label: t('account_team:transfer_ownership'),
                                      icon: 'modal/changePer',
                                      onClick: () => {
                                        onChangeOwner(group);
                                      },
                                      type: 'primary' as MenuItemType
                                    },
                                    {
                                      label: t('common:Delete'),
                                      icon: 'delete',
                                      onClick: () => {
                                        openDeleteGroupModal({
                                          onConfirm: () => delDeleteGroup(group._id)
                                        })();
                                      },
                                      type: 'danger' as MenuItemType
                                    }
                                  ]
                                : [])
                            ]
                          }
                        ]}
                        data-testid="account-team-group-manage-index-mymenu-menu-1"
                      />
                    )}
                  </Td>
                </Tr>
              ))}
            </Tbody>
          </Table>
        </TableContainer>
      </MyBox>

      <ConfirmDeleteGroupModal data-testid="account-team-group-manage-index-confirmdeletegroupmodal-m" />

      {isOpenGroupInfo && (
        <GroupInfoModal
          editGroup={editGroup}
          onSuccess={refetchGroups}
          onClose={() => {
            onCloseGroupInfo();
            setEditGroup(undefined);
          }}
          data-testid="account-team-group-manage-index-groupinfomodal-modal-1"
        />
      )}
      {isOpenChangeOwner && editGroup && (
        <ChangeOwnerModal
          group={editGroup}
          onClose={onCloseChangeOwner}
          onSuccess={refetchGroups}
          data-testid="account-team-group-manage-index-changeownermodal-modal-1"
        />
      )}

      {isOpenManageGroupMember && editGroup && (
        <GroupManageMember
          group={editGroup}
          onClose={() => {
            onCloseManageGroupMember();
            setEditGroup(undefined);
          }}
          onSuccess={refetchGroups}
          data-testid="account-team-group-manage-index-groupmanagemember-group-1"
        />
      )}
    </>
  );
}

export default MemberTable;
