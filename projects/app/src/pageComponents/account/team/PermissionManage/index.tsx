import React, { useEffect, useMemo, useState } from 'react';
import {
  Box,
  Checkbox,
  HStack,
  Table,
  TableContainer,
  Tbody,
  Td,
  Th,
  Thead,
  Text,
  Tr,
  Flex,
  Button
} from '@chakra-ui/react';
import { useTranslation } from 'next-i18next';
import { useRequest } from '@fastgpt/web/hooks/useRequest';
import {
  deleteMemberPermission,
  getTeamClbs,
  updateMemberPermission,
  updateOneMemberPermission
} from '@/web/support/user/team/api';
import { useUserStore } from '@/web/support/user/useUserStore';

import QuestionTip from '@fastgpt/web/components/common/MyTooltip/QuestionTip';
import Avatar from '@fastgpt/web/components/common/Avatar';
import MemberTag from '../../../../components/support/user/team/Info/MemberTag';
import { DefaultGroupName } from '@fastgpt/global/support/user/team/group/constant';
import {
  TeamApikeyCreatePermissionVal,
  TeamApikeyCreateRoleVal,
  TeamAppCreatePermissionVal,
  TeamAppCreateRoleVal,
  TeamDatasetCreatePermissionVal,
  TeamDatasetCreateRoleVal,
  TeamEvaluationCreatePermissionVal,
  TeamEvaluationCreateRoleVal,
  TeamManagePermissionVal,
  TeamManageRoleVal,
  TeamModelCreatePermissionVal,
  TeamModelCreateRoleVal,
  TeamSkillCreatePermissionVal,
  TeamSkillCreateRoleVal,
  TeamRoleList
} from '@fastgpt/global/support/permission/user/constant';
import { TeamPermission } from '@fastgpt/global/support/permission/user/controller';
import { useToggle } from 'ahooks';
import MyIconButton from '@fastgpt/web/components/common/Icon/button';
import MyBox from '@fastgpt/web/components/common/MyBox';
import CollaboratorContextProvider, {
  CollaboratorContext
} from '@/components/support/permission/MemberManager/context';
import MyIcon from '@fastgpt/web/components/common/Icon';
import { useContextSelector } from 'use-context-selector';
import SearchInput from '@fastgpt/web/components/common/Input/SearchInput';
import { GetSearchUserGroupOrg } from '@/web/support/user/api';
import { type PermissionValueType } from '@fastgpt/global/support/permission/type';
import { type CollaboratorItemType } from '@fastgpt/global/support/permission/collaborator';
import type { Permission } from '@fastgpt/global/support/permission/controller';
import { ReadRoleVal } from '@fastgpt/global/support/permission/constant';
import { useSystemStore } from '@/web/common/system/useSystemStore';

