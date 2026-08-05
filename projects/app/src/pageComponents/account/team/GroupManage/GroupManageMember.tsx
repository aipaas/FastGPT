import { Box, ModalBody, Flex, Button, ModalFooter, Grid, HStack } from '@chakra-ui/react';
import MyModal from '@fastgpt/web/components/common/MyModal';
import MyIcon from '@fastgpt/web/components/common/Icon';
import Avatar from '@fastgpt/web/components/common/Avatar';
import Tag from '@fastgpt/web/components/common/Tag';

import { useTranslation } from 'next-i18next';
import React, { useEffect, useMemo, useState } from 'react';
import { useRequest } from '@fastgpt/web/hooks/useRequest';
import { putUpdateGroup } from '@/web/support/user/team/group/api';
import type { GroupMemberRole } from '@fastgpt/global/support/permission/memberGroup/constant';
import { useUserStore } from '@/web/support/user/useUserStore';
import { useToast } from '@fastgpt/web/hooks/useToast';
import { DEFAULT_TEAM_AVATAR } from '@fastgpt/global/common/system/constants';
import SearchInput from '@fastgpt/web/components/common/Input/SearchInput';
import { type MemberGroupListItemType } from '@fastgpt/global/support/permission/memberGroup/type';
import { getTeamMembers } from '@/web/support/user/team/api';
import { type TeamMemberItemType } from '@fastgpt/global/support/user/team/type';
import { type PaginationResponse } from '@fastgpt/global/openapi/api';
import { useScrollPagination } from '@fastgpt/web/hooks/useScrollPagination';
import _ from 'lodash';
import MemberItemCard from '@/components/support/permission/MemberManager/MemberItemCard';

export type GroupFormType = {
  members: {
    tmbId: string;
    role: `${GroupMemberRole}`;
  }[];
};

