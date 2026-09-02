import React, { useCallback, useState } from 'react';
import {
  Box,
  Button,
  Checkbox,
  Flex,
  HStack,
  Table,
  TableContainer,
  Tbody,
  Td,
  Th,
  Thead,
  Tr
} from '@chakra-ui/react';
import { useTranslation } from 'next-i18next';
import { useRequest } from '@fastgpt/web/hooks/useRequest';
import { useScrollPagination } from '@fastgpt/web/hooks/useScrollPagination';
import {
  deleteMemberPermission,
  getTeamClbsByType,
  getTeamClbsPagination,
  type TeamCollaboratorType,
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
import { useDebounce, useToggle } from 'ahooks';
import MyIconButton from '@fastgpt/web/components/common/Icon/button';
import MyBox from '@fastgpt/web/components/common/MyBox';
import { LazyCollaboratorProvider } from '@/components/support/permission/MemberManager/context';
import SearchInput from '@fastgpt/web/components/common/Input/SearchInput';
import { type PermissionValueType } from '@fastgpt/global/support/permission/type';
import type {
  CollaboratorItemDetailType,
  UpdateClbPermissionProps
} from '@fastgpt/global/support/permission/collaborator';
import { Permission } from '@fastgpt/global/support/permission/controller';
import { ReadRoleVal } from '@fastgpt/global/support/permission/constant';
import { useSystemStore } from '@/web/common/system/useSystemStore';
import type { PaginationProps, PaginationResponse } from '@fastgpt/global/openapi/api';

const PAGE_SIZE = 20;
const SECTION_MAX_HEIGHT = '360px';
const SECTION_LOADING_HEIGHT = '120px';
const FIRST_COLUMN_WIDTH = 260;
const PERMISSION_COLUMN_WIDTH = 150;
const ACTION_COLUMN_WIDTH = 80;

type TeamClbPaginationProps = PaginationProps<{
  type: TeamCollaboratorType;
  searchKey?: string;
}>;

const normalizeCollaborator = (clb: CollaboratorItemDetailType) => ({
  ...clb,
  permission: new Permission({ role: clb.permission.role })
});

const getPaginatedTeamClbs = async (
  props: TeamClbPaginationProps
): Promise<PaginationResponse<CollaboratorItemDetailType>> => {
  const response = await getTeamClbsPagination(props);
  return {
    ...response,
    list: response.list.map(normalizeCollaborator)
  };
};

const getCollaboratorId = (clb: CollaboratorItemDetailType) =>
  clb.tmbId || clb.orgId || clb.groupId;

const PermissionColumns = ({ showEvaluation }: { showEvaluation: boolean }) => (
  <colgroup>
    <col style={{ width: FIRST_COLUMN_WIDTH }} />
    {Array.from({ length: showEvaluation ? 7 : 6 }).map((_, index) => (
      <col key={index} style={{ width: PERMISSION_COLUMN_WIDTH }} />
    ))}
    <col style={{ width: ACTION_COLUMN_WIDTH }} />
  </colgroup>
);

const PermissionCheckBox = ({
  isDisabled,
  role,
  clbPer,
  onChange
}: {
  isDisabled: boolean;
  role: PermissionValueType;
  clbPer: Permission;
  onChange: (checked: boolean) => void;
}) => (
  <Td>
    <Box mx="auto" w="fit-content">
      <Checkbox
        isDisabled={isDisabled}
        isChecked={clbPer.checkRole(role)}
        onChange={(event) => onChange(event.target.checked)}
      />
    </Box>
  </Td>
);

const SectionHeader = ({
  title,
  isExpanded,
  onToggle
}: {
  title: string;
  isExpanded: boolean;
  onToggle: () => void;
}) => (
  <Flex
    h="44px"
    px={3}
    align="center"
    borderTop="1px solid"
    borderColor="myGray.200"
    userSelect="none"
  >
    <MyIconButton
      icon={isExpanded ? 'common/downArrowFill' : 'common/rightArrowFill'}
      onClick={onToggle}
    />
    <Box ml={2} color="myGray.900" fontSize="sm" fontWeight="medium">
      {title}
    </Box>
  </Flex>
);

const PermissionRow = ({
  collaborator,
  type,
  showEvaluation,
  canManage,
  isOwner,
  currentTmbId,
  teamName,
  onUpdate,
  onDelete
}: {
  collaborator: CollaboratorItemDetailType;
  type: TeamCollaboratorType;
  showEvaluation: boolean;
  canManage: boolean;
  isOwner: boolean;
  currentTmbId?: string;
  teamName?: string;
  onUpdate: (role: PermissionValueType, checked: boolean) => void;
  onDelete: () => void;
}) => {
  const isMember = type === 'member';
  const permission = collaborator.permission;
  const commonDisabled = isMember
    ? permission.hasManagePer && !isOwner
    : permission.isOwner || !canManage;
  const evaluationDisabled = permission.isOwner || !canManage;
  const manageDisabled = isMember ? !isOwner : permission.isOwner || !isOwner;
  const canDelete =
    (isOwner || (canManage && !permission.hasManagePer)) &&
    (!isMember || currentTmbId !== collaborator.tmbId);
  const roles = isMember
    ? [
        TeamAppCreateRoleVal,
        TeamModelCreateRoleVal,
        TeamSkillCreateRoleVal,
        TeamDatasetCreateRoleVal,
        TeamApikeyCreateRoleVal
      ]
    : [
        TeamAppCreatePermissionVal,
        TeamModelCreatePermissionVal,
        TeamSkillCreatePermissionVal,
        TeamDatasetCreatePermissionVal,
        TeamApikeyCreatePermissionVal
      ];
  const evaluationRole = isMember ? TeamEvaluationCreateRoleVal : TeamEvaluationCreatePermissionVal;
  const manageRole = isMember ? TeamManageRoleVal : TeamManagePermissionVal;

  return (
    <Tr>
      <Td pl={10}>
        {isMember ? (
          <HStack>
            <Avatar src={collaborator.avatar} w="1.5rem" borderRadius="50%" />
            <Box className="textEllipsis">{collaborator.name}</Box>
          </HStack>
        ) : (
          <MemberTag
            name={
              type === 'group' && collaborator.name === DefaultGroupName
                ? teamName ?? ''
                : collaborator.name
            }
            avatar={collaborator.avatar}
          />
        )}
      </Td>
      {roles.map((role) => (
        <PermissionCheckBox
          key={role}
          isDisabled={commonDisabled}
          role={role}
          clbPer={permission}
          onChange={(checked) => onUpdate(role, checked)}
        />
      ))}
      {showEvaluation && (
        <PermissionCheckBox
          isDisabled={evaluationDisabled}
          role={evaluationRole}
          clbPer={permission}
          onChange={(checked) => onUpdate(evaluationRole, checked)}
        />
      )}
      <PermissionCheckBox
        isDisabled={manageDisabled}
        role={manageRole}
        clbPer={permission}
        onChange={(checked) => onUpdate(manageRole, checked)}
      />
      <Td>
        {canDelete && (
          <Box mx="auto" w="fit-content">
            <MyIconButton icon="common/trash" onClick={onDelete} />
          </Box>
        )}
      </Td>
    </Tr>
  );
};

function PermissionManage({
  Tabs,
  onOpenAddMember,
  refreshVersion
}: {
  Tabs: React.ReactNode;
  onOpenAddMember: () => void;
  refreshVersion: number;
}) {
  const { t } = useTranslation();
  const { userInfo } = useUserStore();
  const { feConfigs } = useSystemStore();
  const teamId = userInfo?.team.teamId;
  const showEvaluation = !!feConfigs?.show_evaluation;

  const [isExpandMember, setExpandMember] = useToggle(true);
  const [isExpandGroup, setExpandGroup] = useToggle(true);
  const [isExpandOrg, setExpandOrg] = useToggle(true);
  const [searchKey, setSearchKey] = useState('');
  const debouncedSearchKey = useDebounce(searchKey.trim(), { wait: 300 });

  const memberPage = useScrollPagination<
    TeamClbPaginationProps,
    PaginationResponse<CollaboratorItemDetailType>
  >(getPaginatedTeamClbs, {
    pageSize: PAGE_SIZE,
    params: {
      type: 'member',
      searchKey: debouncedSearchKey || undefined
    },
    disabled: !teamId || !feConfigs.isPlus,
    refreshDeps: [teamId, refreshVersion],
    showNoMore: false
  });

  const orgPage = useScrollPagination<
    TeamClbPaginationProps,
    PaginationResponse<CollaboratorItemDetailType>
  >(getPaginatedTeamClbs, {
    pageSize: PAGE_SIZE,
    params: {
      type: 'org',
      searchKey: debouncedSearchKey || undefined
    },
    disabled: !teamId || !feConfigs.isPlus,
    refreshDeps: [teamId, refreshVersion],
    showNoMore: false
  });

  const {
    data: groupList = [],
    loading: isLoadingGroups,
    mutate: setGroupList
  } = useRequest(
    async () => {
      if (!teamId || !feConfigs.isPlus) return [];
      const response = await getTeamClbsByType({
        type: 'group',
        searchKey: debouncedSearchKey || undefined
      });
      return response.clbs.map(normalizeCollaborator);
    },
    {
      manual: false,
      refreshDeps: [teamId, feConfigs.isPlus, debouncedSearchKey, refreshVersion]
    }
  );

  const updateLocalCollaborator = (
    type: TeamCollaboratorType,
    updated: CollaboratorItemDetailType
  ) => {
    const updateList = (list: CollaboratorItemDetailType[]) =>
      list.map((item) => (getCollaboratorId(item) === getCollaboratorId(updated) ? updated : item));

    if (type === 'member') memberPage.setData(updateList);
    else if (type === 'org') orgPage.setData(updateList);
    else setGroupList(updateList(groupList));
  };

  const removeLocalCollaborator = (
    type: TeamCollaboratorType,
    collaborator: CollaboratorItemDetailType
  ) => {
    const id = getCollaboratorId(collaborator);
    const removeFromList = (list: CollaboratorItemDetailType[]) =>
      list.filter((item) => getCollaboratorId(item) !== id);

    if (type === 'member') memberPage.setData(removeFromList);
    else if (type === 'org') orgPage.setData(removeFromList);
    else setGroupList(removeFromList(groupList));
  };

  const { runAsync: updatePermission, loading: isUpdating } = useRequest(
    async ({
      collaborator,
      role,
      checked
    }: {
      collaborator: CollaboratorItemDetailType;
      role: PermissionValueType;
      checked: boolean;
    }) => {
      const permission = new TeamPermission({ role: collaborator.permission.role });
      checked ? permission.addRole(role) : permission.removeRole(role);

      await updateOneMemberPermission({
        tmbId: collaborator.tmbId,
        groupId: collaborator.groupId,
        orgId: collaborator.orgId,
        permission: permission.role
      });

      return {
        ...collaborator,
        permission: new Permission({ role: permission.role })
      };
    }
  );

  const { runAsync: deletePermission, loading: isDeleting } = useRequest(deleteMemberPermission);

  const renderRows = (list: CollaboratorItemDetailType[], type: TeamCollaboratorType) =>
    list.map((collaborator) => (
      <PermissionRow
        key={getCollaboratorId(collaborator)}
        collaborator={collaborator}
        type={type}
        showEvaluation={showEvaluation}
        canManage={!!userInfo?.permission.hasManagePer}
        isOwner={!!userInfo?.permission.isOwner}
        currentTmbId={userInfo?.team.tmbId}
        teamName={userInfo?.team.teamName}
        onUpdate={(role, checked) => {
          updatePermission({ collaborator, role, checked }).then((updated) => {
            updateLocalCollaborator(type, updated);
          });
        }}
        onDelete={() => {
          const query = collaborator.tmbId
            ? { tmbId: collaborator.tmbId }
            : collaborator.orgId
              ? { orgId: collaborator.orgId }
              : { groupId: collaborator.groupId! };
          deletePermission(query).then(() => removeLocalCollaborator(type, collaborator));
        }}
      />
    ));

  const tableMinWidth = `${
    FIRST_COLUMN_WIDTH + (showEvaluation ? 7 : 6) * PERMISSION_COLUMN_WIDTH + ACTION_COLUMN_WIDTH
  }px`;

  return (
    <>
      <Flex justify="space-between" align="center" pb="1rem">
        {Tabs}
        <Box ml="auto">
          <SearchInput
            placeholder={t('user:search_group_org_user')}
            w="200px"
            value={searchKey}
            onChange={(event) => setSearchKey(event.target.value)}
          />
        </Box>
        {userInfo?.team.permission.hasManagePer && (
          <Button variant="primary" size="md" borderRadius="md" ml={3} onClick={onOpenAddMember}>
            {t('account_team:manage_per')}
          </Button>
        )}
      </Flex>

      <MyBox isLoading={isUpdating || isDeleting} flex="1 0 0" h={0} overflow="hidden">
        <TableContainer fontSize="sm" h="100%" overflowX="auto" overflowY="auto">
          <Box minW={tableMinWidth}>
            <Table sx={{ tableLayout: 'fixed' }}>
              <PermissionColumns showEvaluation={showEvaluation} />
              <Thead>
                <Tr bg="white !important">
                  <Th bg="myGray.100" borderLeftRadius="md">
                    {`${t('user:team.group.members')}/${t('user:team.org.org')}/${t('user:team.group.group')}`}
                    <QuestionTip ml="1" label={t('user:team.group.permission_tip')} />
                  </Th>
                  <Th bg="myGray.100">
                    <Box mx="auto" w="fit-content">
                      {t('account_team:permission_appCreate')}
                      <QuestionTip ml="1" label={t('account_team:permission_appCreate_tip')} />
                    </Box>
                  </Th>
                  <Th bg="myGray.100">
                    <Box mx="auto" w="fit-content">
                      {t('account_team:permission_modelCreate')}
                      <QuestionTip ml="1" label={t('account_team:permission_modelCreate_tip')} />
                    </Box>
                  </Th>
                  <Th bg="myGray.100">
                    <Box mx="auto" w="fit-content">
                      {t('account_team:permission_skillCreate')}
                      <QuestionTip ml="1" label={t('account_team:permission_skillCreate_Tip')} />
                    </Box>
                  </Th>
                  <Th bg="myGray.100">
                    <Box mx="auto" w="fit-content">
                      {t('account_team:permission_datasetCreate')}
                      <QuestionTip ml="1" label={t('account_team:permission_datasetCreate_Tip')} />
                    </Box>
                  </Th>
                  <Th bg="myGray.100">
                    <Box mx="auto" w="fit-content">
                      {t('account_team:permission_apikeyCreate')}
                      <QuestionTip ml="1" label={t('account_team:permission_apikeyCreate_Tip')} />
                    </Box>
                  </Th>
                  {showEvaluation && (
                    <Th bg="myGray.100">
                      <Box mx="auto" w="fit-content">
                        {t('account_team:permission_evaluationCreate')}
                        <QuestionTip
                          ml="1"
                          label={t('account_team:permission_evaluationCreate_Tip')}
                        />
                      </Box>
                    </Th>
                  )}
                  <Th bg="myGray.100">
                    <Box mx="auto" w="fit-content">
                      {t('account_team:permission_manage')}
                      <QuestionTip ml="1" label={t('account_team:permission_manage_tip')} />
                    </Box>
                  </Th>
                  <Th bg="myGray.100" borderRightRadius="md">
                    <Box mx="auto" w="fit-content">
                      {t('common:Action')}
                    </Box>
                  </Th>
                </Tr>
              </Thead>
            </Table>

            <SectionHeader
              title={t('user:team.group.members')}
              isExpanded={isExpandMember}
              onToggle={setExpandMember.toggle}
            />
            {isExpandMember && (
              <memberPage.ScrollData
                h="auto"
                minH={
                  memberPage.isLoading && memberPage.data.length === 0
                    ? SECTION_LOADING_HEIGHT
                    : undefined
                }
                maxH={SECTION_MAX_HEIGHT}
                isLoading={memberPage.isLoading}
              >
                <Table sx={{ tableLayout: 'fixed' }}>
                  <PermissionColumns showEvaluation={showEvaluation} />
                  <Tbody>{renderRows(memberPage.data, 'member')}</Tbody>
                </Table>
              </memberPage.ScrollData>
            )}

            <SectionHeader
              title={t('user:team.org.org')}
              isExpanded={isExpandOrg}
              onToggle={setExpandOrg.toggle}
            />
            {isExpandOrg && (
              <orgPage.ScrollData
                h="auto"
                minH={
                  orgPage.isLoading && orgPage.data.length === 0
                    ? SECTION_LOADING_HEIGHT
                    : undefined
                }
                maxH={SECTION_MAX_HEIGHT}
                isLoading={orgPage.isLoading}
              >
                <Table sx={{ tableLayout: 'fixed' }}>
                  <PermissionColumns showEvaluation={showEvaluation} />
                  <Tbody>{renderRows(orgPage.data, 'org')}</Tbody>
                </Table>
              </orgPage.ScrollData>
            )}

            <SectionHeader
              title={t('user:team.group.group')}
              isExpanded={isExpandGroup}
              onToggle={setExpandGroup.toggle}
            />
            {isExpandGroup && (
              <MyBox isLoading={isLoadingGroups} minH={groupList.length ? undefined : '48px'}>
                <Table sx={{ tableLayout: 'fixed' }}>
                  <PermissionColumns showEvaluation={showEvaluation} />
                  <Tbody>{renderRows(groupList, 'group')}</Tbody>
                </Table>
              </MyBox>
            )}
          </Box>
        </TableContainer>
      </MyBox>
    </>
  );
}

export const Render = ({ Tabs }: { Tabs: React.ReactNode }) => {
  const { userInfo } = useUserStore();
  const [refreshVersion, setRefreshVersion] = useState(0);

  const onUpdateCollaborators = useCallback(async (data: UpdateClbPermissionProps) => {
    await Promise.all(
      data.collaborators.map((collaborator) => updateOneMemberPermission(collaborator))
    );
    setRefreshVersion((version) => version + 1);
  }, []);

  return userInfo?.team ? (
    <LazyCollaboratorProvider
      defaultRole={ReadRoleVal}
      permission={userInfo.team.permission}
      roleList={TeamRoleList}
      onGetCollaboratorList={async () => ({ clbs: [] })}
      onUpdateCollaborators={onUpdateCollaborators}
      onDelOneCollaborator={deleteMemberPermission}
      refreshDeps={[userInfo.team.teamId]}
      addPermissionOnly
    >
      {({ onOpenManageModal }) => (
        <PermissionManage
          Tabs={Tabs}
          onOpenAddMember={onOpenManageModal}
          refreshVersion={refreshVersion}
        />
      )}
    </LazyCollaboratorProvider>
  ) : null;
};

export default Render;
