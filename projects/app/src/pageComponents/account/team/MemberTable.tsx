import Avatar from '@fastgpt/web/components/common/Avatar';
import {
  Box,
  Button,
  Flex,
  HStack,
  Table,
  TableContainer,
  Tbody,
  Td,
  Th,
  Thead,
  Tr,
  useDisclosure,
  VStack
} from '@chakra-ui/react';
import { useTranslation } from 'next-i18next';
import { useUserStore } from '@/web/support/user/useUserStore';
import {
  delRemoveMember,
  getTeamMembers,
  putUpdateMemberNameByManager,
  postRestoreMember
} from '@/web/support/user/team/api';
import Tag from '@fastgpt/web/components/common/Tag';
import { useContextSelector } from 'use-context-selector';
import { TeamContext } from './context';
import { useSystemStore } from '@/web/common/system/useSystemStore';
import MyIcon from '@fastgpt/web/components/common/Icon';
import dynamic from 'next/dynamic';
import { useRequest } from '@fastgpt/web/hooks/useRequest';
import { delLeaveTeam } from '@/web/support/user/team/api';
import { postSyncMembers } from '@/web/support/user/api';
import {
  TeamMemberRoleEnum,
  TeamMemberStatusEnum
} from '@fastgpt/global/support/user/team/constant';
import { format } from 'date-fns';
import OrgTags from '@/components/support/user/team/OrgTags';
import SearchInput from '@fastgpt/web/components/common/Input/SearchInput';
import { useCallback, useState, useMemo } from 'react';
import { downloadFetch } from '@/web/common/system/utils';
import { type TeamMemberItemType } from '@fastgpt/global/support/user/team/type';
import { useToast } from '@fastgpt/web/hooks/useToast';
import MyBox from '@fastgpt/web/components/common/MyBox';
import { useScrollPagination } from '@fastgpt/web/hooks/useScrollPagination';
import { type PaginationResponse } from '@fastgpt/global/openapi/api';
import _ from 'lodash';
import MySelect from '@fastgpt/web/components/common/MySelect';
import { useEditTitle } from '@/web/common/hooks/useEditTitle';
import PopoverConfirm from '@fastgpt/web/components/common/MyPopover/PopoverConfirm';
import MyIconButton from '@fastgpt/web/components/common/Icon/button';

const InviteModal = dynamic(() => import('./Invite/InviteModal'));
const TeamTagModal = dynamic(() => import('@/components/support/user/team/TeamTagModal'));
const TransferOwnershipModal = dynamic(() => import('./TransferOwnershipModal'));

