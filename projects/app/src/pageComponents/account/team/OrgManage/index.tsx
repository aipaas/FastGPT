import { useUserStore } from '@/web/support/user/useUserStore';
import {
  Box,
  Divider,
  Flex,
  HStack,
  Table,
  TableContainer,
  Tag,
  Tbody,
  Td,
  Th,
  Thead,
  Tr,
  VStack
} from '@chakra-ui/react';
import type { OrgListItemType } from '@fastgpt/global/support/user/team/org/type';
import Avatar from '@fastgpt/web/components/common/Avatar';
import MyIcon from '@fastgpt/web/components/common/Icon';
import type { IconNameType } from '@fastgpt/web/components/common/Icon/type';
import MyMenu from '@fastgpt/web/components/common/MyMenu';
import { useConfirm } from '@fastgpt/web/hooks/useConfirm';
import { useRequest } from '@fastgpt/web/hooks/useRequest';
import { useTranslation } from 'next-i18next';
import { useMemo, useState } from 'react';
import MemberTag from '@/components/support/user/team/Info/MemberTag';
import { deleteOrg, deleteOrgMember } from '@/web/support/user/team/org/api';

import IconButton from './IconButton';
import { defaultOrgForm, type OrgFormType } from './OrgInfoModal';

import dynamic from 'next/dynamic';
import MyBox from '@fastgpt/web/components/common/MyBox';
import Path from '@/components/common/folder/Path';
import { useSystemStore } from '@/web/common/system/useSystemStore';
import { delRemoveMember } from '@/web/support/user/team/api';
import SearchInput from '@fastgpt/web/components/common/Input/SearchInput';
import useOrg from '@/web/support/user/team/org/hooks/useOrg';

const OrgInfoModal = dynamic(() => import('./OrgInfoModal'));
const OrgMemberManageModal = dynamic(() => import('./OrgMemberManageModal'));
const OrgMoveModal = dynamic(() => import('./OrgMoveModal'));

function ActionButton({
  icon,
  text,
  onClick
}: {
  icon: IconNameType;
  text: string;
  onClick: () => void;
}) {
  return (
    <HStack
      gap={'8px'}
      w="100%"
      transition={'background 0.1s'}
      cursor={'pointer'}
      p="4px"
      rounded={'sm'}
      _hover={{
        bg: 'myGray.05',
        color: 'primary.600'
      }}
      onClick={onClick}
      data-testid="account-team-org-manage-index-hstack-1"
    >
      <MyIcon name={icon} w="1rem" h="1rem" data-testid="account-team-org-manage-index-icon-1" />
      <Box fontSize={'sm'} data-testid="account-team-org-manage-index-box-1">
        {text}
      </Box>
    </HStack>
  );
}