function PermissionManage({
  Tabs,
  onOpenAddMember
}: {
  Tabs: React.ReactNode;
  onOpenAddMember: () => void;
}) {
  const { t } = useTranslation();
  const { userInfo } = useUserStore();
  const { feConfigs } = useSystemStore();

  const collaboratorList = useContextSelector(
    CollaboratorContext,
    (state) => state.collaboratorList
  );
  const total = useContextSelector(CollaboratorContext, (state) => state.total);
  const pageNum = useContextSelector(CollaboratorContext, (state) => state.pageNum);
  const setPageNum = useContextSelector(CollaboratorContext, (state) => state.setPageNum);
  const onDelOneCollaborator = useContextSelector(
    CollaboratorContext,
    (state) => state.onDelOneCollaborator
  );
  const refetchCollaborators = useContextSelector(
    CollaboratorContext,
    (state) => state.refetchCollaboratorList
  );

  const [isExpandMember, setExpandMember] = useToggle(true);
  const [isExpandGroup, setExpandGroup] = useToggle(true);
  const [isExpandOrg, setExpandOrg] = useToggle(true);

  const [searchKey, setSearchKey] = useState('');

  // 搜索条件变化时回到第一页（分页由 CollaboratorContext 管理）
  useEffect(() => {
    setPageNum(1);
  }, [searchKey, setPageNum]);

  const { data: searchResult } = useRequest(() => GetSearchUserGroupOrg(searchKey), {
    manual: false,
    throttleWait: 500,
    debounceWait: 200,
    refreshDeps: [searchKey]
  });

  const { tmbList, groupList, orgList } = useMemo(() => {
    const tmbList = collaboratorList.filter(
      (item) =>
        Object.keys(item).includes('tmbId') &&
        (!searchKey || searchResult?.members.find((member) => member.tmbId === item.tmbId))
    );
    const groupList = collaboratorList.filter(
      (item) =>
        Object.keys(item).includes('groupId') &&
        (!searchKey || searchResult?.groups.find((group) => group._id === item.groupId))
    );
    const orgList = collaboratorList.filter(
      (item) =>
        Object.keys(item).includes('orgId') &&
        (!searchKey || searchResult?.orgs.find((org) => org._id === item.orgId))
    );

    return {
      tmbList,
      groupList,
      orgList
    };
  }, [collaboratorList, searchResult, searchKey]);

  const { runAsync: onUpdatePermission, loading: addLoading } = useRequest(
    async ({ id, type, per }: { id: string; type: 'add' | 'remove'; per: PermissionValueType }) => {
      const clb = collaboratorList.find(
        (clb) => clb.tmbId === id || clb.groupId === id || clb.orgId === id
      );

      if (!clb) return;

      const permission = new TeamPermission({ role: clb.permission.role });
      if (type === 'add') {
        permission.addRole(per);
      } else {
        permission.removeRole(per);
      }

      return updateOneMemberPermission({
        tmbId: clb.tmbId,
        groupId: clb.groupId,
        orgId: clb.orgId,
        permission: permission.role
      });
    },
    {
      onSuccess: refetchCollaborators
    }
  );

  const { runAsync: onDeleteMemberPermission, loading: deleteLoading } = useRequest(
    async (props) => {
      if (onDelOneCollaborator) {
        return await onDelOneCollaborator(props);
      }
      return Promise.resolve();
    }
  );

  const userManage = userInfo?.permission.hasManagePer;
  const hasDeletePer = (per: Permission) => {
    if (userInfo?.permission.isOwner) return true;
    if (userManage && !per.hasManagePer) return true;
    return false;
  };

  function PermissionCheckBox({
    isDisabled,
    role,
    clbPer,
    id
  }: {
    isDisabled: boolean;
    role: PermissionValueType;
    clbPer: Permission;
    id: string;
  }) {
    return (
      <Td data-testid="account-team-permission-manage-index-td-1">
        <Box mx="auto" w="fit-content" data-testid="account-team-permission-manage-index-box-1">
          <Checkbox
            isDisabled={isDisabled}
            isChecked={clbPer.checkRole(role)}
            onChange={(e) =>
              e.target.checked
                ? onUpdatePermission({
                    id,
                    type: 'add',
                    per: role
                  })
                : onUpdatePermission({
                    id,
                    type: 'remove',
                    per: role
                  })
            }
            data-testid="account-team-permission-manage-index-checkbox-1"
          />
        </Box>
      </Td>
    );
  }

  return (
    <>
      <Flex
        justify={'space-between'}
        align={'center'}
        pb={'1rem'}
        data-testid="account-team-permission-manage-index-flex-1"
      >
        {Tabs}
        <Box ml="auto" data-testid="account-team-permission-manage-index-box-2">
          <SearchInput
            placeholder={t('user:search_group_org_user')}
            w="200px"
            value={searchKey}
            onChange={(e) => setSearchKey(e.target.value)}
            data-testid="account-team-permission-manage-index-search-1"
          />
        </Box>
        {userInfo?.team.permission.hasManagePer && (
          <Button
            variant={'primary'}
            size="md"
            borderRadius={'md'}
            ml={3}
            onClick={onOpenAddMember}
            data-testid="account-team-permission-manage-index-open-add-member-btn"
          >
            {t('account_team:manage_per')}
          </Button>
        )}
      </Flex>
      <MyBox
        isLoading={addLoading || deleteLoading}
        data-testid="account-team-permission-manage-index-box-1-1"
      >
        <TableContainer
          fontSize={'sm'}
          data-testid="account-team-permission-manage-index-table-container-1"
        >
          <Table data-testid="account-team-permission-manage-index-table-1">
            <Thead data-testid="account-team-permission-manage-index-thead-1">
              <Tr bg={'white !important'} data-testid="account-team-permission-manage-index-tr-1">
                <Th
                  bg="myGray.100"
                  borderLeftRadius="md"
                  maxW={'150px'}
                  data-testid="account-team-permission-manage-index-th-1"
                >
                  {`${t('user:team.group.members')}/${t('user:team.org.org')}/${t('user:team.group.group')}`}
                  <QuestionTip
                    ml="1"
                    label={t('user:team.group.permission_tip')}
                    data-testid="account-team-permission-manage-index-question-tip-1"
                  />
                </Th>
                <Th bg="myGray.100" data-testid="account-team-permission-manage-index-th-2">
                  <Box
                    mx="auto"
                    w="fit-content"
                    data-testid="account-team-permission-manage-index-box-3"
                  >
                    {t('account_team:permission_appCreate')}
                    <QuestionTip
                      ml="1"
                      label={t('account_team:permission_appCreate_tip')}
                      data-testid="account-team-permission-manage-index-question-tip-2"
                    />
                  </Box>
                </Th>
                <Th bg="myGray.100" data-testid="account-team-permission-manage-index-th-3">
                  <Box
                    mx="auto"
                    w="fit-content"
                    data-testid="account-team-permission-manage-index-box-4"
                  >
                    {t('account_team:permission_modelCreate')}
                    <QuestionTip
                      ml="1"
                      label={t('account_team:permission_modelCreate_tip')}
                      data-testid="account-team-permission-manage-index-question-tip-3"
                    />
                  </Box>
                </Th>
                <Th bg="myGray.100" data-testid="account-team-permission-manage-index-th-4">
                  <Box
                    mx="auto"
                    w="fit-content"
                    data-testid="account-team-permission-manage-index-box-5"
                  >
                    {t('account_team:permission_skillCreate')}
                    <QuestionTip
                      ml="1"
                      label={t('account_team:permission_skillCreate_Tip')}
                      data-testid="account-team-permission-manage-index-question-tip-4"
                    />
                  </Box>
                </Th>
                <Th bg="myGray.100" data-testid="account-team-permission-manage-index-th-5">
                  <Box
                    mx="auto"
                    w="fit-content"
                    data-testid="account-team-permission-manage-index-box-6"
                  >
                    {t('account_team:permission_datasetCreate')}
                    <QuestionTip
                      ml="1"
                      label={t('account_team:permission_datasetCreate_Tip')}
                      data-testid="account-team-permission-manage-index-question-tip-5"
                    />
                  </Box>
                </Th>
                <Th bg="myGray.100" data-testid="account-team-permission-manage-index-th-6">
                  <Box
                    mx="auto"
                    w="fit-content"
                    data-testid="account-team-permission-manage-index-box-7"
                  >
                    {t('account_team:permission_apikeyCreate')}
                    <QuestionTip
                      ml="1"
                      label={t('account_team:permission_apikeyCreate_Tip')}
                      data-testid="account-team-permission-manage-index-question-tip-6"
                    />
                  </Box>
                </Th>
                {feConfigs?.show_evaluation && (
                  <Th bg="myGray.100" data-testid="account-team-permission-manage-index-th-7">
                    <Box
                      mx="auto"
                      w="fit-content"
                      data-testid="account-team-permission-manage-index-box-8"
                    >
                      {t('account_team:permission_evaluationCreate')}
                      <QuestionTip
                        ml="1"
                        label={t('account_team:permission_evaluationCreate_Tip')}
                        data-testid="account-team-permission-manage-index-question-tip-7"
                      />
                    </Box>
                  </Th>
                )}
                <Th bg="myGray.100" data-testid="account-team-permission-manage-index-th-8">
                  <Box
                    mx="auto"
                    w="fit-content"
                    data-testid="account-team-permission-manage-index-box-9"
                  >
                    {t('account_team:permission_manage')}
                    <QuestionTip
                      ml="1"
                      label={t('account_team:permission_manage_tip')}
                      data-testid="account-team-permission-manage-index-question-tip-8"
                    />
                  </Box>
                </Th>
                <Th
                  bg="myGray.100"
                  borderRightRadius="md"
                  data-testid="account-team-permission-manage-index-th-9"
                >
                  <Box
                    mx="auto"
                    w="fit-content"
                    data-testid="account-team-permission-manage-index-box-10"
                  >
                    {t('common:Action')}
                  </Box>
                </Th>
              </Tr>
            </Thead>
            <Tbody data-testid="account-team-permission-manage-index-tbody-1">
              <>
                <Tr userSelect={'none'} data-testid="account-team-permission-manage-index-tr-2">
                  <HStack
                    pl={3}
                    pt={3}
                    pb={isExpandMember && !!tmbList.length ? 0 : 3}
                    data-testid="account-team-permission-manage-index-hstack-1"
                  >
                    <MyIconButton
                      icon={isExpandMember ? 'common/downArrowFill' : 'common/rightArrowFill'}
                      onClick={setExpandMember.toggle}
                      data-testid="account-team-permission-manage-index-set-expand-member-ic"
                    />
                    <Box
                      color={'myGray.900'}
                      data-testid="account-team-permission-manage-index-box-11"
                    >
                      {t('user:team.group.members')}
                    </Box>
                  </HStack>
                </Tr>
                {isExpandMember &&
                  tmbList.map((member) => (
                    <Tr key={member.tmbId} data-testid="account-team-permission-manage-index-tr-3">
                      <Td pl={10} data-testid="account-team-permission-manage-index-td-2">
                        <HStack data-testid="account-team-permission-manage-index-hstack-2">
                          <Avatar
                            src={member.avatar}
                            w="1.5rem"
                            borderRadius={'50%'}
                            data-testid="account-team-permission-manage-index-avatar-1"
                          />
                          <Box data-testid="account-team-permission-manage-index-box-12">
                            {member.name}
                          </Box>
                        </HStack>
                      </Td>
                      <PermissionCheckBox
                        isDisabled={member.permission.hasManagePer && !userInfo?.permission.isOwner}
                        role={TeamAppCreateRoleVal}
                        clbPer={member.permission}
                        id={member.tmbId!}
                        data-testid="account-team-permission-manage-index-perm-checkbox-1"
                      />
                      <PermissionCheckBox
                        isDisabled={member.permission.hasManagePer && !userInfo?.permission.isOwner}
                        role={TeamModelCreateRoleVal}
                        clbPer={member.permission}
                        id={member.tmbId!}
                        data-testid="account-team-permission-manage-index-perm-checkbox-2"
                      />
                      <PermissionCheckBox
                        isDisabled={member.permission.hasManagePer && !userInfo?.permission.isOwner}
                        role={TeamSkillCreateRoleVal}
                        clbPer={member.permission}
                        id={member.tmbId!}
                        data-testid="account-team-permission-manage-index-perm-checkbox-3"
                      />
                      <PermissionCheckBox
                        isDisabled={member.permission.hasManagePer && !userInfo?.permission.isOwner}
                        role={TeamDatasetCreateRoleVal}
                        clbPer={member.permission}
                        id={member.tmbId!}
                        data-testid="account-team-permission-manage-index-perm-checkbox-4"
                      />
                      <PermissionCheckBox
                        isDisabled={member.permission.hasManagePer && !userInfo?.permission.isOwner}
                        role={TeamApikeyCreateRoleVal}
                        clbPer={member.permission}
                        id={member.tmbId!}
                        data-testid="account-team-permission-manage-index-perm-checkbox-5"
                      />
                      {feConfigs?.show_evaluation && (
                        <PermissionCheckBox
                          isDisabled={member.permission.isOwner || !userManage}
                          role={TeamEvaluationCreateRoleVal}
                          clbPer={member.permission}
                          id={member.tmbId!}
                          data-testid="account-team-permission-manage-index-perm-checkbox-6"
                        />
                      )}
                      <PermissionCheckBox
                        isDisabled={!userInfo?.permission.isOwner}
                        role={TeamManageRoleVal}
                        clbPer={member.permission}
                        id={member.tmbId!}
                        data-testid="account-team-permission-manage-index-perm-checkbox-7"
                      />
                      <Td data-testid="account-team-permission-manage-index-td-3">
                        {hasDeletePer(member.permission) &&
                          userInfo?.team.tmbId !== member.tmbId && (
                            <Box
                              mx="auto"
                              w="fit-content"
                              data-testid="account-team-permission-manage-index-box-13"
                            >
                              <MyIconButton
                                icon="common/trash"
                                onClick={() =>
                                  onDeleteMemberPermission({ tmbId: String(member.tmbId) })
                                }
                                data-testid="account-team-permission-manage-index-commontrash-icon-btn"
                              />
                            </Box>
                          )}
                      </Td>
                    </Tr>
                  ))}
              </>
              <>
                <Tr
                  borderBottom={'1px solid'}
                  borderColor={'myGray.200'}
                  data-testid="account-team-permission-manage-index-tr-4"
                />
                <Tr userSelect={'none'} data-testid="account-team-permission-manage-index-tr-5">
                  <HStack
                    pl={3}
                    pt={3}
                    pb={isExpandOrg && !!orgList.length ? 0 : 3}
                    data-testid="account-team-permission-manage-index-hstack-3"
                  >
                    <MyIconButton
                      icon={isExpandOrg ? 'common/downArrowFill' : 'common/rightArrowFill'}
                      onClick={setExpandOrg.toggle}
                      data-testid="account-team-permission-manage-index-set-expand-org-icon-"
                    />
                    <Text data-testid="account-team-permission-manage-index-text-1">
                      {t('user:team.org.org')}
                    </Text>
                  </HStack>
                </Tr>
                {isExpandOrg &&
                  orgList.map((org) => (
                    <Tr key={org.orgId} data-testid="account-team-permission-manage-index-tr-6">
                      <Td pl={10} data-testid="account-team-permission-manage-index-td-4">
                        <MemberTag
                          name={org.name}
                          avatar={org.avatar}
                          data-testid="account-team-permission-manage-index-membertag-el-1"
                        />
                      </Td>
                      <PermissionCheckBox
                        isDisabled={org.permission.isOwner || !userManage}
                        role={TeamAppCreatePermissionVal}
                        clbPer={org.permission}
                        id={org.orgId!}
                        data-testid="account-team-permission-manage-index-perm-checkbox-8"
                      />
                      <PermissionCheckBox
                        isDisabled={org.permission.isOwner || !userManage}
                        role={TeamModelCreatePermissionVal}
                        clbPer={org.permission}
                        id={org.orgId!}
                        data-testid="account-team-permission-manage-index-perm-checkbox-9"
                      />
                      <PermissionCheckBox
                        isDisabled={org.permission.isOwner || !userManage}
                        role={TeamSkillCreatePermissionVal}
                        clbPer={org.permission}
                        id={org.orgId!}
                        data-testid="account-team-permission-manage-index-perm-checkbox-10"
                      />
                      <PermissionCheckBox
                        isDisabled={org.permission.isOwner || !userManage}
                        role={TeamDatasetCreatePermissionVal}
                        clbPer={org.permission}
                        id={org.orgId!}
                        data-testid="account-team-permission-manage-index-perm-checkbox-11"
                      />
                      <PermissionCheckBox
                        isDisabled={org.permission.isOwner || !userManage}
                        role={TeamApikeyCreatePermissionVal}
                        clbPer={org.permission}
                        id={org.orgId!}
                        data-testid="account-team-permission-manage-index-perm-checkbox-12"
                      />
                      {feConfigs?.show_evaluation && (
                        <PermissionCheckBox
                          isDisabled={org.permission.isOwner || !userManage}
                          role={TeamEvaluationCreatePermissionVal}
                          clbPer={org.permission}
                          id={org.orgId!}
                          data-testid="account-team-permission-manage-index-perm-checkbox-13"
                        />
                      )}
                      <PermissionCheckBox
                        isDisabled={org.permission.isOwner || !userInfo?.permission.isOwner}
                        role={TeamManagePermissionVal}
                        clbPer={org.permission}
                        id={org.orgId!}
                        data-testid="account-team-permission-manage-index-perm-checkbox-14"
                      />
                      <Td data-testid="account-team-permission-manage-index-td-5">
                        {hasDeletePer(org.permission) && (
                          <Box
                            mx="auto"
                            w="fit-content"
                            data-testid="account-team-permission-manage-index-box-14"
                          >
                            <MyIconButton
                              icon="common/trash"
                              onClick={() => onDeleteMemberPermission({ orgId: org.orgId! })}
                              data-testid="account-team-permission-manage-index-commontrash-icon-btn-1"
                            />
                          </Box>
                        )}
                      </Td>
                    </Tr>
                  ))}
              </>

              <>
                <Tr
                  borderBottom={'1px solid'}
                  borderColor={'myGray.200'}
                  data-testid="account-team-permission-manage-index-tr-7"
                />
                <Tr userSelect={'none'} data-testid="account-team-permission-manage-index-tr-8">
                  <HStack
                    pl={3}
                    pt={3}
                    pb={isExpandGroup && !!groupList.length ? 0 : 3}
                    data-testid="account-team-permission-manage-index-hstack-4"
                  >
                    <MyIconButton
                      icon={isExpandGroup ? 'common/downArrowFill' : 'common/rightArrowFill'}
                      onClick={setExpandGroup.toggle}
                      data-testid="account-team-permission-manage-index-set-expand-group-ico"
                    />
                    <Text data-testid="account-team-permission-manage-index-text-2">
                      {t('user:team.group.group')}
                    </Text>
                  </HStack>
                </Tr>
                {isExpandGroup &&
                  groupList.map((group) => (
                    <Tr key={group.groupId} data-testid="account-team-permission-manage-index-tr-9">
                      <Td pl={10} data-testid="account-team-permission-manage-index-td-6">
                        <MemberTag
                          name={
                            group.name === DefaultGroupName
                              ? userInfo?.team.teamName ?? ''
                              : group.name
                          }
                          avatar={group.avatar}
                          data-testid="account-team-permission-manage-index-membertag-el-2"
                        />
                      </Td>
                      <PermissionCheckBox
                        isDisabled={group.permission.isOwner || !userManage}
                        role={TeamAppCreatePermissionVal}
                        clbPer={group.permission}
                        id={group.groupId!}
                        data-testid="account-team-permission-manage-index-perm-checkbox-15"
                      />
                      <PermissionCheckBox
                        isDisabled={group.permission.isOwner || !userManage}
                        role={TeamModelCreatePermissionVal}
                        clbPer={group.permission}
                        id={group.groupId!}
                        data-testid="account-team-permission-manage-index-perm-checkbox-16"
                      />
                      <PermissionCheckBox
                        isDisabled={group.permission.isOwner || !userManage}
                        role={TeamSkillCreatePermissionVal}
                        clbPer={group.permission}
                        id={group.groupId!}
                        data-testid="account-team-permission-manage-index-perm-checkbox-17"
                      />
                      <PermissionCheckBox
                        isDisabled={group.permission.isOwner || !userManage}
                        role={TeamDatasetCreatePermissionVal}
                        clbPer={group.permission}
                        id={group.groupId!}
                        data-testid="account-team-permission-manage-index-perm-checkbox-18"
                      />
                      <PermissionCheckBox
                        isDisabled={group.permission.isOwner || !userManage}
                        role={TeamApikeyCreatePermissionVal}
                        clbPer={group.permission}
                        id={group.groupId!}
                        data-testid="account-team-permission-manage-index-perm-checkbox-19"
                      />
                      {feConfigs?.show_evaluation && (
                        <PermissionCheckBox
                          isDisabled={group.permission.isOwner || !userManage}
                          role={TeamEvaluationCreatePermissionVal}
                          clbPer={group.permission}
                          id={group.groupId!}
                          data-testid="account-team-permission-manage-index-perm-checkbox-20"
                        />
                      )}
                      <PermissionCheckBox
                        isDisabled={group.permission.isOwner || !userInfo?.permission.isOwner}
                        role={TeamManagePermissionVal}
                        clbPer={group.permission}
                        id={group.groupId!}
                        data-testid="account-team-permission-manage-index-perm-checkbox-21"
                      />
                      <Td data-testid="account-team-permission-manage-index-td-7">
                        {hasDeletePer(group.permission) && (
                          <Box
                            mx="auto"
                            w="fit-content"
                            data-testid="account-team-permission-manage-index-box-15"
                          >
                            <MyIconButton
                              icon="common/trash"
                              onClick={() => onDeleteMemberPermission({ groupId: group.groupId! })}
                              data-testid="account-team-permission-manage-index-commontrash-icon-btn-2"
                            />
                          </Box>
                        )}
                      </Td>
                    </Tr>
                  ))}
              </>
            </Tbody>
          </Table>
        </TableContainer>
        {isExpandMember && total !== undefined && Math.ceil(total / 50) > 1 && (
          <Flex
            alignItems={'center'}
            justifyContent={'center'}
            gap={2}
            py={2}
            data-testid="account-team-permission-manage-index-member-pagination"
          >
            <Button
              size={'sm'}
              variant={'ghost'}
              isDisabled={pageNum <= 1}
              onClick={() => setPageNum(pageNum - 1)}
              data-testid="account-team-permission-manage-index-member-prev-btn"
            >
              <MyIcon name={'common/leftArrowLight'} w={'12px'} color={'myGray.900'} />
            </Button>
            <Text fontSize={'sm'} color={'myGray.500'}>
              {pageNum} / {Math.max(1, Math.ceil(total / 50))}
            </Text>
            <Button
              size={'sm'}
              variant={'ghost'}
              isDisabled={pageNum >= Math.max(1, Math.ceil(total / 50))}
              onClick={() => setPageNum(pageNum + 1)}
              data-testid="account-team-permission-manage-index-member-next-btn"
            >
              <MyIcon name={'common/rightArrow'} w={'12px'} color={'myGray.900'} />
            </Button>
          </Flex>
        )}
      </MyBox>
    </>
  );
}

export const Render = ({ Tabs }: { Tabs: React.ReactNode }) => {
  const { userInfo } = useUserStore();

  return userInfo?.team ? (
    <CollaboratorContextProvider
      defaultRole={ReadRoleVal}
      permission={userInfo?.team.permission}
      roleList={TeamRoleList}
      onGetCollaboratorList={getTeamClbs}
      onUpdateCollaborators={updateMemberPermission}
      onDelOneCollaborator={deleteMemberPermission}
      refreshDeps={[userInfo?.team.teamId]}
      addPermissionOnly={true}
      data-testid="account-team-permission-manage-index-collaboratorcontextp"
    >
      {({ onOpenManageModal }) => (
        <PermissionManage
          Tabs={Tabs}
          onOpenAddMember={onOpenManageModal}
          data-testid="account-team-permission-manage-index-permissionmanage-el-"
        />
      )}
    </CollaboratorContextProvider>
  ) : null;
};

export default Render;