function MemberTable({ Tabs }: { Tabs: React.ReactNode }) {
  const { t } = useTranslation();
  const { toast } = useToast();
  const { userInfo, initUserInfo } = useUserStore();
  const { feConfigs } = useSystemStore();
  const isSyncMode = feConfigs?.register_method?.includes('sync');

  const { myTeams, onSwitchTeam } = useContextSelector(TeamContext, (v) => v);

  // Member status selector
  const statusOptions = [
    {
      label: t('common:All'),
      value: undefined
    },
    {
      label: t('common:user.team.member.active'),
      value: 'active'
    },
    {
      label: t('account_team:leave'),
      value: 'leave'
    },
    ...(isSyncMode
      ? [
          {
            label: t('account_team:forbidden'),
            value: 'forbidden'
          }
        ]
      : [])
  ];
  const [status, setStatus] = useState<string>();

  const {
    isOpen: isOpenTeamTagsAsync,
    onOpen: onOpenTeamTagsAsync,
    onClose: onCloseTeamTagsAsync
  } = useDisclosure();

  const isWecomTeam = useMemo(() => {
    return !!userInfo?.team?.isWecomTeam;
  }, [userInfo?.team?.isWecomTeam]);

  const {
    isOpen: isOpenTransferModal,
    onOpen: onOpenTransferModal,
    onClose: onCloseTransferModal
  } = useDisclosure();

  // member action
  const [searchKey, setSearchKey] = useState<string>('');
  const {
    data: members = [],
    isLoading: loadingMembers,
    refreshList: refetchMemberList,
    ScrollData: MemberScrollData
  } = useScrollPagination<
    any,
    PaginationResponse<TeamMemberItemType<{ withOrgs: true; withPermission: true }>>
  >(getTeamMembers, {
    pageSize: 20,
    params: {
      status,
      withPermission: true,
      withOrgs: true,
      searchKey
    },
    refreshDeps: [searchKey, status],
    throttleWait: 500,
    debounceWait: 200
  });

  const onRefreshMembers = useCallback(() => {
    refetchMemberList();
  }, [refetchMemberList]);

  const { isOpen: isOpenInvite, onOpen: onOpenInvite, onClose: onCloseInvite } = useDisclosure();

  const { runAsync: onSyncMember, loading: isSyncing } = useRequest(postSyncMembers, {
    onSuccess: onRefreshMembers,
    successToast: t('account_team:sync_member_success'),
    errorToast: t('account_team:sync_member_failed')
  });

  const { runAsync: onLeaveTeam } = useRequest(delLeaveTeam, {
    onSuccess() {
      const defaultTeam = myTeams[0];
      onSwitchTeam(defaultTeam.teamId);
    },
    errorToast: t('account_team:user_team_leave_team_failed')
  });

  const { runAsync: onRemoveMember } = useRequest(delRemoveMember, {
    onSuccess: onRefreshMembers
  });

  const { runAsync: onRestore } = useRequest(postRestoreMember, {
    onSuccess: onRefreshMembers,
    successToast: t('common:Success'),
    errorToast: t('common:user.team.invite.Reject')
  });

  const isLoading = loadingMembers || isSyncing;

  const { EditModal: EditMemberNameModal, onOpenModal: openEditMemberName } = useEditTitle({
    title: t('account_team:edit_member'),
    tip: t('account_team:edit_member_tip'),
    canEmpty: false
  });
  const handleEditMemberName = (tmbId: string, memberName: string) => {
    openEditMemberName({
      defaultVal: memberName,
      onSuccess: (newName: string) => {
        return putUpdateMemberNameByManager(tmbId, newName).then(() => {
          onRefreshMembers();
        });
      },
      onError: (err) => {
        toast({
          title: '',
          status: 'error'
        });
      }
    });
  };

  return (
    <>
      <Flex
        justify={'space-between'}
        align={'center'}
        pb={'1rem'}
        data-testid="account-team-member-table-flex-1"
      >
        {Tabs}
        <HStack alignItems={'center'} data-testid="account-team-member-table-hstack-1">
          <Box data-testid="account-team-member-table-box-1">
            <MySelect
              list={statusOptions}
              value={status}
              onChange={(v) => setStatus(v)}
              data-testid="account-team-member-table-select-1"
            />
          </Box>
          <Box width={'200px'} data-testid="account-team-member-table-box-2">
            <SearchInput
              placeholder={t('account_team:search_member')}
              onChange={(e) => setSearchKey(e.target.value)}
              data-testid="account-team-member-table-search-1"
            />
          </Box>
          {userInfo?.team.permission.hasManagePer && feConfigs?.show_team_chat && (
            <Button
              variant={'whitePrimary'}
              size="md"
              borderRadius={'md'}
              ml={3}
              leftIcon={
                <MyIcon
                  name="core/dataset/tag"
                  w={'16px'}
                  data-testid="account-team-member-table-coredatasettag-icon"
                />
              }
              onClick={() => {
                onOpenTeamTagsAsync();
              }}
              data-testid="account-team-member-table-btn-1"
            >
              {t('account_team:label_sync')}
            </Button>
          )}
          {userInfo?.team.permission.hasManagePer && isSyncMode && (
            <Button
              variant={'primary'}
              size="md"
              borderRadius={'md'}
              ml={3}
              leftIcon={
                <MyIcon
                  name="common/retryLight"
                  w={'16px'}
                  color={'white'}
                  data-testid="account-team-member-table-commonretry-light-icon"
                />
              }
              onClick={() => {
                onSyncMember();
              }}
              data-testid="account-team-member-table-btn-2"
            >
              {t('account_team:sync_immediately')}
            </Button>
          )}
          {userInfo?.team.permission.hasManagePer && !isSyncMode && !isWecomTeam && (
            <Button
              variant={'primary'}
              size="md"
              borderRadius={'md'}
              ml={3}
              leftIcon={
                <MyIcon
                  name="common/inviteLight"
                  w={'16px'}
                  color={'white'}
                  data-testid="account-team-member-table-commoninvite-light-icon"
                />
              }
              onClick={onOpenInvite}
              data-testid="account-team-member-table-open-invite-btn"
            >
              {t('account_team:user_team_invite_member')}
            </Button>
          )}
          {userInfo?.team.permission.isOwner && !isSyncMode && isWecomTeam && (
            <Button
              variant={'whitePrimary'}
              size="md"
              borderRadius={'md'}
              ml={3}
              onClick={onOpenTransferModal}
              data-testid="account-team-member-table-open-transfer-modal-btn"
            >
              {t('account_team:transfer_team_ownership')}
            </Button>
          )}
          {userInfo?.team.permission.isOwner && isSyncMode && (
            <Button
              variant={'whitePrimary'}
              size="md"
              borderRadius={'md'}
              ml={3}
              leftIcon={
                <MyIcon
                  name="export"
                  w={'16px'}
                  data-testid="account-team-member-table-export-icon"
                />
              }
              onClick={() => {
                downloadFetch({
                  url: '/api/proApi/support/user/team/member/export',
                  filename: `${userInfo.team.teamName}-${format(new Date(), 'yyyyMMddHHmmss')}.csv`
                });
              }}
              data-testid="account-team-member-table-btn-3"
            >
              {t('account_team:export_members')}
            </Button>
          )}
          {!userInfo?.team.permission.isOwner && !isSyncMode && !isWecomTeam && (
            <PopoverConfirm
              Trigger={
                <Button
                  variant={'whitePrimary'}
                  size="md"
                  borderRadius={'md'}
                  ml={3}
                  leftIcon={
                    <MyIcon
                      name={'support/account/loginoutLight'}
                      w={'14px'}
                      data-testid="account-team-member-table-icon-1"
                    />
                  }
                >
                  {t('account_team:user_team_leave_team')}
                </Button>
              }
              type="delete"
              content={t('account_team:confirm_leave_team')}
              onConfirm={() => onLeaveTeam()}
            />
          )}
        </HStack>
      </Flex>

      <MyBox
        isLoading={isLoading}
        flex={'1 0 0'}
        overflow={'auto'}
        data-testid="account-team-member-table-box-1-1"
      >
        <MemberScrollData data-testid="account-team-member-table-memberscrolldata-el-1">
          <TableContainer
            overflow={'unset'}
            fontSize={'sm'}
            data-testid="account-team-member-table-table-container-1"
          >
            <Table overflow={'unset'} data-testid="account-team-member-table-table-1">
              <Thead data-testid="account-team-member-table-thead-1">
                <Tr bgColor={'white !important'} data-testid="account-team-member-table-tr-1">
                  <Th
                    borderLeftRadius="6px"
                    bgColor="myGray.100"
                    data-testid="account-team-member-table-th-1"
                  >
                    {t('account_team:user_name')}
                  </Th>
                  <Th bgColor="myGray.100" data-testid="account-team-member-table-th-nickname">
                    {t('account_team:nickname')}
                  </Th>
                  <Th bgColor="myGray.100" data-testid="account-team-member-table-th-2">
                    {t('common:contact_way')}
                  </Th>
                  <Th bgColor="myGray.100" pl={9} data-testid="account-team-member-table-th-3">
                    {t('account_team:org')}
                  </Th>
                  <Th bgColor="myGray.100" data-testid="account-team-member-table-th-4">
                    {t('account_team:join_update_time')}
                  </Th>
                  <Th
                    borderRightRadius="6px"
                    bgColor="myGray.100"
                    data-testid="account-team-member-table-th-5"
                  >
                    {t('common:Action')}
                  </Th>
                </Tr>
              </Thead>
              <Tbody data-testid="account-team-member-table-tbody-1">
                {members.map((member) => (
                  <Tr
                    key={member.tmbId}
                    overflow={'unset'}
                    data-testid="account-team-member-table-tr-2"
                  >
                    <Td data-testid="account-team-member-table-td-1">
                      <Box
                        className={'textEllipsis'}
                        data-testid="account-team-member-table-box-username"
                      >
                        {member.username || '-'}
                      </Box>
                    </Td>
                    <Td data-testid="account-team-member-table-td-nickname">
                      <HStack data-testid="account-team-member-table-hstack-2">
                        <Avatar
                          src={member.avatar}
                          w={['18px', '22px']}
                          borderRadius={'50%'}
                          data-testid="account-team-member-table-avatar-1"
                        />
                        <Box
                          className={'textEllipsis'}
                          data-testid="account-team-member-table-box-3"
                        >
                          {member.memberName}
                          {member.status !== 'active' && (
                            <Tag
                              ml="2"
                              colorSchema="gray"
                              bg={'myGray.100'}
                              color={'myGray.700'}
                              data-testid="account-team-member-table-tag-1"
                            >
                              {member.status === 'forbidden'
                                ? t('account_team:forbidden')
                                : t('account_team:leave')}
                            </Tag>
                          )}
                        </Box>
                      </HStack>
                    </Td>
                    <Td maxW={'300px'} data-testid="account-team-member-table-td-2">
                      {member.contact || '-'}
                    </Td>
                    <Td maxWidth="300px" data-testid="account-team-member-table-td-3">
                      {(() => {
                        return (
                          <OrgTags
                            orgs={member.orgs || undefined}
                            type="tag"
                            data-testid="account-team-member-table-orgtags-el-1"
                          />
                        );
                      })()}
                    </Td>
                    <Td maxW={'300px'} data-testid="account-team-member-table-td-4">
                      <VStack
                        gap={0}
                        align="start"
                        data-testid="account-team-member-table-vstack-1"
                      >
                        <Box data-testid="account-team-member-table-box-4">
                          {format(new Date(member.createTime), 'yyyy-MM-dd HH:mm:ss')}
                        </Box>
                        <Box data-testid="account-team-member-table-box-5">
                          {member.updateTime
                            ? format(new Date(member.updateTime), 'yyyy-MM-dd HH:mm:ss')
                            : '-'}
                        </Box>
                      </VStack>
                    </Td>
                    <Td data-testid="account-team-member-table-td-5">
                      {userInfo?.team.permission.hasManagePer &&
                        member.role !== TeamMemberRoleEnum.owner &&
                        member.tmbId !== userInfo?.team.tmbId &&
                        (member.status === TeamMemberStatusEnum.active ? (
                          <HStack data-testid="account-team-member-table-hstack-3">
                            <MyIconButton
                              icon={'edit'}
                              size="1rem"
                              hoverColor={'blue.500'}
                              onClick={() => handleEditMemberName(member.tmbId, member.memberName)}
                              data-testid="account-team-member-table-icon-btn-1"
                            />
                            <PopoverConfirm
                              Trigger={
                                <Box data-testid="account-team-member-table-box-6">
                                  <MyIconButton
                                    icon={'common/trash'}
                                    hoverColor={'red.500'}
                                    hoverBg="red.50"
                                    size={'1rem'}
                                    data-testid="account-team-member-table-myiconbutton-el-1"
                                  />
                                </Box>
                              }
                              type="delete"
                              content={
                                isSyncMode
                                  ? t('account_team:forbidden_tip', {
                                      username: member.memberName
                                    })
                                  : t('account_team:remove_tip', {
                                      username: member.memberName
                                    })
                              }
                              onConfirm={() => onRemoveMember(member.tmbId)}
                            />
                          </HStack>
                        ) : (
                          <PopoverConfirm
                            Trigger={
                              <Box
                                display={'inline-block'}
                                data-testid="account-team-member-table-box-7"
                              >
                                <MyIconButton
                                  icon={'common/confirm/restoreTip'}
                                  size={'1rem'}
                                  hoverColor={'primary.500'}
                                  data-testid="account-team-member-table-myiconbutton-el-2"
                                />
                              </Box>
                            }
                            type="info"
                            content={t('account_team:restore_tip', {
                              username: member.memberName
                            })}
                            onConfirm={() => onRestore(member.tmbId)}
                          />
                        ))}
                    </Td>
                  </Tr>
                ))}
              </Tbody>
            </Table>
            <EditMemberNameModal data-testid="account-team-member-table-editmembernamemodal-modal-1" />
          </TableContainer>
        </MemberScrollData>
      </MyBox>

      {isOpenInvite && userInfo?.team?.teamId && (
        <InviteModal
          onClose={onCloseInvite}
          data-testid="account-team-member-table-invitemodal-modal-1"
        />
      )}
      {isOpenTeamTagsAsync && (
        <TeamTagModal
          onClose={onCloseTeamTagsAsync}
          data-testid="account-team-member-table-teamtagmodal-modal-1"
        />
      )}
      {isOpenTransferModal && (
        <TransferOwnershipModal
          onClose={onCloseTransferModal}
          onSuccess={() => {
            onCloseTransferModal();
            initUserInfo();
            refetchMemberList();
          }}
          data-testid="account-team-member-table-transferownershipmodal-modal-1"
        />
      )}
    </>
  );
}

export default MemberTable;
