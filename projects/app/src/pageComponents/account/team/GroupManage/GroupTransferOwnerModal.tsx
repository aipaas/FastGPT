import { putGroupChangeOwner } from '@/web/support/user/team/group/api';
import {
  Box,
  Flex,
  HStack,
  Input,
  ModalBody,
  ModalFooter,
  Button,
  useDisclosure,
  Checkbox
} from '@chakra-ui/react';
import { type TeamMemberItemType } from '@fastgpt/global/support/user/team/type';
import Avatar from '@fastgpt/web/components/common/Avatar';
import MyModal from '@fastgpt/web/components/common/MyModal';
import { useRequest } from '@fastgpt/web/hooks/useRequest';
import { useTranslation } from 'next-i18next';
import React, { useEffect, useState } from 'react';
import { TeamContext } from '../context';
import { useContextSelector } from 'use-context-selector';
import { type MemberGroupListItemType } from '@fastgpt/global/support/permission/memberGroup/type';
import { GetSearchUserGroupOrg } from '@/web/support/user/api';
import { type Omit } from '@fastgpt/web/components/common/DndDrag';
import { getTeamMembers } from '@/web/support/user/team/api';
import { type PaginationResponse } from '@fastgpt/global/openapi/api';
import { useScrollPagination } from '@fastgpt/web/hooks/useScrollPagination';
import _ from 'lodash';

