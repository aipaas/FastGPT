import React, { useState } from 'react';
import {
  Box,
  Flex,
  HStack,
  Input,
  ModalBody,
  ModalFooter,
  Button,
  useDisclosure,
  Alert,
  AlertIcon,
  AlertDescription
} from '@chakra-ui/react';
import { useTranslation } from 'next-i18next';
import { type TeamMemberItemType } from '@fastgpt/global/support/user/team/type';
import Avatar from '@fastgpt/web/components/common/Avatar';
import MyModal from '@fastgpt/web/components/common/MyModal';
import { useRequest } from '@fastgpt/web/hooks/useRequest';
import { getTeamMembers, putTransferTeamOwnership } from '@/web/support/user/team/api';
import { useScrollPagination } from '@fastgpt/web/hooks/useScrollPagination';
import { type PaginationResponse } from '@fastgpt/global/openapi/api';
import { useUserStore } from '@/web/support/user/useUserStore';
import { useContextSelector } from 'use-context-selector';
import { TeamContext } from './context';

export function TransferOwnershipModal({
  onSuccess,
  onClose
}: {
  onSuccess: () => void;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const { userInfo, initUserInfo } = useUserStore();
  const { myTeams, onSwitchTeam } = useContextSelector(TeamContext, (v) => v);

  const [searchKey, setSearchKey] = useState('');
  const [selectedMember, setSelectedMember] = useState<TeamMemberItemType | null>(null);

  const { data: members = [], ScrollData: MemberScrollData } = useScrollPagination<
    any,
    PaginationResponse<TeamMemberItemType>
  >(getTeamMembers, {
    pageSize: 20,
    params: {
      searchKey,
      status: 'active'
    },
    refreshDeps: [searchKey],
    debounceWait: 200,
    throttleWait: 500
  });

  // Filter out current owner
  const filteredMembers = members.filter((m) => m.userId !== userInfo?._id);

  const {
    isOpen: isOpenMemberListMenu,
    onClose: onCloseMemberListMenu,
    onOpen: onOpenMemberListMenu
  } = useDisclosure();

  const { runAsync: onTransfer, loading } = useRequest(
    async () => {
      if (!selectedMember) return;
      await putTransferTeamOwnership(selectedMember.userId);

      // Refresh user info to get updated permissions
      await initUserInfo();

      // Try to switch to another team if available
      const otherTeams = myTeams.filter((t) => t.teamId !== userInfo?.team.teamId);
      if (otherTeams.length > 0) {
        await onSwitchTeam(otherTeams[0].teamId);
      }
    },
    {
      onSuccess,
      successToast: t('account_team:transfer_success'),
      errorToast: t('account_team:transfer_failed')
    }
  );

  return (
    <MyModal
      isOpen
      iconSrc="modal/changePer"
      iconColor="primary.600"
      onClose={onClose}
      title={t('account_team:transfer_team_ownership')}
      data-testid="account-team-transfer-ownership-modal-modal-1"
    >
      <ModalBody data-testid="account-team-transfer-ownership-modal-modal-body-1">
        <HStack mb={4} data-testid="account-team-transfer-ownership-modal-hstack-1">
          <Avatar
            src={userInfo?.team.teamAvatar}
            w={'1.75rem'}
            borderRadius={'md'}
            data-testid="account-team-transfer-ownership-modal-avatar-1"
          />
          <Box data-testid="account-team-transfer-ownership-modal-box-1">
            {userInfo?.team.teamName}
          </Box>
        </HStack>

        <Alert
          status="warning"
          mb={4}
          borderRadius="md"
          data-testid="account-team-transfer-ownership-modal-alert-el-1"
        >
          <AlertIcon data-testid="account-team-transfer-ownership-modal-alerticon-icon-1" />
          <AlertDescription
            fontSize="sm"
            data-testid="account-team-transfer-ownership-modal-alertdescription-el-1"
          >
            {t('account_team:transfer_warning')}
          </AlertDescription>
        </Alert>

        <Flex flexDirection="column" data-testid="account-team-transfer-ownership-modal-flex-1">
          <Box
            fontSize="14px"
            fontWeight="500"
            color="myGray.900"
            mb={2}
            data-testid="account-team-transfer-ownership-modal-box-2"
          >
            {t('account_team:select_new_owner')}
          </Box>
          <Flex
            alignItems="center"
            position="relative"
            data-testid="account-team-transfer-ownership-modal-flex-2"
          >
            {selectedMember && (
              <Avatar
                src={selectedMember.avatar}
                w="20px"
                borderRadius="md"
                position="absolute"
                left={3}
                data-testid="account-team-transfer-ownership-modal-avatar-2"
              />
            )}
            <Input
              placeholder={t('account_team:search_member')}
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
              data-testid="account-team-transfer-ownership-modal-input-1"
            />
          </Flex>

          {isOpenMemberListMenu && filteredMembers.length > 0 && (
            <Flex
              mt={2}
              w="100%"
              flexDirection="column"
              gap={2}
              p={1}
              boxShadow="lg"
              bg="white"
              borderRadius="md"
              zIndex={10}
              maxH="300px"
              overflow="auto"
              data-testid="account-team-transfer-ownership-modal-flex-3"
            >
              <MemberScrollData data-testid="account-team-transfer-ownership-modal-memberscrolldata-el-1">
                {filteredMembers.map((item) => (
                  <Box
                    key={item.tmbId}
                    p="2"
                    _hover={{ bg: 'myGray.100' }}
                    mx="1"
                    borderRadius="md"
                    cursor="pointer"
                    onClickCapture={() => {
                      setSearchKey(item.memberName);
                      setSelectedMember(item);
                      onCloseMemberListMenu();
                    }}
                    data-testid="account-team-transfer-ownership-modal-box-3"
                  >
                    <Flex align="center" data-testid="account-team-transfer-ownership-modal-flex-4">
                      <Avatar
                        src={item.avatar}
                        w="1.25rem"
                        data-testid="account-team-transfer-ownership-modal-avatar-3"
                      />
                      <Box ml="2" data-testid="account-team-transfer-ownership-modal-box-4">
                        {item.memberName}
                      </Box>
                    </Flex>
                  </Box>
                ))}
              </MemberScrollData>
            </Flex>
          )}
        </Flex>
      </ModalBody>
      <ModalFooter data-testid="account-team-transfer-ownership-modal-modal-footer-1">
        <HStack data-testid="account-team-transfer-ownership-modal-hstack-2">
          <Button
            onClick={onClose}
            variant="whiteBase"
            data-testid="account-team-transfer-ownership-modal-close-btn"
          >
            {t('common:Cancel')}
          </Button>
          <Button
            isLoading={loading}
            isDisabled={!selectedMember}
            onClick={onTransfer}
            colorScheme="red"
            data-testid="account-team-transfer-ownership-modal-transfer-btn"
          >
            {t('account_team:confirm_transfer')}
          </Button>
        </HStack>
      </ModalFooter>
    </MyModal>
  );
}

export default TransferOwnershipModal;
