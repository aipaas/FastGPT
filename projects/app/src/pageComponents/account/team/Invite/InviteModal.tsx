import MemberTag from '@/components/support/user/team/Info/MemberTag';
import { useSystemStore } from '@/web/common/system/useSystemStore';
import { getInvitationLinkList, putForbidInvitationLink } from '@/web/support/user/team/api';
import { useUserStore } from '@/web/support/user/useUserStore';
import {
  Box,
  Button,
  Divider,
  Flex,
  Grid,
  HStack,
  ModalBody,
  ModalFooter,
  Table,
  TableContainer,
  Tbody,
  Td,
  Th,
  Thead,
  Tr,
  useDisclosure
} from '@chakra-ui/react';
import AvatarGroup from '@fastgpt/web/components/common/Avatar/AvatarGroup';
import EmptyTip from '@fastgpt/web/components/common/EmptyTip';
import Icon from '@fastgpt/web/components/common/Icon';
import MyModal from '@fastgpt/web/components/common/MyModal';
import MyPopover from '@fastgpt/web/components/common/MyPopover';
import Tag from '@fastgpt/web/components/common/Tag';
import { useCopyData } from '@fastgpt/web/hooks/useCopyData';
import { useRequest } from '@fastgpt/web/hooks/useRequest';
import { format } from 'date-fns';
import { useTranslation } from 'next-i18next';
import dynamic from 'next/dynamic';
import { useCallback } from 'react';

const CreateInvitationModal = dynamic(() => import('./CreateInvitationModal'));