export function ChangeOwnerModal({
  group,
  onSuccess,
  onClose
}: {
  group: MemberGroupListItemType<true>;
  onSuccess: () => void;
  onClose: () => void;
}) {
  const { t } = useTranslation();

  const [searchKey, setSearchKey] = React.useState('');

  const {
    data: members = [],
    ScrollData: MemberScrollData,
    refreshList
  } = useScrollPagination<any, PaginationResponse<TeamMemberItemType<{ withGroupRole: true }>>>(
    getTeamMembers,
    {
      pageSize: 20,
      params: {
        searchKey
      },
      refreshDeps: [searchKey],
      debounceWait: 200,
      throttleWait: 500
    }
  );

  const {
    isOpen: isOpenMemberListMenu,
    onClose: onCloseMemberListMenu,
    onOpen: onOpenMemberListMenu
  } = useDisclosure();

  const [selectedMember, setSelectedMember] = useState<Omit<
    TeamMemberItemType,
    'permission' | 'teamId'
  > | null>(null);

  const [keepAdmin, setKeepAdmin] = useState(true);

  const { runAsync: onTransfer, loading } = useRequest(
    (tmbId: string) => putGroupChangeOwner(group._id, tmbId),
    {
      onSuccess: () => Promise.all([onClose(), onSuccess()]),
      successToast: t('common:permission.change_owner_success'),
      errorToast: t('common:permission.change_owner_failed')
    }
  );

  const onConfirm = async () => {
    if (!selectedMember) {
      return;
    }
    await onTransfer(selectedMember.tmbId);
  };

  return (
    <MyModal
      isOpen
      iconSrc="modal/changePer"
      iconColor="primary.600"
      onClose={onClose}
      title={t('common:permission.change_owner')}
      data-testid="account-team-group-manage-group-transfer-owner-modal-modal-1"
    >
      <ModalBody data-testid="account-team-group-manage-group-transfer-owner-modal-modal-b">
        <HStack data-testid="account-team-group-manage-group-transfer-owner-modal-hstack-">
          <Avatar
            src={group?.avatar}
            w={'1.75rem'}
            borderRadius={'md'}
            data-testid="account-team-group-manage-group-transfer-owner-modal-avatar-"
          />
          <Box data-testid="account-team-group-manage-group-transfer-owner-modal-box-1">
            {group?.name}
          </Box>
        </HStack>
        <Flex
          mt={4}
          justify="start"
          flexDirection="column"
          data-testid="account-team-group-manage-group-transfer-owner-modal-flex-1"
        >
          <Box
            fontSize="14px"
            fontWeight="500"
            color="myGray.900"
            data-testid="account-team-group-manage-group-transfer-owner-modal-box-2"
          >
            {t('common:permission.change_owner_to')}
          </Box>
          <Flex
            mt="4"
            alignItems="center"
            position={'relative'}
            data-testid="account-team-group-manage-group-transfer-owner-modal-flex-2"
          >
            {selectedMember && (
              <Avatar
                src={selectedMember.avatar}
                w={'20px'}
                borderRadius={'md'}
                position="absolute"
                left={3}
                data-testid="account-team-group-manage-group-transfer-owner-modal-av-2"
              />
            )}
            <Input
              placeholder={t('common:permission.change_owner_placeholder')}
              value={searchKey}
              onChange={(e) => {
                setSearchKey(e.target.value);
                setSelectedMember(null);
              }}
              onFocus={() => {
                onOpenMemberListMenu();
                setSelectedMember(null);
              }}
              {...(selectedMember && { pl: '10' })}
              data-testid="account-team-group-manage-group-transfer-owner-modal-input-1"
            />
          </Flex>
          {isOpenMemberListMenu && members.length > 0 && (
            <Flex
              mt={2}
              w={'100%'}
              flexDirection={'column'}
              gap={2}
              p={1}
              boxShadow="lg"
              bg="white"
              borderRadius="md"
              zIndex={10}
              maxH={'300px'}
              overflow={'auto'}
              data-testid="account-team-group-manage-group-transfer-owner-modal-flex-3"
            >
              <MemberScrollData data-testid="account-team-group-manage-group-transfer-owner-modal-members">
                {members.map((item) => (
                  <Box
                    key={item.tmbId}
                    p="2"
                    _hover={{ bg: 'myGray.100' }}
                    mx="1"
                    borderRadius="md"
                    cursor={'pointer'}
                    onClickCapture={() => {
                      setSearchKey(item.memberName);
                      setSelectedMember(item);
                      onCloseMemberListMenu();
                    }}
                    data-testid="account-team-group-manage-group-transfer-owner-modal-box-3"
                  >
                    <Flex
                      align="center"
                      data-testid="account-team-group-manage-group-transfer-owner-modal-flex-4"
                    >
                      <Avatar
                        src={item.avatar}
                        w="1.25rem"
                        data-testid="account-team-group-manage-group-transfer-owner-modal-av-3"
                      />
                      <Box
                        ml="2"
                        data-testid="account-team-group-manage-group-transfer-owner-modal-box-4"
                      >
                        {item.memberName}
                      </Box>
                    </Flex>
                  </Box>
                ))}
              </MemberScrollData>
            </Flex>
          )}

          <Box mt="4" data-testid="account-team-group-manage-group-transfer-owner-modal-box-5">
            <Checkbox
              isChecked={keepAdmin}
              onChange={(e) => {
                setKeepAdmin(e.target.checked);
              }}
              data-testid="account-team-group-manage-group-transfer-owner-modal-checkbo"
            >
              {t('account_team:retain_admin_permissions')}
            </Checkbox>
          </Box>
        </Flex>
      </ModalBody>
      <ModalFooter data-testid="account-team-group-manage-group-transfer-owner-modal-modal-f">
        <HStack data-testid="account-team-group-manage-group-transfer-owner-modal-hs-2">
          <Button
            onClick={onClose}
            variant={'whiteBase'}
            data-testid="account-team-group-manage-group-transfer-owner-modal-close-b"
          >
            {t('common:Cancel')}
          </Button>
          <Button
            isLoading={loading}
            isDisabled={!selectedMember}
            onClick={onConfirm}
            data-testid="account-team-group-manage-group-transfer-owner-modal-confirm"
          >
            {t('common:Confirm')}
          </Button>
        </HStack>
      </ModalFooter>
    </MyModal>
  );
}

export default ChangeOwnerModal;
