import React, { useEffect, useMemo, useRef, useState } from 'react';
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
import { useScrollPagination } from '@fastgpt/web/hooks/useScrollPagination';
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
import { useContextSelector } from 'use-context-selector';
import SearchInput from '@fastgpt/web/components/common/Input/SearchInput';
import { GetSearchUserGroupOrg } from '@/web/support/user/api';
import { type PermissionValueType } from '@fastgpt/global/support/permission/type';
import { type CollaboratorItemDetailType } from '@fastgpt/global/support/permission/collaborator';
import { Permission } from '@fastgpt/global/support/permission/controller';
import { ReadRoleVal } from '@fastgpt/global/support/permission/constant';
import { useSystemStore } from '@/web/common/system/useSystemStore';

type TeamClbType = 'member' | 'org' | 'group';

const PAGE_SIZE = 50;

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

  const onDelOneCollaborator = useContextSelector(
    CollaboratorContext,
    (state) => state.onDelOneCollaborator
  );

  const [isExpandMember, setExpandMember] = useToggle(true);
  const [isExpandGroup, setExpandGroup] = useToggle(true);
  const [isExpandOrg, setExpandOrg] = useToggle(true);

  const [searchKey, setSearchKey] = useState('');

  const { data: searchResult } = useRequest(() => GetSearchUserGroupOrg(searchKey), {
    manual: false,
    throttleWait: 500,
    debounceWait: 200,
    refreshDeps: [searchKey]
  });

  // 三个 section 各自滚动加载（按 type 过滤后分页，避免全量 15MB 传输）
  const getTeamClbsByType =
    (type: TeamClbType) =>
    async ({ offset, pageSize }: { offset: number; pageSize: number }) => {
      const res = await getTeamClbs({ type, offset, pageSize });
      return {
        list: (res.clbs ?? []).map((clb) => ({
          ...clb,
          // 接口返回的 permission 是 JSON 序列化后的纯对象（checkRole 等原型方法丢失），
          // 需重新包装为 Permission 实例供 checkRole/hasManagePer 使用
          permission: new Permission({ role: clb.permission.role })
        })),
        total: res.total ?? 0
      };
    };

  const memberPage = useScrollPagination<
    { offset: number; pageSize: number },
    { list: CollaboratorItemDetailType[]; total: number }
  >(getTeamClbsByType('member'), { pageSize: PAGE_SIZE });
  const orgPage = useScrollPagination<
    { offset: number; pageSize: number },
    { list: CollaboratorItemDetailType[]; total: number }
  >(getTeamClbsByType('org'), { pageSize: PAGE_SIZE });
  const groupPage = useScrollPagination<
    { offset: number; pageSize: number },
    { list: CollaboratorItemDetailType[]; total: number }
  >(getTeamClbsByType('group'), { pageSize: PAGE_SIZE });

  // 搜索过滤已加载数据（搜索走服务端 GetSearchUserGroupOrg）
  const filteredMembers = useMemo(
    () =>
      memberPage.data.filter(
        (item) => !searchKey || searchResult?.members.some((member) => member.tmbId === item.tmbId)
      ),
    [memberPage.data, searchKey, searchResult]
  );
  const filteredOrgs = useMemo(
    () =>
      orgPage.data.filter(
        (item) => !searchKey || searchResult?.orgs.some((org) => org._id === item.orgId)
      ),
    [orgPage.data, searchKey, searchResult]
  );
  const filteredGroups = useMemo(
    () =>
      groupPage.data.filter(
        (item) => !searchKey || searchResult?.groups.some((group) => group._id === item.groupId)
      ),
    [groupPage.data, searchKey, searchResult]
  );

  // 每个 section 行末尾放 sentinel，滚动到附近自动加载下一页（IntersectionObserver）
  const memberSentinelRef = useRef<HTMLTableRowElement>(null);
  const orgSentinelRef = useRef<HTMLTableRowElement>(null);
  const groupSentinelRef = useRef<HTMLTableRowElement>(null);

  useEffect(() => {
    const el = memberSentinelRef.current;
    if (!el) return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries[0]?.isIntersecting) {
          memberPage.fetchData({ init: false });
        }
      },
      { rootMargin: '0px 0px 300px 0px' }
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, [memberPage.data.length, memberPage.total, isExpandMember, memberPage.fetchData]);

  useEffect(() => {
    const el = orgSentinelRef.current;
    if (!el) return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries[0]?.isIntersecting) {
          orgPage.fetchData({ init: false });
        }
      },
      { rootMargin: '0px 0px 300px 0px' }
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, [orgPage.data.length, orgPage.total, isExpandOrg, orgPage.fetchData]);

  useEffect(() => {
    const el = groupSentinelRef.current;
    if (!el) return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries[0]?.isIntersecting) {
          groupPage.fetchData({ init: false });
        }
      },
      { rootMargin: '0px 0px 300px 0px' }
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, [groupPage.data.length, groupPage.total, isExpandGroup, groupPage.fetchData]);

  // 刷新指定 section（改权限/删除后）
  const refreshSection = (type: TeamClbType) => {
    if (type === 'member') memberPage.refreshList({ silent: true });
    else if (type === 'org') orgPage.refreshList({ silent: true });
    else groupPage.refreshList({ silent: true });
  };

  const { runAsync: onUpdatePermission, loading: addLoading } = useRequest(
    async ({
      clb,
      type,
      per
    }: {
      clb: CollaboratorItemDetailType;
      type: 'add' | 'remove';
      per: PermissionValueType;
    }) => {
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
    onChange
  }: {
    isDisabled: boolean;
    role: PermissionValueType;
    clbPer: Permission;
    onChange: (checked: boolean) => void;
  }) {
    return (
      <Td data-testid="account-team-permission-manage-index-td-1">
        <Box mx="auto" w="fit-content" data-testid="account-team-permission-manage-index-box-1">
          <Checkbox
            isDisabled={isDisabled}
            isChecked={clbPer.checkRole(role)}
            onChange={(e) => onChange(e.target.checked)}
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
              {/* 成员折叠头 */}
              <Tr userSelect={'none'} data-testid="account-team-permission-manage-index-tr-2">
                <HStack
                  pl={3}
                  pt={3}
                  pb={isExpandMember && !!filteredMembers.length ? 0 : 3}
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
                filteredMembers.map((member) => (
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
                      onChange={(checked) =>
                        onUpdatePermission({
                          clb: member,
                          type: checked ? 'add' : 'remove',
                          per: TeamAppCreateRoleVal
                        }).then(() => refreshSection('member'))
                      }
                      data-testid="account-team-permission-manage-index-perm-checkbox-1"
                    />
                    <PermissionCheckBox
                      isDisabled={member.permission.hasManagePer && !userInfo?.permission.isOwner}
                      role={TeamModelCreateRoleVal}
                      clbPer={member.permission}
                      onChange={(checked) =>
                        onUpdatePermission({
                          clb: member,
                          type: checked ? 'add' : 'remove',
                          per: TeamModelCreateRoleVal
                        }).then(() => refreshSection('member'))
                      }
                      data-testid="account-team-permission-manage-index-perm-checkbox-2"
                    />
                    <PermissionCheckBox
                      isDisabled={member.permission.hasManagePer && !userInfo?.permission.isOwner}
                      role={TeamSkillCreateRoleVal}
                      clbPer={member.permission}
                      onChange={(checked) =>
                        onUpdatePermission({
                          clb: member,
                          type: checked ? 'add' : 'remove',
                          per: TeamSkillCreateRoleVal
                        }).then(() => refreshSection('member'))
                      }
                      data-testid="account-team-permission-manage-index-perm-checkbox-3"
                    />
                    <PermissionCheckBox
                      isDisabled={member.permission.hasManagePer && !userInfo?.permission.isOwner}
                      role={TeamDatasetCreateRoleVal}
                      clbPer={member.permission}
                      onChange={(checked) =>
                        onUpdatePermission({
                          clb: member,
                          type: checked ? 'add' : 'remove',
                          per: TeamDatasetCreateRoleVal
                        }).then(() => refreshSection('member'))
                      }
                      data-testid="account-team-permission-manage-index-perm-checkbox-4"
                    />
                    <PermissionCheckBox
                      isDisabled={member.permission.hasManagePer && !userInfo?.permission.isOwner}
                      role={TeamApikeyCreateRoleVal}
                      clbPer={member.permission}
                      onChange={(checked) =>
                        onUpdatePermission({
                          clb: member,
                          type: checked ? 'add' : 'remove',
                          per: TeamApikeyCreateRoleVal
                        }).then(() => refreshSection('member'))
                      }
                      data-testid="account-team-permission-manage-index-perm-checkbox-5"
                    />
                    {feConfigs?.show_evaluation && (
                      <PermissionCheckBox
                        isDisabled={member.permission.isOwner || !userManage}
                        role={TeamEvaluationCreateRoleVal}
                        clbPer={member.permission}
                        onChange={(checked) =>
                          onUpdatePermission({
                            clb: member,
                            type: checked ? 'add' : 'remove',
                            per: TeamEvaluationCreateRoleVal
                          }).then(() => refreshSection('member'))
                        }
                        data-testid="account-team-permission-manage-index-perm-checkbox-6"
                      />
                    )}
                    <PermissionCheckBox
                      isDisabled={!userInfo?.permission.isOwner}
                      role={TeamManageRoleVal}
                      clbPer={member.permission}
                      onChange={(checked) =>
                        onUpdatePermission({
                          clb: member,
                          type: checked ? 'add' : 'remove',
                          per: TeamManageRoleVal
                        }).then(() => refreshSection('member'))
                      }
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
                                onDeleteMemberPermission({
                                  tmbId: String(member.tmbId)
                                }).then(() => refreshSection('member'))
                              }
                              data-testid="account-team-permission-manage-index-commontrash-icon-btn"
                            />
                          </Box>
                        )}
                    </Td>
                  </Tr>
                ))}
              {isExpandMember && <Tr ref={memberSentinelRef} h={'2px'} aria-hidden={true} />}

              {/* 部门折叠头 */}
              <Tr
                borderBottom={'1px solid'}
                borderColor={'myGray.200'}
                data-testid="account-team-permission-manage-index-tr-4"
              />
              <Tr userSelect={'none'} data-testid="account-team-permission-manage-index-tr-5">
                <HStack
                  pl={3}
                  pt={3}
                  pb={isExpandOrg && !!filteredOrgs.length ? 0 : 3}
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
                filteredOrgs.map((org) => (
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
                      onChange={(checked) =>
                        onUpdatePermission({
                          clb: org,
                          type: checked ? 'add' : 'remove',
                          per: TeamAppCreatePermissionVal
                        }).then(() => refreshSection('org'))
                      }
                      data-testid="account-team-permission-manage-index-perm-checkbox-8"
                    />
                    <PermissionCheckBox
                      isDisabled={org.permission.isOwner || !userManage}
                      role={TeamModelCreatePermissionVal}
                      clbPer={org.permission}
                      onChange={(checked) =>
                        onUpdatePermission({
                          clb: org,
                          type: checked ? 'add' : 'remove',
                          per: TeamModelCreatePermissionVal
                        }).then(() => refreshSection('org'))
                      }
                      data-testid="account-team-permission-manage-index-perm-checkbox-9"
                    />
                    <PermissionCheckBox
                      isDisabled={org.permission.isOwner || !userManage}
                      role={TeamSkillCreatePermissionVal}
                      clbPer={org.permission}
                      onChange={(checked) =>
                        onUpdatePermission({
                          clb: org,
                          type: checked ? 'add' : 'remove',
                          per: TeamSkillCreatePermissionVal
                        }).then(() => refreshSection('org'))
                      }
                      data-testid="account-team-permission-manage-index-perm-checkbox-10"
                    />
                    <PermissionCheckBox
                      isDisabled={org.permission.isOwner || !userManage}
                      role={TeamDatasetCreatePermissionVal}
                      clbPer={org.permission}
                      onChange={(checked) =>
                        onUpdatePermission({
                          clb: org,
                          type: checked ? 'add' : 'remove',
                          per: TeamDatasetCreatePermissionVal
                        }).then(() => refreshSection('org'))
                      }
                      data-testid="account-team-permission-manage-index-perm-checkbox-11"
                    />
                    <PermissionCheckBox
                      isDisabled={org.permission.isOwner || !userManage}
                      role={TeamApikeyCreatePermissionVal}
                      clbPer={org.permission}
                      onChange={(checked) =>
                        onUpdatePermission({
                          clb: org,
                          type: checked ? 'add' : 'remove',
                          per: TeamApikeyCreatePermissionVal
                        }).then(() => refreshSection('org'))
                      }
                      data-testid="account-team-permission-manage-index-perm-checkbox-12"
                    />
                    {feConfigs?.show_evaluation && (
                      <PermissionCheckBox
                        isDisabled={org.permission.isOwner || !userManage}
                        role={TeamEvaluationCreatePermissionVal}
                        clbPer={org.permission}
                        onChange={(checked) =>
                          onUpdatePermission({
                            clb: org,
                            type: checked ? 'add' : 'remove',
                            per: TeamEvaluationCreatePermissionVal
                          }).then(() => refreshSection('org'))
                        }
                        data-testid="account-team-permission-manage-index-perm-checkbox-13"
                      />
                    )}
                    <PermissionCheckBox
                      isDisabled={org.permission.isOwner || !userInfo?.permission.isOwner}
                      role={TeamManagePermissionVal}
                      clbPer={org.permission}
                      onChange={(checked) =>
                        onUpdatePermission({
                          clb: org,
                          type: checked ? 'add' : 'remove',
                          per: TeamManagePermissionVal
                        }).then(() => refreshSection('org'))
                      }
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
                            onClick={() =>
                              onDeleteMemberPermission({
                                orgId: org.orgId!
                              }).then(() => refreshSection('org'))
                            }
                            data-testid="account-team-permission-manage-index-commontrash-icon-btn-1"
                          />
                        </Box>
                      )}
                    </Td>
                  </Tr>
                ))}
              {isExpandOrg && <Tr ref={orgSentinelRef} h={'2px'} aria-hidden={true} />}

              {/* 群组折叠头 */}
              <Tr
                borderBottom={'1px solid'}
                borderColor={'myGray.200'}
                data-testid="account-team-permission-manage-index-tr-7"
              />
              <Tr userSelect={'none'} data-testid="account-team-permission-manage-index-tr-8">
                <HStack
                  pl={3}
                  pt={3}
                  pb={isExpandGroup && !!filteredGroups.length ? 0 : 3}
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
                filteredGroups.map((group) => (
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
                      onChange={(checked) =>
                        onUpdatePermission({
                          clb: group,
                          type: checked ? 'add' : 'remove',
                          per: TeamAppCreatePermissionVal
                        }).then(() => refreshSection('group'))
                      }
                      data-testid="account-team-permission-manage-index-perm-checkbox-15"
                    />
                    <PermissionCheckBox
                      isDisabled={group.permission.isOwner || !userManage}
                      role={TeamModelCreatePermissionVal}
                      clbPer={group.permission}
                      onChange={(checked) =>
                        onUpdatePermission({
                          clb: group,
                          type: checked ? 'add' : 'remove',
                          per: TeamModelCreatePermissionVal
                        }).then(() => refreshSection('group'))
                      }
                      data-testid="account-team-permission-manage-index-perm-checkbox-16"
                    />
                    <PermissionCheckBox
                      isDisabled={group.permission.isOwner || !userManage}
                      role={TeamSkillCreatePermissionVal}
                      clbPer={group.permission}
                      onChange={(checked) =>
                        onUpdatePermission({
                          clb: group,
                          type: checked ? 'add' : 'remove',
                          per: TeamSkillCreatePermissionVal
                        }).then(() => refreshSection('group'))
                      }
                      data-testid="account-team-permission-manage-index-perm-checkbox-17"
                    />
                    <PermissionCheckBox
                      isDisabled={group.permission.isOwner || !userManage}
                      role={TeamDatasetCreatePermissionVal}
                      clbPer={group.permission}
                      onChange={(checked) =>
                        onUpdatePermission({
                          clb: group,
                          type: checked ? 'add' : 'remove',
                          per: TeamDatasetCreatePermissionVal
                        }).then(() => refreshSection('group'))
                      }
                      data-testid="account-team-permission-manage-index-perm-checkbox-18"
                    />
                    <PermissionCheckBox
                      isDisabled={group.permission.isOwner || !userManage}
                      role={TeamApikeyCreatePermissionVal}
                      clbPer={group.permission}
                      onChange={(checked) =>
                        onUpdatePermission({
                          clb: group,
                          type: checked ? 'add' : 'remove',
                          per: TeamApikeyCreatePermissionVal
                        }).then(() => refreshSection('group'))
                      }
                      data-testid="account-team-permission-manage-index-perm-checkbox-19"
                    />
                    {feConfigs?.show_evaluation && (
                      <PermissionCheckBox
                        isDisabled={group.permission.isOwner || !userManage}
                        role={TeamEvaluationCreatePermissionVal}
                        clbPer={group.permission}
                        onChange={(checked) =>
                          onUpdatePermission({
                            clb: group,
                            type: checked ? 'add' : 'remove',
                            per: TeamEvaluationCreatePermissionVal
                          }).then(() => refreshSection('group'))
                        }
                        data-testid="account-team-permission-manage-index-perm-checkbox-20"
                      />
                    )}
                    <PermissionCheckBox
                      isDisabled={group.permission.isOwner || !userInfo?.permission.isOwner}
                      role={TeamManagePermissionVal}
                      clbPer={group.permission}
                      onChange={(checked) =>
                        onUpdatePermission({
                          clb: group,
                          type: checked ? 'add' : 'remove',
                          per: TeamManagePermissionVal
                        }).then(() => refreshSection('group'))
                      }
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
                            onClick={() =>
                              onDeleteMemberPermission({
                                groupId: group.groupId!
                              }).then(() => refreshSection('group'))
                            }
                            data-testid="account-team-permission-manage-index-commontrash-icon-btn-2"
                          />
                        </Box>
                      )}
                    </Td>
                  </Tr>
                ))}
              {isExpandGroup && <Tr ref={groupSentinelRef} h={'2px'} aria-hidden={true} />}
            </Tbody>
          </Table>
        </TableContainer>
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