// 1. Owner can not be deleted, toast
// 2. Owner/Admin can manage members
// 3. Owner can add/remove admins
function GroupEditModal({
  onClose,
  group,
  onSuccess
}: {
  onClose: () => void;
  group: MemberGroupListItemType<true>;
  onSuccess: () => void;
}) {
  const { t } = useTranslation();
  const { userInfo } = useUserStore();
  const { toast } = useToast();

  const [searchKey, setSearchKey] = useState('');
  const [selected, setSelected] = useState<
    { name: string; tmbId: string; avatar: string; role: `${GroupMemberRole}` }[]
  >([]);

  const {
    data: allMembers = [],
    ScrollData: MemberScrollData,
    refreshList
  } = useScrollPagination<
    any,
    PaginationResponse<TeamMemberItemType<{ withOrgs: true; withPermission: true }>>
  >(getTeamMembers, {
    pageSize: 20,
    params: {
      status: 'active',
      withOrgs: true,
      searchKey
    },
    throttleWait: 500,
    debounceWait: 200,
    refreshDeps: [searchKey]
  });

  const groupId = useMemo(() => String(group._id), [group._id]);

  const { data: groupMembers = [], ScrollData: GroupScrollData } = useScrollPagination<
    any,
    PaginationResponse<
      TeamMemberItemType<{ withOrgs: true; withPermission: true; withGroupRole: true }>
    >
  >(getTeamMembers, {
    pageSize: 100000,
    params: {
      groupId: groupId
    }
  });

  useEffect(() => {
    if (!groupId) return;
    setSelected(
      groupMembers.map((item) => ({
        name: item.memberName,
        tmbId: item.tmbId,
        avatar: item.avatar,
        role: (item.groupRole ?? 'member') as `${GroupMemberRole}`
      }))
    );
  }, [groupId, groupMembers]);

  const [hoveredMemberId, setHoveredMemberId] = useState<string>();

  const { runAsync: onUpdate, loading: isLoadingUpdate } = useRequest(
    async () => {
      if (!group._id || !groupMembers.length) return;

      return putUpdateGroup({
        groupId: group._id,
        memberList: selected
      });
    },
    {
      onSuccess: () => Promise.all([onClose(), onSuccess()])
    }
  );

  const isSelected = (memberId: string) => {
    return selected.find((item) => item.tmbId === memberId);
  };

  const myRole = useMemo(() => {
    if (userInfo?.team.permission.hasManagePer) {
      return 'owner';
    }
    return groupMembers.find((item) => item.tmbId === userInfo?.team.tmbId)?.groupRole ?? 'member';
  }, [groupMembers, userInfo]);

  const handleToggleSelect = (memberId: string) => {
    if (
      myRole === 'owner' &&
      memberId === groupMembers.find((item) => item.groupRole === 'owner')?.tmbId
    ) {
      toast({
        title: t('user:team.group.toast.can_not_delete_owner'),
        status: 'error'
      });
      return;
    }

    if (
      myRole === 'admin' &&
      selected.find((item) => String(item.tmbId) === memberId)?.role !== 'member'
    ) {
      return;
    }

    if (isSelected(memberId)) {
      setSelected(selected.filter((item) => item.tmbId !== memberId));
    } else {
      const member = allMembers.find((m) => m.tmbId === memberId);
      if (!member) return;
      setSelected([
        ...selected,
        {
          name: member.memberName,
          avatar: member.avatar,
          tmbId: member.tmbId,
          role: 'member'
        }
      ]);
    }
  };

  const handleToggleAdmin = (memberId: string) => {
    if (myRole === 'owner' && isSelected(memberId)) {
      const oldRole = groupMembers.find((item) => item.tmbId === memberId)?.groupRole;
      if (oldRole === 'admin') {
        setSelected(
          selected.map((item) => (item.tmbId === memberId ? { ...item, role: 'member' } : item))
        );
      } else {
        setSelected(
          selected.map((item) => (item.tmbId === memberId ? { ...item, role: 'admin' } : item))
        );
      }
    }
  };

  const isLoading = isLoadingUpdate;
  return (
    <MyModal
      onClose={onClose}
      title={t('user:team.group.manage_member')}
      iconSrc={group?.avatar ?? DEFAULT_TEAM_AVATAR}
      iconColor="primary.600"
      minW="800px"
      h={'100%'}
      isCentered
      data-testid="account-team-group-manage-group-manage-member-modal-1"
    >
      <ModalBody flex={1} data-testid="account-team-group-manage-group-manage-member-modal-body-1">
        <Grid
          border="1px solid"
          borderColor="myGray.200"
          borderRadius="0.5rem"
          gridTemplateColumns="1fr 1fr"
          h={'100%'}
          data-testid="account-team-group-manage-group-manage-member-grid-1"
        >
          <Flex
            flexDirection="column"
            p="4"
            overflowY={'auto'}
            overflowX={'hidden'}
            data-testid="account-team-group-manage-group-manage-member-flex-1"
          >
            <SearchInput
              placeholder={t('user:search_user')}
              fontSize="sm"
              bg={'myGray.50'}
              onChange={(e) => {
                setSearchKey(e.target.value);
              }}
              data-testid="account-team-group-manage-group-manage-member-search-1"
            />
            <MemberScrollData
              mt={3}
              flexGrow="1"
              overflow={'auto'}
              data-testid="account-team-group-manage-group-manage-member-memberscrollda"
            >
              {allMembers.map((member) => {
                return (
                  <MemberItemCard
                    avatar={member.avatar}
                    key={member.tmbId}
                    name={member.memberName}
                    onChange={() => handleToggleSelect(member.tmbId)}
                    isChecked={!!isSelected(member.tmbId)}
                    orgs={member.orgs}
                    data-testid="account-team-group-manage-group-manage-member-memberitemcard"
                  />
                );
              })}
            </MemberScrollData>
          </Flex>
          <Flex
            borderLeft="1px"
            borderColor="myGray.200"
            flexDirection="column"
            p="4"
            h={'100%'}
            data-testid="account-team-group-manage-group-manage-member-flex-2"
          >
            <Box mt={2} mb={3} data-testid="account-team-group-manage-group-manage-member-box-1">
              {t('common:chosen') + ': ' + selected.length}
            </Box>
            <GroupScrollData
              flex={'1 0 0'}
              h={0}
              data-testid="account-team-group-manage-group-manage-member-groupscrolldat"
            >
              {selected.map((member) => {
                return (
                  <HStack
                    onMouseEnter={() => setHoveredMemberId(member.tmbId)}
                    onMouseLeave={() => setHoveredMemberId(undefined)}
                    justifyContent="space-between"
                    py="2"
                    px={3}
                    borderRadius={'md'}
                    key={member.tmbId + member.role}
                    _hover={{ bg: 'myGray.50' }}
                    _notLast={{ mb: 2 }}
                    data-testid="account-team-group-manage-group-manage-member-hstack-1"
                  >
                    <HStack data-testid="account-team-group-manage-group-manage-member-hstack-2">
                      <Avatar
                        src={member.avatar}
                        w="1.5rem"
                        borderRadius={'md'}
                        data-testid="account-team-group-manage-group-manage-member-avatar-1"
                      />
                      <Box data-testid="account-team-group-manage-group-manage-member-box-2">
                        {member.name}
                      </Box>
                    </HStack>
                    <Box
                      mr="auto"
                      data-testid="account-team-group-manage-group-manage-member-box-3"
                    >
                      {(() => {
                        if (member.role === 'owner') {
                          return (
                            <Tag
                              ml={2}
                              colorSchema="gray"
                              data-testid="account-team-group-manage-group-manage-member-tag-1"
                            >
                              {t('user:team.group.role.owner')}
                            </Tag>
                          );
                        } else if (member.role === 'admin') {
                          return (
                            <Tag
                              ml={2}
                              mr="auto"
                              data-testid="account-team-group-manage-group-manage-member-tag-2"
                            >
                              {t('user:team.group.role.admin')}
                              {myRole === 'owner' && (
                                <MyIcon
                                  ml={1}
                                  name={'common/closeLight'}
                                  w={'1rem'}
                                  cursor={'pointer'}
                                  _hover={{ color: 'red.600' }}
                                  onClick={() => handleToggleAdmin(member.tmbId)}
                                  data-testid="account-team-group-manage-group-manage-member-icon-1"
                                />
                              )}
                            </Tag>
                          );
                        } else if (member.role === 'member') {
                          return (
                            myRole === 'owner' &&
                            hoveredMemberId === member.tmbId && (
                              <Tag
                                ml={2}
                                colorSchema="yellow"
                                cursor={'pointer'}
                                onClick={() => handleToggleAdmin(member.tmbId)}
                                data-testid="account-team-group-manage-group-manage-member-tag-3"
                              >
                                {t('user:team.group.set_as_admin')}
                              </Tag>
                            )
                          );
                        }
                      })()}
                    </Box>
                    {(myRole === 'owner' || (myRole === 'admin' && member.role === 'member')) && (
                      <MyIcon
                        name={'common/closeLight'}
                        w={'1rem'}
                        cursor={'pointer'}
                        _hover={{ color: 'red.600' }}
                        onClick={() => handleToggleSelect(member.tmbId)}
                        data-testid="account-team-group-manage-group-manage-member-icon-2"
                      />
                    )}
                  </HStack>
                );
              })}
            </GroupScrollData>
          </Flex>
        </Grid>
      </ModalBody>
      <ModalFooter data-testid="account-team-group-manage-group-manage-member-modal-footer-1">
        <Button
          variant={'whiteBase'}
          mr={3}
          onClick={onClose}
          data-testid="account-team-group-manage-group-manage-member-close-btn"
        >
          {t('common:Close')}
        </Button>
        <Button
          isLoading={isLoading}
          onClick={onUpdate}
          data-testid="account-team-group-manage-group-manage-member-update-btn"
        >
          {t('common:Save')}
        </Button>
      </ModalFooter>
    </MyModal>
  );
}

export default GroupEditModal;