const InviteModal = ({ onClose }: { onClose: () => void }) => {
  const { t } = useTranslation();

  const {
    data: invitationLinkList,
    loading: isLoadingLink,
    runAsync: refetchInvitationLinkList
  } = useRequest(() => getInvitationLinkList(), {
    manual: false
  });

  const { isOpen: isOpenCreate, onOpen: onOpenCreate, onClose: onCloseCreate } = useDisclosure();

  const isLoading = isLoadingLink;

  const { copyData } = useCopyData();
  const { userInfo } = useUserStore();
  const { feConfigs } = useSystemStore();
  const onCopy = useCallback(
    (linkId: string) => {
      const url = location.origin + `/account/team?invitelinkid=${linkId}`;
      const teamName = userInfo?.team.teamName;
      const systemName = feConfigs.systemTitle;
      const userName = userInfo?.team.memberName;
      copyData(
        t('account_team:invitation_copy_link', {
          teamName,
          systemName,
          userName,
          url
        })
      );
    },
    [copyData, feConfigs?.systemTitle, t, userInfo?.team.memberName, userInfo?.team.teamName]
  );

  const { runAsync: onForbid, loading: forbiding } = useRequest(putForbidInvitationLink, {
    manual: true,
    onSuccess: refetchInvitationLinkList,
    successToast: t('account_team:forbid_success')
  });

  return (
    <MyModal
      isLoading={isLoading}
      isOpen
      iconSrc="common/inviteLight"
      iconColor="primary.600"
      title={t('account_team:invite_member')}
      overflow={'unset'}
      onClose={onClose}
      w={'100%'}
      maxW={['90vw', '820px']}
      data-testid="account-team-invite-invite-modal-modal-1"
    >
      <ModalBody maxH="500px" data-testid="account-team-invite-invite-modal-modal-body-1">
        <Flex
          alignItems={'center'}
          justifyContent={'space-between'}
          mb={4}
          data-testid="account-team-invite-invite-modal-flex-1"
        >
          <HStack data-testid="account-team-invite-invite-modal-hstack-1">
            <Icon
              name="common/list"
              w="16px"
              data-testid="account-team-invite-invite-modal-commonlist-icon"
            />
            <Box ml="6px" fontSize="md" data-testid="account-team-invite-invite-modal-box-1">
              {t('account_team:invitation_link_list')}
            </Box>
          </HStack>
          <Button
            onClick={onOpenCreate}
            data-testid="account-team-invite-invite-modal-open-create-btn"
          >
            {t('account_team:create_invitation_link')}
          </Button>
        </Flex>
        <TableContainer
          overflowY={'auto'}
          data-testid="account-team-invite-invite-modal-table-container-1"
        >
          <Table
            fontSize={'sm'}
            overflow={'unset'}
            data-testid="account-team-invite-invite-modal-table-1"
          >
            <Thead data-testid="account-team-invite-invite-modal-thead-1">
              <Tr bgColor={'white !important'} data-testid="account-team-invite-invite-modal-tr-1">
                <Th
                  borderLeftRadius="6px"
                  bgColor="myGray.100"
                  data-testid="account-team-invite-invite-modal-th-1"
                >
                  {t('account_team:invitation_link_description')}
                </Th>
                <Th bgColor="myGray.100" data-testid="account-team-invite-invite-modal-th-2">
                  {t('account_team:expires')}
                </Th>
                <Th bgColor="myGray.100" data-testid="account-team-invite-invite-modal-th-3">
                  {t('account_team:used_times_limit')}
                </Th>
                <Th bgColor="myGray.100" data-testid="account-team-invite-invite-modal-th-4">
                  {t('account_team:invited')}
                </Th>
                <Th
                  bgColor="myGray.100"
                  borderRightRadius="6px"
                  data-testid="account-team-invite-invite-modal-th-5"
                >
                  {t('common:Action')}
                </Th>
              </Tr>
            </Thead>
            {!!invitationLinkList?.length && (
              <Tbody overflow={'unset'} data-testid="account-team-invite-invite-modal-tbody-1">
                {invitationLinkList?.map((item) => {
                  const isForbidden = item.forbidden || new Date(item.expires) < new Date();
                  return (
                    <Tr
                      key={item.linkId}
                      overflow={'unset'}
                      data-testid="account-team-invite-invite-modal-tr-2"
                    >
                      <Td
                        maxW="200px"
                        minW="100px"
                        data-testid="account-team-invite-invite-modal-td-1"
                      >
                        {item.description}
                      </Td>
                      <Td data-testid="account-team-invite-invite-modal-td-2">
                        {format(new Date(item.expires), 'yyyy-MM-dd HH:mm')}
                      </Td>
                      <Td data-testid="account-team-invite-invite-modal-td-3">
                        {item.usedTimesLimit === -1
                          ? t('account_team:unlimited')
                          : item.usedTimesLimit}
                      </Td>
                      <Td data-testid="account-team-invite-invite-modal-td-4">
                        {item.members.length > 0 && (
                          <MyPopover
                            w="fit-content"
                            Trigger={
                              <Box
                                borderRadius="md"
                                cursor="pointer"
                                _hover={{ bg: 'myGray.100' }}
                                p="1.5"
                                data-testid="account-team-invite-invite-modal-box-2"
                              >
                                <AvatarGroup
                                  max={3}
                                  avatars={item.members.map((i) => i.avatar)}
                                  data-testid="account-team-invite-invite-modal-avatar-group-1"
                                />
                              </Box>
                            }
                            trigger="click"
                            closeOnBlur={true}
                          >
                            {() => (
                              <Box
                                py="4"
                                maxH="200px"
                                data-testid="account-team-invite-invite-modal-box-3"
                              >
                                <Flex
                                  mx="4"
                                  justifyContent="center"
                                  alignItems={'center'}
                                  data-testid="account-team-invite-invite-modal-flex-2"
                                >
                                  <Box data-testid="account-team-invite-invite-modal-box-4">
                                    {t('account_team:has_invited')}
                                  </Box>
                                  <Box
                                    ml="auto"
                                    bg="myGray.200"
                                    px="2"
                                    borderRadius="md"
                                    fontSize="sm"
                                    data-testid="account-team-invite-invite-modal-box-5"
                                  >
                                    {item.members.length}
                                  </Box>
                                </Flex>
                                <Divider
                                  my="2"
                                  data-testid="account-team-invite-invite-modal-divider-1"
                                />
                                <Grid
                                  w="fit-content"
                                  mt="4"
                                  gap={4}
                                  gridTemplateColumns="1fr 1fr"
                                  overflow="auto"
                                  alignItems="center"
                                  mx="4"
                                  maxH={'250px'}
                                  data-testid="account-team-invite-invite-modal-grid-1"
                                >
                                  {item.members.map((member) => (
                                    <Box
                                      key={member.tmbId}
                                      justifySelf="start"
                                      data-testid="account-team-invite-invite-modal-box-6"
                                    >
                                      <MemberTag
                                        name={member.name}
                                        avatar={member.avatar}
                                        data-testid="account-team-invite-invite-modal-membertag-el-1"
                                      />
                                    </Box>
                                  ))}
                                </Grid>
                              </Box>
                            )}
                          </MyPopover>
                        )}
                      </Td>
                      <Td data-testid="account-team-invite-invite-modal-td-5">
                        {isForbidden ? (
                          <Tag
                            colorSchema="red"
                            data-testid="account-team-invite-invite-modal-tag-1"
                          >
                            {t('account_team:has_forbidden')}
                          </Tag>
                        ) : (
                          <>
                            <Button
                              size="sm"
                              variant="outline"
                              onClick={() => onCopy(item.linkId)}
                              color="myGray.900"
                              data-testid="account-team-invite-invite-modal-btn-1"
                            >
                              <Icon
                                name="common/link"
                                w="16px"
                                mr="1"
                                data-testid="account-team-invite-invite-modal-commonlink-icon"
                              />
                              {t('account_team:copy_link')}
                            </Button>
                            <MyPopover
                              placement="bottom-end"
                              Trigger={
                                <Button
                                  variant="outline"
                                  ml="10px"
                                  size="sm"
                                  color="myGray.900"
                                  data-testid="account-team-invite-invite-modal-button-el-1"
                                >
                                  <Icon
                                    name="common/lineStop"
                                    w="16px"
                                    mr="1"
                                    data-testid="account-team-invite-invite-modal-commonline-stop-icon"
                                  />
                                  {t('account_team:link_forbidden')}
                                </Button>
                              }
                              closeOnBlur={true}
                            >
                              {({ onClose: onClosePopover }) => (
                                <Box p={4} data-testid="account-team-invite-invite-modal-box-7">
                                  <Box
                                    fontWeight={400}
                                    whiteSpace="pre-wrap"
                                    data-testid="account-team-invite-invite-modal-box-8"
                                  >
                                    {t('account_team:forbid_hint')}
                                  </Box>
                                  <Flex
                                    gap={2}
                                    mt={2}
                                    justifyContent={'flex-end'}
                                    data-testid="account-team-invite-invite-modal-flex-3"
                                  >
                                    <Button
                                      variant="outline"
                                      onClick={onClosePopover}
                                      data-testid="account-team-invite-invite-modal-close-popover-btn"
                                    >
                                      {t('common:Cancel')}
                                    </Button>
                                    <Button
                                      isLoading={forbiding}
                                      variant="outline"
                                      colorScheme="red"
                                      onClick={() => {
                                        onForbid(item.linkId);
                                        onClosePopover();
                                      }}
                                      data-testid="account-team-invite-invite-modal-btn-2"
                                    >
                                      {t('account_team:confirm_forbidden')}
                                    </Button>
                                  </Flex>
                                </Box>
                              )}
                            </MyPopover>
                          </>
                        )}
                      </Td>
                    </Tr>
                  );
                })}
              </Tbody>
            )}
          </Table>
          {!invitationLinkList?.length && (
            <EmptyTip data-testid="account-team-invite-invite-modal-empty-tip-1" />
          )}
        </TableContainer>
      </ModalBody>
      <ModalFooter
        justifyContent={'flex-start'}
        data-testid="account-team-invite-invite-modal-modal-footer-1"
      >
        <Tag
          colorSchema="blue"
          marginBlock="2"
          data-testid="account-team-invite-invite-modal-tag-2"
        >
          <Box data-testid="account-team-invite-invite-modal-box-9">
            {t('account_team:invitation_link_auto_clean_hint')}
          </Box>
        </Tag>
      </ModalFooter>
      {isOpenCreate && (
        <CreateInvitationModal
          onSuccess={(linkId) => {
            refetchInvitationLinkList();
            onCopy(linkId);
          }}
          onClose={onCloseCreate}
          data-testid="account-team-invite-invite-modal-createinvitationmodal-modal"
        />
      )}
    </MyModal>
  );
};

export default InviteModal;