function OrgTable({ Tabs }: { Tabs: React.ReactNode }) {
  const { t } = useTranslation();
  const { userInfo, isTeamAdmin } = useUserStore();
  const { feConfigs } = useSystemStore();
  const isSyncMember = feConfigs.register_method?.includes('sync');
  const [editOrg, setEditOrg] = useState<OrgFormType>();
  const [manageMemberOrg, setManageMemberOrg] = useState<OrgListItemType>();
  const [movingOrg, setMovingOrg] = useState<OrgListItemType>();
  const {
    currentOrg,
    orgs,
    isLoading,
    paths,
    onClickOrg,
    members,
    MemberScrollData,
    onPathClick,
    refresh,
    updateCurrentOrg,
    setSearchKey,
    searchKey
  } = useOrg();

  // Delete org
  const { ConfirmModal: ConfirmDeleteOrgModal, openConfirm: openDeleteOrgModal } = useConfirm({
    type: 'delete',
    content: t('account_team:confirm_delete_org')
  });
  const deleteOrgHandler = (orgId: string) =>
    openDeleteOrgModal({ onConfirm: () => deleteOrgReq(orgId) })();
  const { runAsync: deleteOrgReq } = useRequest(deleteOrg, {
    onSuccess: refresh
  });

  // Delete member
  const { ConfirmModal: ConfirmDeleteMemberFromOrg, openConfirm: openDeleteMemberFromOrgModal } =
    useConfirm({
      type: 'delete'
    });

  const { ConfirmModal: ConfirmDeleteMemberFromTeam, openConfirm: openDeleteMemberFromTeamModal } =
    useConfirm({
      type: 'delete'
    });

  const { runAsync: deleteMemberReq } = useRequest(deleteOrgMember, {
    onSuccess: refresh
  });

  const { runAsync: deleteMemberFromTeamReq } = useRequest(delRemoveMember, {
    onSuccess: refresh
  });

  return (
    <>
      <Flex
        justify={'space-between'}
        align={'center'}
        pb={'1rem'}
        data-testid="account-team-org-manage-index-flex-1"
      >
        {Tabs}
        <Box w="200px" data-testid="account-team-org-manage-index-box-2">
          <SearchInput
            placeholder={t('account_team:search_org')}
            value={searchKey}
            onChange={(e) => setSearchKey(e.target.value)}
            data-testid="account-team-org-manage-index-search-1"
          />
        </Box>
      </Flex>
      <MyBox
        flex={'1 0 0'}
        h={0}
        display={'flex'}
        flexDirection={'column'}
        data-testid="account-team-org-manage-index-box-1-1"
      >
        <Box mb={3} data-testid="account-team-org-manage-index-box-3">
          {!searchKey && (
            <Path
              paths={paths}
              rootName={userInfo?.team?.teamName}
              onClick={onPathClick}
              data-testid="account-team-org-manage-index-path-el-1"
            />
          )}
        </Box>
        <Flex
          flex={'1 0 0'}
          h={0}
          w={'100%'}
          gap={'4'}
          data-testid="account-team-org-manage-index-flex-2"
        >
          <MemberScrollData
            flex="1"
            isLoading={isLoading}
            data-testid="account-team-org-manage-index-memberscrolldata-el-1"
          >
            <TableContainer data-testid="account-team-org-manage-index-table-container-1">
              <Table data-testid="account-team-org-manage-index-table-1">
                <Thead data-testid="account-team-org-manage-index-thead-1">
                  <Tr bg={'white !important'} data-testid="account-team-org-manage-index-tr-1">
                    <Th
                      bg="myGray.100"
                      borderLeftRadius="6px"
                      data-testid="account-team-org-manage-index-th-1"
                    >
                      {t('common:Name')}
                    </Th>
                    <Th
                      bg="myGray.100"
                      borderRightRadius="6px"
                      data-testid="account-team-org-manage-index-th-2"
                    >
                      {t('common:Action')}
                    </Th>
                  </Tr>
                </Thead>
                <Tbody data-testid="account-team-org-manage-index-tbody-1">
                  {orgs
                    .filter((org) => org.path !== '')
                    .map((org) => (
                      <Tr
                        key={org._id}
                        overflow={'unset'}
                        data-testid="account-team-org-manage-index-tr-2"
                      >
                        <Td data-testid="account-team-org-manage-index-td-1">
                          <HStack
                            cursor={'pointer'}
                            onClick={() => onClickOrg(org)}
                            data-testid="account-team-org-manage-index-hstack-2"
                          >
                            <MemberTag
                              name={org.name}
                              avatar={org.avatar}
                              data-testid="account-team-org-manage-index-membertag-el-1"
                            />
                            <Tag size="sm" data-testid="account-team-org-manage-index-tag-1">
                              {org.total}
                            </Tag>
                            <MyIcon
                              name="core/chat/chevronRight"
                              w={'1rem'}
                              h={'1rem'}
                              color={'myGray.500'}
                              data-testid="account-team-org-manage-index-corechatchevron-rig-icon"
                            />
                          </HStack>
                        </Td>
                        {isTeamAdmin && !isSyncMember && (
                          <Td w={'6rem'} data-testid="account-team-org-manage-index-td-2">
                            <MyMenu
                              trigger="hover"
                              Button={
                                <IconButton
                                  name="more"
                                  data-testid="account-team-org-manage-index-more-el"
                                />
                              }
                              menuList={[
                                {
                                  children: [
                                    {
                                      icon: 'edit',
                                      label: t('account_team:edit_info'),
                                      onClick: () => setEditOrg(org)
                                    },
                                    {
                                      icon: 'common/file/move',
                                      label: t('common:Move'),
                                      onClick: () => setMovingOrg(org)
                                    },
                                    {
                                      icon: 'delete',
                                      label: t('account_team:delete'),
                                      type: 'danger',
                                      onClick: () => deleteOrgHandler(org._id)
                                    }
                                  ]
                                }
                              ]}
                              data-testid="account-team-org-manage-index-more-menu"
                            />
                          </Td>
                        )}
                      </Tr>
                    ))}
                  {!searchKey &&
                    members.map((member) => {
                      return (
                        <Tr key={member.tmbId} data-testid="account-team-org-manage-index-tr-3">
                          <Td data-testid="account-team-org-manage-index-td-3">
                            <MemberTag
                              name={member.memberName}
                              avatar={member.avatar}
                              data-testid="account-team-org-manage-index-membertag-el-2"
                            />
                          </Td>
                          <Td w={'6rem'} data-testid="account-team-org-manage-index-td-4">
                            {isTeamAdmin && (
                              <MyMenu
                                trigger={'hover'}
                                Button={
                                  <IconButton
                                    name="more"
                                    data-testid="account-team-org-manage-index-more-el-1"
                                  />
                                }
                                menuList={[
                                  {
                                    children: [
                                      {
                                        menuItemStyles: {
                                          _hover: {
                                            color: 'red.600',
                                            backgroundColor: 'red.50'
                                          }
                                        },
                                        label: t('account_team:delete_from_team', {
                                          username: member.memberName
                                        }),
                                        onClick: () => {
                                          openDeleteMemberFromTeamModal({
                                            onConfirm: () => deleteMemberFromTeamReq(member.tmbId),
                                            customContent: t(
                                              'account_team:confirm_delete_from_team',
                                              {
                                                username: member.memberName
                                              }
                                            )
                                          })();
                                        }
                                      },
                                      ...(isSyncMember
                                        ? []
                                        : [
                                            {
                                              menuItemStyles: {
                                                _hover: {
                                                  color: 'red.600',
                                                  bgColor: 'red.50'
                                                }
                                              },
                                              label: t('account_team:delete_from_org'),
                                              onClick: () =>
                                                openDeleteMemberFromOrgModal({
                                                  onConfirm: () => {
                                                    if (currentOrg) {
                                                      return deleteMemberReq(
                                                        currentOrg._id,
                                                        member.tmbId
                                                      );
                                                    }
                                                  },
                                                  customContent: t(
                                                    'account_team:confirm_delete_from_org',
                                                    {
                                                      username: member.memberName
                                                    }
                                                  )
                                                })()
                                            }
                                          ])
                                    ]
                                  }
                                ]}
                                data-testid="account-team-org-manage-index-more-menu-1"
                              />
                            )}
                          </Td>
                        </Tr>
                      );
                    })}
                </Tbody>
              </Table>
            </TableContainer>
          </MemberScrollData>

          {/* Slider */}
          {!isSyncMember && (
            <VStack
              w={'180px'}
              alignItems={'start'}
              data-testid="account-team-org-manage-index-vstack-1"
            >
              <HStack gap={'6px'} data-testid="account-team-org-manage-index-hstack-3">
                <Avatar
                  src={currentOrg.avatar}
                  w={'1rem'}
                  h={'1rem'}
                  rounded={'xs'}
                  data-testid="account-team-org-manage-index-avatar-1"
                />
                <Box
                  title={currentOrg.name}
                  fontWeight={500}
                  color={'myGray.900'}
                  className="textEllipsis3"
                  data-testid="account-team-org-manage-index-box-4"
                >
                  {currentOrg.name}
                </Box>
                {currentOrg?.path !== '' && (
                  <IconButton
                    name="edit"
                    onClick={() => setEditOrg(currentOrg)}
                    data-testid="account-team-org-manage-index-icon-btn-1"
                  />
                )}
              </HStack>
              {currentOrg?.path !== '' && (
                <Box fontSize={'xs'} data-testid="account-team-org-manage-index-box-5">
                  {currentOrg?.description || t('common:no_intro')}
                </Box>
              )}

              <Divider my={'20px'} data-testid="account-team-org-manage-index-divider-1" />

              <Box
                fontWeight={500}
                fontSize="sm"
                color="myGray.900"
                data-testid="account-team-org-manage-index-box-6"
              >
                {t('common:Action')}
              </Box>
              {isTeamAdmin && (
                <VStack gap="13px" w="100%" data-testid="account-team-org-manage-index-vstack-2">
                  <ActionButton
                    icon="common/add2"
                    text={t('account_team:create_sub_org')}
                    onClick={() => {
                      setEditOrg({
                        ...defaultOrgForm,
                        path: currentOrg.path
                      });
                    }}
                    data-testid="account-team-org-manage-index-actionbutton-btn-1"
                  />
                  <ActionButton
                    icon="common/administrator"
                    text={t('account_team:manage_member')}
                    onClick={() => setManageMemberOrg(currentOrg)}
                    data-testid="account-team-org-manage-index-actionbutton-btn-2"
                  />
                  {currentOrg?.path !== '' && (
                    <>
                      <ActionButton
                        icon="common/file/move"
                        text={t('account_team:move_org')}
                        onClick={() => setMovingOrg(currentOrg)}
                        data-testid="account-team-org-manage-index-actionbutton-btn-3"
                      />
                      <ActionButton
                        icon="delete"
                        text={t('account_team:delete_org')}
                        onClick={() => deleteOrgHandler(currentOrg._id)}
                        data-testid="account-team-org-manage-index-actionbutton-btn-4"
                      />
                    </>
                  )}
                </VStack>
              )}
            </VStack>
          )}
        </Flex>
      </MyBox>

      {!!editOrg && (
        <OrgInfoModal
          editOrg={editOrg}
          onClose={() => setEditOrg(undefined)}
          onSuccess={refresh}
          updateCurrentOrg={updateCurrentOrg}
          parentId={currentOrg._id}
          data-testid="account-team-org-manage-index-orginfomodal-modal-1"
        />
      )}
      {!!movingOrg && (
        <OrgMoveModal
          movingOrg={movingOrg}
          onClose={() => setMovingOrg(undefined)}
          onSuccess={refresh}
          data-testid="account-team-org-manage-index-orgmovemodal-modal-1"
        />
      )}
      {!!manageMemberOrg && (
        <OrgMemberManageModal
          currentOrg={manageMemberOrg}
          refetchOrgs={refresh}
          onClose={() => setManageMemberOrg(undefined)}
          data-testid="account-team-org-manage-index-orgmembermanagemodal-modal-"
        />
      )}

      <ConfirmDeleteOrgModal data-testid="account-team-org-manage-index-confirmdeleteorgmodal-modal" />
      <ConfirmDeleteMemberFromOrg data-testid="account-team-org-manage-index-confirmdeletememberfromorg-" />
      <ConfirmDeleteMemberFromTeam data-testid="account-team-org-manage-index-confirmdeletememberfromteam" />
    </>
  );
}

export default OrgTable;
