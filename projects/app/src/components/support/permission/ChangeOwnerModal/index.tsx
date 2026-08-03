import { GetSearchUserGroupOrg } from '@/web/support/user/api';
import { getTeamMembers } from '@/web/support/user/team/api';
import {
  Box,
  Flex,
  HStack,
  Input,
  ModalBody,
  ModalFooter,
  Button,
  useDisclosure
} from '@chakra-ui/react';
import { type TeamMemberItemType } from '@fastgpt/global/support/user/team/type';
import Avatar from '@fastgpt/web/components/common/Avatar';
import Icon from '@fastgpt/web/components/common/Icon';
import MyModal from '@fastgpt/web/components/common/MyModal';
import MyTag from '@fastgpt/web/components/common/Tag';
import { useRequest } from '@fastgpt/web/hooks/useRequest';
import { useScrollPagination } from '@fastgpt/web/hooks/useScrollPagination';
import { useTranslation } from 'next-i18next';
import React, { useState } from 'react';

export type ChangeOwnerModalProps = {
  avatar?: string;
  name: string;
  onChangeOwner: (tmbId: string) => Promise<unknown>;
};

export function ChangeOwnerModal({
  onClose,
  avatar,
  name,
  onChangeOwner
}: ChangeOwnerModalProps & { onClose: () => void }) {
  const { t } = useTranslation();
  const [inputValue, setInputValue] = React.useState('');

  const { data: teamMembers, ScrollData } = useScrollPagination(getTeamMembers, {
    pageSize: 15
  });

  const { data: searchedData } = useRequest(
    async () => {
      if (!inputValue) return;
      return GetSearchUserGroupOrg(inputValue);
    },
    {
      manual: false,
      refreshDeps: [inputValue],
      throttleWait: 500,
      debounceWait: 200
    }
  );

  const memberList = searchedData ? searchedData.members : teamMembers;
  const {
    isOpen: isOpenMemberListMenu,
    onClose: onCloseMemberListMenu,
    onOpen: onOpenMemberListMenu
  } = useDisclosure();
  const [selectedMember, setSelectedMember] = useState<Omit<
    TeamMemberItemType,
    'permission' | 'teamId'
  > | null>(null);

  const { runAsync, loading } = useRequest(onChangeOwner, {
    onSuccess: onClose,
    successToast: t('common:permission.change_owner_success'),
    errorToast: t('common:permission.change_owner_failed')
  });

  const onConfirm = async () => {
    if (!selectedMember) {
      return;
    }
    await runAsync(selectedMember.tmbId);
  };

  return (
    <MyModal
      isOpen
      iconSrc="modal/changePer"
      iconColor="primary.600"
      onClose={onClose}
      title={t('common:permission.change_owner')}
      isLoading={loading}
      data-testid="support-permission-change-owner-modal-index-modal-1"
    >
      <ModalBody data-testid="support-permission-change-owner-modal-index-modal-body-1">
        <HStack data-testid="support-permission-change-owner-modal-index-hstack-1">
          <Avatar
            src={avatar}
            w={'1.75rem'}
            borderRadius={'md'}
            data-testid="support-permission-change-owner-modal-index-avatar-1"
          />
          <Box data-testid="support-permission-change-owner-modal-index-box-1">{name}</Box>
        </HStack>
        <Flex
          mt={4}
          justify="start"
          flexDirection="column"
          data-testid="support-permission-change-owner-modal-index-flex-1"
        >
          <Box
            fontSize="14px"
            fontWeight="500"
            data-testid="support-permission-change-owner-modal-index-box-2"
          >
            {t('common:permission.change_owner_to')}
          </Box>
          <Flex
            mt="4"
            alignItems="center"
            position={'relative'}
            data-testid="support-permission-change-owner-modal-index-flex-2"
          >
            {selectedMember && (
              <Avatar
                src={selectedMember.avatar}
                w={'20px'}
                borderRadius={'md'}
                position="absolute"
                left={3}
                data-testid="support-permission-change-owner-modal-index-avatar-2"
              />
            )}
            <Input
              placeholder={t('common:permission.change_owner_placeholder')}
              value={inputValue}
              onChange={(e) => {
                setInputValue(e.target.value);
                setSelectedMember(null);
              }}
              onFocus={() => {
                onOpenMemberListMenu();
                setSelectedMember(null);
              }}
              {...(selectedMember && { pl: '10' })}
              data-testid="support-permission-change-owner-modal-index-input-1"
            />
          </Flex>
          {isOpenMemberListMenu && memberList.length > 0 && (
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
              data-testid="support-permission-change-owner-modal-index-flex-3"
            >
              <ScrollData data-testid="support-permission-change-owner-modal-index-scroll-data-1">
                {memberList.map((item) => (
                  <Box
                    key={item.tmbId}
                    p="2"
                    _hover={{ bg: 'myGray.100' }}
                    mx="1"
                    borderRadius="md"
                    cursor={'pointer'}
                    onClickCapture={() => {
                      setInputValue(item.memberName);
                      setSelectedMember(item);
                      onCloseMemberListMenu();
                    }}
                    data-testid="support-permission-change-owner-modal-index-box-3"
                  >
                    <Flex
                      align="center"
                      data-testid="support-permission-change-owner-modal-index-flex-4"
                    >
                      <Avatar
                        src={item.avatar}
                        w="1.25rem"
                        data-testid="support-permission-change-owner-modal-index-avatar-3"
                      />
                      <Box ml="2" data-testid="support-permission-change-owner-modal-index-box-4">
                        {item.memberName}
                      </Box>
                    </Flex>
                  </Box>
                ))}
              </ScrollData>
            </Flex>
          )}

          <MyTag
            mt="4"
            colorSchema="blue"
            data-testid="support-permission-change-owner-modal-index-tag-1"
          >
            <Icon
              name="common/info"
              w="1rem"
              data-testid="support-permission-change-owner-modal-index-commoninfo-ico"
            />
            <Box ml="2" data-testid="support-permission-change-owner-modal-index-box-5">
              {t('common:permission.change_owner_tip')}
            </Box>
          </MyTag>
        </Flex>
      </ModalBody>
      <ModalFooter data-testid="support-permission-change-owner-modal-index-modal-footer-1">
        <HStack data-testid="support-permission-change-owner-modal-index-hstack-2">
          <Button
            onClick={onClose}
            variant={'whiteBase'}
            data-testid="support-permission-change-owner-modal-index-close-btn"
          >
            {t('common:Cancel')}
          </Button>
          <Button
            onClick={onConfirm}
            data-testid="support-permission-change-owner-modal-index-confirm-btn"
          >
            {t('common:Confirm')}
          </Button>
        </HStack>
      </ModalFooter>
    </MyModal>
  );
}

export default ChangeOwnerModal;
